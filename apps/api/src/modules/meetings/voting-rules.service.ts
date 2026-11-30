import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, VotingWeight } from '@opencoop/database';
import type {
  ResolutionVoteRowDto,
  ResolutionVotesDto,
  VoteWeightReason,
  VotingRulesSnapshotDto,
  VotingWeightsPreviewDto,
} from '@opencoop/shared';
import { maskedShareholderName } from '../../common/utils/mask-pii';
import { PrismaService } from '../../prisma/prisma.service';
import { HoldingsAsOfService } from '../register/holdings-as-of.service';
import { formatRegisterDay, toRegisterDay } from '../register/register-dates';
import {
  BasisRow,
  MILLION,
  VotingRulesResult,
  VotingRulesSettings,
  computeVotingWeights,
  formatMillionths,
  millionthsToNumber,
  percentToBasisPoints,
} from './voting-rules';

/** The coop settings of docs/meetings/voting-cap.md §2. */
export const VOTING_RULES_COOP_SELECT = {
  votingCapEnabled: true,
  votingCapPercent: true,
  votingCapBasis: true,
  votingCapIncludesProxies: true,
  suspendVotesOnUnpaidCall: true,
} satisfies Prisma.CoopSelect;

/** The meeting fields the rules need. Use it in the select of a coop-scoped meeting query. */
export const VOTING_RULES_MEETING_SELECT = {
  id: true,
  coopId: true,
  scheduledAt: true,
  recordDate: true,
  votingWeight: true,
  coop: { select: VOTING_RULES_COOP_SELECT },
} satisfies Prisma.MeetingSelect;

export type VotingRulesMeeting = Prisma.MeetingGetPayload<{
  select: typeof VOTING_RULES_MEETING_SELECT;
}>;

type CoopRuleSettings = Prisma.CoopGetPayload<{ select: typeof VOTING_RULES_COOP_SELECT }>;

/** Everything a computation needs that does not change inside the write transaction. */
export interface PreparedVotingRules {
  coopId: string;
  meetingId: string;
  settings: VotingRulesSettings;
  votingWeight: VotingWeight;
  recordDay: Date;
  knownAt: Date;
  basis: BasisRow[];
}

export interface RecomputedResolution {
  votesFor: number;
  votesAgainst: number;
  votesAbstain: number;
  cappedFor: bigint;
  cappedAgainst: bigint;
  cappedAbstain: bigint;
  snapshot: VotingRulesSnapshotDto;
}

type Db = Prisma.TransactionClient | PrismaService;

const NAME_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  companyName: true,
  memberNumber: true,
} as const;

type NamedShareholder = Prisma.ShareholderGetPayload<{ select: typeof NAME_SELECT }>;

const displayName = (s: NamedShareholder | undefined) =>
  s ? (s.companyName ?? `${s.firstName ?? ''} ${s.lastName ?? ''}`.trim()) : '';

/** The name, or the member label (maskedShareholderName) for an admin without canViewPII. */
const shownName = (s: NamedShareholder | undefined, id: string, canViewPII: boolean) =>
  canViewPII ? displayName(s) : maskedShareholderName(s?.memberNumber ?? null, id);

const memberNumberOf = (s: NamedShareholder | undefined) =>
  s?.memberNumber == null ? null : String(s.memberNumber);

const factorNumber = (factorMillionths: bigint) => Number(factorMillionths) / Number(MILLION);

/** "Statutory voting rules active": the cap or the art. 6:41 suspension is on. */
export function votingRulesActive(
  coop: Pick<CoopRuleSettings, 'votingCapEnabled' | 'suspendVotesOnUnpaidCall'>,
): boolean {
  return coop.votingCapEnabled || coop.suspendVotesOnUnpaidCall;
}

/**
 * Loads the inputs of the statutory voting rules (voting-rules.ts) and stores the
 * results. Every query is scoped to the coop of the guarded route, through the meeting.
 */
@Injectable()
export class VotingRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly holdings: HoldingsAsOfService,
  ) {}

  /** The record day: meeting.recordDate, or the Brussels day of scheduledAt. */
  recordDayOf(meeting: Pick<VotingRulesMeeting, 'recordDate' | 'scheduledAt'>): Date {
    return meeting.recordDate
      ? toRegisterDay(meeting.recordDate)
      : toRegisterDay(meeting.scheduledAt);
  }

  settingsOf(coop: CoopRuleSettings): VotingRulesSettings {
    return {
      capEnabled: coop.votingCapEnabled,
      capBasisPoints: percentToBasisPoints(coop.votingCapPercent.toString()),
      basis: coop.votingCapBasis,
      includesProxies: coop.votingCapIncludesProxies,
      suspendOnUnpaidCall: coop.suspendVotesOnUnpaidCall,
    };
  }

  /**
   * Reads the register on the record day as it was known at `knownAt`. Runs before the
   * write transaction: the register is append-only, so the prefix at knownAt is fixed.
   */
  async prepare(meeting: VotingRulesMeeting, knownAt: Date): Promise<PreparedVotingRules> {
    const recordDay = this.recordDayOf(meeting);
    const basis = await this.holdings.getVotingBasisAsOf(meeting.coopId, recordDay, { knownAt });
    return {
      coopId: meeting.coopId,
      meetingId: meeting.id,
      settings: this.settingsOf(meeting.coop),
      votingWeight: meeting.votingWeight,
      recordDay,
      knownAt,
      basis,
    };
  }

  /**
   * Locks the resolution row for the rest of the transaction, so two recomputations of
   * one resolution never interleave. Refuses a closed resolution.
   */
  async lockOpenResolution(
    tx: Prisma.TransactionClient,
    resolutionId: string,
    closedMessage: string,
  ): Promise<void> {
    const rows = await tx.$queryRaw<{ closedAt: Date | null }[]>`
      SELECT "closedAt" FROM "resolutions" WHERE "id" = ${resolutionId} FOR UPDATE`;
    if (rows.length === 0) throw new NotFoundException('Resolution not found');
    if (rows[0].closedAt) throw new BadRequestException(closedMessage);
  }

  /**
   * Recomputes every vote of the resolution and its totals (spec §3.6) and writes them.
   * The caller holds the resolution lock and has checked that it is open.
   */
  async recomputeResolution(
    tx: Prisma.TransactionClient,
    prepared: PreparedVotingRules,
    resolutionId: string,
  ): Promise<RecomputedResolution> {
    const { coopId, meetingId } = prepared;
    const [present, proxies, votes] = await Promise.all([
      this.loadPresent(tx, coopId, meetingId),
      this.loadProxies(tx, coopId, meetingId),
      tx.vote.findMany({
        where: { resolutionId, shareholder: { coopId } },
        select: { id: true, shareholderId: true, choice: true },
        orderBy: { id: 'asc' },
      }),
    ]);

    const result = computeVotingWeights({
      basis: prepared.basis,
      votingWeight: prepared.votingWeight,
      settings: prepared.settings,
      present,
      proxies,
      voters: votes.map((v) => v.shareholderId),
    });

    const sums = {
      FOR: { eligible: 0, capped: 0n },
      AGAINST: { eligible: 0, capped: 0n },
      ABSTAIN: { eligible: 0, capped: 0n },
    };
    for (const v of votes) {
      const w = result.weights.get(v.shareholderId);
      const eligible = w?.eligible ?? 0;
      const capped = w?.cappedMillionths ?? 0n;
      sums[v.choice].eligible += eligible;
      sums[v.choice].capped += capped;
      await tx.vote.update({
        where: { id: v.id },
        data: {
          weight: eligible,
          rawWeight: w?.raw ?? 0,
          cappedWeight: formatMillionths(capped),
          weightReasons: w?.reasons ?? ['NOT_A_MEMBER'],
        },
      });
    }

    const snapshot = this.snapshot(prepared, result);
    await tx.resolution.update({
      where: { id: resolutionId },
      data: {
        votesFor: sums.FOR.eligible,
        votesAgainst: sums.AGAINST.eligible,
        votesAbstain: sums.ABSTAIN.eligible,
        cappedVotesFor: formatMillionths(sums.FOR.capped),
        cappedVotesAgainst: formatMillionths(sums.AGAINST.capped),
        cappedVotesAbstain: formatMillionths(sums.ABSTAIN.capped),
        votingRules: snapshot as unknown as Prisma.InputJsonValue,
        weightsKnownAt: prepared.knownAt,
      },
    });

    return {
      votesFor: sums.FOR.eligible,
      votesAgainst: sums.AGAINST.eligible,
      votesAbstain: sums.ABSTAIN.eligible,
      cappedFor: sums.FOR.capped,
      cappedAgainst: sums.AGAINST.capped,
      cappedAbstain: sums.ABSTAIN.capped,
      snapshot,
    };
  }

  /** GET :id/voting-weights. 404 when the meeting is not in this coop. */
  async preview(
    coopId: string,
    meetingId: string,
    canViewPII = true,
  ): Promise<VotingWeightsPreviewDto> {
    const meeting = await this.findMeeting(coopId, meetingId);
    if (!votingRulesActive(meeting.coop)) return { active: false, rules: null, rows: [] };

    const prepared = await this.prepare(meeting, new Date());
    const [present, proxies, voterRows] = await Promise.all([
      this.loadPresent(this.prisma, coopId, meetingId),
      this.loadProxies(this.prisma, coopId, meetingId),
      // The preview has no single resolution: a vote on any resolution of the meeting
      // counts as present, like on the resolution itself (spec §3.4).
      this.prisma.vote.findMany({
        where: { resolution: { agendaItem: { meetingId } }, shareholder: { coopId } },
        select: { shareholderId: true },
        distinct: ['shareholderId'],
      }),
    ]);
    const voters = voterRows.map((v) => v.shareholderId);
    // The holder total is cast-based (only votes on the resolution count), and the
    // preview has no resolution. So the preview treats everyone present or represented as
    // a voter, as if every vote were cast: its holder totals are an upper bound of those
    // of any single resolution.
    const presentSet = new Set(present);
    const represented = proxies
      .filter((p) => presentSet.has(p.delegateShareholderId))
      .map((p) => p.grantorShareholderId);
    const result = computeVotingWeights({
      basis: prepared.basis,
      votingWeight: prepared.votingWeight,
      settings: prepared.settings,
      present,
      proxies,
      voters: new Set([...present, ...represented, ...voters]),
    });

    const rowIds = new Set<string>([
      ...present,
      ...voters,
      ...proxies.flatMap((p) => [p.grantorShareholderId, p.delegateShareholderId]),
    ]);
    const names = await this.loadNames(coopId, [
      ...new Set(
        [...rowIds].flatMap((id) => [id, result.weights.get(id)?.holderShareholderId ?? id]),
      ),
    ]);

    const rows = [...rowIds]
      .filter((id) => names.has(id))
      .map((id) => {
        const w = result.weights.get(id);
        const sh = names.get(id);
        const holderId = w?.holderShareholderId ?? id;
        return {
          shareholderId: id,
          name: shownName(sh, id, canViewPII),
          memberNumber: memberNumberOf(sh),
          present: presentSet.has(id),
          holderShareholderId: holderId,
          holderName: shownName(names.get(holderId), holderId, canViewPII),
          rawWeight: w?.raw ?? 0,
          eligibleWeight: w?.eligible ?? 0,
          holderTotal: w?.holderTotal ?? 0,
          factor: factorNumber(w?.factorMillionths ?? MILLION),
          cappedWeight: millionthsToNumber(w?.cappedMillionths ?? 0n),
          reasons: w?.reasons ?? (['NOT_A_MEMBER'] as VoteWeightReason[]),
        };
      })
      .sort(
        (a, b) => a.name.localeCompare(b.name) || a.shareholderId.localeCompare(b.shareholderId),
      );

    return { active: true, rules: this.snapshot(prepared, result), rows };
  }

  /**
   * GET :id/resolutions/:resId/votes. 404 when the meeting or resolution is not in this coop.
   * Returns rows only for a resolution counted under the rules (it has a snapshot). A
   * resolution counted without them returns no rows: no route read individual votes back
   * before this feature, and with the rules off that stays so.
   *
   * Weights only (decision 30/11/2026): a row never says how the member voted. It carries no
   * choice and no vote id, and rows are sorted by name, not by cast time, so neither the
   * order nor a time-based id hints at a choice. The totals per choice are on the resolution.
   */
  async resolutionVotes(
    coopId: string,
    meetingId: string,
    resolutionId: string,
    canViewPII = true,
  ): Promise<ResolutionVotesDto> {
    const resolution = await this.prisma.resolution.findFirst({
      where: { id: resolutionId, agendaItem: { meetingId, meeting: { coopId } } },
      select: {
        id: true,
        votingRules: true,
        votes: {
          where: { shareholder: { coopId } },
          select: {
            shareholderId: true,
            castViaProxyId: true,
            weight: true,
            rawWeight: true,
            cappedWeight: true,
            weightReasons: true,
            shareholder: { select: NAME_SELECT },
          },
        },
      },
    });
    if (!resolution) throw new NotFoundException('Resolution not found');

    const rules = (resolution.votingRules as unknown as VotingRulesSnapshotDto | null) ?? null;
    if (!rules) return { resolutionId: resolution.id, rules: null, votes: [] };

    const votes: ResolutionVoteRowDto[] = resolution.votes
      .map((v) => ({
        shareholderId: v.shareholderId,
        name: shownName(v.shareholder, v.shareholderId, canViewPII),
        memberNumber: memberNumberOf(v.shareholder),
        castViaProxyId: v.castViaProxyId,
        weight: v.weight,
        rawWeight: v.rawWeight,
        cappedWeight: v.cappedWeight === null ? null : Number(v.cappedWeight.toString()),
        reasons: v.weightReasons,
      }))
      .sort(
        (a, b) => a.name.localeCompare(b.name) || a.shareholderId.localeCompare(b.shareholderId),
      );
    return { resolutionId: resolution.id, rules, votes };
  }

  private async findMeeting(coopId: string, meetingId: string): Promise<VotingRulesMeeting> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingId, coopId },
      select: VOTING_RULES_MEETING_SELECT,
    });
    if (!meeting) throw new NotFoundException('Meeting not found');
    return meeting;
  }

  private snapshot(
    prepared: PreparedVotingRules,
    result: VotingRulesResult,
  ): VotingRulesSnapshotDto {
    const s = prepared.settings;
    return {
      capEnabled: s.capEnabled,
      capPercent: s.capBasisPoints / 100,
      basis: s.basis,
      includesProxies: s.includesProxies,
      suspendOnUnpaidCall: s.suspendOnUnpaidCall,
      votingWeight: prepared.votingWeight,
      recordDay: formatRegisterDay(prepared.recordDay),
      knownAt: prepared.knownAt.toISOString(),
      denominator: result.denominator,
      limit: result.limitMillionths === null ? null : millionthsToNumber(result.limitMillionths),
    };
  }

  private async loadPresent(db: Db, coopId: string, meetingId: string): Promise<string[]> {
    const rows = await db.meetingAttendance.findMany({
      where: { meetingId, checkedInAt: { not: null }, shareholder: { coopId } },
      select: { shareholderId: true },
    });
    return rows.map((r) => r.shareholderId);
  }

  private loadProxies(db: Db, coopId: string, meetingId: string) {
    return db.proxy.findMany({
      where: { meetingId, revokedAt: null, grantor: { coopId }, delegate: { coopId } },
      select: { grantorShareholderId: true, delegateShareholderId: true },
    });
  }

  private async loadNames(coopId: string, ids: string[]): Promise<Map<string, NamedShareholder>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.shareholder.findMany({
      where: { coopId, id: { in: ids } },
      select: NAME_SELECT,
    });
    return new Map(rows.map((r) => [r.id, r]));
  }
}
