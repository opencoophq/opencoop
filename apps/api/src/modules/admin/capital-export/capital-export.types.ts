import type { RegisterEntryType, TransferReason } from '@opencoop/database';

/**
 * Register-based capital statement and accountant export (Coop.capitalExportEnabled).
 * See docs/reports/capital-export.md.
 *
 * Date rule: every amount is dated by the register effective date of its entry.
 * Subscribed capital (ISSUE) counts on the registration's registerDate; paid-in capital
 * (PAYMENT) counts on the bank date of the payment; transfers and withdrawals count on
 * the transaction date in the register. Opening, mutations and closing all use it.
 *
 * Money is a number in euros, rounded to cents (summed in integer cents). Days are
 * YYYY-MM-DD strings (Europe/Brussels calendar days).
 */

/** Shares, subscribed capital (geplaatst/onderschreven) and paid-in capital (gestort). */
export interface CapitalMeasures {
  shares: number;
  subscribed: number;
  paidIn: number;
}

/**
 * One side of one register entry, signed from the member's point of view. A TRANSFER
 * gives two rows with the same sequence number (transferor −, transferee +). A
 * CORRECTION gives the opposite of each row of the entry it reverses.
 */
export interface CapitalExportRow {
  /** Register effective date, YYYY-MM-DD. */
  date: string;
  sequenceNumber: number;
  entryType: RegisterEntryType;
  shareholderId: string;
  /** Member number as text; the shareholder id when the member has no number. */
  memberRef: string;
  shareClassId: string;
  shareClassCode: string;
  shares: number;
  subscribed: number;
  paidIn: number;
  /** WITHDRAWAL / EXCLUSION: value owed to the member for the cancelled shares. */
  exitValue: number | null;
  /** REPAYMENT: amount paid out to the member. Not a capital movement. */
  repaid: number | null;
  /** TRANSFER: the other party. */
  counterpartyMemberRef: string | null;
  transferReason: TransferReason | null;
  /** CORRECTION: sequence number of the entry it reverses. */
  correctsSequenceNumber: number | null;
}

export interface CapitalExportClassLine {
  shareClassId: string;
  shareClassCode: string;
  shareClassName: string;
  /** Holdings-as-of on the day before `from`. */
  opening: CapitalMeasures;
  /** Sum of the rows of this class. */
  mutations: CapitalMeasures;
  /** opening + mutations. */
  expectedClosing: CapitalMeasures;
  /** Holdings-as-of on `to`. */
  closing: CapitalMeasures;
  /** closing − expectedClosing. All zero when the class reconciles. */
  difference: CapitalMeasures;
  reconciled: boolean;
}

export interface CapitalExportTypeTotal {
  entryType: RegisterEntryType;
  /** Number of rows. */
  rows: number;
  shares: number;
  subscribed: number;
  paidIn: number;
  exitValue: number;
  repaid: number;
}

export interface RegisterCapitalStatement {
  basis: 'register';
  from: string;
  to: string;
  /** Register cut-off used by every read of this statement. */
  lastSequenceNumber: number;
  generatedAt: string;
  rows: CapitalExportRow[];
  /** One line per share class of the coop, by class code. */
  classes: CapitalExportClassLine[];
  /** Sum over all classes. */
  total: Omit<CapitalExportClassLine, 'shareClassId' | 'shareClassCode' | 'shareClassName'>;
  byType: CapitalExportTypeTotal[];
  /** True when every class reconciles. */
  reconciled: boolean;
}
