// coops.service transitively imports @react-pdf/renderer (ESM-only) through
// documents.service; mock it before any import that could trigger the chain.
jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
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
import { CoopsService } from '../coops/coops.service';
import { HoldingsAsOfService } from '../register/holdings-as-of.service';
import { insertChainedEntries } from '../register/register-test-utils';
import { VotesService } from './votes.service';
import { VotingRulesService } from './voting-rules.service';

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const RULES = {
  formalRegisterEnabled: true,
  votingCapEnabled: true,
  votingCapPercent: 30,
  suspendVotesOnUnpaidCall: true,
} as const;

/**
 * Statutory voting rules through the real register (docs/meetings/voting-cap.md §7):
 * coop A's weights come from A's register only, and nothing of coop B enters A's D or
 * totals. Expected figures for coop A, record day 2026-05-01, cap 30 %, suspension on:
 *
 *   a1  30 paid, present, FOR                 holder a1 (total 40)  -> 13.5
 *   a2  10 paid, proxy to a1, FOR via a1      holder a1             ->  4.5
 *   a3  60 shares, 20 paid, present, AGAINST  eligible 20           -> 18 (cap)
 *   a4  bought 2026-05-05, present, AGAINST   NOT_A_MEMBER          ->  0
 *   a5  non-voting class only, ABSTAIN        NO_VOTING_CLASS       ->  0
 *   a6  withdrew 2025-01-01, ABSTAIN          NOT_A_MEMBER          ->  0
 *
 *   D = 30 + 10 + 20 = 60, L = 18. Capped: FOR 18, AGAINST 18 -> rejected (tie).
 *   Uncapped eligible: FOR 40, AGAINST 20 -> would pass.
 */
describeDb('VotingRulesService (database)', () => {
  let prisma: PrismaClient;
  let rules: VotingRulesService;
  let votes: VotesService;
  let coops: CoopsService;

  let coopA: string;
  let coopB: string;
  const a: Record<string, string> = {};
  let b1: string;
  let meetingA: string;
  let meetingB: string;
  let resA: string;
  let resB: string;
  let proxyA: string;

  const deleteTestMeetings = () =>
    prisma.meeting.deleteMany({ where: { coop: { slug: { startsWith: 'dbtest-' } } } });

  const createMeeting = async (coopId: string) => {
    const meeting = await prisma.meeting.create({
      data: {
        coopId,
        type: 'ANNUAL',
        title: 'AV',
        scheduledAt: new Date('2026-05-09T08:00:00.000Z'),
        format: 'PHYSICAL',
        votingWeight: 'PER_SHARE',
        recordDate: d('2026-05-01'),
        agendaItems: {
          create: {
            order: 1,
            title: 'Jaarrekening',
            type: 'RESOLUTION',
            resolution: { create: { proposedText: 'Goedkeuring', majorityType: 'SIMPLE' } },
          },
        },
      },
      include: { agendaItems: { include: { resolution: true } } },
    });
    return { meetingId: meeting.id, resolutionId: meeting.agendaItems[0].resolution!.id };
  };

  const checkIn = (meetingId: string, shareholderId: string) =>
    prisma.meetingAttendance.create({
      data: {
        meetingId,
        shareholderId,
        rsvpToken: `dbtest-${meetingId}-${shareholderId}`,
        rsvpTokenExpires: new Date('2027-01-01T00:00:00.000Z'),
        checkedInAt: new Date(),
      },
    });

  beforeAll(async () => {
    prisma = createTestPrisma();
    await deleteTestMeetings();
    await cleanupTestCoops(prisma);
    const db = prisma as unknown as PrismaService;
    rules = new VotingRulesService(db, new HoldingsAsOfService(db));
    votes = new VotesService(db, rules);
    // Only update() is used: it needs Prisma and the audit diff/log.
    const audit = { diff: () => [], log: async () => undefined };
    coops = new CoopsService(
      db,
      {} as never,
      {} as never,
      audit as never,
      {} as never,
      {} as never,
    );

    coopA = (await createTestCoop(prisma)).id;
    coopB = (await createTestCoop(prisma)).id;
    await prisma.coop.updateMany({ where: { id: { in: [coopA, coopB] } }, data: RULES });

    const clsA = (await createTestShareClass(prisma, coopA)).id;
    const clsNv = (
      await prisma.shareClass.create({
        data: { coopId: coopA, name: 'NV', code: 'NV', pricePerShare: 10, hasVotingRights: false },
      })
    ).id;
    const clsB = (await createTestShareClass(prisma, coopB)).id;
    // Last names run against the cast order (a1 casts first, sorts last), so a test can
    // tell a list sorted by name from one sorted by cast time.
    const lastNames = { a1: 'Fa', a2: 'Ea', a3: 'Da', a4: 'Ca', a5: 'Ba', a6: 'Aa' };
    for (const [key, lastName] of Object.entries(lastNames)) {
      const { id } = await createTestShareholder(prisma, coopA);
      await prisma.shareholder.update({ where: { id }, data: { lastName } });
      a[key] = id;
    }
    b1 = (await createTestShareholder(prisma, coopB)).id;

    const issue = (shareholderId: string, quantity: number, effective: string, cls = clsA) => ({
      entryType: 'ISSUE' as const,
      effectiveDate: d(effective),
      shareholderId,
      shareClassId: cls,
      quantity,
      amount: quantity * 10,
    });
    const payment = (shareholderId: string, amount: number, effective: string, cls = clsA) => ({
      entryType: 'PAYMENT' as const,
      effectiveDate: d(effective),
      shareholderId,
      shareClassId: cls,
      amount,
    });
    await insertChainedEntries(prisma, coopA, [
      issue(a.a1, 30, '2024-01-01'),
      payment(a.a1, 300, '2024-01-01'),
      issue(a.a2, 10, '2024-01-01'),
      payment(a.a2, 100, '2024-01-01'),
      issue(a.a3, 60, '2024-01-01'),
      payment(a.a3, 200, '2024-01-01'),
      issue(a.a4, 50, '2026-05-05'),
      payment(a.a4, 500, '2026-05-05'),
      issue(a.a5, 40, '2024-01-01', clsNv),
      payment(a.a5, 400, '2024-01-01', clsNv),
      issue(a.a6, 5, '2024-01-01'),
      payment(a.a6, 50, '2024-01-01'),
      {
        entryType: 'WITHDRAWAL',
        effectiveDate: d('2025-01-01'),
        shareholderId: a.a6,
        shareClassId: clsA,
        quantity: 5,
        amount: 50,
        paidInAmount: 50,
      },
    ]);
    await insertChainedEntries(prisma, coopB, [
      issue(b1, 1000, '2024-01-01', clsB),
      payment(b1, 10000, '2024-01-01', clsB),
    ]);

    ({ meetingId: meetingA, resolutionId: resA } = await createMeeting(coopA));
    ({ meetingId: meetingB, resolutionId: resB } = await createMeeting(coopB));

    for (const key of ['a1', 'a3', 'a4']) await checkIn(meetingA, a[key]);
    proxyA = (
      await prisma.proxy.create({
        data: { meetingId: meetingA, grantorShareholderId: a.a2, delegateShareholderId: a.a1 },
      })
    ).id;

    // Rows of coop B that point at coop A's meeting or resolution. No service writes
    // these; they stand for a bug elsewhere, and must still never count for coop A.
    await checkIn(meetingA, b1);
    await prisma.proxy.create({
      data: { meetingId: meetingA, grantorShareholderId: b1, delegateShareholderId: a.a1 },
    });
    await prisma.vote.create({
      data: { resolutionId: resA, shareholderId: b1, choice: 'AGAINST', weight: 1000 },
    });

    // Coop B's own meeting: b1 checked in, votes FOR.
    await checkIn(meetingB, b1);
  });

  afterAll(async () => {
    await deleteTestMeetings();
    await cleanupTestCoops(prisma);
    await prisma.$disconnect();
  });

  it('recomputes coop A from its own register on the record day', async () => {
    await votes.recordVotes(coopB, resB, [{ shareholderId: b1, choice: 'FOR' }]);
    const resolution = await votes.recordVotes(coopA, resA, [
      { shareholderId: a.a1, choice: 'FOR' },
      { shareholderId: a.a2, choice: 'FOR', castViaProxyId: proxyA },
      { shareholderId: a.a3, choice: 'AGAINST' },
      { shareholderId: a.a4, choice: 'AGAINST' },
      { shareholderId: a.a5, choice: 'ABSTAIN' },
      { shareholderId: a.a6, choice: 'ABSTAIN' },
    ]);

    expect(resolution).toMatchObject({ votesFor: 40, votesAgainst: 20, votesAbstain: 0 });
    expect(resolution.cappedVotesFor?.toString()).toBe('18');
    expect(resolution.cappedVotesAgainst?.toString()).toBe('18');
    expect(resolution.cappedVotesAbstain?.toString()).toBe('0');
    expect(resolution.weightsKnownAt).toBeInstanceOf(Date);
    expect(resolution.votingRules).toMatchObject({
      capEnabled: true,
      capPercent: 30,
      basis: 'PRESENT_OR_REPRESENTED',
      includesProxies: true,
      suspendOnUnpaidCall: true,
      votingWeight: 'PER_SHARE',
      recordDay: '2026-05-01',
      denominator: 60,
      limit: 18,
    });

    const result = await rules.resolutionVotes(coopA, meetingA, resA);
    // Weights only (decision 30/11/2026): no row says how a member voted.
    for (const row of result.votes) {
      expect(Object.keys(row).sort()).toEqual(
        [
          'castViaProxyId',
          'cappedWeight',
          'memberNumber',
          'name',
          'rawWeight',
          'reasons',
          'shareholderId',
          'weight',
        ].sort(),
      );
    }
    expect(JSON.stringify(result)).not.toMatch(/FOR|AGAINST|ABSTAIN/);
    // Sorted by name, not by cast time, so the order gives no hint of a choice.
    expect(result.votes.map((v) => v.shareholderId)).toEqual([a.a6, a.a5, a.a4, a.a3, a.a2, a.a1]);
    const byId = new Map(result.votes.map((v) => [v.shareholderId, v]));
    expect(byId.has(b1)).toBe(false);
    expect(byId.get(a.a1)).toMatchObject({ weight: 30, rawWeight: 30, cappedWeight: 13.5 });
    expect(byId.get(a.a1)!.reasons).toEqual(['CAPPED']);
    expect(byId.get(a.a2)).toMatchObject({
      weight: 10,
      cappedWeight: 4.5,
      castViaProxyId: proxyA,
    });
    expect(byId.get(a.a3)).toMatchObject({ weight: 20, rawWeight: 60, cappedWeight: 18 });
    expect(byId.get(a.a3)!.reasons).toEqual(['UNPAID_CALL', 'CAPPED']);
    expect(byId.get(a.a4)).toMatchObject({ weight: 0, cappedWeight: 0, reasons: ['NOT_A_MEMBER'] });
    expect(byId.get(a.a5)).toMatchObject({ weight: 0, reasons: ['NO_VOTING_CLASS'] });
    expect(byId.get(a.a6)).toMatchObject({ weight: 0, reasons: ['NOT_A_MEMBER'] });

    // Coop B: b1 alone, D = 1000, L = 300. Coop A's writes did not touch it.
    const b = await prisma.resolution.findUniqueOrThrow({ where: { id: resB } });
    expect(b.votesFor).toBe(1000);
    expect(b.cappedVotesFor?.toString()).toBe('300');
  });

  it('previews coop A without any row or vote of coop B', async () => {
    const preview = await rules.preview(coopA, meetingA);

    expect(preview.active).toBe(true);
    expect(preview.rules).toMatchObject({ denominator: 60, limit: 18, recordDay: '2026-05-01' });
    const ids = preview.rows.map((r) => r.shareholderId);
    expect(ids).not.toContain(b1);
    expect(new Set(ids)).toEqual(new Set(Object.values(a)));
    const a2 = preview.rows.find((r) => r.shareholderId === a.a2)!;
    expect(a2).toMatchObject({
      present: false,
      holderShareholderId: a.a1,
      holderTotal: 40,
      factor: 0.45,
      cappedWeight: 4.5,
    });
  });

  it('shows member labels, never names, without canViewPII', async () => {
    const ids = Object.values(a);
    const before = await prisma.shareholder.findMany({
      where: { id: { in: ids } },
      select: { id: true, firstName: true, lastName: true, companyName: true },
    });
    const realNames = ids.flatMap((_id, i) => [`Voornaam${i}x`, `Familienaam${i}x`]);
    await Promise.all(
      ids.map((id, i) =>
        prisma.shareholder.update({
          where: { id },
          data: { firstName: `Voornaam${i}x`, lastName: `Familienaam${i}x`, companyName: null },
        }),
      ),
    );
    try {
      const preview = await rules.preview(coopA, meetingA, false);
      const votes = await rules.resolutionVotes(coopA, meetingA, resA, false);

      for (const row of preview.rows) {
        expect(row.name).toMatch(/^Aandeelhouder #/);
        expect(row.holderName).toMatch(/^Aandeelhouder #/);
      }
      for (const row of votes.votes) expect(row.name).toMatch(/^Aandeelhouder #/);
      const json = JSON.stringify([preview, votes]);
      for (const n of realNames) expect(json).not.toContain(n);
      // Control: with canViewPII the same call shows the names.
      expect(JSON.stringify(await rules.preview(coopA, meetingA))).toContain('Familienaam0x');
      // Weights do not change with masking.
      const full = await rules.resolutionVotes(coopA, meetingA, resA);
      const weights = (r: typeof votes) =>
        Object.fromEntries(r.votes.map((v) => [v.shareholderId, v.cappedWeight]));
      expect(weights(votes)).toEqual(weights(full));
    } finally {
      await Promise.all(
        before.map(({ id, ...names }) => prisma.shareholder.update({ where: { id }, data: names })),
      );
    }
  });

  it('counts only coop A members with the ALL_VOTES basis', async () => {
    await prisma.coop.update({ where: { id: coopA }, data: { votingCapBasis: 'ALL_VOTES' } });
    try {
      const preview = await rules.preview(coopA, meetingA);
      // a1 30 + a2 10 + a3 20 (paid) + a5 0; b1's 1000 never counts.
      expect(preview.rules?.denominator).toBe(60);
    } finally {
      await prisma.coop.update({
        where: { id: coopA },
        data: { votingCapBasis: 'PRESENT_OR_REPRESENTED' },
      });
    }
  });

  it("returns 404 for coop B's meeting or resolution under coop A", async () => {
    await expect(rules.preview(coopA, meetingB)).rejects.toBeInstanceOf(NotFoundException);
    await expect(rules.resolutionVotes(coopA, meetingB, resB)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(rules.resolutionVotes(coopA, meetingA, resB)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(rules.resolutionVotes(coopB, meetingB, resA)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('refuses a voting rule change while coop A has an open resolution with votes', async () => {
    await expect(coops.update(coopA, { votingCapPercent: 50 })).rejects.toBeInstanceOf(
      ConflictException,
    );
    // The same values again are not a change.
    await coops.update(coopA, { votingCapPercent: 30, votingCapEnabled: true });
    const coop = await prisma.coop.findUniqueOrThrow({ where: { id: coopA } });
    expect(coop.votingCapPercent.toString()).toBe('30');
  });

  it('closes on the capped totals and never recomputes a closed resolution', async () => {
    const closed = await votes.closeResolution(coopA, resA);
    // Capped 18 : 18 is a tie, so SIMPLE rejects; uncapped 40 : 20 would pass.
    expect(closed.passed).toBe(false);
    expect(closed.closedAt).toBeInstanceOf(Date);

    // A later setting change or vote does not change the closed result. Coop B's open
    // resolution with a vote does not block coop A's settings.
    await coops.update(coopA, { votingCapPercent: 100 });
    await expect(
      votes.recordVotes(coopA, resA, [{ shareholderId: a.a1, choice: 'AGAINST' }]),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(votes.closeResolution(coopA, resA)).rejects.toBeInstanceOf(BadRequestException);

    const after = await prisma.resolution.findUniqueOrThrow({ where: { id: resA } });
    expect(after.cappedVotesFor?.toString()).toBe('18');
    expect(after.passed).toBe(false);
    expect(after.weightsKnownAt).toEqual(closed.weightsKnownAt);
  });

  it('leaves the rule columns empty when the rules are off', async () => {
    await prisma.coop.update({
      where: { id: coopB },
      data: { votingCapEnabled: false, suspendVotesOnUnpaidCall: false },
    });
    const { meetingId, resolutionId } = await createMeeting(coopB);

    const resolution = await votes.recordVotes(coopB, resolutionId, [
      { shareholderId: b1, choice: 'FOR' },
    ]);

    // The old path weighs from registrations, not from the register; b1 has none here.
    expect(resolution.votesFor).toBe(0);
    expect(resolution.cappedVotesFor).toBeNull();
    expect(resolution.votingRules).toBeNull();
    expect(resolution.weightsKnownAt).toBeNull();
    const vote = await prisma.vote.findFirstOrThrow({ where: { resolutionId } });
    expect(vote).toMatchObject({ weight: 0, rawWeight: null, cappedWeight: null });
    expect(vote.weightReasons).toEqual([]);
    expect(await rules.preview(coopB, meetingB)).toEqual({ active: false, rules: null, rows: [] });
    // No read-back of who voted what for a resolution counted without the rules: before
    // this feature no route returned individual votes, and that stays so with the rules off.
    expect(await rules.resolutionVotes(coopB, meetingId, resolutionId)).toEqual({
      resolutionId,
      rules: null,
      votes: [],
    });
  });
  // The vote dialog reopens with every member on ABSTAIN; a re-save must not overwrite.
  it('refuses to replace a vote without replaceExisting and keeps the stored choice', async () => {
    const { meetingId, resolutionId } = await createMeeting(coopA);
    await checkIn(meetingId, a.a1);
    const first = await votes.recordVotes(coopA, resolutionId, [
      { shareholderId: a.a1, choice: 'FOR' },
    ]);
    // Cap now 100 % (set by an earlier test), a1 alone: D = 30.
    expect(first).toMatchObject({ votesFor: 30, votesAgainst: 0, votesAbstain: 0 });

    const error = await votes
      .recordVotes(coopA, resolutionId, [
        { shareholderId: a.a3, choice: 'AGAINST' },
        { shareholderId: a.a1, choice: 'ABSTAIN' },
      ])
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toEqual({
      statusCode: 409,
      code: 'VOTE_EXISTS',
      message: expect.any(String),
      shareholderIds: [a.a1],
    });
    // All or nothing: a3's new vote is not written either, and the totals did not move.
    const stored = await prisma.vote.findMany({ where: { resolutionId } });
    expect(stored.map((v) => [v.shareholderId, v.choice])).toEqual([[a.a1, 'FOR']]);
    expect(
      await prisma.resolution.findUniqueOrThrow({ where: { id: resolutionId } }),
    ).toMatchObject({ votesFor: 30, votesAgainst: 0, votesAbstain: 0 });

    const replaced = await votes.recordVotes(coopA, resolutionId, [
      { shareholderId: a.a1, choice: 'ABSTAIN', replaceExisting: true },
    ]);
    expect(replaced).toMatchObject({ votesFor: 0, votesAgainst: 0, votesAbstain: 30 });
    const after = await prisma.vote.findFirstOrThrow({
      where: { resolutionId, shareholderId: a.a1 },
    });
    expect(after.choice).toBe('ABSTAIN');
  });

  it('refuses to replace a vote without replaceExisting with the rules off too', async () => {
    // Coop B's rules are off since 'leaves the rule columns empty when the rules are off'.
    const { resolutionId } = await createMeeting(coopB);
    await votes.recordVotes(coopB, resolutionId, [{ shareholderId: b1, choice: 'FOR' }]);

    await expect(
      votes.recordVotes(coopB, resolutionId, [{ shareholderId: b1, choice: 'FOR' }]),
    ).rejects.toBeInstanceOf(ConflictException);
    await votes.recordVotes(coopB, resolutionId, [
      { shareholderId: b1, choice: 'AGAINST', replaceExisting: true },
    ]);
    const vote = await prisma.vote.findFirstOrThrow({ where: { resolutionId } });
    expect(vote.choice).toBe('AGAINST');
  });

  it("ballot state lists who voted, and returns only the signed-in user's own choices", async () => {
    const { meetingId, resolutionId } = await createMeeting(coopA);
    await checkIn(meetingId, a.a1);
    await checkIn(meetingId, a.a3);
    await votes.recordVotes(coopA, resolutionId, [
      { shareholderId: a.a1, choice: 'FOR' },
      { shareholderId: a.a3, choice: 'AGAINST' },
    ]);
    // A coop B row pointing at coop A's resolution: never listed.
    await prisma.vote.create({ data: { resolutionId, shareholderId: b1, choice: 'ABSTAIN' } });
    const user = await prisma.user.create({
      data: { email: `dbtest-ballot-${Date.now()}@example.test` },
    });
    await prisma.shareholder.update({ where: { id: a.a3 }, data: { userId: user.id } });
    try {
      const state = await votes.ballotState(coopA, meetingId, resolutionId, user.id);
      expect(state).toEqual({
        resolutionId,
        votedShareholderIds: [a.a1, a.a3].sort(),
        ownVotes: [{ shareholderId: a.a3, choice: 'AGAINST' }],
      });
      // a1's FOR and b1's ABSTAIN appear nowhere.
      expect(JSON.stringify(state)).not.toMatch(/FOR|ABSTAIN/);

      const other = await votes.ballotState(coopA, meetingId, resolutionId, 'no-such-user');
      expect(other.ownVotes).toEqual([]);

      await expect(
        votes.ballotState(coopB, meetingId, resolutionId, user.id),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        votes.ballotState(coopA, meetingB, resolutionId, user.id),
      ).rejects.toBeInstanceOf(NotFoundException);
    } finally {
      await prisma.shareholder.update({ where: { id: a.a3 }, data: { userId: null } });
      await prisma.user.delete({ where: { id: user.id } });
    }
  });
});
