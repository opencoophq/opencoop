jest.mock('@react-pdf/renderer', () => ({ renderToBuffer: jest.fn() }));
jest.mock('@opencoop/pdf-templates', () => ({}));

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

    await service.exportReport('coop-1', 'capital-statement', {});

    expect(spy).toHaveBeenCalledWith('coop-1', '2026-01-01', '2026-11-09');
  });

  it('keeps an explicit range', async () => {
    const { service, spy } = build();

    await service.exportReport('coop-1', 'capital-statement', {
      from: '2025-02-01',
      to: '2025-03-01',
    });

    expect(spy).toHaveBeenCalledWith('coop-1', '2025-02-01', '2025-03-01');
  });
});

describe('ReportsService.getShareholderRegister', () => {
  const ACTIVE_ROW = {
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

  function build(formalRegisterEnabled: boolean) {
    const prisma = {
      coop: { findUnique: jest.fn(async () => ({ formalRegisterEnabled })) },
      shareholder: {
        findMany: jest.fn(async (args: any) =>
          args.include
            ? [ACTIVE_ROW]
            : [
                {
                  id: 'sh-2',
                  type: 'COMPANY',
                  firstName: null,
                  lastName: null,
                  companyName: 'Fictief BV',
                  email: null,
                },
                {
                  id: 'sh-1',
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
    const out = await service.getShareholderRegister('coop-1', '2024-12-31');
    expect(holdings.getHoldingsAsOf).not.toHaveBeenCalled();
    expect(prisma.shareholder.findMany.mock.calls[0][0]).toMatchObject({
      where: { coopId: 'coop-1', status: 'ACTIVE' },
    });
    expect(out).toEqual({
      shareholders: [
        {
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
    await service.getShareholderRegister('coop-1');
    expect(holdings.getHoldingsAsOf).not.toHaveBeenCalled();
    expect(prisma.coop.findUnique).not.toHaveBeenCalled();
  });

  it('flag on with a date: members and holdings on that day from the register', async () => {
    const { service, prisma, holdings } = build(true);
    const out = await service.getShareholderRegister('coop-1', '2024-12-31');
    expect(holdings.getHoldingsAsOf).toHaveBeenCalledWith(
      'coop-1',
      new Date('2024-12-31T00:00:00Z'),
    );
    expect(prisma.shareholder.findMany.mock.calls[0][0].where).toEqual({
      coopId: 'coop-1',
      id: { in: ['sh-1', 'sh-2'] },
    });
    expect(out.shareholders).toEqual([
      {
        name: 'Fictief BV',
        type: 'COMPANY',
        email: null,
        status: 'ACTIVE',
        shareCount: 10,
        totalValue: 400,
        joinDate: new Date('2022-01-01T00:00:00Z'),
      },
      {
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

  it('flag on with an invalid date: 400', async () => {
    const { service } = build(true);
    await expect(service.getShareholderRegister('coop-1', 'not-a-date')).rejects.toMatchObject({
      status: 400,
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
        exitValue: null,
        repaid: null,
        counterpartyMemberRef: '2',
        transferReason: 'GIFT',
        correctsSequenceNumber: null,
      },
      {
        date: '2024-03-01',
        sequenceNumber: 5,
        entryType: 'TRANSFER',
        shareholderId: 'sh-2',
        memberRef: '2',
        shareClassId: 'cls-a',
        shareClassCode: 'A',
        shares: 4,
        subscribed: 40,
        paidIn: 40,
        exitValue: null,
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

  function build(enabled: boolean) {
    const prisma = {
      coop: { findUnique: jest.fn(async () => ({ name: 'Testcoop' })) },
      shareholder: {
        findMany: jest.fn(async () => [
          { id: 'sh-1', type: 'INDIVIDUAL', firstName: 'Lou', lastName: 'Een', companyName: null },
          { id: 'sh-2', type: 'COMPANY', firstName: null, lastName: null, companyName: 'Twee BV' },
        ]),
      },
      registration: { findMany: jest.fn(async () => []) },
      $queryRaw: jest.fn(async () => [{ total: '0' }]),
    };
    const capitalExport = {
      isEnabled: jest.fn(async () => enabled),
      getStatement: jest.fn(async () => REGISTER),
    };
    const service = new ReportsService(prisma as any, {} as any, capitalExport as any);
    const timeline = jest
      .spyOn(service as any, 'computeCapitalTimelineByProject')
      .mockResolvedValue([]);
    return { service, prisma, capitalExport, timeline };
  }

  it('flag off: the legacy statement, no register read', async () => {
    const { service, prisma, capitalExport } = build(false);
    const out = await service.getCapitalStatement('coop-1', '2024-01-01', '2024-12-31');
    expect(capitalExport.isEnabled).toHaveBeenCalledWith('coop-1');
    expect(capitalExport.getStatement).not.toHaveBeenCalled();
    expect(prisma.registration.findMany).toHaveBeenCalled();
    expect(out).toEqual({
      openingBalance: 0,
      closingBalance: 0,
      movements: [],
      capitalTimeline: [],
    });
  });

  it('flag on: the legacy shape from the register, plus register', async () => {
    const { service, prisma, capitalExport, timeline } = build(true);
    const out = await service.getCapitalStatement('coop-1', '2024-01-01', '2024-12-31');

    expect(capitalExport.getStatement).toHaveBeenCalledWith('coop-1', '2024-01-01', '2024-12-31');
    expect(prisma.registration.findMany).not.toHaveBeenCalled();
    expect(prisma.shareholder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { coopId: 'coop-1', id: { in: ['sh-1', 'sh-2'] } } }),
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

  it('capital-export CSV: movements by default, summary on request, with a file name', async () => {
    const { service } = build(true);
    const movements = await service.exportReport('coop-1', 'capital-export', {
      from: '2024-01-01',
      to: '2024-12-31',
      locale: 'en',
    });
    expect(movements.csv.split('\n')[0]).toBe(
      'Date,Register no.,Member ref,Class,Type,Shares,Subscribed,Paid-in,Exit value,Repaid,Counterparty ref,Corrects register no.',
    );
    expect(movements.filename).toBe('capital-export-2024-01-01-2024-12-31.csv');

    const summary = await service.exportReport('coop-1', 'capital-export', {
      from: '2024-01-01',
      to: '2024-12-31',
      sheet: 'summary',
    });
    expect(summary.csv.split('\n')[0]).toMatch(/^Coöperatie,Testcoop/);
    expect(summary.filename).toBe('capital-export-2024-01-01-2024-12-31-summary.csv');
  });

  it('capital-export CSV with the flag off: 404 from the service', async () => {
    const { service, capitalExport } = build(false);
    capitalExport.getStatement.mockRejectedValue(
      new (jest.requireActual('@nestjs/common').NotFoundException)('off'),
    );
    await expect(
      service.exportReport('coop-1', 'capital-export', { from: '2024-01-01', to: '2024-12-31' }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('PDF, flag on: passes the register section and the locale to the template', async () => {
    const { renderToBuffer } = jest.requireMock('@react-pdf/renderer');
    renderToBuffer.mockClear();
    jest.spyOn(console, 'error').mockImplementation(() => undefined); // template is mocked away
    const { service } = build(true);
    await service.generatePdf('coop-1', 'capital-statement', {
      from: '2024-01-01',
      to: '2024-12-31',
      locale: 'fr',
    });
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
    const { service } = build(false);
    await service.generatePdf('coop-1', 'capital-statement', {
      from: '2024-01-01',
      to: '2024-12-31',
    });
    expect(renderToBuffer.mock.calls[0][0].props.register).toBeUndefined();
  });

  it('XLSX: only capital-export', async () => {
    const { service } = build(true);
    await expect(service.exportReportXlsx('coop-1', 'capital-statement', {})).rejects.toMatchObject(
      {
        status: 404,
      },
    );
  });
});
