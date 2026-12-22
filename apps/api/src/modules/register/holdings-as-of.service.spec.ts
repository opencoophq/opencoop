import { Prisma } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';
import { HoldingsAsOfService } from './holdings-as-of.service';

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const dec = (v: number) => new Prisma.Decimal(v);

interface Where {
  coopId?: string;
  id?: string | { in: string[] };
  effectiveDate?: { lte: Date };
  recordedAt?: { lte: Date };
  sequenceNumber?: { lte: number };
}
interface Args {
  where: Where;
}

let seq = 0;
function row(coopId: string, p: Record<string, unknown>) {
  seq += 1;
  return {
    id: `${coopId}-e${seq}`,
    coopId,
    sequenceNumber: seq,
    entryType: 'ISSUE',
    effectiveDate: d('2024-01-01'),
    recordedAt: d('2024-01-01'),
    counterpartyShareholderId: null,
    quantity: 0,
    amount: dec(0),
    paidInAmount: dec(0),
    pricePerShare: null,
    transferReason: null,
    lotId: null,
    counterpartyLotId: null,
    groupId: null,
    correctsEntryId: null,
    note: null,
    actorType: 'SYSTEM',
    actorUserId: null,
    origin: 'LIVE',
    sourceType: 'MANUAL',
    sourceId: null,
    sourceRevision: 0,
    previousHash: null,
    entryHash: 'a'.repeat(64),
    ...p,
  };
}

const idMatches = (where: Where, id: string) =>
  where.id === undefined ||
  (typeof where.id === 'string' ? where.id === id : where.id.in.includes(id));

describe('HoldingsAsOfService (mocked Prisma, tenant isolation)', () => {
  let service: HoldingsAsOfService;
  let prisma: {
    registerEntry: { findMany: jest.Mock; findFirst: jest.Mock };
    shareClass: { findMany: jest.Mock };
    shareholder: { findMany: jest.Mock; findFirst: jest.Mock };
  };

  const shareholders = [
    { id: 'a1', coopId: 'coopA', memberNumber: 2, deceasedAt: null },
    { id: 'a2', coopId: 'coopA', memberNumber: 1, deceasedAt: null },
    { id: 'b1', coopId: 'coopB', memberNumber: 1, deceasedAt: null },
  ];
  const shareClasses = [
    {
      id: 'clsA',
      coopId: 'coopA',
      code: 'A',
      name: 'A',
      hasVotingRights: true,
      pricePerShare: dec(10),
    },
    {
      id: 'clsB',
      coopId: 'coopB',
      code: 'A',
      name: 'A',
      hasVotingRights: true,
      pricePerShare: dec(10),
    },
  ];
  let entries: ReturnType<typeof row>[];

  beforeEach(() => {
    seq = 0;
    entries = [
      row('coopA', { shareholderId: 'a1', shareClassId: 'clsA', quantity: 10, amount: dec(100) }),
      row('coopA', {
        entryType: 'PAYMENT',
        shareholderId: 'a1',
        shareClassId: 'clsA',
        amount: dec(60.5),
      }),
      row('coopA', { shareholderId: 'a2', shareClassId: 'clsA', quantity: 1, amount: dec(10) }),
      row('coopB', { shareholderId: 'b1', shareClassId: 'clsB', quantity: 99, amount: dec(990) }),
    ];
    const byCoop = <T extends { coopId: string; id: string }>(rows: T[], where: Where) =>
      rows.filter((r) => r.coopId === where.coopId && idMatches(where, r.id));
    prisma = {
      registerEntry: {
        findMany: jest.fn(async ({ where }: Args) =>
          byCoop(entries, where).filter(
            (e) =>
              (!where.effectiveDate || e.effectiveDate <= where.effectiveDate.lte) &&
              (!where.sequenceNumber || e.sequenceNumber <= where.sequenceNumber.lte),
          ),
        ),
        findFirst: jest.fn(async ({ where }: Args) => {
          const recorded = byCoop(entries, where).filter(
            (e) => !where.recordedAt || e.recordedAt <= where.recordedAt.lte,
          );
          return recorded.sort((a, b) => b.sequenceNumber - a.sequenceNumber)[0] ?? null;
        }),
      },
      shareClass: { findMany: jest.fn(async ({ where }: Args) => byCoop(shareClasses, where)) },
      shareholder: {
        findMany: jest.fn(async ({ where }: Args) => byCoop(shareholders, where)),
        findFirst: jest.fn(async ({ where }: Args) => byCoop(shareholders, where)[0] ?? null),
      },
    };
    service = new HoldingsAsOfService(prisma as unknown as PrismaService);
  });

  function expectEveryQueryScopedTo(coopId: string) {
    const calls = [
      ...prisma.registerEntry.findMany.mock.calls,
      ...prisma.registerEntry.findFirst.mock.calls,
      ...prisma.shareClass.findMany.mock.calls,
      ...prisma.shareholder.findMany.mock.calls,
      ...prisma.shareholder.findFirst.mock.calls,
    ] as Args[][];
    expect(calls.length).toBeGreaterThan(0);
    for (const [args] of calls) expect(args.where.coopId).toBe(coopId);
  }

  it('returns only the coop own members, sorted by member number, with totals', async () => {
    const result = await service.getHoldingsAsOf('coopA', d('2024-06-01'));
    expect(result.members.map((m) => m.shareholderId)).toEqual(['a2', 'a1']);
    expect(result.members[1]).toMatchObject({
      totalShares: 10,
      totalSubscribedAmount: 100,
      totalPaidInAmount: 60.5,
    });
    expect(result.classTotals).toEqual([
      expect.objectContaining({ shareClassId: 'clsA', shares: 11, subscribedAmount: 110 }),
    ]);
    expect(result.lastSequenceNumber).toBe(3);
    expect(result.coopId).toBe('coopA');
    expect(result.members[0]).not.toHaveProperty('heldSharesBefore');
    expectEveryQueryScopedTo('coopA');
  });

  it('resolves knownAt to a sequence cut-off and asOf to its Brussels day', async () => {
    const knownAt = d('2024-03-01');
    // 23:30 UTC on 31 May is 01:30 on 1 June in Brussels.
    const result = await service.getHoldingsAsOf('coopA', new Date('2024-05-31T23:30:00Z'), {
      knownAt,
    });
    expect(result.knownAt).toBe(knownAt);
    expect(result.asOf).toEqual(d('2024-06-01'));
    expect(result.lastSequenceNumber).toBe(3);
    expect(prisma.registerEntry.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { coopId: 'coopA', recordedAt: { lte: knownAt } } }),
    );
    expect(prisma.registerEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          coopId: 'coopA',
          effectiveDate: { lte: d('2024-06-01') },
          sequenceNumber: { lte: 3 },
        }),
      }),
    );
  });

  it('maxSequenceNumber caps the cut-off for every read', async () => {
    const holdings = await service.getHoldingsAsOf('coopA', d('2024-06-01'), {
      maxSequenceNumber: 2,
    });
    expect(holdings.lastSequenceNumber).toBe(2);
    expect(holdings.members.map((m) => m.shareholderId)).toEqual(['a1']);

    const entries = await service.getEntriesAsOf('coopA', d('2024-06-01'), {
      maxSequenceNumber: 2,
    });
    expect(entries.map((e) => e.sequenceNumber)).toEqual([1, 2]);

    const basis = await service.getVotingBasisAsOf('coopA', d('2024-06-01'), {
      maxSequenceNumber: 1,
    });
    expect(basis.map((b) => b.shareholderId)).toEqual(['a1']);
  });

  it('the lower of the knownAt cut-off and maxSequenceNumber wins', async () => {
    entries[2].recordedAt = d('2024-05-01');
    const holdings = await service.getHoldingsAsOf('coopA', d('2024-06-01'), {
      knownAt: d('2024-03-01'),
      maxSequenceNumber: 3,
    });
    expect(holdings.lastSequenceNumber).toBe(2);
  });

  it('without knownAt, the cut-off ignores recordedAt: the app clock cannot drop entries', async () => {
    // The database clock runs ahead of the app clock: the last entry looks recorded "later".
    entries[2].recordedAt = new Date(Date.now() + 60 * 60 * 1000);
    const holdings = await service.getHoldingsAsOf('coopA', d('2024-06-01'), {
      maxSequenceNumber: 3,
    });
    expect(holdings.lastSequenceNumber).toBe(3);
    const entriesRead = await service.getEntriesAsOf('coopA', d('2024-06-01'), {
      maxSequenceNumber: 3,
    });
    expect(entriesRead.map((e) => e.sequenceNumber)).toEqual([1, 2, 3]);
    for (const [args] of prisma.registerEntry.findFirst.mock.calls as [Args][]) {
      expect(args.where).not.toHaveProperty('recordedAt');
    }
  });

  it('counts an entry effective on the Brussels day of the asOf instant', async () => {
    entries.push(
      row('coopA', {
        shareholderId: 'a2',
        shareClassId: 'clsA',
        quantity: 5,
        amount: dec(50),
        effectiveDate: d('2024-03-01'),
      }),
    );
    // 23:30 UTC on 29 Feb is 00:30 on 1 March in Brussels (CET).
    const inside = await service.getMemberHoldingAsOf(
      'coopA',
      'a2',
      new Date('2024-02-29T23:30:00Z'),
    );
    expect(inside?.totalShares).toBe(6);
    const before = await service.getMemberHoldingAsOf(
      'coopA',
      'a2',
      new Date('2024-02-29T22:30:00Z'),
    );
    expect(before?.totalShares).toBe(1);
  });

  it('ignores shareholder ids from another coop', async () => {
    const result = await service.getHoldingsAsOf('coopA', d('2024-06-01'), {
      shareholderIds: ['a1', 'b1'],
    });
    expect(result.members.map((m) => m.shareholderId)).toEqual(['a1']);
    expect(result.classTotals[0].shares).toBe(10);
    expectEveryQueryScopedTo('coopA');
  });

  it('returns nothing when every requested id belongs to another coop', async () => {
    const result = await service.getHoldingsAsOf('coopA', d('2024-06-01'), {
      shareholderIds: ['b1'],
    });
    expect(result.members).toEqual([]);
    // The cut-off is the coop's register prefix, not a per-member maximum.
    expect(result.lastSequenceNumber).toBe(3);
    expectEveryQueryScopedTo('coopA');
  });

  it('getMemberHoldingAsOf returns null for a shareholder of another coop', async () => {
    await expect(service.getMemberHoldingAsOf('coopA', 'b1', d('2024-06-01'))).resolves.toBeNull();
    expect(prisma.registerEntry.findMany).not.toHaveBeenCalled();
    expectEveryQueryScopedTo('coopA');
  });

  it('getMemberHoldingAsOf returns an empty holding for a coop member without entries yet', async () => {
    const result = await service.getMemberHoldingAsOf('coopA', 'a1', d('2023-01-01'));
    expect(result).toMatchObject({
      shareholderId: 'a1',
      isMember: false,
      memberSince: null,
      classes: [],
      totalShares: 0,
    });
  });

  it('getMembershipHistory is empty for a shareholder of another coop', async () => {
    await expect(service.getMembershipHistory('coopA', 'b1')).resolves.toEqual([]);
    expectEveryQueryScopedTo('coopA');
  });

  it('getMembershipHistory returns the open period of a coop member', async () => {
    await expect(service.getMembershipHistory('coopA', 'a1')).resolves.toEqual([
      { from: d('2024-01-01'), to: null },
    ]);
    expectEveryQueryScopedTo('coopA');
  });

  it('getVotingBasisAsOf is scoped to the coop', async () => {
    const basis = await service.getVotingBasisAsOf('coopB', d('2024-06-01'));
    expect(basis).toEqual([
      {
        shareholderId: 'b1',
        isMember: true,
        votingShares: 99,
        fullyPaidVotingShares: 0,
        unpaidAmountOnVotingShares: 990,
        deceasedAt: null,
      },
    ]);
    expectEveryQueryScopedTo('coopB');
  });

  it('getEntriesAsOf maps decimals to numbers and never returns another coop rows', async () => {
    const views = await service.getEntriesAsOf('coopA', d('2024-06-01'));
    expect(views.map((v) => v.id)).toEqual(['coopA-e1', 'coopA-e2', 'coopA-e3']);
    expect(views[1]).toMatchObject({
      amount: 60.5,
      paidInAmount: 0,
      reversed: false,
      lotId: null,
      counterpartyLotId: null,
      groupId: null,
    });
    expectEveryQueryScopedTo('coopA');
  });

  it('getEntriesAsOf flags an entry reversed by a counting correction', async () => {
    entries.push(
      row('coopA', {
        entryType: 'CORRECTION',
        shareholderId: 'a2',
        shareClassId: 'clsA',
        correctsEntryId: 'coopA-e3',
        recordedAt: d('2024-05-01'),
      }),
    );
    const views = await service.getEntriesAsOf('coopA', d('2024-06-01'));
    expect(views.find((v) => v.id === 'coopA-e3')?.reversed).toBe(true);
    const before = await service.getEntriesAsOf('coopA', d('2024-06-01'), {
      knownAt: d('2024-04-01'),
    });
    expect(before.find((v) => v.id === 'coopA-e3')?.reversed).toBe(false);
    const holdings = await service.getHoldingsAsOf('coopA', d('2024-06-01'));
    expect(holdings.members.map((m) => m.shareholderId)).toEqual(['a1']);
  });
});
