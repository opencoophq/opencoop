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
