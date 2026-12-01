import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { CapitalExportService, capitalExportState } from './capital-export.service';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);

type CoopFlags = {
  formalRegisterEnabled: boolean;
  capitalExportEnabled: boolean;
  registerInitialisedAt: Date | null;
};

function build(coop: CoopFlags | null) {
  const prisma = {
    coop: { findUnique: jest.fn(async () => coop) },
    shareClass: {
      findMany: jest.fn(async () => [{ id: 'cls-a', code: 'A', name: 'Gewoon' }]),
    },
    shareholder: {
      findMany: jest.fn(async () => [
        { id: 'sh-1', memberNumber: 1 },
        { id: 'sh-2', memberNumber: null },
      ]),
    },
  };
  const member = (shares: number, subscribed: number, paidIn: number) => ({
    shareholderId: 'sh-1',
    classes: [
      {
        shareClassId: 'cls-a',
        shares,
        subscribedAmount: subscribed,
        paidInAmount: paidIn,
      },
    ],
  });
  const holdings = {
    getHoldingsAsOf: jest.fn(async (_coopId: string, asOf: Date) =>
      asOf.getTime() === d('2024-12-31').getTime()
        ? { lastSequenceNumber: 42, members: [member(10, 100, 100)] }
        : { lastSequenceNumber: 42, members: [member(10, 100, 0)] },
    ),
    getEntriesAsOf: jest.fn(async () => [
      {
        id: 'e1',
        sequenceNumber: 1,
        entryType: 'ISSUE',
        effectiveDate: d('2023-06-01'),
        shareholderId: 'sh-1',
        counterpartyShareholderId: null,
        shareClassId: 'cls-a',
        quantity: 10,
        amount: 100,
        paidInAmount: 0,
        pricePerShare: 10,
        transferReason: null,
        correctsEntryId: null,
      },
      {
        id: 'e2',
        sequenceNumber: 2,
        entryType: 'PAYMENT',
        effectiveDate: d('2024-02-01'),
        shareholderId: 'sh-1',
        counterpartyShareholderId: 'sh-2',
        shareClassId: 'cls-a',
        quantity: 0,
        amount: 100,
        paidInAmount: 0,
        pricePerShare: null,
        transferReason: null,
        correctsEntryId: null,
      },
    ]),
  };
  const service = new CapitalExportService(prisma as never, holdings as never);
  return { service, prisma, holdings };
}

const INITIALISED = new Date('2026-11-29T12:00:00.000Z');
const ON = {
  formalRegisterEnabled: true,
  capitalExportEnabled: true,
  registerInitialisedAt: INITIALISED,
};

describe('CapitalExportService.getStatement', () => {
  it('pins every register read to the closing read sequence number', async () => {
    const { service, holdings } = build(ON);

    const out = await service.getStatement('coop-1', '2024-01-01', '2024-12-31');

    expect(holdings.getHoldingsAsOf).toHaveBeenNthCalledWith(1, 'coop-1', d('2024-12-31'), {
      includeFormerMembers: true,
    });
    expect(holdings.getHoldingsAsOf).toHaveBeenNthCalledWith(2, 'coop-1', d('2023-12-31'), {
      includeFormerMembers: true,
      maxSequenceNumber: 42,
    });
    expect(holdings.getEntriesAsOf).toHaveBeenCalledWith('coop-1', d('2024-12-31'), {
      maxSequenceNumber: 42,
    });
    expect(out.lastSequenceNumber).toBe(42);
    expect(out.rows).toEqual([
      expect.objectContaining({ entryType: 'PAYMENT', memberRef: '1', paidIn: 100 }),
    ]);
    expect(out.classes[0]).toMatchObject({
      opening: { shares: 10, subscribed: 100, paidIn: 0 },
      closing: { shares: 10, subscribed: 100, paidIn: 100 },
      reconciled: true,
    });
    expect(out.reconciled).toBe(true);
  });

  it('passes coopId to every prisma read', async () => {
    const { service, prisma } = build(ON);

    await service.getStatement('coop-1', '2024-01-01', '2024-12-31');

    expect(prisma.coop.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'coop-1' } }),
    );
    expect(prisma.shareClass.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { coopId: 'coop-1' } }),
    );
    expect(prisma.shareholder.findMany).toHaveBeenCalledWith({
      where: { coopId: 'coop-1', id: { in: ['sh-1', 'sh-2'] } },
      select: { id: true, memberNumber: true },
    });
  });

  it.each([
    ['capital export off', { ...ON, capitalExportEnabled: false }],
    ['formal register off', { ...ON, formalRegisterEnabled: false }],
    [
      'both off and not initialised',
      { ...ON, formalRegisterEnabled: false, registerInitialisedAt: null },
    ],
    ['no coop', null],
  ])('%s: 404 and no register read', async (_label, coop) => {
    const { service, holdings } = build(coop);

    await expect(service.getStatement('coop-1', '2024-01-01', '2024-12-31')).rejects.toThrow(
      new NotFoundException('Capital export is not enabled for this coop'),
    );
    expect(holdings.getHoldingsAsOf).not.toHaveBeenCalled();
  });

  it('flags on but the register not initialised: 409 and no register read', async () => {
    const { service, holdings, prisma } = build({ ...ON, registerInitialisedAt: null });

    await expect(service.getStatement('coop-1', '2024-01-01', '2024-12-31')).rejects.toThrow(
      new ConflictException('Register not initialised for this coop; run the backfill first'),
    );
    expect(prisma.coop.findUnique).toHaveBeenCalledWith({
      where: { id: 'coop-1' },
      select: {
        formalRegisterEnabled: true,
        capitalExportEnabled: true,
        registerInitialisedAt: true,
      },
    });
    expect(holdings.getHoldingsAsOf).not.toHaveBeenCalled();
    expect(holdings.getEntriesAsOf).not.toHaveBeenCalled();
  });

  it('from after to: 400', async () => {
    const { service, holdings } = build(ON);
    await expect(service.getStatement('coop-1', '2024-12-31', '2024-01-01')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(holdings.getHoldingsAsOf).not.toHaveBeenCalled();
  });

  it.each(['2024-02-30', '2024/01/01', ''])('invalid day %p: 400', async (day) => {
    const { service } = build(ON);
    await expect(service.getStatement('coop-1', day, '2024-12-31')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('an ISO instant (MCP input) counts as its Brussels day', async () => {
    const { service, holdings } = build(ON);
    // 23:30 UTC on 31 Dec is already 1 Jan in Brussels.
    const out = await service.getStatement(
      'coop-1',
      '2023-12-31T23:30:00Z',
      '2024-12-31T10:00:00+01:00',
    );
    expect(out.from).toBe('2024-01-01');
    expect(out.to).toBe('2024-12-31');
    expect(holdings.getHoldingsAsOf.mock.calls[0][1]).toEqual(d('2024-12-31'));
  });

  it('a single-day period is allowed', async () => {
    const { service } = build(ON);
    const out = await service.getStatement('coop-1', '2024-12-31', '2024-12-31');
    expect(out.from).toBe('2024-12-31');
    expect(out.to).toBe('2024-12-31');
  });
});

describe('capitalExportState', () => {
  it.each([
    [null, 'off'],
    [{ ...ON, capitalExportEnabled: false }, 'off'],
    [{ ...ON, formalRegisterEnabled: false }, 'off'],
    [{ ...ON, capitalExportEnabled: false, registerInitialisedAt: null }, 'off'],
    [{ ...ON, registerInitialisedAt: null }, 'not-initialised'],
    [ON, 'on'],
  ])('%p → %s', (coop, expected) => {
    expect(capitalExportState(coop)).toBe(expected);
  });
});
