import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { DividendsService } from './dividends.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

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
