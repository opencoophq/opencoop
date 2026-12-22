import type {
  RegisterActorType,
  RegisterEntryOrigin,
  RegisterEntryType,
  RegisterSourceType,
  TransferReason,
} from '@opencoop/database';

/**
 * Public contract of the register module. Wave 2 (voting cap, capital export,
 * dividend cap, withdrawal/exclusion, member voting) builds on these types.
 * Change them only with a note in docs/register/holdings-as-of.md.
 *
 * Money is a number in euros, rounded to cents. Dates are JS Dates (UTC instants).
 */

export interface HoldingsAsOfOptions {
  /**
   * Bitemporal cut-off. Only entries with recordedAt <= knownAt count: "the
   * register as it was written at that moment". Default: every entry recorded so
   * far (including later corrections of earlier facts), with no recordedAt filter.
   */
  knownAt?: Date;
  /**
   * Upper bound on the sequence cut-off. The cut-off is the lower of this and the
   * one knownAt resolves to. Pass the same value to several reads to see one
   * register prefix, even while new entries are being written.
   */
  maxSequenceNumber?: number;
  /** Restrict to these members (ids are checked against the coop). */
  shareholderIds?: string[];
  /** Also return members who held shares before asOf but none on asOf. Default false. */
  includeFormerMembers?: boolean;
}

export interface ClassHoldingAsOf {
  shareClassId: string;
  shareClassCode: string;
  shareClassName: string;
  /** Current flag on the class. Class flag history is not tracked. */
  hasVotingRights: boolean;
  shares: number;
  /** Nominal value of the shares held (subscribed capital). */
  subscribedAmount: number;
  /** Paid-in capital on those shares (stortingen), after transfers and withdrawals. */
  paidInAmount: number;
  /** subscribedAmount - paidInAmount, never below 0. */
  unpaidAmount: number;
}

export interface MemberHoldingAsOf {
  shareholderId: string;
  /** True when the member holds at least one share on asOf. */
  isMember: boolean;
  /** Start of the membership period that contains asOf; null when not a member. */
  memberSince: Date | null;
  /** Shareholder.deceasedAt when it is on or before asOf, else null. */
  deceasedAt: Date | null;
  classes: ClassHoldingAsOf[];
  totalShares: number;
  totalSubscribedAmount: number;
  totalPaidInAmount: number;
}

export interface HoldingsAsOf {
  coopId: string;
  asOf: Date;
  knownAt: Date;
  /** Highest register sequence number taken into account. 0 when the register is empty. */
  lastSequenceNumber: number;
  members: MemberHoldingAsOf[];
  /** Per class totals over all members (art. 6:25, 1°: total issued shares per class). */
  classTotals: Omit<ClassHoldingAsOf, 'unpaidAmount'>[];
}

export interface MembershipPeriod {
  from: Date;
  /** First day without shares; null while the period is open. */
  to: Date | null;
}

/**
 * Raw material for vote weighting. Wave 2 decides the rule (per member or per
 * share, paid shares only, statutory cap); this API does not apply one.
 */
export interface VotingBasisAsOf {
  shareholderId: string;
  isMember: boolean;
  /** Shares in classes with hasVotingRights = true. */
  votingShares: number;
  /**
   * Of those, shares whose nominal value is fully paid: per class
   * floor(paidIn / (subscribed / shares)), the nominal from the register.
   */
  fullyPaidVotingShares: number;
  /** Unpaid amount on voting shares (input for art. 6:41 suspension). */
  unpaidAmountOnVotingShares: number;
  deceasedAt: Date | null;
}

/** One register entry, as returned by the read API and printed on extracts. */
export interface RegisterEntryView {
  id: string;
  sequenceNumber: number;
  entryType: RegisterEntryType;
  effectiveDate: Date;
  recordedAt: Date;
  shareholderId: string;
  counterpartyShareholderId: string | null;
  shareClassId: string;
  quantity: number;
  amount: number;
  paidInAmount: number;
  pricePerShare: number | null;
  transferReason: TransferReason | null;
  /** The BUY registration (lot) the entry acts on; for a TRANSFER, the source lot. */
  lotId: string | null;
  /** TRANSFER only: the lot written for the transferee. */
  counterpartyLotId: string | null;
  /** Groups the entries of one admin action, e.g. the ShareTransfer id. */
  groupId: string | null;
  correctsEntryId: string | null;
  /** True when a later CORRECTION reverses this entry (within knownAt). */
  reversed: boolean;
  actorType: RegisterActorType;
  actorUserId: string | null;
  origin: RegisterEntryOrigin;
  sourceType: RegisterSourceType;
  sourceId: string | null;
  entryHash: string;
}

export interface RegisterSyncOptions {
  /** Plan only: compute what would be appended, write nothing. */
  dryRun?: boolean;
  /**
   * Refuse to write when the plan holds more CORRECTION entries than this. Guards
   * against a mapping bug mass-reversing the register. Default 50.
   */
  maxCorrections?: number;
  /**
   * Give up when the per-coop register lock is not free within this time
   * (milliseconds, a whole number of at least 1). The transaction fails and nothing
   * is written. Default: wait for the lock.
   */
  lockTimeoutMs?: number;
}

export interface RegisterSyncResult {
  coopId: string;
  /** New non-correction entries (planned when dryRun). */
  appended: number;
  /** CORRECTION entries (planned when dryRun). */
  corrected: number;
  lastSequenceNumber: number;
  dryRun: boolean;
}

export interface ReconciliationClassRow {
  shareClassId: string;
  shareClassCode: string;
  /** From the operational tables (registrations/payments), as the app counts today. */
  expectedShares: number;
  expectedPaidIn: number;
  /** From the register entries. */
  registerShares: number;
  registerPaidIn: number;
}

export interface ReconciliationReport {
  coopId: string;
  ok: boolean;
  expectedMembers: number;
  registerMembers: number;
  classes: ReconciliationClassRow[];
  /** Shareholder ids whose share count differs between the two sides. */
  mismatchedShareholderIds: string[];
}
