/** Response of GET admin/coops/:coopId/dividends/:id/sepa. */

export type SepaExclusionReason =
  | 'NO_IBAN'
  | 'INVALID_IBAN'
  | 'NON_SEPA_IBAN'
  | 'INVALID_BIC'
  | 'ZERO_AMOUNT';

export interface SepaDebtor {
  name: string;
  ibanValid: boolean;
  /** null: the coop has no BIC, which is allowed. */
  bicValid: boolean | null;
}

export interface SepaPreviousExport {
  exportedAt: string;
  msgId: string;
  executionDate: string;
  transactionCount: number;
  total: number;
}

export interface SepaSummary {
  periodId: string;
  status: string;
  debtor: SepaDebtor;
  executionDateDefault: string;
  includedCount: number;
  includedTotal: number;
  excludedCount: number;
  excluded: Array<{
    shareholderId: string;
    memberNumber: number | null;
    name: string;
    reason: SepaExclusionReason;
    netAmount: number;
  }>;
  /** Earlier pain.001 downloads of this period, newest first. */
  previousExports: SepaPreviousExport[];
}

export type SepaPain001Blocker = 'IBAN' | 'BIC' | 'NO_PAYOUTS' | 'CONFIRM_REEXPORT';

/**
 * Why the pain.001 download is not possible yet, or null. After an earlier export
 * the admin must confirm, because a second upload can pay members twice.
 */
export function sepaPain001Blocker(
  sepa: SepaSummary,
  reexportConfirmed: boolean,
): SepaPain001Blocker | null {
  if (!sepa.debtor.ibanValid) return 'IBAN';
  if (sepa.debtor.bicValid === false) return 'BIC';
  if (!(sepa.includedCount > 0)) return 'NO_PAYOUTS';
  if ((sepa.previousExports?.length ?? 0) > 0 && !reexportConfirmed) return 'CONFIRM_REEXPORT';
  return null;
}

/** Message key under admin.dividendDetail.sepa for a 409 on the pain.001 download. */
export function sepaConflictMessageKey(
  debtor: SepaDebtor,
): 'errorIban' | 'errorBic' | 'errorNoPayouts' {
  if (!debtor.ibanValid) return 'errorIban';
  if (debtor.bicValid === false) return 'errorBic';
  return 'errorNoPayouts';
}
