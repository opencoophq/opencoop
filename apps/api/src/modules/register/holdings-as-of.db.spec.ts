import { Prisma, PrismaClient } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';
import {
  cleanupTestCoops,
  createTestCoop,
  createTestPrisma,
  createTestShareClass,
  createTestShareholder,
  describeDb,
} from '../../test-utils/test-db';
import { HoldingsAsOfService } from './holdings-as-of.service';

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describeDb('HoldingsAsOfService (database)', () => {
  let prisma: PrismaClient;
  let service: HoldingsAsOfService;
  const sequence = new Map<string, number>();

  async function insert(
    coopId: string,
    data: Omit<
      Prisma.RegisterEntryUncheckedCreateInput,
      'coopId' | 'sequenceNumber' | 'actorType' | 'origin' | 'sourceType' | 'entryHash'
    >,
  ) {
    const next = (sequence.get(coopId) ?? 0) + 1;
    sequence.set(coopId, next);
    return prisma.registerEntry.create({
      data: {
        coopId,
        sequenceNumber: next,
        actorType: 'SYSTEM',
        origin: 'LIVE',
        sourceType: 'MANUAL',
        entryHash: 'a'.repeat(64),
        ...data,
      },
    });
  }

  let coopA: string;
  let coopB: string;
  let a1: string;
  let a2: string;
  let b1: string;
  let wrongId: string;

  beforeAll(async () => {
    prisma = createTestPrisma();
    await cleanupTestCoops(prisma);
    service = new HoldingsAsOfService(prisma as unknown as PrismaService);

    coopA = (await createTestCoop(prisma)).id;
    coopB = (await createTestCoop(prisma)).id;
    const clsA = (await createTestShareClass(prisma, coopA)).id;
    const clsB = (await createTestShareClass(prisma, coopB)).id;
    a1 = (await createTestShareholder(prisma, coopA)).id;
    a2 = (await createTestShareholder(prisma, coopA)).id;
    b1 = (await createTestShareholder(prisma, coopB)).id;

    await insert(coopA, {
      entryType: 'ISSUE',
      effectiveDate: d('2024-01-01'),
      recordedAt: d('2024-01-01'),
      shareholderId: a1,
      shareClassId: clsA,
      quantity: 10,
      amount: 100,
    });
    await insert(coopA, {
      entryType: 'PAYMENT',
      effectiveDate: d('2024-01-10'),
      recordedAt: d('2024-01-10'),
      shareholderId: a1,
      shareClassId: clsA,
      amount: 100,
    });
    await insert(coopA, {
      entryType: 'TRANSFER',
      effectiveDate: d('2024-06-01'),
      recordedAt: d('2024-06-01'),
      shareholderId: a1,
      counterpartyShareholderId: a2,
      shareClassId: clsA,
      quantity: 4,
      pricePerShare: 10,
      amount: 40,
      paidInAmount: 40,
      transferReason: 'GIFT',
    });
    wrongId = (
      await insert(coopA, {
        entryType: 'ISSUE',
        effectiveDate: d('2024-02-01'),
        recordedAt: d('2024-02-01'),
        shareholderId: a1,
        shareClassId: clsA,
        quantity: 5,
        amount: 50,
      })
    ).id;
    // Written with other parties than its target on purpose: matching goes via `corrects`.
    await insert(coopA, {
      entryType: 'CORRECTION',
      effectiveDate: d('2024-02-01'),
      recordedAt: d('2024-03-01'),
      shareholderId: a2,
      shareClassId: clsA,
      correctsEntryId: wrongId,
    });

    await insert(coopB, {
      entryType: 'ISSUE',
      effectiveDate: d('2024-01-01'),
      recordedAt: d('2024-01-01'),
      shareholderId: b1,
      shareClassId: clsB,
      quantity: 77,
      amount: 770,
    });
  });

  afterAll(async () => {
    await cleanupTestCoops(prisma);
    await prisma.$disconnect();
  });

  it('coop A sees only its own members and the right holdings', async () => {
    const result = await service.getHoldingsAsOf(coopA, d('2024-12-31'));
    const byId = new Map(result.members.map((m) => [m.shareholderId, m]));
    expect([...byId.keys()].sort()).toEqual([a1, a2].sort());
    expect(byId.get(a1)).toMatchObject({
      totalShares: 6,
      totalSubscribedAmount: 60,
      totalPaidInAmount: 60,
    });
    expect(byId.get(a2)).toMatchObject({
      isMember: true,
      memberSince: d('2024-06-01'),
      totalShares: 4,
      totalPaidInAmount: 40,
    });
    expect(result.classTotals.map((c) => c.shares)).toEqual([10]);
    expect(result.lastSequenceNumber).toBe(5);
  });

  it('coop B never sees coop A entries', async () => {
    const result = await service.getHoldingsAsOf(coopB, d('2024-12-31'));
    expect(result.members.map((m) => m.shareholderId)).toEqual([b1]);
    expect(result.members[0].totalShares).toBe(77);
    const entries = await service.getEntriesAsOf(coopB, d('2024-12-31'));
    expect(entries.map((e) => e.shareholderId)).toEqual([b1]);
  });

  it('a shareholder id of coop B gives null or nothing in coop A', async () => {
    await expect(service.getMemberHoldingAsOf(coopA, b1, d('2024-12-31'))).resolves.toBeNull();
    await expect(service.getMembershipHistory(coopA, b1)).resolves.toEqual([]);
    const scoped = await service.getHoldingsAsOf(coopA, d('2024-12-31'), {
      shareholderIds: [b1],
    });
    expect(scoped.members).toEqual([]);
  });

  it('applies the correction once known, and not in a knownAt view before it', async () => {
    const now = await service.getMemberHoldingAsOf(coopA, a1, d('2024-02-15'));
    expect(now?.totalShares).toBe(10);
    const then = await service.getMemberHoldingAsOf(coopA, a1, d('2024-02-15'), {
      knownAt: d('2024-02-20'),
    });
    expect(then?.totalShares).toBe(15);

    const views = await service.getEntriesAsOf(coopA, d('2024-12-31'), { shareholderIds: [a1] });
    expect(views.find((v) => v.id === wrongId)?.reversed).toBe(true);
    expect(views.map((v) => v.sequenceNumber)).toEqual([1, 2, 3, 4, 5]);
  });

  it('membership history and voting basis come from the register', async () => {
    await expect(service.getMembershipHistory(coopA, a2)).resolves.toEqual([
      { from: d('2024-06-01'), to: null },
    ]);
    const basis = await service.getVotingBasisAsOf(coopA, d('2024-12-31'), {
      shareholderIds: [a1],
    });
    expect(basis).toEqual([
      {
        shareholderId: a1,
        isMember: true,
        votingShares: 6,
        fullyPaidVotingShares: 6,
        unpaidAmountOnVotingShares: 0,
        deceasedAt: null,
      },
    ]);
  });
});
