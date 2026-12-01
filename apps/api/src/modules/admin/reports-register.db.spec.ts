// The CSV path renders no PDF; the mocks keep the ESM-only renderer out of jest.
jest.mock('@react-pdf/renderer', () => ({ renderToBuffer: jest.fn() }));
jest.mock('@opencoop/pdf-templates', () => ({}));

import { PrismaClient } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';
import {
  cleanupTestCoops,
  createTestCoop,
  createTestPrisma,
  createTestShareClass,
  createTestShareholder,
  describeDb,
} from '../../test-utils/test-db';
import { HoldingsAsOfService } from '../register/holdings-as-of.service';
import { insertChainedEntries } from '../register/register-test-utils';
import { CapitalExportService } from './capital-export/capital-export.service';
import { ReportsService } from './reports.service';

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

// Two coops with the formal register on. A is initialised (backfill ran), B is not.
// The dated shareholder register reads each coop's own marker and own rows.
describeDb('ReportsService dated shareholder register and the register marker (database)', () => {
  let prisma: PrismaClient;
  let service: ReportsService;
  let coopA: string;
  let coopB: string;
  let a1: string;
  let b1: string;

  beforeAll(async () => {
    prisma = createTestPrisma();
    await cleanupTestCoops(prisma);
    const holdings = new HoldingsAsOfService(prisma as unknown as PrismaService);
    service = new ReportsService(
      prisma as unknown as PrismaService,
      holdings,
      new CapitalExportService(prisma as unknown as PrismaService, holdings),
    );

    coopA = (await createTestCoop(prisma)).id;
    coopB = (await createTestCoop(prisma)).id;
    await prisma.coop.update({
      where: { id: coopA },
      data: { formalRegisterEnabled: true, registerInitialisedAt: d('2024-01-01') },
    });
    await prisma.coop.update({
      where: { id: coopB },
      data: { formalRegisterEnabled: true, registerInitialisedAt: null },
    });

    const clsA = (await createTestShareClass(prisma, coopA)).id;
    const clsB = (await createTestShareClass(prisma, coopB)).id;
    a1 = (await createTestShareholder(prisma, coopA)).id;
    b1 = (await createTestShareholder(prisma, coopB)).id;
    await prisma.shareholder.update({ where: { id: a1 }, data: { memberNumber: 1 } });
    await prisma.shareholder.update({ where: { id: b1 }, data: { memberNumber: 1 } });

    for (const [coopId, shareholderId, shareClassId] of [
      [coopA, a1, clsA],
      [coopB, b1, clsB],
    ]) {
      // B gets entries too (a partial register): they must not be shown while B is not initialised.
      await insertChainedEntries(prisma, coopId, [
        {
          entryType: 'ISSUE',
          effectiveDate: d('2024-01-01'),
          recordedAt: d('2024-01-01'),
          shareholderId,
          shareClassId,
          quantity: 10,
          amount: 100,
          lotId: `lot-${shareholderId}`,
        },
        {
          entryType: 'PAYMENT',
          effectiveDate: d('2024-01-10'),
          recordedAt: d('2024-01-10'),
          shareholderId,
          shareClassId,
          amount: 100,
          lotId: `lot-${shareholderId}`,
        },
      ]);
    }
  });

  afterAll(async () => {
    await cleanupTestCoops(prisma);
    await prisma.$disconnect();
  });

  it('coop A (initialised): register figures, not marked, only A rows', async () => {
    const out = await service.getShareholderRegister(coopA, '2024-12-31', true);
    expect(out.registerNotInitialised).toBeUndefined();
    expect(out.shareholders.map((s) => s.id)).toEqual([a1]);
    expect(out.shareholders[0]).toMatchObject({ shareCount: 10, totalValue: 100 });
  });

  it('coop B (not initialised): marked, legacy figures, only B rows', async () => {
    const out = await service.getShareholderRegister(coopB, '2024-12-31', true);
    expect(out.registerNotInitialised).toBe(true);
    expect(out.shareholders.map((s) => s.id)).toEqual([b1]);
    // Legacy figures come from registrations; B has none, so not the register's 10 shares.
    expect(out.shareholders[0]).toMatchObject({ shareCount: 0, totalValue: 0 });
  });

  it('without canViewPII: both coops masked; B still marked', async () => {
    const a = await service.getShareholderRegister(coopA, '2024-12-31', false);
    const b = await service.getShareholderRegister(coopB, '2024-12-31', false);
    expect(a.shareholders[0]).toMatchObject({ name: 'Aandeelhouder #1', email: null });
    expect(b.shareholders[0]).toMatchObject({ name: 'Aandeelhouder #1', email: null });
    expect(a.registerNotInitialised).toBeUndefined();
    expect(b.registerNotInitialised).toBe(true);
  });

  it('CSV: 409 for B, a file for A', async () => {
    await expect(
      service.exportReport(coopB, 'shareholder-register', { date: '2024-12-31' }, true),
    ).rejects.toMatchObject({ status: 409 });
    const { csv } = await service.exportReport(
      coopA,
      'shareholder-register',
      { date: '2024-12-31' },
      true,
    );
    expect(csv.split('\n')).toHaveLength(2);
  });
});
