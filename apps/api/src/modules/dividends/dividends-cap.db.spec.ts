import { ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';
import {
  createTestCoop,
  createTestPrisma,
  createTestShareClass,
  createTestShareholder,
  describeDb,
} from '../../test-utils/test-db';
import { AuditService } from '../audit/audit.service';
import { HoldingsAsOfService } from '../register/holdings-as-of.service';
import { RegisterSyncService } from '../register/register-sync.service';
import { DividendsService } from './dividends.service';

const at = (iso: string) => new Date(iso);

/**
 * Dividend cap against a real register: two coops, both backfilled, cap on for A only.
 * Period: 10% dividend, 30% withholding tax, ex-date 31 December 2025 (record day 30
 * December). Cap 6% of paid-in capital.
 */
describeDb('DividendsService dividend cap (database)', () => {
  let prisma: PrismaClient;
  let dividends: DividendsService;
  let sync: RegisterSyncService;
  const coopIds: string[] = [];

  let coopA: string;
  let coopB: string;
  let periodA: string;
  let periodB: string;
  const a: Record<'full' | 'midYear' | 'partial' | 'exDatePayment', string> = {
    full: '',
    midYear: '',
    partial: '',
    exDatePayment: '',
  };
  let b1: string;

  async function buy(
    coopId: string,
    classId: string,
    shareholderId: string,
    registerDate: string,
    payments: Array<[amount: number, bankDate: string]>,
  ) {
    const reg = await prisma.registration.create({
      data: {
        coopId,
        shareholderId,
        shareClassId: classId,
        type: 'BUY',
        status: 'COMPLETED',
        quantity: 10,
        pricePerShare: 100,
        totalAmount: 1000,
        registerDate: at(registerDate),
      },
    });
    for (const [amount, bankDate] of payments) {
      await prisma.payment.create({
        data: { coopId, registrationId: reg.id, amount, bankDate: at(bankDate) },
      });
    }
  }

  async function period(coopId: string) {
    const p = await prisma.dividendPeriod.create({
      data: {
        coopId,
        year: 2025,
        dividendRate: 0.1,
        withholdingTaxRate: 0.3,
        exDividendDate: at('2025-12-31T00:00:00.000Z'),
      },
    });
    return p.id;
  }

  beforeAll(async () => {
    prisma = createTestPrisma();
    const db = prisma as unknown as PrismaService;
    const holdings = new HoldingsAsOfService(db);
    sync = new RegisterSyncService(db, holdings);
    dividends = new DividendsService(db, new AuditService(db), holdings, sync);

    coopA = (await createTestCoop(prisma)).id;
    coopB = (await createTestCoop(prisma)).id;
    coopIds.push(coopA, coopB);
    const classA = (await createTestShareClass(prisma, coopA)).id;
    const classB = (await createTestShareClass(prisma, coopB)).id;

    for (const key of Object.keys(a) as (keyof typeof a)[]) {
      a[key] = (await createTestShareholder(prisma, coopA)).id;
    }
    b1 = (await createTestShareholder(prisma, coopB)).id;

    // Fully paid early in the year.
    await buy(coopA, classA, a.full, '2025-03-01T10:00:00Z', [[1000, '2025-03-01T10:00:00Z']]);
    // Joined in November: full dividend under the record-date rule.
    await buy(coopA, classA, a.midYear, '2025-11-10T10:00:00Z', [[1000, '2025-11-15T10:00:00Z']]);
    // 450 of 1000 paid: 4 shares vest (base 400); the register holds 450 paid in.
    await buy(coopA, classA, a.partial, '2025-05-01T10:00:00Z', [[450, '2025-05-01T10:00:00Z']]);
    // 600 before the ex-date, 400 on the ex-date: only the 600 counts, for both.
    await buy(coopA, classA, a.exDatePayment, '2025-04-01T10:00:00Z', [
      [600, '2025-04-01T10:00:00Z'],
      [400, '2025-12-31T10:00:00Z'],
    ]);
    // Coop B: a large holding that must never reach coop A's figures.
    await buy(coopB, classB, b1, '2025-02-01T10:00:00Z', [[1000, '2025-02-01T10:00:00Z']]);

    await sync.syncCoop(coopA, 'BACKFILL');
    await sync.syncCoop(coopB, 'BACKFILL');
    // As the backfill CLI does after a clean run: the cap needs an initialised register.
    await prisma.coop.update({
      where: { id: coopA },
      data: { dividendCapEnabled: true, registerInitialisedAt: new Date() },
    });

    periodA = await period(coopA);
    periodB = await period(coopB);
  }, 60_000);

  afterAll(async () => {
    const inCoops = { coopId: { in: coopIds } };
    await prisma.dividendPeriod.deleteMany({ where: inCoops });
    await prisma.payment.deleteMany({ where: inCoops });
    await prisma.registration.deleteMany({ where: inCoops });
    await prisma.coop.deleteMany({ where: { id: { in: coopIds } } });
    await prisma.$disconnect();
  });

  it('caps coop A per member on the paid-in capital of the record day', async () => {
    await dividends.calculate(periodA, coopA);

    const payouts = await prisma.dividendPayout.findMany({ where: { dividendPeriodId: periodA } });
    const by = new Map(payouts.map((p) => [p.shareholderId, p]));
    expect([...by.keys()].sort()).toEqual(Object.values(a).sort());

    const figures = (id: string) => {
      const p = by.get(id)!;
      return {
        uncapped: Number(p.uncappedGrossAmount),
        paidIn: Number(p.paidInCapital),
        cap: Number(p.capAmount),
        gross: Number(p.grossAmount),
        tax: Number(p.withholdingTax),
        net: Number(p.netAmount),
      };
    };
    expect(figures(a.full)).toEqual({
      uncapped: 100,
      paidIn: 1000,
      cap: 60,
      gross: 60,
      tax: 18,
      net: 42,
    });
    expect(figures(a.midYear)).toEqual(figures(a.full));
    expect(figures(a.partial)).toEqual({
      uncapped: 40,
      paidIn: 450,
      cap: 27,
      gross: 27,
      tax: 8.1,
      net: 18.9,
    });
    // The 400 paid on the ex-date is not in the paid-in capital (it would give a cap of 60).
    expect(figures(a.exDatePayment)).toEqual({
      uncapped: 60,
      paidIn: 600,
      cap: 36,
      gross: 36,
      tax: 10.8,
      net: 25.2,
    });
    expect(by.get(a.partial)!.capDetails).toEqual([
      expect.objectContaining({ paidIn: 450, baseValue: 400, cap: 27, baseMismatch: false }),
    ]);

    const stored = await prisma.dividendPeriod.findUniqueOrThrow({ where: { id: periodA } });
    const last = await prisma.registerEntry.findFirst({
      where: { coopId: coopA },
      orderBy: { sequenceNumber: 'desc' },
    });
    expect(Number(stored.capRate)).toBe(0.06);
    expect(stored.capRegisterSequenceNumber).toBe(last!.sequenceNumber);
  });

  it('findById returns the cap totals of coop A', async () => {
    const view = await dividends.findById(periodA, coopA);

    expect(view.capRate).toBe(0.06);
    expect(view.totalUncappedGross).toBe(300);
    expect(view.totalGross).toBe(183);
    expect(view.capBaseMismatchCount).toBe(0);
    expect(view.payouts).toHaveLength(4);
  });

  it('leaves coop B, with the cap off, uncapped', async () => {
    await dividends.calculate(periodB, coopB);

    const [payout] = await prisma.dividendPayout.findMany({
      where: { dividendPeriodId: periodB },
    });
    expect(payout.shareholderId).toBe(b1);
    expect(Number(payout.grossAmount)).toBe(100);
    expect(payout.uncappedGrossAmount).toBeNull();
    expect(payout.capDetails).toBeNull();
    const stored = await prisma.dividendPeriod.findUniqueOrThrow({ where: { id: periodB } });
    expect(stored.capRate).toBeNull();
    expect(stored.capRegisterSequenceNumber).toBeNull();
  });

  it("404s coop B's period under coop A's id, and leaves its payouts alone", async () => {
    await expect(dividends.calculate(periodB, coopA)).rejects.toThrow(NotFoundException);
    await expect(dividends.findById(periodB, coopA)).rejects.toThrow(NotFoundException);
    expect(await prisma.dividendPayout.count({ where: { dividendPeriodId: periodB } })).toBe(1);
  });

  it('409s with the cap on while the register has entries but no initialisation marker', async () => {
    // Coop B has register entries from the sync above, but no Coop.registerInitialisedAt.
    await prisma.coop.update({ where: { id: coopB }, data: { dividendCapEnabled: true } });
    try {
      expect(await prisma.registerEntry.count({ where: { coopId: coopB } })).toBeGreaterThan(0);
      await expect(dividends.calculate(periodB, coopB)).rejects.toThrow(ConflictException);
      // The earlier, uncapped payout is still there.
      const payouts = await prisma.dividendPayout.findMany({
        where: { dividendPeriodId: periodB },
      });
      expect(payouts.map((p) => Number(p.grossAmount))).toEqual([100]);
    } finally {
      await prisma.coop.update({ where: { id: coopB }, data: { dividendCapEnabled: false } });
    }
  });

  it('turning the cap off and recalculating clears the cap snapshot', async () => {
    await prisma.coop.update({ where: { id: coopA }, data: { dividendCapEnabled: false } });
    try {
      await dividends.calculate(periodA, coopA);
      const stored = await prisma.dividendPeriod.findUniqueOrThrow({ where: { id: periodA } });
      expect(stored.capRate).toBeNull();
      expect(stored.capRegisterSequenceNumber).toBeNull();
      const payouts = await prisma.dividendPayout.findMany({
        where: { dividendPeriodId: periodA },
      });
      expect(payouts.every((p) => p.uncappedGrossAmount === null)).toBe(true);
      expect(payouts.map((p) => Number(p.grossAmount)).sort((x, y) => x - y)).toEqual([
        40, 60, 100, 100,
      ]);
    } finally {
      await prisma.coop.update({ where: { id: coopA }, data: { dividendCapEnabled: true } });
    }
  });
});
