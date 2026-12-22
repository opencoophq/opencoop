import type {
  RegisterActorType,
  RegisterEntryOrigin,
  RegisterEntryType,
  RegisterSourceType,
  TransferReason,
} from '@opencoop/database';
import type { DesiredEntry } from './register-derive';
import { formatRegisterDay } from './register-dates';

/**
 * Pure diff between the entries already in the register and the entries the source
 * rows imply. Produces the entries to append, in order. No database access.
 */

/** The content of an entry that a correction compares and copies. Money in cents. */
interface EntryContent {
  effectiveDate: Date;
  shareholderId: string;
  counterpartyShareholderId: string | null;
  shareClassId: string;
  quantity: number;
  amountCents: number;
  paidInCents: number;
  priceCents: number | null;
  lotId: string | null;
  counterpartyLotId: string | null;
  groupId: string | null;
  transferReason: TransferReason | null;
}

export interface ExistingEntry extends EntryContent {
  id: string;
  sequenceNumber: number;
  entryType: RegisterEntryType;
  sourceType: RegisterSourceType;
  sourceId: string | null;
  sourceRevision: number;
  correctsEntryId: string | null;
}

export interface PlannedEntry extends EntryContent {
  entryType: RegisterEntryType;
  sourceType: RegisterSourceType;
  sourceId: string;
  sourceRevision: number;
  correctsEntryId: string | null;
  note: string | null;
  actorType: RegisterActorType;
  actorUserId: string | null;
  origin: RegisterEntryOrigin;
}

export interface RegisterPlan {
  entries: PlannedEntry[];
  /** Non-correction entries in `entries`. */
  appended: number;
  /** CORRECTION entries in `entries`. */
  corrected: number;
}

export const DEFAULT_MAX_CORRECTIONS = 50;

export class RegisterCorrectionLimitError extends Error {
  constructor(
    readonly corrections: number,
    readonly limit: number,
  ) {
    super(
      `Register sync planned ${corrections} corrections; the limit is ${limit}. Nothing was ` +
        'written. Check the source rows, then rerun with a higher maxCorrections.',
    );
    this.name = 'RegisterCorrectionLimitError';
  }
}

export function assertCorrectionLimit(plan: RegisterPlan, limit = DEFAULT_MAX_CORRECTIONS): void {
  if (plan.corrected > limit) throw new RegisterCorrectionLimitError(plan.corrected, limit);
}

const CORRECTION_NOTE = 'source changed';
/**
 * Source types whose entries the sync derives and may correct. MANUAL and EXIT_PAYOUT
 * (reserved for wave 2) entries are never touched; wave 2 adds EXIT_PAYOUT here.
 */
const MANAGED_SOURCES: ReadonlySet<RegisterSourceType> = new Set<RegisterSourceType>([
  'REGISTRATION',
  'PAYMENT',
]);
const TYPE_RANK: Record<RegisterEntryType, number> = {
  ISSUE: 0,
  PAYMENT: 1,
  TRANSFER: 2,
  WITHDRAWAL: 3,
  EXCLUSION: 4,
  REPAYMENT: 5,
  CORRECTION: 6,
};

export const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const sourceOf = (e: { sourceType: string; sourceId: string | null }) =>
  `${e.sourceType}:${e.sourceId}`;
const keyOf = (e: { sourceType: string; sourceId: string | null; entryType: string }) =>
  `${sourceOf(e)}:${e.entryType}`;

const sameContent = (a: EntryContent, b: EntryContent) =>
  formatRegisterDay(a.effectiveDate) === formatRegisterDay(b.effectiveDate) &&
  a.shareholderId === b.shareholderId &&
  a.counterpartyShareholderId === b.counterpartyShareholderId &&
  a.shareClassId === b.shareClassId &&
  a.quantity === b.quantity &&
  a.amountCents === b.amountCents &&
  a.paidInCents === b.paidInCents &&
  a.priceCents === b.priceCents &&
  a.lotId === b.lotId &&
  a.counterpartyLotId === b.counterpartyLotId &&
  a.groupId === b.groupId &&
  a.transferReason === b.transferReason;

interface Item {
  effectiveDate: number;
  createdAt: number;
  sourceId: string;
  rank: number;
  entries: PlannedEntry[];
}

/**
 * Per source key (sourceType, sourceId, entryType) the latest revision counts. It is
 * active unless a CORRECTION targets it.
 * - desired, no active entry: append (revision = latest + 1, or 0 for a new key);
 * - desired, active entry with other content: CORRECTION of it, then the new entry;
 * - not desired, active entry: CORRECTION only.
 * Only REGISTRATION and PAYMENT entries are managed; MANUAL and EXIT_PAYOUT entries are
 * left alone.
 *
 * A CORRECTION copies the target's dates, parties, class, quantity, amounts, lots,
 * group and reason, except counterpartyShareholderId: the DB allows a counterparty on
 * TRANSFER rows only. Its sourceRevision is the next free CORRECTION revision for the
 * source, which equals the target's revision whenever a source maps to one entry type.
 */
export function planRegisterSync(
  existing: ExistingEntry[],
  desired: DesiredEntry[],
  origin: RegisterEntryOrigin,
): RegisterPlan {
  const reversed = new Set<string>();
  const nextCorrectionRevision = new Map<string, number>();
  const latest = new Map<string, ExistingEntry>();

  for (const e of existing) {
    if (e.entryType === 'CORRECTION') {
      if (e.correctsEntryId) reversed.add(e.correctsEntryId);
      const source = sourceOf(e);
      nextCorrectionRevision.set(
        source,
        Math.max(nextCorrectionRevision.get(source) ?? 0, e.sourceRevision + 1),
      );
    } else if (MANAGED_SOURCES.has(e.sourceType) && e.sourceId) {
      const key = keyOf(e);
      const current = latest.get(key);
      if (!current || e.sourceRevision > current.sourceRevision) latest.set(key, e);
    }
  }

  const correctionActor = {
    actorType: (origin === 'LIVE' ? 'SYSTEM' : 'UNKNOWN_BACKFILL') as RegisterActorType,
    actorUserId: null,
    origin,
  };
  const correctionOf = (target: ExistingEntry): PlannedEntry => {
    const source = sourceOf(target);
    const revision = nextCorrectionRevision.get(source) ?? 0;
    nextCorrectionRevision.set(source, revision + 1);
    return {
      entryType: 'CORRECTION',
      sourceType: target.sourceType,
      sourceId: target.sourceId!,
      sourceRevision: revision,
      correctsEntryId: target.id,
      note: CORRECTION_NOTE,
      effectiveDate: target.effectiveDate,
      shareholderId: target.shareholderId,
      counterpartyShareholderId: null,
      shareClassId: target.shareClassId,
      quantity: target.quantity,
      amountCents: target.amountCents,
      paidInCents: target.paidInCents,
      priceCents: target.priceCents,
      lotId: target.lotId,
      counterpartyLotId: target.counterpartyLotId,
      groupId: target.groupId,
      transferReason: target.transferReason,
      ...correctionActor,
    };
  };
  const fromDesired = (d: DesiredEntry, sourceRevision: number): PlannedEntry => {
    const { sourceCreatedAt, ...rest } = d;
    void sourceCreatedAt;
    return { ...rest, sourceRevision, correctsEntryId: null, note: null };
  };

  const items: Item[] = [];
  const seen = new Set<string>();
  for (const d of desired) {
    const key = keyOf(d);
    if (seen.has(key)) continue;
    seen.add(key);
    const current = latest.get(key);
    const active = current && !reversed.has(current.id) ? current : undefined;
    if (active && sameContent(active, d)) continue;
    const entries: PlannedEntry[] = [];
    if (active) entries.push(correctionOf(active));
    entries.push(fromDesired(d, current ? current.sourceRevision + 1 : 0));
    items.push({
      effectiveDate: d.effectiveDate.getTime(),
      createdAt: d.sourceCreatedAt.getTime(),
      sourceId: d.sourceId,
      rank: TYPE_RANK[d.entryType],
      entries,
    });
  }
  for (const [key, current] of latest) {
    if (seen.has(key) || reversed.has(current.id)) continue;
    items.push({
      effectiveDate: current.effectiveDate.getTime(),
      createdAt: 0,
      sourceId: current.sourceId!,
      rank: TYPE_RANK[current.entryType],
      entries: [correctionOf(current)],
    });
  }

  items.sort(
    (a, b) =>
      a.effectiveDate - b.effectiveDate ||
      a.createdAt - b.createdAt ||
      compareIds(a.sourceId, b.sourceId) ||
      a.rank - b.rank,
  );
  const entries = items.flatMap((i) => i.entries);
  const corrected = entries.filter((e) => e.entryType === 'CORRECTION').length;
  return { entries, appended: entries.length - corrected, corrected };
}
