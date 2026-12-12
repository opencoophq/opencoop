/**
 * One-click match suggestions for the bank import page. Derived on the client from the
 * coop's unlinked payments and open registrations, compared on the structured communication
 * (OGM) of the bank line. Only targets that POST .../bank-transactions/:id/match accepts are
 * suggested (see BankImportService.manualMatch):
 *   - an unlinked payment only when its amount equals the bank line amount to the cent;
 *   - a registration only while it is PENDING_PAYMENT or ACTIVE.
 */

export type MatchTarget = { registrationId?: string; paymentId?: string; chargeCardId?: string };

export interface SuggestionShareholder {
  firstName?: string | null;
  lastName?: string | null;
  companyName?: string | null;
}

export interface SuggestionTx {
  matchStatus: string;
  amount: number | string;
  ogmCode: string | null;
}

export interface SuggestionPayment {
  id: string;
  amount: number | string;
  registration?: {
    ogmCode: string | null;
    shareholder?: SuggestionShareholder | null;
  } | null;
}

export interface SuggestionRegistration {
  id: string;
  ogmCode: string | null;
  totalAmount: number | string;
  status: string;
  shareholder?: SuggestionShareholder | null;
}

export interface Suggestion {
  target: MatchTarget;
  name: string;
  ogmCode: string | null;
  expectedAmount: number;
}

/** Registration statuses the match endpoint accepts for a new payment. */
export const MATCHABLE_REGISTRATION_STATUSES = ['PENDING_PAYMENT', 'ACTIVE'];

const digits = (value: string | null | undefined) => (value ?? '').replace(/\D/g, '');

/** Euros to whole cents, or null for a value that is not a finite number. */
export const toCents = (value: number | string): number | null => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

export const shareholderName = (shareholder: SuggestionShareholder | null | undefined) =>
  shareholder
    ? shareholder.companyName ||
      `${shareholder.firstName || ''} ${shareholder.lastName || ''}`.trim()
    : '';

export function suggestMatch(
  tx: SuggestionTx,
  payments: SuggestionPayment[],
  registrations: SuggestionRegistration[],
): Suggestion | null {
  const ogm = digits(tx.ogmCode);
  const txCents = toCents(tx.amount);
  if (tx.matchStatus !== 'UNMATCHED' || txCents === null || txCents <= 0 || !ogm) return null;

  const payment = payments.find(
    (p) => digits(p.registration?.ogmCode) === ogm && toCents(p.amount) === txCents,
  );
  if (payment) {
    return {
      target: { paymentId: payment.id },
      name: shareholderName(payment.registration?.shareholder),
      ogmCode: payment.registration?.ogmCode ?? null,
      expectedAmount: Number(payment.amount),
    };
  }

  const registration = registrations.find(
    (r) => digits(r.ogmCode) === ogm && MATCHABLE_REGISTRATION_STATUSES.includes(r.status),
  );
  if (registration) {
    return {
      target: { registrationId: registration.id },
      name: shareholderName(registration.shareholder),
      ogmCode: registration.ogmCode,
      expectedAmount: Number(registration.totalAmount),
    };
  }
  return null;
}
