import { PrismaClient } from '@opencoop/database';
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
import { insertChainedEntries } from './register-test-utils';

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describeDb('HoldingsAsOfService (database)', () => {
  let prisma: PrismaClient;
  let service: HoldingsAsOfService;

  let coopA: string;
  let coopB: string;
  let clsB: string;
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
    clsB = (await createTestShareClass(prisma, coopB)).id;
    a1 = (await createTestShareholder(prisma, coopA)).id;
    a2 = (await createTestShareholder(prisma, coopA)).id;
    b1 = (await createTestShareholder(prisma, coopB)).id;

    const created = await insertChainedEntries(prisma, coopA, [
      {
        entryType: 'ISSUE',
        effectiveDate: d('2024-01-01'),
        recordedAt: d('2024-01-01'),
        shareholderId: a1,
        shareClassId: clsA,
        quantity: 10,
        amount: 100,
        lotId: 'lot-a1',
      },
      {
        entryType: 'PAYMENT',
        effectiveDate: d('2024-01-10'),
        recordedAt: d('2024-01-10'),
        shareholderId: a1,
        shareClassId: clsA,
        amount: 100,
        lotId: 'lot-a1',
      },
      {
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
        lotId: 'lot-a1',
        counterpartyLotId: 'lot-a2',
        groupId: 'transfer-1',
      },
      // Backdated: recorded on 2 June, effective 1 February.
      {
        entryType: 'ISSUE',
        effectiveDate: d('2024-02-01'),
        recordedAt: d('2024-06-02'),
        shareholderId: a1,
        shareClassId: clsA,
        quantity: 5,
        amount: 50,
      },
    ]);
    wrongId = created[3].id;
    // Written with other parties than its target on purpose: matching goes via `corrects`.
    await insertChainedEntries(prisma, coopA, [
      {
        entryType: 'CORRECTION',
        effectiveDate: d('2024-02-01'),
        recordedAt: d('2024-07-01'),
        shareholderId: a2,
        shareClassId: clsA,
        correctsEntryId: wrongId,
      },
    ]);

    await insertChainedEntries(prisma, coopB, [
      {
        entryType: 'ISSUE',
        effectiveDate: d('2024-01-01'),
        shareholderId: b1,
        shareClassId: clsB,
        quantity: 77,
        amount: 770,
      },
    ]);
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
    expect(result.lastSequenceNumber).toBe(1);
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

  it('reads effectiveDate as a day and normalises asOf to its Brussels day', async () => {
    // 22:30 UTC on 31 May is 00:30 on 1 June in Brussels (CEST): the transfer counts.
    const onTransferDay = await service.getMemberHoldingAsOf(
      coopA,
      a2,
      new Date('2024-05-31T22:30:00Z'),
    );
    expect(onTransferDay).toMatchObject({ isMember: true, memberSince: d('2024-06-01') });
    const dayBefore = await service.getMemberHoldingAsOf(
      coopA,
      a2,
      new Date('2024-05-31T21:30:00Z'),
    );
    expect(dayBefore?.isMember).toBe(false);
  });

  it('applies the correction once known, and not in a knownAt view before it', async () => {
    const now = await service.getMemberHoldingAsOf(coopA, a1, d('2024-02-15'));
    expect(now?.totalShares).toBe(10);
    const then = await service.getHoldingsAsOf(coopA, d('2024-02-15'), {
      knownAt: d('2024-06-15'),
      shareholderIds: [a1],
    });
    expect(then.members[0].totalShares).toBe(15);
    expect(then.lastSequenceNumber).toBe(4);

    const views = await service.getEntriesAsOf(coopA, d('2024-12-31'), { shareholderIds: [a1] });
    expect(views.find((v) => v.id === wrongId)?.reversed).toBe(true);
    expect(views.map((v) => v.sequenceNumber)).toEqual([1, 2, 3, 4, 5]);
    expect(views[2]).toMatchObject({
      lotId: 'lot-a1',
      counterpartyLotId: 'lot-a2',
      groupId: 'transfer-1',
    });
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

  it('insertChainedEntries continues an existing chain', async () => {
    const [second] = await insertChainedEntries(prisma, coopB, [
      {
        entryType: 'PAYMENT',
        effectiveDate: d('2024-02-01'),
        shareholderId: b1,
        shareClassId: clsB,
        amount: 770,
      },
    ]);
    const first = await prisma.registerEntry.findFirstOrThrow({
      where: { coopId: coopB, sequenceNumber: 1 },
    });
    expect(second.sequenceNumber).toBe(2);
    expect(second.previousHash).toBe(first.entryHash);
    expect(second.recordedAt.getTime()).toBeGreaterThan(first.recordedAt.getTime());
    expect(second.entryHash).toMatch(/^[0-9a-f]{64}$/);
  });
});
