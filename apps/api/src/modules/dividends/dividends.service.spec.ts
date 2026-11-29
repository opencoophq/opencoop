import { Test } from '@nestjs/testing';
import { ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DividendsService } from './dividends.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { HoldingsAsOfService } from '../register/holdings-as-of.service';
import { RegisterSyncService } from '../register/register-sync.service';

// The cap reads the share register; tests that never turn the cap on get empty stubs.
const registerStubs = [
  { provide: HoldingsAsOfService, useValue: {} },
  { provide: RegisterSyncService, useValue: {} },
];

describe('DividendsService.create withholding tax conversion', () => {
  let service: DividendsService;
  const prisma = {
    dividendPeriod: {
      findFirst: jest.fn(),
      create: jest.fn(),
    },
  };

  beforeEach(async () => {
    const mod = await Test.createTestingModule({
      providers: [
        DividendsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: { log: jest.fn() } },
        ...registerStubs,
      ],
    }).compile();
    service = mod.get(DividendsService);
    jest.clearAllMocks();
    prisma.dividendPeriod.findFirst.mockResolvedValue(null);
    prisma.dividendPeriod.create.mockImplementation(async ({ data }) => ({
      id: 'period-1',
      ...data,
    }));
  });

  it.each([
    { label: 'explicit zero', input: 0, expected: 0 },
    { label: 'omitted value', input: undefined, expected: 0.3 },
    { label: 'explicit normal value', input: 15, expected: 0.15 },
  ])('stores the correct decimal for $label', async ({ input, expected }) => {
    await service.create('coop-1', {
      name: '2026 dividend',
      year: 2026,
      dividendRate: 2.5,
      ...(input === undefined ? {} : { withholdingTaxRate: input }),
      exDividendDate: '2026-12-31',
    });

    expect(prisma.dividendPeriod.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ withholdingTaxRate: expected }),
    });
  });
});

describe('DividendsService tenant isolation', () => {
  let service: DividendsService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      dividendPeriod: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
      dividendPayout: { findMany: jest.fn(), deleteMany: jest.fn(), createMany: jest.fn() },
      registration: { findMany: jest.fn() },
    };
    const mod = await Test.createTestingModule({
      providers: [
        DividendsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: { log: jest.fn() } },
        ...registerStubs,
      ],
    }).compile();
    service = mod.get(DividendsService);
  });

  it('findById scopes by coopId and 404s a foreign period', async () => {
    prisma.dividendPeriod.findFirst.mockResolvedValue(null);
    await expect(service.findById('period-B', 'coop-A')).rejects.toThrow(NotFoundException);
    expect(prisma.dividendPeriod.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'period-B', coopId: 'coop-A' }),
      }),
    );
  });

  it('calculate scopes by coopId and 404s a foreign period', async () => {
    prisma.dividendPeriod.findFirst.mockResolvedValue(null);
    await expect(service.calculate('period-B', 'coop-A')).rejects.toThrow(NotFoundException);
    expect(prisma.dividendPeriod.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'period-B', coopId: 'coop-A' }),
      }),
    );
  });

  it('markAsPaid scopes by coopId and 404s a foreign period', async () => {
    prisma.dividendPeriod.findFirst.mockResolvedValue(null);
    await expect(service.markAsPaid('period-B', 'coop-A')).rejects.toThrow(NotFoundException);
    expect(prisma.dividendPeriod.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'period-B', coopId: 'coop-A' }),
      }),
    );
  });

  it('exportToCsv scopes by coopId and 404s a foreign period', async () => {
    prisma.dividendPeriod.findFirst.mockResolvedValue(null);
    await expect(service.exportToCsv('period-B', 'coop-A', true)).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.dividendPeriod.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'period-B', coopId: 'coop-A' }),
      }),
    );
  });
});

describe('DividendsService payout exports', () => {
  let service: DividendsService;
  const prisma = {
    dividendPeriod: { findFirst: jest.fn() },
  };

  beforeEach(async () => {
    const mod = await Test.createTestingModule({
      providers: [
        DividendsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: { log: jest.fn() } },
        ...registerStubs,
      ],
    }).compile();
    service = mod.get(DividendsService);
    jest.clearAllMocks();
    prisma.dividendPeriod.findFirst.mockResolvedValue({
      id: 'period-1',
      name: '2026 payout',
      year: 2026,
      coop: { name: 'Open Coop' },
      payouts: [
        {
          grossAmount: 100,
          withholdingTax: 30,
          netAmount: 70,
          shareholder: {
            id: 'shareholder-1234',
            type: 'COMPANY',
            firstName: null,
            lastName: null,
            companyName: 'Coop; Labs',
            email: 'finance@coop-labs.example',
            user: null,
          },
        },
      ],
    });
  });

  it('returns structured payout rows without parsing CSV delimiters', async () => {
    await expect(service.getExportRows('period-1', 'coop-1')).resolves.toEqual([
      {
        id: 'shareholder-1234',
        type: 'COMPANY',
        firstName: null,
        lastName: null,
        companyName: 'Coop; Labs',
        email: 'finance@coop-labs.example',
        emailSource: 'shareholder',
        grossAmount: 100,
        withholdingTax: 30,
        netAmount: 70,
        reference: 'Dividend 2026 payout - Open Coop',
      },
    ]);
  });

  it('keeps the REST CSV bytes unchanged when a company name contains a semicolon', async () => {
    await expect(service.exportToCsv('period-1', 'coop-1', true)).resolves.toBe(
      [
        'Shareholder ID;Name;Type;Email;Email source;Gross Amount;Withholding Tax;Net Amount;Reference',
        'shareholder-1234;"Coop; Labs";COMPANY;finance@coop-labs.example;shareholder;100.00;30.00;70.00;"Dividend 2026 payout - Open Coop"',
      ].join('\n'),
    );
  });

  it('masks the name and email in the CSV without canViewPII and keeps id, amounts and reference', async () => {
    await expect(service.exportToCsv('period-1', 'coop-1', false)).resolves.toBe(
      [
        'Shareholder ID;Name;Type;Email;Email source;Gross Amount;Withholding Tax;Net Amount;Reference',
        'shareholder-1234;"Aandeelhouder #1234";COMPANY;***;shareholder;100.00;30.00;70.00;"Dividend 2026 payout - Open Coop"',
      ].join('\n'),
    );
  });
});

describe('DividendsService.calculate — period-level tax rounding reconciliation', () => {
  let service: DividendsService;
  let prisma: any;

  // Period at 1% dividend rate, 30% withholding.
  const period = {
    id: 'period-1',
    coopId: 'coop-1',
    status: 'DRAFT',
    name: '2025 dividend',
    year: 2025,
    dividendRate: 0.01,
    withholdingTaxRate: 0.3,
    exDividendDate: new Date('2025-12-31'),
    paymentDate: null,
    coop: { dividendCapEnabled: false, dividendCapRate: 0.06 },
  };

  // 3 shareholders, each with one BUY registration that vests to a gross of 10.01:
  //   pricePerShare 1, vested 1001 shares, shareValue 1001, * 0.01 rate = 10.01 gross.
  // Naive per-payout rounding of 10.01 * 0.3 = 3.003 -> 3.00 each, sum 9.00.
  // Period target round(30.03 * 0.3) = round(9.009) = 9.01 -> apportionment must add 1 cent.
  function makeReg(shareholderId: string) {
    return {
      shareholderId,
      shareClassId: 'sc-1',
      pricePerShare: 1,
      quantity: 1001,
      shareClass: { id: 'sc-1', name: 'A', dividendRateOverride: null },
      payments: [{ amount: 1001, bankDate: new Date('2025-01-01') }],
    };
  }

  beforeEach(async () => {
    prisma = {
      dividendPeriod: {
        findFirst: jest.fn().mockResolvedValue(period),
        findUnique: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
      dividendPayout: {
        findMany: jest.fn(),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 3 }),
      },
      registration: {
        findMany: jest.fn().mockImplementation((args?: { where?: { type?: string } }) => {
          if (args?.where?.type === 'SELL') return [];
          return [makeReg('sh-1'), makeReg('sh-2'), makeReg('sh-3')];
        }),
      },
    };
    const mod = await Test.createTestingModule({
      providers: [
        DividendsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: { log: jest.fn() } },
        ...registerStubs,
      ],
    }).compile();
    service = mod.get(DividendsService);
    // Stub the trailing findById (which re-queries findFirst) so calculate returns cleanly.
    jest.spyOn(service, 'findById').mockResolvedValue({ id: period.id } as any);
  });

  it('apportions withholding tax so payouts reconcile to round(totalGross * rate) and stay whole-cent', async () => {
    await service.calculate('period-1', 'coop-1');

    expect(prisma.dividendPayout.createMany).toHaveBeenCalledTimes(1);
    const created = prisma.dividendPayout.createMany.mock.calls[0][0].data;
    expect(created).toHaveLength(3);

    const totalGross = created.reduce((s: number, p: any) => s + p.grossAmount, 0);
    const sumTax =
      Math.round(created.reduce((s: number, p: any) => s + p.withholdingTax, 0) * 100) / 100;

    // Period-level invariant: per-payout taxes sum exactly to the rounded period target.
    expect(sumTax).toBe(Math.round(totalGross * 0.3 * 100) / 100);
    // Sanity: drift case — naive would give 9.00, correct apportioned total is 9.01.
    expect(sumTax).toBe(9.01);

    created.forEach((p: any) => {
      // tax is whole cents
      expect(Math.round(p.withholdingTax * 100)).toBeCloseTo(p.withholdingTax * 100, 6);
      // gross - tax - net reconciles to 0 cents (net is whole cents too)
      expect(Math.round((p.grossAmount - p.withholdingTax - p.netAmount) * 100)).toBe(0);
    });
  });

  it('does not pay a dividend on shares already sold before the ex-dividend date', async () => {
    prisma.registration.findMany.mockImplementation((args?: { where?: { type?: string } }) => {
      if (args?.where?.type === 'SELL') {
        return [{ sellsRegistrationId: 'buy-1', quantity: 4 }];
      }
      return [
        {
          id: 'buy-1',
          shareholderId: 'sh-1',
          shareClassId: 'sc-1',
          pricePerShare: 100,
          quantity: 10,
          shareClass: { id: 'sc-1', name: 'A', dividendRateOverride: null },
          payments: [{ amount: 1000, bankDate: new Date('2025-01-01') }],
        },
      ];
    });

    await service.calculate('period-1', 'coop-1');

    const sellQuery = prisma.registration.findMany.mock.calls
      .map((call: [{ where?: { type?: string } }]) => call[0])
      .find((args: { where?: { type?: string } }) => args?.where?.type === 'SELL');
    expect(sellQuery.where).toEqual(
      expect.objectContaining({
        type: 'SELL',
        status: 'COMPLETED',
        coopId: 'coop-1',
      }),
    );
    expect(sellQuery.where.OR).toEqual([
      { processedAt: { lt: period.exDividendDate } },
      { processedAt: null, registerDate: { lt: period.exDividendDate } },
    ]);

    const created = prisma.dividendPayout.createMany.mock.calls[0][0].data;
    expect(created).toHaveLength(1);
    // 10 vested shares minus 4 sold = 6. 6 * 100 * 1% = 6.
    expect(created[0].grossAmount).toBe(6);
    expect(created[0].calculationDetails[0].quantity).toBe(6);
  });
});

describe('DividendsService.calculate — dividend cap', () => {
  let service: DividendsService;
  let prisma: any;
  let holdings: { getHoldingsAsOf: jest.Mock };
  let sync: { syncCoop: jest.Mock };
  let audit: { log: jest.Mock };

  const exDividendDate = new Date('2025-12-31T00:00:00.000Z');
  const basePeriod = {
    id: 'period-1',
    coopId: 'coop-1',
    status: 'DRAFT',
    name: '2025 dividend',
    year: 2025,
    dividendRate: 0.1, // 10%: over a 6% cap when fully paid
    withholdingTaxRate: 0.3,
    exDividendDate,
    paymentDate: null,
    capRate: null,
    capRegisterSequenceNumber: null,
  };
  const classA = { id: 'sc-A', name: 'A', dividendRateOverride: null };
  const classB = { id: 'sc-B', name: 'B', dividendRateOverride: 0.02 };

  function reg(over: {
    id?: string;
    shareholderId?: string;
    shareClass?: typeof classA;
    quantity?: number;
    pricePerShare?: number;
    paid?: number;
    bankDate?: Date;
  }) {
    const shareClass = over.shareClass ?? classA;
    const quantity = over.quantity ?? 10;
    const pricePerShare = over.pricePerShare ?? 100;
    return {
      id: over.id ?? 'buy-1',
      shareholderId: over.shareholderId ?? 'sh-1',
      shareClassId: shareClass.id,
      pricePerShare,
      quantity,
      shareClass,
      payments: [
        {
          amount: over.paid ?? quantity * pricePerShare,
          bankDate: over.bankDate ?? new Date('2025-01-01'),
        },
      ],
    };
  }

  function member(shareholderId: string, classes: Record<string, number>) {
    return {
      shareholderId,
      isMember: true,
      classes: Object.entries(classes).map(([shareClassId, paidInAmount]) => ({
        shareClassId,
        paidInAmount,
      })),
    };
  }

  function setup(opts: {
    capEnabled: boolean;
    capRate?: number;
    regs: ReturnType<typeof reg>[];
    members?: ReturnType<typeof member>[];
    registerInitialised?: boolean;
    syncSequence?: number;
    holdingsSequence?: number;
  }) {
    prisma.dividendPeriod.findFirst.mockResolvedValue({
      ...basePeriod,
      coop: { dividendCapEnabled: opts.capEnabled, dividendCapRate: opts.capRate ?? 0.06 },
    });
    prisma.registration.findMany.mockImplementation((args?: { where?: { type?: string } }) =>
      args?.where?.type === 'SELL' ? [] : opts.regs,
    );
    // The marker decides, not the entries: an uninitialised coop can still have entries
    // (live writes before the backfill never happen, but a half-run backfill leaves some).
    prisma.coop.findUnique.mockResolvedValue({
      registerInitialisedAt:
        opts.registerInitialised === false ? null : new Date('2026-01-01T00:00:00Z'),
    });
    prisma.registerEntry.findFirst.mockResolvedValue({ id: 'entry-1' });
    sync.syncCoop.mockResolvedValue({ lastSequenceNumber: opts.syncSequence ?? 42 });
    holdings.getHoldingsAsOf.mockResolvedValue({
      coopId: 'coop-1',
      lastSequenceNumber: opts.holdingsSequence ?? opts.syncSequence ?? 42,
      members: opts.members ?? [],
    });
  }

  const created = () => prisma.dividendPayout.createMany.mock.calls[0][0].data;
  const periodUpdate = () => prisma.dividendPeriod.update.mock.calls[0][0];

  beforeEach(async () => {
    prisma = {
      dividendPeriod: { findFirst: jest.fn(), update: jest.fn().mockResolvedValue({}) },
      dividendPayout: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      registration: { findMany: jest.fn() },
      registerEntry: { findFirst: jest.fn() },
      coop: { findUnique: jest.fn() },
    };
    holdings = { getHoldingsAsOf: jest.fn() };
    sync = { syncCoop: jest.fn() };
    audit = { log: jest.fn() };
    const mod = await Test.createTestingModule({
      providers: [
        DividendsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: audit },
        { provide: HoldingsAsOfService, useValue: holdings },
        { provide: RegisterSyncService, useValue: sync },
      ],
    }).compile();
    service = mod.get(DividendsService);
    jest.spyOn(service, 'findById').mockResolvedValue({ id: 'period-1' } as any);
  });

  it('cap off: pays the uncapped dividend, writes no cap fields and never reads the register', async () => {
    setup({ capEnabled: false, regs: [reg({})] });

    await service.calculate('period-1', 'coop-1');

    expect(created()).toEqual([
      {
        dividendPeriodId: 'period-1',
        shareholderId: 'sh-1',
        grossAmount: 100,
        withholdingTax: 30,
        netAmount: 70,
        calculationDetails: [
          expect.objectContaining({ shareClassId: 'sc-A', totalValue: 1000, dividendAmount: 100 }),
        ],
      },
    ]);
    expect(periodUpdate()).toEqual({
      where: { id: 'period-1' },
      data: { status: 'CALCULATED', capRate: null, capRegisterSequenceNumber: null },
    });
    expect(prisma.coop.findUnique).not.toHaveBeenCalled();
    expect(sync.syncCoop).not.toHaveBeenCalled();
    expect(holdings.getHoldingsAsOf).not.toHaveBeenCalled();
  });

  it('cap on, under the cap: pays the full dividend and records the cap figures', async () => {
    // 10 x 100 at 5% = 50; cap 6% of 1000 paid in = 60.
    setup({ capEnabled: true, regs: [reg({})], members: [member('sh-1', { 'sc-A': 1000 })] });
    prisma.dividendPeriod.findFirst.mockResolvedValue({
      ...basePeriod,
      dividendRate: 0.05,
      coop: { dividendCapEnabled: true, dividendCapRate: 0.06 },
    });

    await service.calculate('period-1', 'coop-1');

    const [payout] = created();
    expect(payout).toEqual(
      expect.objectContaining({
        grossAmount: 50,
        withholdingTax: 15,
        netAmount: 35,
        uncappedGrossAmount: 50,
        paidInCapital: 1000,
        capAmount: 60,
      }),
    );
    expect(payout.capDetails).toEqual([
      {
        shareClassId: 'sc-A',
        shareClassName: 'A',
        uncappedGross: 50,
        paidIn: 1000,
        baseValue: 1000,
        cap: 60,
        capped: 50,
        baseMismatch: false,
      },
    ]);
  });

  it('cap on, over the cap: cuts the gross to the cap and takes withholding tax on the capped gross', async () => {
    setup({ capEnabled: true, regs: [reg({})], members: [member('sh-1', { 'sc-A': 1000 })] });

    await service.calculate('period-1', 'coop-1');

    const [payout] = created();
    expect(payout.grossAmount).toBe(60);
    expect(payout.uncappedGrossAmount).toBe(100);
    expect(payout.capAmount).toBe(60);
    // RV 30% of the capped 60, not of the uncapped 100.
    expect(payout.withholdingTax).toBe(18);
    expect(payout.netAmount).toBe(42);
    expect(periodUpdate()).toEqual({
      where: { id: 'period-1' },
      data: { status: 'CALCULATED', capRate: 0.06, capRegisterSequenceNumber: 42 },
    });
  });

  it('partially paid: the cap uses the paid-in capital, not the subscribed capital', async () => {
    // 10 shares subscribed (1000), 450 paid: 4 shares vest (base 400) -> 40 at 10%.
    // Cap: 6% of 450 = 27.
    setup({
      capEnabled: true,
      regs: [reg({ paid: 450 })],
      members: [member('sh-1', { 'sc-A': 450 })],
    });

    await service.calculate('period-1', 'coop-1');

    const [payout] = created();
    expect(payout.uncappedGrossAmount).toBe(40);
    expect(payout.paidInCapital).toBe(450);
    expect(payout.capAmount).toBe(27);
    expect(payout.grossAmount).toBe(27);
    expect(payout.capDetails[0].baseMismatch).toBe(false);
  });

  it('member who joined mid-year: full dividend, cap from paid-in on the record day before the ex-date', async () => {
    setup({
      capEnabled: true,
      regs: [reg({ bankDate: new Date('2025-11-15') })],
      members: [member('sh-1', { 'sc-A': 1000 })],
    });

    await service.calculate('period-1', 'coop-1');

    // Not pro rata temporis: 10% on all held shares, then capped at 6%.
    expect(created()[0].uncappedGrossAmount).toBe(100);
    expect(created()[0].grossAmount).toBe(60);
    // Paid-in is read on 30 December: a payment on the 31 December ex-date does not count.
    expect(holdings.getHoldingsAsOf).toHaveBeenCalledWith(
      'coop-1',
      new Date('2025-12-30T00:00:00.000Z'),
      { maxSequenceNumber: 42, shareholderIds: ['sh-1'] },
    );
  });

  it('caps per class: a class under the cap does not absorb the excess of another', async () => {
    setup({
      capEnabled: true,
      regs: [reg({ id: 'buy-A' }), reg({ id: 'buy-B', shareClass: classB as any })],
      members: [member('sh-1', { 'sc-A': 1000, 'sc-B': 1000 })],
    });

    await service.calculate('period-1', 'coop-1');

    const [payout] = created();
    // A: 100 capped to 60. B: 2% = 20, under its 60 cap.
    expect(payout.capDetails.map((c: any) => [c.shareClassId, c.capped])).toEqual([
      ['sc-A', 60],
      ['sc-B', 20],
    ]);
    expect(payout.grossAmount).toBe(80);
    expect(payout.uncappedGrossAmount).toBe(120);
    expect(payout.paidInCapital).toBe(2000);
    expect(payout.capAmount).toBe(120);
  });

  it('caps to zero and flags a mismatch when the register shows nothing paid in', async () => {
    setup({ capEnabled: true, regs: [reg({})], members: [] });

    await service.calculate('period-1', 'coop-1');

    const [payout] = created();
    expect(payout.grossAmount).toBe(0);
    expect(payout.paidInCapital).toBe(0);
    expect(payout.capDetails[0].baseMismatch).toBe(true);
  });

  it('logs the cap rate in the audit trail', async () => {
    setup({ capEnabled: true, regs: [reg({})], members: [member('sh-1', { 'sc-A': 1000 })] });

    await service.calculate('period-1', 'coop-1');

    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        changes: expect.arrayContaining([{ field: 'capRate', oldValue: null, newValue: 0.06 }]),
      }),
    );
  });

  it('cap off: logs exactly status and payout count, as before the cap existed', async () => {
    setup({ capEnabled: false, regs: [reg({})] });

    await service.calculate('period-1', 'coop-1');

    expect(audit.log.mock.calls[0][0].changes).toEqual([
      { field: 'status', oldValue: 'DRAFT', newValue: 'CALCULATED' },
      { field: 'payoutCount', oldValue: null, newValue: 1 },
    ]);
  });

  it('cap turned off after a capped calculation: logs the cap rate going to null', async () => {
    setup({ capEnabled: false, regs: [reg({})] });
    prisma.dividendPeriod.findFirst.mockResolvedValue({
      ...basePeriod,
      status: 'CALCULATED',
      capRate: '0.0600',
      coop: { dividendCapEnabled: false, dividendCapRate: 0.06 },
    });

    await service.calculate('period-1', 'coop-1');

    expect(audit.log.mock.calls[0][0].changes).toContainEqual({
      field: 'capRate',
      oldValue: 0.06,
      newValue: null,
    });
  });

  it('409 without Coop.registerInitialisedAt, even with register entries, and keeps the old payouts', async () => {
    setup({ capEnabled: true, regs: [reg({})], registerInitialised: false });

    await expect(service.calculate('period-1', 'coop-1')).rejects.toThrow(
      new ConflictException('Register not initialised for this coop; run the backfill first'),
    );
    expect(prisma.coop.findUnique).toHaveBeenCalledWith({
      where: { id: 'coop-1' },
      select: { registerInitialisedAt: true },
    });
    expect(prisma.registerEntry.findFirst).not.toHaveBeenCalled();
    expect(sync.syncCoop).not.toHaveBeenCalled();
    expect(prisma.dividendPayout.deleteMany).not.toHaveBeenCalled();
    expect(prisma.dividendPayout.createMany).not.toHaveBeenCalled();
  });

  it('503 when the catch-up sync fails, and keeps the old payouts', async () => {
    setup({ capEnabled: true, regs: [reg({})] });
    sync.syncCoop.mockRejectedValue(new Error('boom'));

    await expect(service.calculate('period-1', 'coop-1')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(sync.syncCoop).toHaveBeenCalledWith('coop-1', 'BACKFILL');
    expect(prisma.dividendPayout.deleteMany).not.toHaveBeenCalled();
    expect(prisma.dividendPeriod.update).not.toHaveBeenCalled();
  });

  it('503 when the register read stops short of the synced sequence number, and keeps the old payouts', async () => {
    setup({ capEnabled: true, regs: [reg({})], syncSequence: 42, holdingsSequence: 41 });

    await expect(service.calculate('period-1', 'coop-1')).rejects.toThrow(
      ServiceUnavailableException,
    );
    expect(prisma.dividendPayout.deleteMany).not.toHaveBeenCalled();
    expect(prisma.dividendPeriod.update).not.toHaveBeenCalled();
  });
});

describe('DividendsService.findById — dividend cap fields', () => {
  let service: DividendsService;
  const prisma = { dividendPeriod: { findFirst: jest.fn() } };

  const payout = (over: Record<string, unknown>) => ({
    id: 'payout-1',
    shareholder: { id: 'sh-1' },
    calculationDetails: [{ quantity: 10 }],
    grossAmount: 60,
    withholdingTax: 18,
    netAmount: 42,
    uncappedGrossAmount: null,
    paidInCapital: null,
    capAmount: null,
    capDetails: null,
    ...over,
  });

  beforeEach(async () => {
    const mod = await Test.createTestingModule({
      providers: [
        DividendsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: { log: jest.fn() } },
        ...registerStubs,
      ],
    }).compile();
    service = mod.get(DividendsService);
    jest.clearAllMocks();
  });

  const period = (over: Record<string, unknown>) => ({
    id: 'period-1',
    name: '2025',
    year: 2025,
    exDividendDate: new Date('2025-12-31'),
    paymentDate: null,
    dividendRate: '0.1',
    status: 'CALCULATED',
    capRate: null,
    capRegisterSequenceNumber: null,
    ...over,
  });

  it('returns null cap fields for a period calculated without the cap', async () => {
    prisma.dividendPeriod.findFirst.mockResolvedValue(period({ payouts: [payout({})] }));

    const r = await service.findById('period-1', 'coop-1');

    expect(r).toEqual(
      expect.objectContaining({
        capRate: null,
        capRegisterSequenceNumber: null,
        totalUncappedGross: null,
        capBaseMismatchCount: 0,
        totalGross: 60,
      }),
    );
    expect(r.payouts[0]).toEqual(
      expect.objectContaining({
        grossAmount: 60,
        paidInCapital: null,
        uncappedGrossAmount: null,
        capAmount: null,
      }),
    );
  });

  it('returns the cap rate as a fraction, cap totals and the mismatch count as numbers', async () => {
    prisma.dividendPeriod.findFirst.mockResolvedValue(
      period({
        capRate: '0.0600',
        capRegisterSequenceNumber: 42,
        payouts: [
          payout({
            uncappedGrossAmount: '100.00',
            paidInCapital: '1000.00',
            capAmount: '60.00',
            capDetails: [{ baseMismatch: false }],
          }),
          payout({
            id: 'payout-2',
            grossAmount: 0,
            withholdingTax: 0,
            netAmount: 0,
            uncappedGrossAmount: '25.50',
            paidInCapital: '0.00',
            capAmount: '0.00',
            capDetails: [{ baseMismatch: true }, { baseMismatch: true }],
          }),
        ],
      }),
    );

    const r = await service.findById('period-1', 'coop-1');

    expect(r.capRate).toBe(0.06);
    expect(r.capRegisterSequenceNumber).toBe(42);
    expect(r.totalUncappedGross).toBe(125.5);
    expect(r.totalGross).toBe(60);
    // Counted per payout (member), not per class.
    expect(r.capBaseMismatchCount).toBe(1);
    expect(r.payouts[0]).toEqual(
      expect.objectContaining({ paidInCapital: 1000, uncappedGrossAmount: 100, capAmount: 60 }),
    );
  });
});
