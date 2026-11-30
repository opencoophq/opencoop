jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));
jest.mock('./reports.service', () => ({
  ReportsService: class ReportsServiceMock {},
}));

import { AdminController } from './admin.controller';

describe('AdminController bank transaction stats', () => {
  it('counts only strictly unmatched bank transactions', async () => {
    const bankTransactionCount = jest.fn().mockResolvedValue(1);
    const controller = Object.create(AdminController.prototype) as any;
    controller.prisma = {
      shareholder: { count: jest.fn().mockResolvedValueOnce(10).mockResolvedValueOnce(8) },
      registration: { count: jest.fn().mockResolvedValue(2) },
      bankTransaction: { count: bankTransactionCount },
      $queryRaw: jest.fn().mockResolvedValue([{ total: '0' }]),
    };

    const result = await controller.getStats('coop-1');

    expect(result.unmatchedBankTransactions).toBe(1);
    expect(bankTransactionCount).toHaveBeenCalledWith({
      where: { coopId: 'coop-1', matchStatus: 'UNMATCHED' },
    });
  });
});

describe('AdminController CSV imports without a file', () => {
  const controller = Object.create(AdminController.prototype) as any;

  it('rejects importProjects with a 400', async () => {
    await expect(controller.importProjects('coop-1', undefined)).rejects.toThrow(
      'File is required',
    );
  });

  it('rejects importShareClasses with a 400', async () => {
    await expect(controller.importShareClasses('coop-1', undefined)).rejects.toThrow(
      'File is required',
    );
  });

  it('rejects importBankTransactions with a 400', async () => {
    await expect(
      controller.importBankTransactions('coop-1', { id: 'user-1' }, undefined),
    ).rejects.toThrow('File is required');
  });
});

describe('AdminController member names in reports and dividends (canViewPII)', () => {
  const admin = (canViewPII: boolean | undefined, role = 'COOP_ADMIN') =>
    ({
      id: 'user-1',
      role,
      coopPermissions: { 'coop-1': { canViewReports: true, canManageDividends: true, canViewPII } },
    }) as any;

  const period = () => ({
    id: 'period-1',
    year: 2026,
    totalGross: 10,
    payouts: [
      {
        id: 'payout-1',
        shareholder: {
          id: 'shareholder-1234',
          type: 'INDIVIDUAL',
          firstName: 'Ada',
          lastName: 'Lovelace',
          companyName: null,
          email: 'ada@example.com',
        },
        shares: 2,
        grossAmount: 10,
        taxAmount: 3,
        netAmount: 7,
      },
    ],
  });

  function build() {
    const controller = Object.create(AdminController.prototype) as any;
    controller.reportsService = {
      getCapitalStatement: jest.fn().mockResolvedValue({ movements: [] }),
      getDividendSummary: jest.fn().mockResolvedValue(null),
      exportReport: jest.fn().mockResolvedValue({ data: null, csv: 'csv' }),
      generatePdf: jest.fn().mockResolvedValue(Buffer.from('pdf')),
    };
    controller.dividendsService = {
      findById: jest.fn().mockImplementation(async () => period()),
      calculate: jest.fn().mockImplementation(async () => period()),
      markAsPaid: jest.fn().mockImplementation(async () => period()),
      exportToCsv: jest.fn().mockResolvedValue('csv'),
    };
    const res = { setHeader: jest.fn(), send: jest.fn() };
    const req = { ip: '127.0.0.1', headers: {} };
    return { controller, res, req };
  }

  it.each([
    ['an admin with canViewPII', admin(true), true],
    ['an admin without canViewPII', admin(false), false],
    ['a role that predates canViewPII', admin(undefined), true],
    ['a system admin', admin(false, 'SYSTEM_ADMIN'), true],
  ])(
    'passes canViewPII to the capital statement and dividend summary for %s',
    async (_, user, expected) => {
      const { controller } = build();

      await controller.getCapitalStatement('coop-1', user, '2026-01-01', '2026-12-31');
      await controller.getDividendSummary('coop-1', user, '2026');

      expect(controller.reportsService.getCapitalStatement).toHaveBeenCalledWith(
        'coop-1',
        '2026-01-01',
        '2026-12-31',
        expected,
      );
      expect(controller.reportsService.getDividendSummary).toHaveBeenCalledWith(
        'coop-1',
        2026,
        expected,
      );
    },
  );

  it.each([
    [admin(true), true],
    [admin(false), false],
  ])('passes canViewPII to the report CSV and PDF exports', async (user, expected) => {
    const { controller, res } = build();

    await controller.exportReportCsv('coop-1', 'dividend-summary', { year: '2026' }, user, res);
    await controller.exportReportPdf('coop-1', 'capital-statement', {}, user, res);

    expect(controller.reportsService.exportReport).toHaveBeenCalledWith(
      'coop-1',
      'dividend-summary',
      { year: '2026' },
      expected,
    );
    expect(controller.reportsService.generatePdf).toHaveBeenCalledWith(
      'coop-1',
      'capital-statement',
      {},
      expected,
    );
  });

  it.each([
    ['an admin with canViewPII', admin(true)],
    ['a role that predates canViewPII', admin(undefined)],
    ['a system admin', admin(false, 'SYSTEM_ADMIN')],
  ])('returns names and emails unchanged in GET dividends/:id to %s', async (_, user) => {
    const { controller } = build();

    const result = await controller.getDividendPeriod('coop-1', 'period-1', user);

    expect(result).toEqual(period());
    expect(controller.dividendsService.findById).toHaveBeenCalledWith('period-1', 'coop-1');
  });

  it('masks names and emails in GET dividends/:id without canViewPII and keeps ids and amounts', async () => {
    const { controller } = build();

    const result = await controller.getDividendPeriod('coop-1', 'period-1', admin(false));

    expect(result.payouts[0]).toEqual(
      expect.objectContaining({
        id: 'payout-1',
        shares: 2,
        grossAmount: 10,
        taxAmount: 3,
        netAmount: 7,
        shareholder: expect.objectContaining({
          id: 'shareholder-1234',
          type: 'INDIVIDUAL',
          firstName: 'Aandeelhouder #1234',
          lastName: '',
          companyName: null,
          email: '***',
        }),
      }),
    );
    expect(JSON.stringify(result)).not.toMatch(/Ada|Lovelace|ada@example\.com/);
    expect(result.totalGross).toBe(10);
  });

  it('masks the calculate and mark-paid responses (same detail object) without canViewPII', async () => {
    const { controller, req } = build();

    const calculated = await controller.calculateDividends('coop-1', 'period-1', admin(false), req);
    const paid = await controller.markDividendsPaid('coop-1', 'period-1', admin(false), req, {});

    for (const result of [calculated, paid]) {
      expect(JSON.stringify(result)).not.toMatch(/Ada|Lovelace|ada@example\.com/);
      expect(result.payouts[0].shareholder.firstName).toBe('Aandeelhouder #1234');
    }
  });

  it.each([
    [admin(true), true],
    [admin(false), false],
  ])('passes canViewPII to the dividend payout CSV export', async (user, expected) => {
    const { controller, res } = build();

    await controller.exportDividends('coop-1', 'period-1', user, res);

    expect(controller.dividendsService.exportToCsv).toHaveBeenCalledWith(
      'period-1',
      'coop-1',
      expected,
    );
  });
});
