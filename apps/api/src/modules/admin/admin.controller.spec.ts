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

describe('AdminController shareholder register report and PII', () => {
  function build() {
    const controller = Object.create(AdminController.prototype) as any;
    controller.reportsService = {
      getShareholderRegister: jest.fn().mockResolvedValue({ shareholders: [] }),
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
});
