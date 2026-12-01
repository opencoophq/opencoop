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
      getShareholdersPerProject: jest.fn().mockResolvedValue({ shareholders: [] }),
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
    'passes canViewPII to the capital statement, dividend summary and shareholders per project for %s',
    async (_, user, expected) => {
      const { controller } = build();

      await controller.getCapitalStatement('coop-1', user, '2026-01-01', '2026-12-31');
      await controller.getDividendSummary('coop-1', user, '2026');
      await controller.getShareholdersPerProject('coop-1', user, 'project-1');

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
      expect(controller.reportsService.getShareholdersPerProject).toHaveBeenCalledWith(
        'coop-1',
        'project-1',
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

describe('AdminController registrations, payments and bank transactions (canViewPII)', () => {
  const admin = (canViewPII: boolean | undefined, role = 'COOP_ADMIN') =>
    ({
      id: 'user-1',
      role,
      coopPermissions: { 'coop-1': { canManageTransactions: true, canViewPII } },
    }) as any;

  const shareholder = () => ({
    id: 'shareholder-1234',
    memberNumber: 5,
    type: 'INDIVIDUAL',
    firstName: 'Ada',
    lastName: 'Lovelace',
    companyName: null,
    email: 'ada@example.com',
    bankIban: 'BE68539007547034',
    bankBic: 'GEBABEBB',
    user: { email: 'ada@example.com' },
  });
  const registration = () => ({ id: 'reg-1', totalAmount: 30, shareholder: shareholder() });
  const transaction = () => ({
    id: 'tx-1',
    amount: 30,
    counterparty: 'ADA LOVELACE',
    referenceText: '+++090/0000/00101+++',
    ogmCode: '+++090/0000/00101+++',
    matchedPayment: { id: 'pay-1', registration: registration(), chargeCard: null },
  });

  function build() {
    const controller = Object.create(AdminController.prototype) as any;
    controller.registrationsService = {
      findAll: jest.fn().mockImplementation(async () => ({ items: [registration()], total: 1 })),
      createBuy: jest.fn().mockImplementation(async () => registration()),
      createSell: jest.fn().mockImplementation(async () => registration()),
      getPaymentDetails: jest.fn().mockResolvedValue({}),
      resendPaymentEmail: jest.fn().mockResolvedValue({ sentTo: 'ada@example.com' }),
    };
    controller.paymentsService = {
      findUnlinkedByCoopId: jest
        .fn()
        .mockImplementation(async () => [{ id: 'pay-1', registration: registration() }]),
    };
    controller.bankImportService = {
      getTransactions: jest.fn().mockImplementation(async () => [transaction()]),
      getUnmatchedTransactions: jest.fn().mockImplementation(async () => [transaction()]),
    };
    return controller;
  }

  async function callAll(controller: any, user: any) {
    return {
      registrations: await controller.getRegistrations('coop-1', user),
      buy: await controller.createBuy('coop-1', 'shareholder-1234', user, {}),
      sell: await controller.createSell('coop-1', 'shareholder-1234', user, {}),
      unlinked: await controller.getUnlinkedPayments('coop-1', user),
      transactions: await controller.getBankTransactions('coop-1', user),
      unmatched: await controller.getUnmatchedBankTransactions('coop-1', user),
      resend: await controller.resendPaymentEmail('coop-1', 'reg-1', user),
    };
  }

  it('hides names, emails, IBANs and the bank counterparty without canViewPII', async () => {
    const controller = build();
    const out = await callAll(controller, admin(false));

    expect(JSON.stringify(out)).not.toMatch(/Ada|Lovelace|ADA LOVELACE|example\.com|BE68|GEBA/);
    expect(out.registrations.items[0].shareholder.firstName).toBe('Aandeelhouder #5');
    expect(out.registrations.total).toBe(1);
    expect(out.buy.shareholder).toMatchObject({ bankIban: '***', user: { email: '***' } });
    expect(out.transactions[0]).toMatchObject({
      id: 'tx-1',
      amount: 30,
      counterparty: '***',
      referenceText: '+++090/0000/00101+++',
    });
    expect(out.resend).toEqual({ sentTo: '***' });
  });

  it.each([
    ['an admin with canViewPII', admin(true)],
    ['a role that predates canViewPII', admin(undefined)],
    ['a system admin', admin(false, 'SYSTEM_ADMIN')],
  ])('returns the data unchanged to %s', async (_, user) => {
    const controller = build();
    const out = await callAll(controller, user);

    expect(out.registrations.items[0].shareholder).toEqual(shareholder());
    expect(out.buy).toEqual(registration());
    expect(out.sell).toEqual(registration());
    expect(out.unlinked[0].registration).toEqual(registration());
    expect(out.transactions[0]).toEqual(transaction());
    expect(out.unmatched[0]).toEqual(transaction());
    expect(out.resend).toEqual({ sentTo: 'ada@example.com' });
  });

  it.each([
    [admin(true), true],
    [admin(false), false],
    [admin(false, 'SYSTEM_ADMIN'), true],
  ])('passes canViewPII to the payment details', async (user, expected) => {
    const controller = build();
    await controller.getPaymentDetails('coop-1', 'reg-1', user);
    expect(controller.registrationsService.getPaymentDetails).toHaveBeenCalledWith(
      'reg-1',
      'coop-1',
      expected,
    );
  });

  it.each([
    [admin(false), true],
    [admin(true), false],
    [admin(false, 'SYSTEM_ADMIN'), false],
  ])('masks the record PUT shareholders/:id returns (masked=%#)', async (user, masked) => {
    const controller = build();
    const record = {
      ...shareholder(),
      nationalId: '80.01.01-123.45',
      vatNumber: 'BE0123456789',
      birthDate: '1980-01-01T00:00:00.000Z',
    };
    controller.shareholdersService = { update: jest.fn().mockResolvedValue(record) };
    const req = { ip: '127.0.0.1', headers: {} };

    const out = await controller.updateShareholder('coop-1', 'shareholder-1234', user, req, {});

    if (masked) {
      expect(JSON.stringify(out)).not.toMatch(
        /Ada|Lovelace|example\.com|BE68|GEBA|80\.01|BE0123|1980/,
      );
      expect(out.firstName).toBe('Aandeelhouder #5');
    } else {
      expect(out).toEqual(record);
    }
  });

  it('refuses personal fields in PUT shareholders/:id without canViewPII and writes nothing', async () => {
    const controller = build();
    controller.shareholdersService = { update: jest.fn() };
    const req = { ip: '127.0.0.1', headers: {} };

    await expect(
      controller.updateShareholder('coop-1', 'shareholder-1234', admin(false), req, {
        email: 'ada@example.com',
        bankIban: '***',
      }),
    ).rejects.toThrow(/canViewPII/);
    expect(controller.shareholdersService.update).not.toHaveBeenCalled();
  });

  it('lets an admin without canViewPII change fields that are not personal data', async () => {
    const controller = build();
    controller.shareholdersService = { update: jest.fn().mockResolvedValue(shareholder()) };
    const req = { ip: '127.0.0.1', headers: {} };

    await controller.updateShareholder('coop-1', 'shareholder-1234', admin(false), req, {
      legalForm: 'CV',
    });
    expect(controller.shareholdersService.update).toHaveBeenCalledWith(
      'shareholder-1234',
      'coop-1',
      { legalForm: 'CV' },
      'user-1',
      '127.0.0.1',
      undefined,
    );
  });

  it.each([
    ['an admin with canViewPII', admin(true)],
    ['a role that predates canViewPII', admin(undefined)],
    ['a system admin', admin(false, 'SYSTEM_ADMIN')],
  ])('lets %s change personal fields', async (_, user) => {
    const controller = build();
    controller.shareholdersService = { update: jest.fn().mockResolvedValue(shareholder()) };
    const req = { ip: '127.0.0.1', headers: {} };

    await controller.updateShareholder('coop-1', 'shareholder-1234', user, req, {
      bankIban: 'BE68539007547034',
    });
    expect(controller.shareholdersService.update).toHaveBeenCalled();
  });

  it('asks every service for the coop in the route only', async () => {
    const controller = build();
    await callAll(controller, admin(false));
    expect(controller.registrationsService.findAll).toHaveBeenCalledWith(
      'coop-1',
      expect.anything(),
    );
    expect(controller.paymentsService.findUnlinkedByCoopId).toHaveBeenCalledWith(
      'coop-1',
      undefined,
      undefined,
    );
    expect(controller.bankImportService.getTransactions).toHaveBeenCalledWith(
      'coop-1',
      undefined,
      undefined,
    );
    expect(controller.bankImportService.getUnmatchedTransactions).toHaveBeenCalledWith('coop-1');
  });
});

describe('AdminController shareholder register report and PII', () => {
  function build() {
    const controller = Object.create(AdminController.prototype) as any;
    controller.reportsService = {
      getShareholderRegister: jest.fn().mockResolvedValue({ shareholders: [] }),
      getCapitalStatement: jest.fn().mockResolvedValue({ movements: [] }),
      exportReport: jest.fn().mockResolvedValue({ csv: '' }),
      generatePdf: jest.fn().mockResolvedValue(Buffer.from('')),
    };
    return controller;
  }
  const res = () => ({ setHeader: jest.fn(), send: jest.fn() });
  const admin = (canViewPII?: boolean) => ({
    id: 'user-1',
    role: 'COOP_ADMIN',
    coopPermissions: {
      'coop-1': {
        canViewShareholderRegister: true,
        canViewReports: true,
        ...(canViewPII === undefined ? {} : { canViewPII }),
      },
    },
  });
  const sysAdmin = { id: 'user-2', role: 'SYSTEM_ADMIN', coopPermissions: {} };

  it.each([
    ['a coop admin without canViewPII', admin(false), false],
    ['a coop admin with canViewPII', admin(true), true],
    ['a coop admin without an explicit canViewPII', admin(), true],
    ['a system admin', sysAdmin, true],
  ])('passes canViewPII for %s', async (_label, user, expected) => {
    const controller = build();

    await controller.getShareholderRegister('coop-1', user, '2024-12-31');
    await controller.exportReportCsv('coop-1', 'shareholder-register', {}, user, res());
    await controller.exportReportPdf('coop-1', 'shareholder-register', {}, user, res());

    expect(controller.reportsService.getShareholderRegister).toHaveBeenCalledWith(
      'coop-1',
      '2024-12-31',
      expected,
    );
    expect(controller.reportsService.exportReport).toHaveBeenCalledWith(
      'coop-1',
      'shareholder-register',
      {},
      expected,
    );
    expect(controller.reportsService.generatePdf).toHaveBeenCalledWith(
      'coop-1',
      'shareholder-register',
      {},
      expected,
    );
  });

  it.each([
    ['a coop admin without canViewPII', admin(false), false],
    ['a coop admin with canViewPII', admin(true), true],
    ['a system admin', sysAdmin, true],
  ])('capital statement: passes canViewPII for %s', async (_label, user, expected) => {
    const controller = build();
    const params = { from: '2024-01-01', to: '2024-12-31' };

    await controller.getCapitalStatement('coop-1', user, params.from, params.to);
    await controller.exportReportCsv('coop-1', 'capital-statement', params, user, res());
    await controller.exportReportPdf('coop-1', 'capital-statement', params, user, res());

    expect(controller.reportsService.getCapitalStatement).toHaveBeenCalledWith(
      'coop-1',
      '2024-01-01',
      '2024-12-31',
      expected,
    );
    expect(controller.reportsService.exportReport).toHaveBeenCalledWith(
      'coop-1',
      'capital-statement',
      params,
      expected,
    );
    expect(controller.reportsService.generatePdf).toHaveBeenCalledWith(
      'coop-1',
      'capital-statement',
      params,
      expected,
    );
  });
});

describe('AdminController report file exports', () => {
  function build() {
    const controller = Object.create(AdminController.prototype) as any;
    controller.reportsService = {
      exportReport: jest.fn(async (_coopId: string, type: string) =>
        type === 'capital-export'
          ? { data: {}, csv: 'a,b', filename: 'capital-export-2024-01-01-2024-12-31.csv' }
          : { data: {}, csv: 'a,b' },
      ),
      exportReportXlsx: jest.fn(async () => ({
        buffer: Buffer.from('xlsx'),
        filename: 'capital-export-2024-01-01-2024-12-31.xlsx',
      })),
    };
    const res = { setHeader: jest.fn(), send: jest.fn() };
    return { controller, res };
  }
  const reportsUser = {
    role: 'COOP_ADMIN',
    coopPermissions: { 'coop-1': { canViewReports: true } },
  };

  it('XLSX: spreadsheet content type and the period file name', async () => {
    const { controller, res } = build();
    const params = { from: '2024-01-01', to: '2024-12-31' };

    await controller.exportReportXlsx('coop-1', 'capital-export', params, reportsUser, res);

    expect(controller.reportsService.exportReportXlsx).toHaveBeenCalledWith(
      'coop-1',
      'capital-export',
      params,
    );
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      'attachment; filename="capital-export-2024-01-01-2024-12-31.xlsx"',
    );
    expect(res.send).toHaveBeenCalledWith(Buffer.from('xlsx'));
  });

  it('XLSX: needs canViewReports', async () => {
    const { controller, res } = build();
    const user = { role: 'COOP_ADMIN', coopPermissions: { 'coop-1': { canViewReports: false } } };

    await expect(
      controller.exportReportXlsx('coop-1', 'capital-export', {}, user, res),
    ).rejects.toThrow('Insufficient permissions');
    expect(controller.reportsService.exportReportXlsx).not.toHaveBeenCalled();
  });

  it('CSV: capital-export uses the server file name, other reports keep theirs', async () => {
    const { controller, res } = build();

    await controller.exportReportCsv('coop-1', 'capital-export', {}, reportsUser, res);
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      'attachment; filename="capital-export-2024-01-01-2024-12-31.csv"',
    );

    res.setHeader.mockClear();
    await controller.exportReportCsv('coop-1', 'capital-statement', {}, reportsUser, res);
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      expect.stringMatching(/^attachment; filename="capital-statement-\d+\.csv"$/),
    );
  });
});
