import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  MajorityType,
  Prisma,
  RegistrationType,
  VotingWeight,
  VoteChoice,
} from '@opencoop/database';
import type { ResolutionBallotStateDto, VoteExistsConflictDto } from '@opencoop/shared';
import { RecordVoteDto } from './dto/record-vote.dto';
import { outcomeFromMillionths } from './voting-rules';
import {
  VOTING_RULES_MEETING_SELECT,
  VotingRulesMeeting,
  VotingRulesService,
  votingRulesActive,
} from './voting-rules.service';

/**
 * Time limit of a vote write transaction. It waits on the resolution lock and may recompute
 * every vote of the resolution.
 */
const RULES_TX_TIMEOUT_MS = 30_000;

export interface OutcomeInput {
  majorityType: MajorityType;
  votesFor: number;
  votesAgainst: number;
  votesAbstain: number;
}

type VoteRegistration = {
  type: RegistrationType;
  quantity: number;
};

@Injectable()
export class VotesService {
  constructor(
    private prisma: PrismaService,
    private votingRules: VotingRulesService,
  ) {}

  private computePerShareWeight(registrations: VoteRegistration[]) {
    let total = 0;

    for (const r of registrations) {
      if (r.type === RegistrationType.BUY) {
        total += r.quantity;
      } else if (r.type === RegistrationType.SELL) {
        total -= r.quantity;
      }
    }

    return Math.max(total, 0);
  }

  /**
   * Pure majority math. Abstentions are excluded from both the numerator AND
   * the denominator for qualified majorities (Bronsgroen statuten Art. 25:
   * "drie vierden van de uitgebrachte stemmen... onthoudingen in de teller
   * noch in de noemer worden meegerekend"). For simple majority, a strict
   * majority of cast votes (for > against) is required — ties are rejected
   * per WVV default.
   */
  computeOutcome({ majorityType, votesFor, votesAgainst }: OutcomeInput): boolean {
    switch (majorityType) {
      case MajorityType.SIMPLE:
        return votesFor > votesAgainst;
      case MajorityType.TWO_THIRDS:
        // votesFor / (votesFor + votesAgainst) >= 2/3
        // Avoid division: 3*votesFor >= 2*(votesFor + votesAgainst)
        // Reject when no votes were cast at all.
        if (votesFor + votesAgainst === 0) return false;
        return votesFor * 3 >= (votesFor + votesAgainst) * 2;
      case MajorityType.THREE_QUARTERS:
        if (votesFor + votesAgainst === 0) return false;
        return votesFor * 4 >= (votesFor + votesAgainst) * 3;
    }
  }

  async recordVotes(coopId: string, resolutionId: string, votes: RecordVoteDto[]) {
    // One vote per member per request: a second entry would silently win over the first.
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const v of votes) {
      if (seen.has(v.shareholderId)) duplicates.add(v.shareholderId);
      seen.add(v.shareholderId);
    }
    if (duplicates.size > 0) {
      throw new BadRequestException(
        `Shareholder(s) listed more than once: ${[...duplicates].sort().join(', ')}`,
      );
    }

    const resolution = await this.prisma.resolution.findUnique({
      where: { id: resolutionId },
      include: {
        agendaItem: {
          include: {
            meeting: { include: { coop: { select: VOTING_RULES_MEETING_SELECT.coop.select } } },
          },
        },
      },
    });
    if (!resolution) throw new NotFoundException('Resolution not found');
    if (resolution.agendaItem.meeting.coopId !== coopId) {
      throw new ForbiddenException('Resolution does not belong to this coop');
    }
    if (resolution.closedAt) throw new BadRequestException('Resolution is closed');

    const meeting = resolution.agendaItem.meeting;
    const perShare = meeting.votingWeight === VotingWeight.PER_SHARE;

    // Tenant isolation: every submitted shareholderId must belong to the meeting's coop.
    const shareholderIds = [...new Set(votes.map((v) => v.shareholderId))];
    if (shareholderIds.length > 0) {
      const validShareholders = await this.prisma.shareholder.findMany({
        where: { id: { in: shareholderIds }, coopId },
        select: { id: true },
      });
      const validIds = new Set(validShareholders.map((s) => s.id));
      const invalid = shareholderIds.filter((id) => !validIds.has(id));
      if (invalid.length > 0) {
        throw new ForbiddenException(
          `Shareholder(s) do not belong to this coop: ${invalid.join(', ')}`,
        );
      }
    }

    // Validate any proxy references belong to THIS meeting and are non-revoked.
    const proxyIds = [
      ...new Set(votes.map((v) => v.castViaProxyId).filter((x): x is string => !!x)),
    ];
    if (proxyIds.length > 0) {
      const validProxies = await this.prisma.proxy.findMany({
        where: { id: { in: proxyIds }, meetingId: meeting.id, revokedAt: null },
        select: { id: true },
      });
      const validProxyIds = new Set(validProxies.map((p) => p.id));
      const invalid = proxyIds.filter((id) => !validProxyIds.has(id));
      if (invalid.length > 0) {
        throw new BadRequestException(
          `Proxy reference(s) invalid for this meeting: ${invalid.join(', ')}`,
        );
      }
    }

    if (votingRulesActive(meeting.coop)) {
      return this.recordVotesWithRules(meeting, resolutionId, votes);
    }

    return this.prisma.$transaction(
      async (tx) => {
        // The lock serialises two admins saving the same resolution, so the check below
        // sees every vote committed before this write.
        await this.votingRules.lockOpenResolution(tx, resolutionId, 'Resolution is closed');
        await this.refuseSilentReplacement(tx, resolutionId, votes);
        for (const v of votes) {
          let weight = 1;
          if (perShare) {
            const registrations = await tx.registration.findMany({
              where: {
                shareholderId: v.shareholderId,
                status: { in: ['ACTIVE', 'COMPLETED'] },
                type: { in: ['BUY', 'SELL'] },
              },
              select: {
                type: true,
                quantity: true,
              },
            });
            weight = this.computePerShareWeight(registrations);
          }

          await tx.vote.upsert({
            where: {
              resolutionId_shareholderId: { resolutionId, shareholderId: v.shareholderId },
            },
            create: {
              resolutionId,
              shareholderId: v.shareholderId,
              choice: v.choice,
              weight,
              castViaProxyId: v.castViaProxyId,
            },
            update: {
              choice: v.choice,
              weight,
              castViaProxyId: v.castViaProxyId,
              castAt: new Date(),
            },
          });
        }

        const [forAgg, againstAgg, abstainAgg] = await Promise.all([
          tx.vote.aggregate({
            where: { resolutionId, choice: VoteChoice.FOR },
            _sum: { weight: true },
          }),
          tx.vote.aggregate({
            where: { resolutionId, choice: VoteChoice.AGAINST },
            _sum: { weight: true },
          }),
          tx.vote.aggregate({
            where: { resolutionId, choice: VoteChoice.ABSTAIN },
            _sum: { weight: true },
          }),
        ]);

        return tx.resolution.update({
          where: { id: resolutionId },
          data: {
            votesFor: forAgg._sum.weight ?? 0,
            votesAgainst: againstAgg._sum.weight ?? 0,
            votesAbstain: abstainAgg._sum.weight ?? 0,
          },
        });
      },
      { timeout: RULES_TX_TIMEOUT_MS },
    );
  }

  /**
   * Refuses the whole request when a vote targets a member who already has a vote and does
   * not carry replaceExisting. The server cannot tell a deliberate change from a client that
   * sends a default (the old dialog sent ABSTAIN for every member). The check ignores the choice: a
   * 409 for a different choice and a 200 for the same one would reveal the stored choice.
   * The caller holds the resolution lock.
   */
  private async refuseSilentReplacement(
    tx: Prisma.TransactionClient,
    resolutionId: string,
    votes: RecordVoteDto[],
  ): Promise<void> {
    if (votes.length === 0) return;
    const existing = await tx.vote.findMany({
      where: { resolutionId, shareholderId: { in: votes.map((v) => v.shareholderId) } },
      select: { shareholderId: true },
    });
    const voted = new Set(existing.map((v) => v.shareholderId));
    const refused = votes
      .filter((v) => voted.has(v.shareholderId) && v.replaceExisting !== true)
      .map((v) => v.shareholderId)
      .sort();
    if (refused.length === 0) return;
    const body: VoteExistsConflictDto = {
      statusCode: 409,
      code: 'VOTE_EXISTS',
      message:
        `A vote already exists for shareholder(s) ${refused.join(', ')}. ` +
        'Nothing was saved. Send replaceExisting: true for each vote that should replace one.',
      shareholderIds: refused,
    };
    throw new ConflictException(body);
  }

  /**
   * GET :id/resolutions/:resId/ballot-state. 404 when the resolution is not in this meeting
   * and coop. Says which members have a vote, never how they voted. Choices are returned
   * only for members linked to `userId`: the query that reads choices filters on that user,
   * so no other member's choice is ever loaded.
   */
  async ballotState(
    coopId: string,
    meetingId: string,
    resolutionId: string,
    userId: string,
  ): Promise<ResolutionBallotStateDto> {
    const resolution = await this.prisma.resolution.findFirst({
      where: { id: resolutionId, agendaItem: { meetingId, meeting: { coopId } } },
      select: { id: true },
    });
    if (!resolution) throw new NotFoundException('Resolution not found');

    const [voters, own] = await Promise.all([
      this.prisma.vote.findMany({
        where: { resolutionId, shareholder: { coopId } },
        select: { shareholderId: true },
      }),
      // Prisma drops an undefined filter and would match every member: no id, no choices.
      userId
        ? this.prisma.vote.findMany({
            where: { resolutionId, shareholder: { coopId, userId } },
            select: { shareholderId: true, choice: true },
          })
        : Promise.resolve([]),
    ]);

    return {
      resolutionId: resolution.id,
      votedShareholderIds: voters.map((v) => v.shareholderId).sort(),
      ownVotes: own
        .map((v) => ({ shareholderId: v.shareholderId, choice: v.choice }))
        .sort((a, b) => (a.shareholderId < b.shareholderId ? -1 : 1)),
    };
  }

  async closeResolution(coopId: string, resolutionId: string) {
    const r = await this.prisma.resolution.findUnique({
      where: { id: resolutionId },
      include: { agendaItem: { include: { meeting: { select: VOTING_RULES_MEETING_SELECT } } } },
    });
    if (!r) throw new NotFoundException('Resolution not found');
    if (r.agendaItem.meeting.coopId !== coopId) {
      throw new ForbiddenException('Resolution does not belong to this coop');
    }
    if (r.closedAt) throw new BadRequestException('Resolution already closed');

    if (votingRulesActive(r.agendaItem.meeting.coop)) {
      return this.closeWithRules(r.agendaItem.meeting, resolutionId, r.majorityType);
    }

    const passed = this.computeOutcome({
      majorityType: r.majorityType,
      votesFor: r.votesFor,
      votesAgainst: r.votesAgainst,
      votesAbstain: r.votesAbstain,
    });

    return this.prisma.resolution.update({
      where: { id: resolutionId },
      data: { passed, closedAt: new Date() },
    });
  }

  /**
   * Statutory voting rules on (docs/meetings/voting-cap.md §3.6): write the choices, then
   * recompute every vote of the resolution from the register on the record day.
   */
  private async recordVotesWithRules(
    meeting: VotingRulesMeeting,
    resolutionId: string,
    votes: RecordVoteDto[],
  ) {
    const prepared = await this.votingRules.prepare(meeting, new Date());
    return this.prisma.$transaction(
      async (tx) => {
        await this.votingRules.lockOpenResolution(tx, resolutionId, 'Resolution is closed');
        await this.refuseSilentReplacement(tx, resolutionId, votes);
        for (const v of votes) {
          await tx.vote.upsert({
            where: {
              resolutionId_shareholderId: { resolutionId, shareholderId: v.shareholderId },
            },
            // weight is set by the recomputation below, in the same transaction.
            create: {
              resolutionId,
              shareholderId: v.shareholderId,
              choice: v.choice,
              weight: 0,
              castViaProxyId: v.castViaProxyId,
            },
            update: {
              choice: v.choice,
              castViaProxyId: v.castViaProxyId,
              castAt: new Date(),
            },
          });
        }
        await this.votingRules.recomputeResolution(tx, prepared, resolutionId);
        return tx.resolution.findUniqueOrThrow({ where: { id: resolutionId } });
      },
      { timeout: RULES_TX_TIMEOUT_MS },
    );
  }

  /** Final computation, then the outcome from the capped totals (spec §3.7). */
  private async closeWithRules(
    meeting: VotingRulesMeeting,
    resolutionId: string,
    majorityType: MajorityType,
  ) {
    const prepared = await this.votingRules.prepare(meeting, new Date());
    return this.prisma.$transaction(
      async (tx) => {
        await this.votingRules.lockOpenResolution(tx, resolutionId, 'Resolution already closed');
        const totals = await this.votingRules.recomputeResolution(tx, prepared, resolutionId);
        const passed = outcomeFromMillionths(majorityType, totals.cappedFor, totals.cappedAgainst);
        return tx.resolution.update({
          where: { id: resolutionId },
          data: { passed, closedAt: new Date() },
        });
      },
      { timeout: RULES_TX_TIMEOUT_MS },
    );
  }
}
