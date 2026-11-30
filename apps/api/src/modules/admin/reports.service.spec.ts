jest.mock('@react-pdf/renderer', () => ({ renderToBuffer: jest.fn() }));
// The notice text is the template package's constant; the template spec checks that the
// built package exports exactly these strings.
const NOTICE = {
  nl: 'Aandelenregister niet geïnitialiseerd: deze cijfers komen uit de betalingen, niet uit het aandelenregister.',
  fr: 'Registre des parts non initialisé : ces chiffres proviennent des paiements, pas du registre des parts.',
  de: 'Anteilsregister nicht initialisiert: Diese Zahlen stammen aus den Zahlungen, nicht aus dem Anteilsregister.',
  en: 'Share register not initialised: these figures come from the payments, not from the share register.',
};
jest.mock('@opencoop/pdf-templates', () => ({
  CapitalStatementReport: 'CapitalStatementReport',
  ShareholderRegisterReport: () => null,
  REGISTER_NOT_INITIALISED_TEXT: NOTICE,
}));

import { ConflictException } from '@nestjs/common';
import { renderToBuffer } from '@react-pdf/renderer';
import { ReportsService } from './reports.service';

describe('ReportsService.exportReport capital-statement', () => {
  afterEach(() => jest.useRealTimers());

  function build() {
    const service = new ReportsService({} as any, {} as any, {} as any);
    const spy = jest
      .spyOn(service, 'getCapitalStatement')
      .mockResolvedValue({ movements: [] } as any);
    return { service, spy };
  }

  it('defaults a missing range to this year so no Invalid Date reaches SQL', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-09T10:00:00Z'));
    const { service, spy } = build();

    await service.exportReport('coop-1', 'capital-statement', {}, true);

    expect(spy).toHaveBeenCalledWith('coop-1', '2026-01-01', '2026-11-09', true);
  });

  it('passes canViewPII on to the statement', async () => {
    const { service, spy } = build();

    await service.exportReport('coop-1', 'capital-statement', {}, false);

    expect(spy).toHaveBeenCalledWith('coop-1', expect.any(String), expect.any(String), false);
  });

  it('keeps an explicit range', async () => {
    const { service, spy } = build();

    await service.exportReport(
      'coop-1',
      'capital-statement',
      { from: '2025-02-01', to: '2025-03-01' },
      true,
    );

    expect(spy).toHaveBeenCalledWith('coop-1', '2025-02-01', '2025-03-01', true);
  });
});

describe('ReportsService member names and canViewPII', () => {
  const ada = {
    id: 'shareholder-ada-1234',
    memberNumber: 7,
    type: 'INDIVIDUAL',
    firstName: 'Ada',
    lastName: 'Lovelace',
    companyName: null,
  };
  const acme = {
    id: 'shareholder-acme-9876',
    memberNumber: null,
    type: 'COMPANY',
    firstName: null,
    lastName: null,
    companyName: 'Acme NV',
  };

  function build() {
    const prisma = {
      coop: { findUnique: jest.fn().mockResolvedValue({ name: 'Test coop' }) },
      registration: {
        findMany: jest.fn().mockResolvedValue([
          {
            createdAt: new Date('2026-03-01T10:00:00Z'),
            type: 'BUY',
            quantity: 2,
            shareholder: ada,
            shareClass: { name: 'A' },
            payments: [{ amount: 50 }],
          },
          {
            createdAt: new Date('2026-04-01T10:00:00Z'),
            type: 'BUY',
            quantity: 1,
            shareholder: acme,
            shareClass: { name: 'A' },
            payments: [{ amount: 25 }],
          },
        ]),
      },
      dividendPeriod: {
        findFirst: jest.fn().mockResolvedValue({
          name: 'Dividend 2026',
          year: 2026,
          dividendRate: { toNumber: () => 0.02 },
          withholdingTaxRate: { toNumber: () => 0.3 },
          status: 'CALCULATED',
          payouts: [
            {
              shareholder: ada,
              calculationDetails: [{ quantity: 2 }],
              grossAmount: { toNumber: () => 10 },
              withholdingTax: { toNumber: () => 3 },
              netAmount: { toNumber: () => 7 },
            },
            {
              shareholder: acme,
              calculationDetails: [{ quantity: 1 }],
              grossAmount: { toNumber: () => 5 },
              withholdingTax: { toNumber: () => 1.5 },
              netAmount: { toNumber: () => 3.5 },
            },
          ],
        }),
      },
    };
    const capitalExportOff = { getState: jest.fn(async () => 'off') };
    const service = new ReportsService(prisma as any, {} as any, capitalExportOff as any);
    // Opening balance and timeline are raw SQL; they hold no names.
    jest.spyOn(service as any, 'computeCapitalAtDate').mockResolvedValue(0);
    jest.spyOn(service as any, 'computeCapitalTimelineByProject').mockResolvedValue([]);
    return { service, prisma };
  }

  describe('capital statement', () => {
    it('returns member names to an admin with canViewPII', async () => {
      const { service } = build();
      const data = await service.getCapitalStatement('coop-1', '2026-01-01', '2026-12-31', true);
      expect(data.movements.map((m) => m.shareholderName)).toEqual(['Ada Lovelace', 'Acme NV']);
    });

    it('replaces names with the member label without canViewPII and keeps the figures', async () => {
      const { service } = build();
      const data = await service.getCapitalStatement('coop-1', '2026-01-01', '2026-12-31', false);
      expect(data.movements.map((m) => m.shareholderName)).toEqual([
        'Aandeelhouder #7',
        'Aandeelhouder #9876',
      ]);
      expect(data.movements.map((m) => m.amount)).toEqual([50, 25]);
      expect(data.closingBalance).toBe(75);
    });

    it('reads only movements of the requested coop', async () => {
      const { service, prisma } = build();
      await service.getCapitalStatement('coop-1', '2026-01-01', '2026-12-31', false);
      expect(prisma.registration.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ coopId: 'coop-1' }) }),
      );
    });

    it('masks the CSV export without canViewPII', async () => {
      const { service } = build();
      const { csv } = await service.exportReport(
        'coop-1',
        'capital-statement',
        { from: '2026-01-01', to: '2026-12-31' },
        false,
      );
      expect(csv).toContain('Aandeelhouder #7');
      expect(csv).not.toContain('Ada');
      expect(csv).not.toContain('Lovelace');
      expect(csv).not.toContain('Acme');
    });

    it('keeps names in the CSV export with canViewPII', async () => {
      const { service } = build();
      const { csv } = await service.exportReport(
        'coop-1',
        'capital-statement',
        { from: '2026-01-01', to: '2026-12-31' },
        true,
      );
      expect(csv).toContain('Ada Lovelace');
      expect(csv).toContain('Acme NV');
    });

    it.each([
      [false, ['Aandeelhouder #7', 'Aandeelhouder #9876']],
      [true, ['Ada Lovelace', 'Acme NV']],
    ])('hands the PDF the right names (canViewPII=%s)', async (canViewPII, names) => {
      const { service } = build();
      (renderToBuffer as jest.Mock).mockClear().mockResolvedValue(Buffer.from('pdf'));
      await service.generatePdf(
        'coop-1',
        'capital-statement',
        { from: '2026-01-01', to: '2026-12-31' },
        canViewPII,
      );
      const element = (renderToBuffer as jest.Mock).mock.calls[0][0];
      expect(element.props.movements.map((m: any) => m.shareholderName)).toEqual(names);
    });
  });

  describe('dividend summary', () => {
    it('returns member names to an admin with canViewPII', async () => {
      const { service } = build();
      const data = await service.getDividendSummary('coop-1', 2026, true);
      expect(data!.payouts.map((p) => p.shareholderName)).toEqual(['Ada Lovelace', 'Acme NV']);
    });

    it('replaces names with the member label without canViewPII and keeps the amounts', async () => {
      const { service } = build();
      const data = await service.getDividendSummary('coop-1', 2026, false);
      expect(data!.payouts).toEqual([
        {
          shareholderName: 'Aandeelhouder #7',
          shareCount: 2,
          grossAmount: 10,
          withholdingTax: 3,
          netAmount: 7,
        },
        {
          shareholderName: 'Aandeelhouder #9876',
          shareCount: 1,
          grossAmount: 5,
          withholdingTax: 1.5,
          netAmount: 3.5,
        },
      ]);
      expect(data!.totals).toEqual({ gross: 15, tax: 4.5, net: 10.5 });
    });

    it('reads only the period of the requested coop', async () => {
      const { service, prisma } = build();
      await service.getDividendSummary('coop-1', 2026, false);
      expect(prisma.dividendPeriod.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { coopId: 'coop-1', year: 2026 } }),
      );
    });

    it('masks the CSV export without canViewPII', async () => {
      const { service } = build();
      const { csv } = await service.exportReport(
        'coop-1',
        'dividend-summary',
        { year: '2026' },
        false,
      );
      expect(csv).toContain('Aandeelhouder #7');
      expect(csv).not.toContain('Lovelace');
      expect(csv).not.toContain('Acme');
    });

    it('keeps names in the CSV export with canViewPII', async () => {
      const { service } = build();
      const { csv } = await service.exportReport(
        'coop-1',
        'dividend-summary',
        { year: '2026' },
        true,
      );
      expect(csv).toContain('Ada Lovelace');
      expect(csv).toContain('Acme NV');
    });
  });

  describe('shareholders per project', () => {
    function buildPerProject() {
      const reg = (shareholder: any, shareClassId: string, quantity: number, amount: number) => ({
        shareholderId: shareholder.id,
        shareClassId,
        quantity,
        registerDate: new Date('2026-03-01T00:00:00Z'),
        shareholder: { ...shareholder, email: shareholder.email ?? null },
        shareClass: { name: 'A', code: 'A' },
        payments: [{ amount }],
      });
      const prisma = {
        project: {
          findFirst: jest.fn().mockResolvedValue({ id: 'project-1', name: 'Wind', type: 'WIND' }),
        },
        registration: {
          findMany: jest
            .fn()
            .mockResolvedValue([
              reg({ ...ada, email: 'ada@example.com' }, 'class-a', 2, 50),
              reg(acme, 'class-a', 1, 25),
            ]),
        },
      };
      return { service: new ReportsService(prisma as any, {} as any, {} as any), prisma };
    }

    it('returns names and emails to an admin with canViewPII', async () => {
      const { service } = buildPerProject();
      const data = await service.getShareholdersPerProject('coop-1', 'project-1', true);
      expect(data.shareholders.map((s) => [s.shareholderName, s.email])).toEqual([
        ['Acme NV', null],
        ['Lovelace Ada', 'ada@example.com'],
      ]);
    });

    it('replaces names and emails without canViewPII and keeps ids and figures', async () => {
      const { service } = buildPerProject();
      const data = await service.getShareholdersPerProject('coop-1', 'project-1', false);
      expect(
        data.shareholders.map((s) => [s.shareholderId, s.shareholderName, s.email, s.totalCapital]),
      ).toEqual([
        ['shareholder-ada-1234', 'Aandeelhouder #7', '***', 50],
        ['shareholder-acme-9876', 'Aandeelhouder #9876', null, 25],
      ]);
      expect(data.totalCapital).toBe(75);
      expect(data.totalShareholders).toBe(2);
    });

    it('reads the project and registrations of the requested coop only', async () => {
      const { service, prisma } = buildPerProject();
      await service.getShareholdersPerProject('coop-1', 'project-1', false);
      expect(prisma.project.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'project-1', coopId: 'coop-1' } }),
      );
      expect(prisma.registration.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ coopId: 'coop-1', projectId: 'project-1' }),
        }),
      );
    });

    it('returns 404 for a project of another coop', async () => {
      const { service, prisma } = buildPerProject();
      prisma.project.findFirst.mockResolvedValue(null);
      await expect(
        service.getShareholdersPerProject('coop-1', 'project-of-coop-2', true),
      ).rejects.toThrow('Project not found');
      expect(prisma.registration.findMany).not.toHaveBeenCalled();
    });

    it.each([
      [false, ['Aandeelhouder #7', '***'], ['Ada', 'Lovelace', 'ada@example.com', 'Acme']],
      [true, ['Lovelace Ada', 'ada@example.com', 'Acme NV'], []],
    ])('masks the CSV export (canViewPII=%s)', async (canViewPII, present, absent) => {
      const { service } = buildPerProject();
      const { csv } = await service.exportReport(
        'coop-1',
        'shareholders-per-project',
        { projectId: 'project-1' },
        canViewPII,
      );
      for (const text of present) expect(csv).toContain(text);
      for (const text of absent) expect(csv).not.toContain(text);
    });
  });
});

describe('ReportsService.getShareholderRegister', () => {
  const ACTIVE_ROW = {
    id: 'sh-legacy-0042',
    memberNumber: 42,
    type: 'INDIVIDUAL',
    firstName: 'Jana',
    lastName: 'Voorbeeld',
    companyName: null,
    email: 'jana@example.test',
    status: 'ACTIVE',
    createdAt: new Date('2020-01-01T00:00:00Z'),
    registrations: [
      {
        quantity: 4,
        pricePerShare: 250,
        registerDate: new Date('2023-03-01T00:00:00Z'),
        payments: [{ amount: 500 }],
      },
    ],
  };

  const INITIALISED = new Date('2024-01-01T00:00:00Z');

  function build(formalRegisterEnabled: boolean, registerInitialisedAt: Date | null = INITIALISED) {
    const prisma = {
      coop: {
        findUnique: jest.fn(async () => ({
          name: 'Voorbeeld CV',
          formalRegisterEnabled,
          registerInitialisedAt,
        })),
      },
      shareholder: {
        findMany: jest.fn(async (args: any) =>
          args.include
            ? [ACTIVE_ROW]
            : [
                {
                  id: 'sh-2',
                  memberNumber: null,
                  type: 'COMPANY',
                  firstName: null,
                  lastName: null,
                  companyName: 'Fictief BV',
                  email: null,
                },
                {
                  id: 'sh-1',
                  memberNumber: 7,
                  type: 'INDIVIDUAL',
                  firstName: 'Lou',
                  lastName: 'Former',
                  companyName: null,
                  email: 'lou@example.test',
                },
              ],
        ),
      },
    };
    const holdings = {
      getHoldingsAsOf: jest.fn(async () => ({
        members: [
          {
            shareholderId: 'sh-1',
            isMember: true,
            memberSince: new Date('2021-05-01T00:00:00Z'),
            totalShares: 3,
            totalPaidInAmount: 750,
          },
          {
            shareholderId: 'sh-2',
            isMember: true,
            memberSince: new Date('2022-01-01T00:00:00Z'),
            totalShares: 10,
            totalPaidInAmount: 400,
          },
        ],
      })),
    };
    return {
      service: new ReportsService(prisma as any, holdings as any, {} as any),
      prisma,
      holdings,
    };
  }

  it('flag off: counts current ACTIVE members from registrations, as before', async () => {
    const { service, prisma, holdings } = build(false);
    const out = await service.getShareholderRegister('coop-1', '2024-12-31', true);
    expect(holdings.getHoldingsAsOf).not.toHaveBeenCalled();
    expect(prisma.shareholder.findMany.mock.calls[0][0]).toMatchObject({
      where: { coopId: 'coop-1', status: 'ACTIVE' },
    });
    expect(out).toEqual({
      shareholders: [
        {
          id: 'sh-legacy-0042',
          shareholderNumber: 42,
          name: 'Jana Voorbeeld',
          type: 'INDIVIDUAL',
          email: 'jana@example.test',
          status: 'ACTIVE',
          shareCount: 2,
          totalValue: 500,
          joinDate: new Date('2023-03-01T00:00:00Z'),
        },
      ],
    });
  });

  it('flag on without a date: the old query, no register read', async () => {
    const { service, holdings, prisma } = build(true);
    await service.getShareholderRegister('coop-1', undefined, true);
    expect(holdings.getHoldingsAsOf).not.toHaveBeenCalled();
    expect(prisma.coop.findUnique).not.toHaveBeenCalled();
  });

  it('flag on with a date: members and holdings on that day from the register', async () => {
    const { service, prisma, holdings } = build(true);
    const out = await service.getShareholderRegister('coop-1', '2024-12-31', true);
    expect(holdings.getHoldingsAsOf).toHaveBeenCalledWith(
      'coop-1',
      new Date('2024-12-31T00:00:00Z'),
    );
    expect(prisma.shareholder.findMany.mock.calls[0][0].where).toEqual({
      coopId: 'coop-1',
      id: { in: ['sh-1', 'sh-2'] },
    });
    expect(out.registerNotInitialised).toBeUndefined();
    expect(out.shareholders).toEqual([
      {
        id: 'sh-2',
        shareholderNumber: null,
        name: 'Fictief BV',
        type: 'COMPANY',
        email: null,
        status: 'ACTIVE',
        shareCount: 10,
        totalValue: 400,
        joinDate: new Date('2022-01-01T00:00:00Z'),
      },
      {
        id: 'sh-1',
        shareholderNumber: 7,
        name: 'Lou Former',
        type: 'INDIVIDUAL',
        email: 'lou@example.test',
        status: 'ACTIVE',
        shareCount: 3,
        totalValue: 750,
        joinDate: new Date('2021-05-01T00:00:00Z'),
      },
    ]);
  });

  describe('flag on, dated, register not initialised (no backfill yet)', () => {
    it('legacy figures, marked registerNotInitialised, no register read', async () => {
      const { service, prisma, holdings } = build(true, null);
      const out = await service.getShareholderRegister('coop-1', '2024-12-31', true);
      expect(prisma.coop.findUnique).toHaveBeenCalledWith({
        where: { id: 'coop-1' },
        select: { formalRegisterEnabled: true, registerInitialisedAt: true },
      });
      expect(holdings.getHoldingsAsOf).not.toHaveBeenCalled();
      expect(prisma.shareholder.findMany.mock.calls[0][0]).toMatchObject({
        where: { coopId: 'coop-1', status: 'ACTIVE' },
      });
      expect(out.registerNotInitialised).toBe(true);
      expect(out.shareholders).toEqual([
        expect.objectContaining({ id: 'sh-legacy-0042', name: 'Jana Voorbeeld', shareCount: 2 }),
      ]);
    });

    it('without canViewPII: still masked, still marked', async () => {
      const { service } = build(true, null);
      const out = await service.getShareholderRegister('coop-1', '2024-12-31', false);
      expect(out.registerNotInitialised).toBe(true);
      expect(out.shareholders).toEqual([
        expect.objectContaining({ name: 'Aandeelhouder #42', email: '***' }),
      ]);
    });

    it('CSV export: 409, no file', async () => {
      const { service } = build(true, null);
      await expect(
        service.exportReport('coop-1', 'shareholder-register', { date: '2024-12-31' }, true),
      ).rejects.toThrow(
        new ConflictException('Register not initialised for this coop; run the backfill first'),
      );
    });

    it('PDF export: 409, nothing rendered', async () => {
      const { service } = build(true, null);
      (renderToBuffer as jest.Mock).mockClear();
      await expect(
        service.generatePdf('coop-1', 'shareholder-register', { date: '2024-12-31' }, true),
      ).rejects.toMatchObject({ status: 409 });
      expect(renderToBuffer).not.toHaveBeenCalled();
    });

    it('undated: the old report, not marked', async () => {
      const { service } = build(true, null);
      const out = await service.getShareholderRegister('coop-1', undefined, true);
      expect(out.registerNotInitialised).toBeUndefined();
    });

    it('flag off: not marked (the register is not in play)', async () => {
      const { service } = build(false, null);
      const out = await service.getShareholderRegister('coop-1', '2024-12-31', true);
      expect(out.registerNotInitialised).toBeUndefined();
    });
  });

  it('flag on with an invalid date: 400', async () => {
    const { service } = build(true);
    await expect(
      service.getShareholderRegister('coop-1', 'not-a-date', true),
    ).rejects.toMatchObject({ status: 400 });
  });

  describe('without canViewPII', () => {
    const MASKED_LEGACY = {
      id: 'sh-legacy-0042',
      shareholderNumber: 42,
      name: 'Aandeelhouder #42',
      type: 'INDIVIDUAL',
      email: '***',
      status: 'ACTIVE',
      shareCount: 2,
      totalValue: 500,
      joinDate: new Date('2023-03-01T00:00:00Z'),
    };

    it('flag off, dated: masks name and email, keeps the figures', async () => {
      const { service } = build(false);
      const out = await service.getShareholderRegister('coop-1', '2024-12-31', false);
      expect(out).toEqual({ shareholders: [MASKED_LEGACY] });
    });

    it('undated: masks name and email', async () => {
      const { service } = build(true);
      const out = await service.getShareholderRegister('coop-1', undefined, false);
      expect(out).toEqual({ shareholders: [MASKED_LEGACY] });
    });

    it('flag on, dated: masks with the member number, else the id; a missing email stays null', async () => {
      const { service } = build(true);
      const out = await service.getShareholderRegister('coop-1', '2024-12-31', false);
      expect(out.shareholders).toEqual([
        expect.objectContaining({
          id: 'sh-2',
          name: 'Aandeelhouder #sh-2',
          email: null,
          shareCount: 10,
          totalValue: 400,
        }),
        expect.objectContaining({
          id: 'sh-1',
          name: 'Aandeelhouder #7',
          email: '***',
          shareCount: 3,
          totalValue: 750,
        }),
      ]);
    });

    it('CSV export: masked name and email', async () => {
      const { service } = build(true);
      const { csv } = await service.exportReport(
        'coop-1',
        'shareholder-register',
        { date: '2024-12-31' },
        false,
      );
      expect(csv).toContain('Aandeelhouder #7');
      expect(csv).not.toContain('Lou');
      expect(csv).not.toContain('lou@example.test');
      expect(csv).not.toContain('Fictief');
    });

    it('PDF export: masked name and email', async () => {
      const { service } = build(false);
      await service.generatePdf('coop-1', 'shareholder-register', {}, false);
      const element = (renderToBuffer as jest.Mock).mock.calls.at(-1)[0];
      expect(element.props.shareholders).toEqual([
        expect.objectContaining({ name: 'Aandeelhouder #42', email: '***' }),
      ]);
    });

    it('CSV export with canViewPII: names and emails stay', async () => {
      const { service } = build(true);
      const { csv } = await service.exportReport(
        'coop-1',
        'shareholder-register',
        { date: '2024-12-31' },
        true,
      );
      expect(csv).toContain('Lou Former');
      expect(csv).toContain('lou@example.test');
    });
  });
});

describe('ReportsService capital statement with the capital export', () => {
  const LINE = {
    opening: { shares: 10, subscribed: 100, paidIn: 90 },
    mutations: { shares: 0, subscribed: 0, paidIn: 0 },
    expectedClosing: { shares: 10, subscribed: 100, paidIn: 90 },
    closing: { shares: 10, subscribed: 100, paidIn: 95.5 },
    difference: { shares: 0, subscribed: 0, paidIn: 5.5 },
    reconciled: false,
  };
  const REGISTER = {
    basis: 'register',
    from: '2024-01-01',
    to: '2024-12-31',
    lastSequenceNumber: 7,
    generatedAt: '2026-11-29T10:00:00.000Z',
    rows: [
      {
        date: '2024-03-01',
        sequenceNumber: 5,
        entryType: 'TRANSFER',
        shareholderId: 'sh-1',
        memberRef: '1',
        shareClassId: 'cls-a',
        shareClassCode: 'A',
        shares: -4,
        subscribed: -40,
        paidIn: -40,
        repaid: null,
        counterpartyMemberRef: '2',
        transferReason: 'GIFT',
        correctsSequenceNumber: null,
      },
      {
        date: '2024-03-01',
        sequenceNumber: 5,
        entryType: 'TRANSFER',
        shareholderId: 'sh-0002',
        memberRef: 'sh-0002',
        shareClassId: 'cls-a',
        shareClassCode: 'A',
        shares: 4,
        subscribed: 40,
        paidIn: 40,
        repaid: null,
        counterpartyMemberRef: '1',
        transferReason: 'GIFT',
        correctsSequenceNumber: null,
      },
    ],
    classes: [{ shareClassId: 'cls-a', shareClassCode: 'A', shareClassName: 'Gewoon', ...LINE }],
    total: LINE,
    byType: [],
    reconciled: false,
  };

  const LEGACY_REGISTRATION = {
    createdAt: new Date('2024-05-01T10:00:00.000Z'),
    type: 'BUY',
    quantity: 2,
    shareholder: {
      id: 'sh-legacy-0007',
      memberNumber: 7,
      type: 'INDIVIDUAL',
      firstName: 'Mia',
      lastName: 'Oud',
      companyName: null,
    },
    shareClass: { name: 'Gewoon' },
    payments: [{ amount: 50 }],
  };

  function build(state: 'off' | 'not-initialised' | 'on') {
    const prisma = {
      coop: { findUnique: jest.fn(async () => ({ name: 'Testcoop' })) },
      shareholder: {
        findMany: jest.fn(async () => [
          {
            id: 'sh-1',
            memberNumber: 1,
            type: 'INDIVIDUAL',
            firstName: 'Lou',
            lastName: 'Een',
            companyName: null,
          },
          {
            id: 'sh-0002',
            memberNumber: null,
            type: 'COMPANY',
            firstName: null,
            lastName: null,
            companyName: 'Twee BV',
          },
        ]),
      },
      registration: { findMany: jest.fn(async () => [LEGACY_REGISTRATION]) },
      $queryRaw: jest.fn(async () => [{ total: '0' }]),
    };
    const capitalExport = {
      getState: jest.fn(async () => state),
      getStatement: jest.fn(async () => REGISTER),
    };
    const service = new ReportsService(prisma as any, {} as any, capitalExport as any);
    const timeline = jest
      .spyOn(service as any, 'computeCapitalTimelineByProject')
      .mockResolvedValue([]);
    return { service, prisma, capitalExport, timeline };
  }

  const LEGACY_MOVEMENT = {
    date: new Date('2024-05-01T10:00:00.000Z'),
    type: 'BUY',
    shareholderName: 'Mia Oud',
    shareClass: 'Gewoon',
    quantity: 2,
    amount: 50,
  };

  it('flag off: the legacy statement, no register read', async () => {
    const { service, prisma, capitalExport } = build('off');
    const out = await service.getCapitalStatement('coop-1', '2024-01-01', '2024-12-31', true);
    expect(capitalExport.getState).toHaveBeenCalledWith('coop-1');
    expect(capitalExport.getStatement).not.toHaveBeenCalled();
    expect(prisma.registration.findMany).toHaveBeenCalled();
    expect(out).toEqual({
      openingBalance: 0,
      closingBalance: 50,
      movements: [LEGACY_MOVEMENT],
      capitalTimeline: [],
    });
  });

  it('flag off without canViewPII: legacy names masked by member number', async () => {
    const { service } = build('off');
    const out = await service.getCapitalStatement('coop-1', '2024-01-01', '2024-12-31', false);
    expect(out.movements).toEqual([{ ...LEGACY_MOVEMENT, shareholderName: 'Aandeelhouder #7' }]);
  });

  it('flag on, register not initialised: legacy figures, the marker, no register read', async () => {
    const { service, prisma, capitalExport } = build('not-initialised');
    const out = await service.getCapitalStatement('coop-1', '2024-01-01', '2024-12-31', true);
    expect(capitalExport.getStatement).not.toHaveBeenCalled();
    expect(prisma.registration.findMany).toHaveBeenCalled();
    expect(out).toEqual({
      openingBalance: 0,
      closingBalance: 50,
      movements: [LEGACY_MOVEMENT],
      capitalTimeline: [],
      registerNotInitialised: true,
    });
    expect(out.register).toBeUndefined();
  });

  it('flag on, register not initialised, without canViewPII: legacy names masked', async () => {
    const { service } = build('not-initialised');
    const out = await service.getCapitalStatement('coop-1', '2024-01-01', '2024-12-31', false);
    expect(out.registerNotInitialised).toBe(true);
    expect(out.movements).toEqual([{ ...LEGACY_MOVEMENT, shareholderName: 'Aandeelhouder #7' }]);
  });

  it('flag on: the legacy shape from the register, plus register', async () => {
    const { service, prisma, capitalExport, timeline } = build('on');
    const out = await service.getCapitalStatement('coop-1', '2024-01-01', '2024-12-31', true);

    expect(capitalExport.getStatement).toHaveBeenCalledWith('coop-1', '2024-01-01', '2024-12-31');
    expect(prisma.registration.findMany).not.toHaveBeenCalled();
    expect(prisma.shareholder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { coopId: 'coop-1', id: { in: ['sh-1', 'sh-0002'] } } }),
    );
    expect(timeline).toHaveBeenCalled();
    expect(out).toEqual({
      openingBalance: 90,
      closingBalance: 95.5,
      movements: [
        {
          date: new Date('2024-03-01T00:00:00.000Z'),
          type: 'TRANSFER',
          shareholderName: 'Lou Een',
          shareClass: 'Gewoon',
          quantity: -4,
          amount: -40,
        },
        {
          date: new Date('2024-03-01T00:00:00.000Z'),
          type: 'TRANSFER',
          shareholderName: 'Twee BV',
          shareClass: 'Gewoon',
          quantity: 4,
          amount: 40,
        },
      ],
      capitalTimeline: [],
      register: REGISTER,
    });
  });

  it('flag on without canViewPII: names masked, figures unchanged', async () => {
    const { service } = build('on');
    const out = await service.getCapitalStatement('coop-1', '2024-01-01', '2024-12-31', false);
    expect(out.movements.map((m) => m.shareholderName)).toEqual([
      'Aandeelhouder #1',
      // No member number: the last four characters of the id.
      'Aandeelhouder #0002',
    ]);
    expect(out.movements.map((m) => m.amount)).toEqual([-40, 40]);
    expect(JSON.stringify(out)).not.toMatch(/Lou|Een|Twee BV/);
  });

  it('capital-statement CSV and PDF without canViewPII carry no names', async () => {
    const { renderToBuffer } = jest.requireMock('@react-pdf/renderer');
    renderToBuffer.mockClear();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { service } = build('on');
    const params = { from: '2024-01-01', to: '2024-12-31' };

    const { csv } = await service.exportReport('coop-1', 'capital-statement', params, false);
    expect(csv).toContain('Aandeelhouder #1');
    expect(csv).not.toMatch(/Lou|Een|Twee BV/);

    await service.generatePdf('coop-1', 'capital-statement', params, false);
    const props = renderToBuffer.mock.calls[0][0].props;
    expect(props.movements.map((m: { shareholderName: string }) => m.shareholderName)).toEqual([
      'Aandeelhouder #1',
      'Aandeelhouder #0002',
    ]);
  });

  it('capital-export CSV and XLSX: member numbers only, never names', async () => {
    const { service } = build('on');
    const params = { from: '2024-01-01', to: '2024-12-31' };
    for (const canViewPII of [true, false]) {
      for (const sheet of ['movements', 'summary']) {
        const { csv } = await service.exportReport(
          'coop-1',
          'capital-export',
          { ...params, sheet },
          canViewPII,
        );
        expect(csv).not.toMatch(/Lou|Een|Twee BV/);
      }
    }
    const { buffer } = await service.exportReportXlsx('coop-1', 'capital-export', params);
    const ExcelJS = jest.requireActual('exceljs');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(buffer);
    const text: string[] = [];
    book.eachSheet((sheet: any) =>
      sheet.eachRow((row: any) => text.push(JSON.stringify(row.values))),
    );
    expect(text.join('\n')).toContain('sh-0002');
    expect(text.join('\n')).not.toMatch(/Lou|Een|Twee BV/);
  });

  it('capital-export CSV: movements by default, summary on request, with a file name', async () => {
    const { service } = build('on');
    const movements = await service.exportReport(
      'coop-1',
      'capital-export',
      { from: '2024-01-01', to: '2024-12-31', locale: 'en' },
      true,
    );
    expect(movements.csv.split('\n')[0]).toBe(
      'Date,Register no.,Member ref,Class,Type,Shares,Subscribed,Paid-in,Repaid,Counterparty ref,Corrects register no.',
    );
    expect(movements.filename).toBe('capital-export-2024-01-01-2024-12-31.csv');

    const summary = await service.exportReport(
      'coop-1',
      'capital-export',
      { from: '2024-01-01', to: '2024-12-31', sheet: 'summary' },
      true,
    );
    expect(summary.csv.split('\n')[0]).toMatch(/^Coöperatie,Testcoop/);
    expect(summary.filename).toBe('capital-export-2024-01-01-2024-12-31-summary.csv');
  });

  it('capital-export CSV with the flag off: 404 from the service', async () => {
    const { service, capitalExport } = build('off');
    capitalExport.getStatement.mockRejectedValue(
      new (jest.requireActual('@nestjs/common').NotFoundException)('off'),
    );
    await expect(
      service.exportReport(
        'coop-1',
        'capital-export',
        { from: '2024-01-01', to: '2024-12-31' },
        true,
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('capital-export CSV and XLSX, register not initialised: the 409 from the service', async () => {
    const { service, capitalExport } = build('not-initialised');
    capitalExport.getStatement.mockRejectedValue(
      new (jest.requireActual('@nestjs/common').ConflictException)(
        'Register not initialised for this coop; run the backfill first',
      ),
    );
    const params = { from: '2024-01-01', to: '2024-12-31' };
    await expect(
      service.exportReport('coop-1', 'capital-export', params, true),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      service.exportReportXlsx('coop-1', 'capital-export', params),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('PDF, flag on: passes the register section and the locale to the template', async () => {
    const { renderToBuffer } = jest.requireMock('@react-pdf/renderer');
    renderToBuffer.mockClear();
    jest.spyOn(console, 'error').mockImplementation(() => undefined); // template is mocked away
    const { service } = build('on');
    await service.generatePdf(
      'coop-1',
      'capital-statement',
      { from: '2024-01-01', to: '2024-12-31', locale: 'fr' },
      true,
    );
    const props = renderToBuffer.mock.calls[0][0].props;
    expect(props.locale).toBe('fr');
    expect(props.openingBalance).toBe(90);
    expect(props.register).toEqual({
      lastSequenceNumber: 7,
      reconciled: false,
      classes: REGISTER.classes,
    });
  });

  it('PDF, flag off: no register section', async () => {
    const { renderToBuffer } = jest.requireMock('@react-pdf/renderer');
    renderToBuffer.mockClear();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { service } = build('off');
    await service.generatePdf(
      'coop-1',
      'capital-statement',
      { from: '2024-01-01', to: '2024-12-31' },
      true,
    );
    expect(renderToBuffer.mock.calls[0][0].props.register).toBeUndefined();
    expect(renderToBuffer.mock.calls[0][0].props.registerNotInitialised).toBeUndefined();
  });

  it('PDF, flag on: no register-not-initialised notice', async () => {
    const { renderToBuffer } = jest.requireMock('@react-pdf/renderer');
    renderToBuffer.mockClear();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { service } = build('on');
    await service.generatePdf(
      'coop-1',
      'capital-statement',
      { from: '2024-01-01', to: '2024-12-31' },
      true,
    );
    expect(renderToBuffer.mock.calls[0][0].props.registerNotInitialised).toBeUndefined();
  });

  it('PDF, register not initialised: the notice flag, no register section', async () => {
    const { renderToBuffer } = jest.requireMock('@react-pdf/renderer');
    renderToBuffer.mockClear();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { service } = build('not-initialised');
    await service.generatePdf(
      'coop-1',
      'capital-statement',
      { from: '2024-01-01', to: '2024-12-31', locale: 'de' },
      true,
    );
    const props = renderToBuffer.mock.calls[0][0].props;
    expect(props.registerNotInitialised).toBe(true);
    expect(props.register).toBeUndefined();
    expect(props.locale).toBe('de');
  });

  const CSV_HEADER = 'Date,Type,Shareholder,Share Class,Quantity,Amount';
  const csvField = (text: string) => `"${text.replace(/"/g, '""')}"`;

  it.each(['on', 'off'] as const)('CSV, flag %s: six columns, no notice', async (state) => {
    const { service } = build(state);
    const { csv } = await service.exportReport(
      'coop-1',
      'capital-statement',
      { from: '2024-01-01', to: '2024-12-31', locale: 'fr' },
      true,
    );
    const lines = csv.split('\n');
    expect(lines[0]).toBe(CSV_HEADER);
    expect(lines.length).toBeGreaterThan(1);
    expect(csv).not.toMatch(/Notice|Registre des parts|Aandelenregister/);
  });

  it('CSV, register not initialised: a Notice column in the request language', async () => {
    const { service } = build('not-initialised');
    const { csv } = await service.exportReport(
      'coop-1',
      'capital-statement',
      { from: '2024-01-01', to: '2024-12-31', locale: 'fr' },
      true,
    );
    const [header, ...rows] = csv.split('\n');
    expect(header).toBe(`${CSV_HEADER},Notice`);
    expect(rows).toHaveLength(1);
    for (const row of rows) expect(row.endsWith(`,${csvField(NOTICE.fr)}`)).toBe(true);
    expect(rows[0]).toBe(`2024-05-01,BUY,Mia Oud,Gewoon,2,50.00,${csvField(NOTICE.fr)}`);
  });

  it('CSV, register not initialised, no locale: the Dutch notice', async () => {
    const { service } = build('not-initialised');
    const { csv } = await service.exportReport(
      'coop-1',
      'capital-statement',
      { from: '2024-01-01', to: '2024-12-31' },
      true,
    );
    const [header, ...rows] = csv.split('\n');
    expect(header).toBe(`${CSV_HEADER},Notice`);
    expect(rows).toHaveLength(1);
    for (const row of rows) expect(row.endsWith(`,${csvField(NOTICE.nl)}`)).toBe(true);
  });

  it('CSV, register not initialised, no movements: the header only, no figures', async () => {
    const { service, prisma } = build('not-initialised');
    prisma.registration.findMany.mockResolvedValue([]);
    const { csv } = await service.exportReport(
      'coop-1',
      'capital-statement',
      { from: '2024-01-01', to: '2024-12-31' },
      true,
    );
    expect(csv).toBe(`${CSV_HEADER},Notice`);
  });

  it('CSV, register not initialised, unknown locale: the English notice', async () => {
    const { service } = build('not-initialised');
    const { csv } = await service.exportReport(
      'coop-1',
      'capital-statement',
      { from: '2024-01-01', to: '2024-12-31', locale: 'es' },
      true,
    );
    expect(csv.split('\n')[1].endsWith(`,${csvField(NOTICE.en)}`)).toBe(true);
  });

  it('XLSX: only capital-export', async () => {
    const { service } = build('on');
    await expect(service.exportReportXlsx('coop-1', 'capital-statement', {})).rejects.toMatchObject(
      {
        status: 404,
      },
    );
  });
});
