import type { RegisterEntryType } from '@opencoop/database';
import { toRegisterDay } from './register-dates';
import type {
  ClassHoldingAsOf,
  MemberHoldingAsOf,
  MembershipPeriod,
  VotingBasisAsOf,
} from './register.types';

/**
 * Pure holdings math over register entries. No database access: the service loads
 * the rows (scoped to one coop) and converts Prisma decimals to numbers first.
 * Money is summed in integer cents and returned in euros. `asOf` and effective
 * dates are register days (00:00 UTC form, see register-dates.ts).
 */

export interface CalcEntry {
  id: string;
  sequenceNumber: number;
  entryType: RegisterEntryType;
  /** Register day (00:00 UTC form). */
  effectiveDate: Date;
  shareholderId: string;
  counterpartyShareholderId: string | null;
  shareClassId: string;
  quantity: number;
  amount: number;
  paidInAmount: number;
  pricePerShare: number | null;
  correctsEntryId: string | null;
}

export interface CalcShareClass {
  id: string;
  code: string;
  name: string;
  hasVotingRights: boolean;
  /**
   * Current class price. The calculations do not use it: fully paid shares are counted
   * against the nominal value in the register (see calculateVotingBasis).
   */
  pricePerShare: number;
}

export interface CalculatedMember extends MemberHoldingAsOf {
  /** At least one membership period started on or before asOf. */
  heldSharesBefore: boolean;
}

export interface EffectiveEntries {
  /** Counting entries minus corrections and the entries they reverse, in effective order. */
  live: CalcEntry[];
  /** Entries reversed by a counting CORRECTION. */
  reversedIds: Set<string>;
}

interface Position {
  shares: number;
  subscribedCents: number;
  paidInCents: number;
}

interface Delta extends Position {
  shareholderId: string;
  shareClassId: string;
}

const toCents = (euros: number) => Math.round(euros * 100);
const toEuros = (cents: number) => cents / 100;

const byEffectiveOrder = (a: CalcEntry, b: CalcEntry) =>
  a.effectiveDate.getTime() - b.effectiveDate.getTime() || a.sequenceNumber - b.sequenceNumber;

/**
 * An entry counts when effectiveDate <= asOf (null: no bound) and sequenceNumber <=
 * lastSequenceNumber. recordedAt rises with the sequence, so a knownAt view is the
 * register prefix 1..lastSequenceNumber. A counting CORRECTION cancels its target, so
 * both drop out of `live`. That equals applying the opposite effect, and keeps a
 * corrected entry out of membership periods.
 */
export function effectiveEntries(
  entries: readonly CalcEntry[],
  asOf: Date | null,
  lastSequenceNumber: number,
): EffectiveEntries {
  const counting = entries.filter(
    (e) => (asOf === null || e.effectiveDate <= asOf) && e.sequenceNumber <= lastSequenceNumber,
  );
  const countingIds = new Set(counting.map((e) => e.id));
  const reversedIds = new Set<string>();
  for (const e of counting) {
    if (e.entryType === 'CORRECTION' && e.correctsEntryId && countingIds.has(e.correctsEntryId)) {
      reversedIds.add(e.correctsEntryId);
    }
  }
  const live = counting
    .filter((e) => e.entryType !== 'CORRECTION' && !reversedIds.has(e.id))
    .sort(byEffectiveOrder);
  return { live, reversedIds };
}

function deltas(e: CalcEntry): Delta[] {
  const qty = e.quantity;
  const amountCents = toCents(e.amount);
  const paidInCents = toCents(e.paidInAmount);
  const valueCents = e.pricePerShare === null ? amountCents : qty * toCents(e.pricePerShare);
  const own = (shares: number, subscribedCents: number, paid: number): Delta => ({
    shareholderId: e.shareholderId,
    shareClassId: e.shareClassId,
    shares,
    subscribedCents,
    paidInCents: paid,
  });

  switch (e.entryType) {
    case 'ISSUE':
      return [own(qty, amountCents, 0)];
    case 'PAYMENT':
      return [own(0, 0, amountCents)];
    case 'TRANSFER': {
      const out = [own(-qty, -valueCents, -paidInCents)];
      if (e.counterpartyShareholderId) {
        out.push({
          shareholderId: e.counterpartyShareholderId,
          shareClassId: e.shareClassId,
          shares: qty,
          subscribedCents: valueCents,
          paidInCents,
        });
      }
      return out;
    }
    case 'WITHDRAWAL':
    case 'EXCLUSION':
      return [own(-qty, -valueCents, -paidInCents)];
    default:
      // REPAYMENT pays the member out; it does not change holdings. CORRECTION is
      // handled by effectiveEntries.
      return [];
  }
}

/** Membership periods per shareholder, walking live entries in effective order. */
function walkPeriods(live: readonly CalcEntry[]): Map<string, MembershipPeriod[]> {
  const totals = new Map<string, number>();
  const periods = new Map<string, MembershipPeriod[]>();
  for (const entry of live) {
    for (const delta of deltas(entry)) {
      if (delta.shares === 0) continue;
      const before = totals.get(delta.shareholderId) ?? 0;
      const after = before + delta.shares;
      totals.set(delta.shareholderId, after);
      const list = periods.get(delta.shareholderId) ?? [];
      periods.set(delta.shareholderId, list);
      if (before <= 0 && after > 0) {
        list.push({ from: entry.effectiveDate, to: null });
      } else if (before > 0 && after <= 0 && list.length > 0) {
        list[list.length - 1].to = entry.effectiveDate;
      }
    }
  }
  return periods;
}

export function calculateMembershipPeriods(
  entries: readonly CalcEntry[],
  shareholderId: string,
  lastSequenceNumber: number,
): MembershipPeriod[] {
  const { live } = effectiveEntries(entries, null, lastSequenceNumber);
  return walkPeriods(live).get(shareholderId) ?? [];
}

export interface CalculateHoldingsInput {
  entries: readonly CalcEntry[];
  shareClasses: readonly CalcShareClass[];
  /** Register day. */
  asOf: Date;
  /** Register prefix cut-off (the knownAt view). */
  lastSequenceNumber: number;
  /** Shareholder.deceasedAt per shareholder id. */
  deceasedAt?: ReadonlyMap<string, Date | null>;
}

/** deceasedAt when its Brussels day is on or before the register day asOf, else null. */
export function deceasedOnOrBefore(deceasedAt: Date | null, asOf: Date): Date | null {
  return deceasedAt && toRegisterDay(deceasedAt) <= asOf ? deceasedAt : null;
}

/** Every shareholder touched by a live entry, in order of first appearance. */
export function calculateHoldings(input: CalculateHoldingsInput): CalculatedMember[] {
  const { live } = effectiveEntries(input.entries, input.asOf, input.lastSequenceNumber);
  const classById = new Map(input.shareClasses.map((c) => [c.id, c]));
  const positions = new Map<string, Map<string, Position>>();

  for (const entry of live) {
    for (const delta of deltas(entry)) {
      const perClass = positions.get(delta.shareholderId) ?? new Map<string, Position>();
      positions.set(delta.shareholderId, perClass);
      const pos = perClass.get(delta.shareClassId) ?? {
        shares: 0,
        subscribedCents: 0,
        paidInCents: 0,
      };
      pos.shares += delta.shares;
      pos.subscribedCents += delta.subscribedCents;
      pos.paidInCents += delta.paidInCents;
      perClass.set(delta.shareClassId, pos);
    }
  }

  const periods = walkPeriods(live);
  const members: CalculatedMember[] = [];
  for (const [shareholderId, perClass] of positions) {
    const classes: ClassHoldingAsOf[] = [...perClass.entries()]
      .filter(([, p]) => p.shares !== 0 || p.subscribedCents !== 0 || p.paidInCents !== 0)
      .map(([shareClassId, p]) => {
        const cls = classById.get(shareClassId);
        return {
          shareClassId,
          shareClassCode: cls?.code ?? '',
          shareClassName: cls?.name ?? '',
          hasVotingRights: cls?.hasVotingRights ?? false,
          shares: p.shares,
          subscribedAmount: toEuros(p.subscribedCents),
          paidInAmount: toEuros(p.paidInCents),
          unpaidAmount: toEuros(Math.max(0, p.subscribedCents - p.paidInCents)),
        };
      })
      .sort((a, b) => a.shareClassCode.localeCompare(b.shareClassCode));

    const sum = (pick: (p: Position) => number) =>
      [...perClass.values()].reduce((total, p) => total + pick(p), 0);
    const totalShares = sum((p) => p.shares);
    const memberPeriods = periods.get(shareholderId) ?? [];
    const isMember = totalShares > 0;

    members.push({
      shareholderId,
      isMember,
      memberSince: isMember ? (memberPeriods[memberPeriods.length - 1]?.from ?? null) : null,
      deceasedAt: deceasedOnOrBefore(input.deceasedAt?.get(shareholderId) ?? null, input.asOf),
      classes,
      totalShares,
      totalSubscribedAmount: toEuros(sum((p) => p.subscribedCents)),
      totalPaidInAmount: toEuros(sum((p) => p.paidInCents)),
      heldSharesBefore: memberPeriods.length > 0,
    });
  }
  return members;
}

/**
 * Raw vote-weighting input. No weighting rule is applied here. A share is fully
 * paid against its nominal value from the register (subscribed / shares of the
 * class holding), not the class's current price: exact when all lots share one
 * price, the average otherwise. A nominal of 0 means fully paid.
 */
export function calculateVotingBasis(members: readonly MemberHoldingAsOf[]): VotingBasisAsOf[] {
  return members.map((m) => {
    let votingShares = 0;
    let fullyPaidVotingShares = 0;
    let unpaidCents = 0;
    for (const c of m.classes) {
      if (!c.hasVotingRights) continue;
      const shares = Math.max(0, c.shares);
      const subscribedCents = toCents(c.subscribedAmount);
      // paidIn / (subscribed / shares), in integer cents to avoid float rounding.
      const paidShares =
        subscribedCents > 0
          ? Math.floor((toCents(c.paidInAmount) * shares) / subscribedCents)
          : shares;
      votingShares += shares;
      fullyPaidVotingShares += Math.max(0, Math.min(shares, paidShares));
      unpaidCents += toCents(c.unpaidAmount);
    }
    return {
      shareholderId: m.shareholderId,
      isMember: m.isMember,
      votingShares,
      fullyPaidVotingShares,
      unpaidAmountOnVotingShares: toEuros(unpaidCents),
      deceasedAt: m.deceasedAt,
    };
  });
}

/** Per class totals over the given members; every class of the coop, sorted by code. */
export function calculateClassTotals(
  members: readonly MemberHoldingAsOf[],
  shareClasses: readonly CalcShareClass[],
): Omit<ClassHoldingAsOf, 'unpaidAmount'>[] {
  return [...shareClasses]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((cls) => {
      let shares = 0;
      let subscribedCents = 0;
      let paidInCents = 0;
      for (const m of members) {
        for (const c of m.classes) {
          if (c.shareClassId !== cls.id) continue;
          shares += c.shares;
          subscribedCents += toCents(c.subscribedAmount);
          paidInCents += toCents(c.paidInAmount);
        }
      }
      return {
        shareClassId: cls.id,
        shareClassCode: cls.code,
        shareClassName: cls.name,
        hasVotingRights: cls.hasVotingRights,
        shares,
        subscribedAmount: toEuros(subscribedCents),
        paidInAmount: toEuros(paidInCents),
      };
    });
}
