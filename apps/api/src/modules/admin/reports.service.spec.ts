jest.mock('@react-pdf/renderer', () => ({ renderToBuffer: jest.fn() }));
jest.mock('@opencoop/pdf-templates', () => ({ CapitalStatementReport: 'CapitalStatementReport' }));

import { renderToBuffer } from '@react-pdf/renderer';
import { ReportsService } from './reports.service';

describe('ReportsService.exportReport capital-statement', () => {
  afterEach(() => jest.useRealTimers());

  function build() {
    const service = new ReportsService({} as any);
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
    const service = new ReportsService(prisma as any);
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
});
