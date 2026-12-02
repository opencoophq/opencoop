import { MajorityType, VotingWeight } from '@opencoop/database';
import type { VoteWeightReason, VotingCapBasis } from '@opencoop/shared';

/**
 * Statutory voting rules for the general meeting: the voting cap (stemplafond) and the
 * art. 6:41 WVV suspension of votes on unpaid shares. Pure functions, no database.
 * The rule and its rounding are in docs/meetings/voting-cap.md §3.
 *
 * Weights are whole votes (numbers). Capped weights are BigInt millionths of a vote,
 * rounded down, so that no holder ever exceeds the limit L.
 */

export const MILLION = 1_000_000n;

/** The part of VotingBasisAsOf (register module) that the rules read. */
export interface BasisRow {
  shareholderId: string;
  isMember: boolean;
  votingShares: number;
  fullyPaidVotingShares: number;
}

export interface VotingRulesSettings {
  capEnabled: boolean;
  /** votingCapPercent in basis points: 10.00 % = 1000. */
  capBasisPoints: number;
  basis: VotingCapBasis;
  includesProxies: boolean;
  suspendOnUnpaidCall: boolean;
}

export interface ActiveProxy {
  grantorShareholderId: string;
  delegateShareholderId: string;
}

export interface VotingRulesInput {
  /** getVotingBasisAsOf on the record day. Members only; anyone else has no votes. */
  basis: readonly BasisRow[];
  votingWeight: VotingWeight;
  settings: VotingRulesSettings;
  /** Checked in for this meeting. */
  present: Iterable<string>;
  /** Proxies of this meeting with revokedAt = null. */
  proxies: readonly ActiveProxy[];
  /**
   * Shareholders with a vote on the resolution (any choice, abstain included). They
   * count in D, and only their votes count in a holder's total.
   */
  voters: Iterable<string>;
  /** Extra shareholders that need a row in the result. */
  subjects?: Iterable<string>;
}

export interface ShareholderWeight {
  shareholderId: string;
  /**
   * Who holds this vote for the cap: the end of the proxy chain (A -> B -> C gives C),
   * or the shareholder itself. Each member of a proxy cycle holds itself.
   */
  holderShareholderId: string;
  raw: number;
  eligible: number;
  /** Sum of the eligible weights of the voters held by the holder. */
  holderTotal: number;
  /** Cap factor of the holder in millionths, rounded down; MILLION when not capped. */
  factorMillionths: bigint;
  cappedMillionths: bigint;
  reasons: VoteWeightReason[];
}

export interface VotingRulesResult {
  /** D: eligible votes present or represented, or every eligible vote (ALL_VOTES). */
  denominator: number;
  /** L in millionths; null when the cap is off. */
  limitMillionths: bigint | null;
  /** One row per shareholder in basis, present, proxies, voters, and subjects. */
  weights: Map<string, ShareholderWeight>;
}

/**
 * A Decimal(5,2) percent (Prisma Decimal string or number) as whole basis points.
 * Allowed: more than 0, at most 100, at most 2 decimals.
 */
export function percentToBasisPoints(percent: string | number | { toString(): string }): number {
  const text = String(percent).trim();
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw new RangeError(`Invalid voting cap percent: ${text}`);
  const points = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (points <= 0 || points > 10_000) throw new RangeError(`Invalid voting cap percent: ${text}`);
  return points;
}

/** Millionths as a fixed 6-decimal string, the form Prisma stores in Decimal(18,6). */
export function formatMillionths(value: bigint): string {
  const sign = value < 0n ? '-' : '';
  const abs = value < 0n ? -value : value;
  return `${sign}${abs / MILLION}.${(abs % MILLION).toString().padStart(6, '0')}`;
}

/** Millionths as a JS number of votes (for API responses). */
export function millionthsToNumber(value: bigint): number {
  return Number(formatMillionths(value));
}

/**
 * VotesService.computeOutcome on millionths, exact. Abstentions are not an input:
 * they stay out of numerator and denominator.
 */
export function outcomeFromMillionths(
  majorityType: MajorityType,
  votesFor: bigint,
  votesAgainst: bigint,
): boolean {
  switch (majorityType) {
    case MajorityType.SIMPLE:
      return votesFor > votesAgainst;
    case MajorityType.TWO_THIRDS:
      if (votesFor + votesAgainst === 0n) return false;
      return votesFor * 3n >= (votesFor + votesAgainst) * 2n;
    case MajorityType.THREE_QUARTERS:
      if (votesFor + votesAgainst === 0n) return false;
      return votesFor * 4n >= (votesFor + votesAgainst) * 3n;
  }
}

interface Eligibility {
  raw: number;
  eligible: number;
  reasons: VoteWeightReason[];
}

function eligibilityOf(
  row: BasisRow | undefined,
  votingWeight: VotingWeight,
  suspend: boolean,
): Eligibility {
  if (!row || !row.isMember) return { raw: 0, eligible: 0, reasons: ['NOT_A_MEMBER'] };
  const voting = Math.max(0, row.votingShares);
  const paid = Math.max(0, Math.min(voting, row.fullyPaidVotingShares));
  const perShare = votingWeight === VotingWeight.PER_SHARE;
  const raw = perShare ? voting : voting > 0 ? 1 : 0;
  let eligible = raw;
  if (suspend) eligible = perShare ? paid : paid > 0 ? 1 : 0;
  const reasons: VoteWeightReason[] = [];
  if (voting === 0) reasons.push('NO_VOTING_CLASS');
  if (suspend && eligible < raw) reasons.push('UNPAID_CALL');
  return { raw, eligible, reasons };
}

/**
 * The holder of every id: follow the active proxies to the end of the chain. On a cycle,
 * each member of the cycle holds itself, and an id that leads into the cycle is held by
 * the first cycle member its chain reaches.
 */
function proxyHolders(
  ids: Iterable<string>,
  delegateOf: ReadonlyMap<string, string>,
): Map<string, string> {
  const holder = new Map<string, string>();
  for (const start of ids) {
    if (holder.has(start)) continue;
    const path: string[] = [];
    const onPath = new Map<string, number>();
    let current = start;
    let end: string;
    for (;;) {
      const known = holder.get(current);
      if (known !== undefined) {
        end = known;
        break;
      }
      const seenAt = onPath.get(current);
      if (seenAt !== undefined) {
        // Cycle: path[seenAt..] are its members; each holds itself.
        for (const member of path.slice(seenAt)) holder.set(member, member);
        path.length = seenAt;
        end = current;
        break;
      }
      onPath.set(current, path.length);
      path.push(current);
      const next = delegateOf.get(current);
      if (next === undefined) {
        end = current;
        break;
      }
      current = next;
    }
    for (const id of path) holder.set(id, end);
  }
  return holder;
}

/**
 * Weights of every shareholder under the rules (spec §3.2–3.5). The result depends on
 * the sets in the input only, not on their order or on who casts which vote.
 */
export function computeVotingWeights(input: VotingRulesInput): VotingRulesResult {
  const { settings, votingWeight } = input;
  const basisById = new Map(input.basis.map((b) => [b.shareholderId, b]));
  const present = new Set(input.present);
  const voters = new Set(input.voters);

  // One active proxy per grantor (unique per meeting). Should the input hold more, the
  // lowest delegate id wins, so the order of the input does not matter.
  const delegateOf = new Map<string, string>();
  for (const p of input.proxies) {
    const current = delegateOf.get(p.grantorShareholderId);
    if (current === undefined || p.delegateShareholderId < current) {
      delegateOf.set(p.grantorShareholderId, p.delegateShareholderId);
    }
  }

  const ids = new Set<string>([
    ...basisById.keys(),
    ...present,
    ...voters,
    ...delegateOf.keys(),
    ...delegateOf.values(),
    ...(input.subjects ?? []),
  ]);

  const eligibility = new Map<string, Eligibility>();
  for (const id of ids) {
    eligibility.set(
      id,
      eligibilityOf(basisById.get(id), votingWeight, settings.suspendOnUnpaidCall),
    );
  }
  const eligibleOf = (id: string) => eligibility.get(id)?.eligible ?? 0;

  const holders = settings.includesProxies ? proxyHolders(ids, delegateOf) : null;
  const holderOf = (id: string) => holders?.get(id) ?? id;

  // Cast-based: only votes on this resolution count towards the holder's total, so an
  // uncast proxy never shrinks the holder's own votes (spec §3.3).
  const totals = new Map<string, number>();
  for (const id of voters) {
    const h = holderOf(id);
    totals.set(h, (totals.get(h) ?? 0) + eligibleOf(id));
  }

  let denominator = 0;
  if (settings.basis === 'ALL_VOTES') {
    for (const b of input.basis) if (b.isMember) denominator += eligibleOf(b.shareholderId);
  } else {
    const counted = new Set<string>([...present, ...voters]);
    for (const [grantor, delegate] of delegateOf) {
      if (present.has(delegate)) counted.add(grantor);
    }
    for (const id of counted) denominator += eligibleOf(id);
  }

  // L = p × D / 10 000 votes = p × D × 100 millionths: exact for a 2-decimal percent.
  const limitMillionths = settings.capEnabled
    ? BigInt(settings.capBasisPoints) * BigInt(denominator) * 100n
    : null;

  const weights = new Map<string, ShareholderWeight>();
  for (const id of [...ids].sort()) {
    const e = eligibility.get(id) as Eligibility;
    const holder = holderOf(id);
    const holderTotal = totals.get(holder) ?? 0;
    const eligibleMillionths = BigInt(e.eligible) * MILLION;
    const totalMillionths = BigInt(holderTotal) * MILLION;

    let factorMillionths = MILLION;
    let cappedMillionths = eligibleMillionths;
    if (limitMillionths !== null && holderTotal > 0 && totalMillionths > limitMillionths) {
      factorMillionths = limitMillionths / BigInt(holderTotal);
      cappedMillionths = (BigInt(e.eligible) * limitMillionths) / BigInt(holderTotal);
    }
    const reasons = [...e.reasons];
    if (limitMillionths !== null && cappedMillionths < eligibleMillionths) reasons.push('CAPPED');

    weights.set(id, {
      shareholderId: id,
      holderShareholderId: holder,
      raw: e.raw,
      eligible: e.eligible,
      holderTotal,
      factorMillionths,
      cappedMillionths,
      reasons,
    });
  }

  return { denominator, limitMillionths, weights };
}
