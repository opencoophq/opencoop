jest.mock('@react-pdf/renderer', () => ({ renderToBuffer: jest.fn() }));
jest.mock('@opencoop/pdf-templates', () => ({ ShareholderRegisterReport: () => null }));

import { renderToBuffer } from '@react-pdf/renderer';
import { ReportsService } from './reports.service';

describe('ReportsService.exportReport capital-statement', () => {
  afterEach(() => jest.useRealTimers());

  function build() {
    const service = new ReportsService({} as any, {} as any);
    const spy = jest
      .spyOn(service, 'getCapitalStatement')
      .mockResolvedValue({ movements: [] } as any);
    return { service, spy };
  }

  it('defaults a missing range to this year so no Invalid Date reaches SQL', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-09T10:00:00Z'));
    const { service, spy } = build();

    await service.exportReport('coop-1', 'capital-statement', {}, true);

    expect(spy).toHaveBeenCalledWith('coop-1', '2026-01-01', '2026-11-09');
  });

  it('keeps an explicit range', async () => {
    const { service, spy } = build();

    await service.exportReport(
      'coop-1',
      'capital-statement',
      { from: '2025-02-01', to: '2025-03-01' },
      true,
    );

    expect(spy).toHaveBeenCalledWith('coop-1', '2025-02-01', '2025-03-01');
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

  function build(formalRegisterEnabled: boolean) {
    const prisma = {
      coop: {
        findUnique: jest.fn(async () => ({ name: 'Voorbeeld CV', formalRegisterEnabled })),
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
      service: new ReportsService(prisma as any, holdings as any),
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
