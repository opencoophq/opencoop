jest.mock('@react-pdf/renderer', () => ({ renderToBuffer: jest.fn() }));
jest.mock('@opencoop/pdf-templates', () => ({}));

import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@opencoop/database';
import { AuditService } from '../audit/audit.service';
import { ShareholdersService } from '../shareholders/shareholders.service';
import { AdminController } from './admin.controller';
import {
  cleanupTestCoops,
  createTestCoop,
  createTestPrisma,
  describeDb,
} from '../../test-utils/test-db';

/**
 * PUT shareholders/:id against a real database: an admin without canViewPII
 * cannot overwrite personal fields (with '***', the member label or anything
 * else), can still change other fields, and never reaches another coop's member.
 */
describeDb('Shareholder update and canViewPII (database)', () => {
  let prisma: PrismaClient;
  let controller: AdminController;
  const USER_DOMAIN = '@dbtest-piiwrite.invalid';
  const req = { ip: '127.0.0.1', headers: {} } as any;

  const REAL = {
    firstName: 'Annelies',
    lastName: 'Verbeke',
    email: 'annelies@dbtest.invalid',
    phone: '+3212345678',
    bankIban: 'BE68539007547034',
    bankBic: 'GEBABEBB',
    vatNumber: 'BE0123456789',
    nationalId: '80.01.01-123.45',
  };

  let coopA: { id: string };
  let coopB: { id: string };
  let memberA: { id: string };
  let memberB: { id: string };
  let actorId: string;

  const admin = (coopId: string, canViewPII: boolean | undefined) =>
    ({
      id: actorId,
      role: 'COOP_ADMIN',
      coopPermissions: { [coopId]: { canManageShareholders: true, canViewPII } },
    }) as any;

  async function stored(id: string) {
    return prisma.shareholder.findUniqueOrThrow({ where: { id } });
  }

  beforeAll(async () => {
    prisma = createTestPrisma();
    await cleanupTestCoops(prisma);
    await prisma.user.deleteMany({ where: { email: { endsWith: USER_DOMAIN } } });
    actorId = (
      await prisma.user.create({ data: { email: `admin${USER_DOMAIN}`, role: 'COOP_ADMIN' } })
    ).id;

    const shareholders = new ShareholdersService(prisma as any, new AuditService(prisma as any), {
      add: jest.fn().mockResolvedValue(undefined),
    } as any);
    controller = Object.create(AdminController.prototype);
    (controller as any).shareholdersService = shareholders;

    coopA = await createTestCoop(prisma);
    coopB = await createTestCoop(prisma);
    memberA = await prisma.shareholder.create({
      data: { coopId: coopA.id, type: 'INDIVIDUAL', status: 'ACTIVE', memberNumber: 61, ...REAL },
    });
    memberB = await prisma.shareholder.create({
      data: {
        coopId: coopB.id,
        type: 'INDIVIDUAL',
        status: 'ACTIVE',
        memberNumber: 62,
        ...REAL,
        email: 'bertrand@dbtest.invalid',
      },
    });
  });

  afterAll(async () => {
    await cleanupTestCoops(prisma);
    await prisma.user.deleteMany({ where: { email: { endsWith: USER_DOMAIN } } });
    await prisma.$disconnect();
  });

  it.each([
    ['the mask', { bankIban: '***', phone: '***', vatNumber: '***', nationalId: '***' }],
    ['the member label', { firstName: 'Aandeelhouder #61', lastName: '' }],
    ['a retyped real email next to masked fields', { email: 'new@dbtest.invalid', bankBic: '***' }],
  ])('refuses %s without canViewPII and leaves the row unchanged', async (_, dto) => {
    await expect(
      controller.updateShareholder(coopA.id, memberA.id, admin(coopA.id, false), req, dto as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(await stored(memberA.id)).toMatchObject(REAL);
  });

  it('refuses a switch to MINOR with a guardian, which would unlink the member login', async () => {
    const login = await prisma.user.create({
      data: { email: `member${USER_DOMAIN}`, role: 'SHAREHOLDER' },
    });
    await prisma.shareholder.update({ where: { id: memberA.id }, data: { userId: login.id } });

    await expect(
      controller.updateShareholder(coopA.id, memberA.id, admin(coopA.id, false), req, {
        type: 'MINOR',
        registeredByUserId: actorId,
      } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const row = await stored(memberA.id);
    expect(row.type).toBe('INDIVIDUAL');
    expect(row.userId).toBe(login.id);
    expect(row.registeredByUserId).toBeNull();
  });

  it('applies a non-personal change without canViewPII and returns the masked record', async () => {
    const out: any = await controller.updateShareholder(
      coopA.id,
      memberA.id,
      admin(coopA.id, false),
      req,
      { legalForm: 'CV' } as any,
    );
    expect((await stored(memberA.id)).legalForm).toBe('CV');
    expect(await stored(memberA.id)).toMatchObject(REAL);
    expect(out.firstName).toBe('Aandeelhouder #61');
    expect(JSON.stringify(out)).not.toMatch(/Annelies|Verbeke|BE68|GEBA|BE0123|80\.01/);
  });

  it('applies a personal change for an admin with canViewPII', async () => {
    await controller.updateShareholder(coopA.id, memberA.id, admin(coopA.id, true), req, {
      phone: '+3298765432',
    } as any);
    expect((await stored(memberA.id)).phone).toBe('+3298765432');
    await prisma.shareholder.update({ where: { id: memberA.id }, data: { phone: REAL.phone } });
  });

  it("does not reach another coop's member, with or without canViewPII", async () => {
    for (const canViewPII of [true, false]) {
      await expect(
        controller.updateShareholder(coopA.id, memberB.id, admin(coopA.id, canViewPII), req, {
          legalForm: 'NV',
        } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
    }
    const b = await stored(memberB.id);
    expect(b.legalForm).toBeNull();
    expect(b.email).toBe('bertrand@dbtest.invalid');
  });
});
