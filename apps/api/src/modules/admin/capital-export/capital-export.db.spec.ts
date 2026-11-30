import { PrismaClient } from '@opencoop/database';
import { PrismaService } from '../../../prisma/prisma.service';
import { HoldingsAsOfService } from '../../register/holdings-as-of.service';
import { insertChainedEntries } from '../../register/register-test-utils';
import {
  cleanupTestCoops,
  createTestCoop,
  createTestPrisma,
  createTestShareClass,
  createTestShareholder,
  describeDb,
} from '../../../test-utils/test-db';
import { CapitalExportService } from './capital-export.service';

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describeDb('CapitalExportService (database)', () => {
  let prisma: PrismaClient;
  let service: CapitalExportService;

  let coopA: string;
  let coopB: string;
  let clsA: string;
  let clsB: string;
  let a1: string;
  let a2: string;
  let a3: string;
  let b1: string;

  beforeAll(async () => {
    prisma = createTestPrisma();
    await cleanupTestCoops(prisma);
    const holdings = new HoldingsAsOfService(prisma as unknown as PrismaService);
    service = new CapitalExportService(prisma as unknown as PrismaService, holdings);

    coopA = (await createTestCoop(prisma)).id;
    coopB = (await createTestCoop(prisma)).id;
    for (const id of [coopA, coopB]) {
      await prisma.coop.update({
        where: { id },
        // As the backfill leaves an existing coop: register on and initialised.
        data: {
          formalRegisterEnabled: true,
          capitalExportEnabled: true,
          registerInitialisedAt: new Date(),
        },
      });
    }
    clsA = (await createTestShareClass(prisma, coopA)).id;
    clsB = (await createTestShareClass(prisma, coopB)).id;
    const shareholder = async (coopId: string, memberNumber: number) => {
      const sh = await createTestShareholder(prisma, coopId);
      await prisma.shareholder.update({ where: { id: sh.id }, data: { memberNumber } });
      return sh.id;
    };
    a1 = await shareholder(coopA, 1);
    a2 = await shareholder(coopA, 2);
    a3 = await shareholder(coopA, 3);
    b1 = await shareholder(coopB, 901);

    const created = await insertChainedEntries(prisma, coopA, [
      // Opening: subscribed in 2023, paid in 2024 (date rule).
      {
        entryType: 'ISSUE',
        effectiveDate: d('2023-12-15'),
        shareholderId: a1,
        shareClassId: clsA,
        quantity: 10,
        amount: 100,
        pricePerShare: 10,
      },
      {
        entryType: 'PAYMENT',
        effectiveDate: d('2024-01-10'),
        shareholderId: a1,
        shareClassId: clsA,
        amount: 100,
      },
      {
        entryType: 'TRANSFER',
        effectiveDate: d('2024-03-01'),
        shareholderId: a1,
        counterpartyShareholderId: a2,
        shareClassId: clsA,
        quantity: 4,
        pricePerShare: 10,
        amount: 40,
        paidInAmount: 40,
        transferReason: 'GIFT',
      },
      // Wrong issue, reversed below.
      {
        entryType: 'ISSUE',
        effectiveDate: d('2024-04-01'),
        shareholderId: a2,
        shareClassId: clsA,
        quantity: 5,
        amount: 50,
        pricePerShare: 10,
      },
      // Paid before the member ever held a share.
      {
        entryType: 'PAYMENT',
        effectiveDate: d('2024-11-20'),
        shareholderId: a3,
        shareClassId: clsA,
        amount: 30,
      },
      {
        entryType: 'ISSUE',
        effectiveDate: d('2025-01-15'),
        shareholderId: a3,
        shareClassId: clsA,
        quantity: 3,
        amount: 30,
        pricePerShare: 10,
      },
    ]);
    await insertChainedEntries(prisma, coopA, [
      {
        entryType: 'CORRECTION',
        effectiveDate: d('2024-04-01'),
        shareholderId: a2,
        shareClassId: clsA,
        correctsEntryId: created[3].id,
      },
    ]);

    await insertChainedEntries(prisma, coopB, [
      {
        entryType: 'ISSUE',
        effectiveDate: d('2024-02-01'),
        shareholderId: b1,
        shareClassId: clsB,
        quantity: 77,
        amount: 770,
      },
      {
        entryType: 'PAYMENT',
        effectiveDate: d('2024-02-02'),
        shareholderId: b1,
        shareClassId: clsB,
        amount: 770,
      },
    ]);
  });

  afterAll(async () => {
    await cleanupTestCoops(prisma);
    await prisma.$disconnect();
  });

  it('coop A sees only its own members and classes, and reconciles', async () => {
    const s = await service.getStatement(coopA, '2024-01-01', '2024-10-31');

    expect(s.lastSequenceNumber).toBe(7);
    expect(s.rows.map((r) => r.shareholderId)).not.toContain(b1);
    expect(s.rows.map((r) => r.memberRef)).not.toContain('901');
    expect(s.classes.map((c) => c.shareClassId)).toEqual([clsA]);
    expect(
      s.rows.map((r) => [r.sequenceNumber, r.entryType, r.memberRef, r.shares, r.paidIn]),
    ).toEqual([
      [2, 'PAYMENT', '1', 0, 100],
      [3, 'TRANSFER', '1', -4, -40],
      [3, 'TRANSFER', '2', 4, 40],
      [4, 'ISSUE', '2', 5, 0],
      [7, 'CORRECTION', '2', -5, 0],
    ]);
    expect(s.classes[0]).toMatchObject({
      opening: { shares: 10, subscribed: 100, paidIn: 0 },
      mutations: { shares: 0, subscribed: 0, paidIn: 100 },
      closing: { shares: 10, subscribed: 100, paidIn: 100 },
      reconciled: true,
    });
    expect(s.reconciled).toBe(true);
  });

  it('coop B sees none of coop A', async () => {
    const s = await service.getStatement(coopB, '2024-01-01', '2024-12-31');
    expect(s.classes.map((c) => c.shareClassId)).toEqual([clsB]);
    expect(new Set(s.rows.map((r) => r.shareholderId))).toEqual(new Set([b1]));
    expect(s.lastSequenceNumber).toBe(2);
    expect(s.reconciled).toBe(true);
  });

  it('paid before ISSUE: holdings-as-of misses the payment, the statement shows a difference', async () => {
    // a3 paid on 2024-11-20 and got shares on 2025-01-15. On 2024-12-31 a3 never
    // held a share, so holdings-as-of (even with former members) leaves a3 out.
    const s2024 = await service.getStatement(coopA, '2024-01-01', '2024-12-31');
    expect(s2024.classes[0].mutations.paidIn).toBe(130);
    expect(s2024.classes[0].closing.paidIn).toBe(100);
    expect(s2024.classes[0].difference).toEqual({ shares: 0, subscribed: 0, paidIn: -30 });
    expect(s2024.reconciled).toBe(false);

    // The next period carries the opposite difference: the opening misses it too.
    const s2025 = await service.getStatement(coopA, '2025-01-01', '2025-12-31');
    expect(s2025.classes[0].opening.paidIn).toBe(100);
    expect(s2025.classes[0].closing.paidIn).toBe(130);
    expect(s2025.classes[0].difference).toEqual({ shares: 0, subscribed: 0, paidIn: 30 });
  });

  it('the flag off gives 404', async () => {
    await prisma.coop.update({ where: { id: coopB }, data: { capitalExportEnabled: false } });
    await expect(service.getStatement(coopB, '2024-01-01', '2024-12-31')).rejects.toMatchObject({
      status: 404,
    });
    await prisma.coop.update({ where: { id: coopB }, data: { capitalExportEnabled: true } });
  });

  it('the flags on but the register not initialised gives 409', async () => {
    const { registerInitialisedAt } = await prisma.coop.findUniqueOrThrow({
      where: { id: coopB },
      select: { registerInitialisedAt: true },
    });
    await prisma.coop.update({ where: { id: coopB }, data: { registerInitialisedAt: null } });
    try {
      await expect(service.getStatement(coopB, '2024-01-01', '2024-12-31')).rejects.toMatchObject({
        status: 409,
      });
    } finally {
      await prisma.coop.update({ where: { id: coopB }, data: { registerInitialisedAt } });
    }
  });
});
