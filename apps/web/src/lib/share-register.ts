/**
 * Pure helpers for the formal share register page.
 * The API sends day fields as `YYYY-MM-DDT00:00:00.000Z`; the first 10 characters are the day.
 */

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export const ENTRY_TYPES = [
  'ISSUE',
  'PAYMENT',
  'TRANSFER',
  'WITHDRAWAL',
  'EXCLUSION',
  'REPAYMENT',
  'CORRECTION',
] as const;
export type RegisterEntryType = (typeof ENTRY_TYPES)[number];

export const ACTOR_TYPES = ['USER', 'SYSTEM', 'UNKNOWN_BACKFILL'] as const;
export type RegisterActorType = (typeof ACTOR_TYPES)[number];

export const EXTRACT_LANGUAGES = ['nl', 'fr', 'de', 'en'] as const;
export type ExtractLanguage = (typeof EXTRACT_LANGUAGES)[number];

/** First 10 characters of a day value, or null when it is not a valid day. */
export function toDay(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const day = value.slice(0, 10);
  return DAY_RE.test(day) ? day : null;
}

/** Format a day without a timezone shift. Returns an em dash for missing or invalid values. */
export function formatRegisterDay(value: string | null | undefined, locale: string): string {
  const day = toDay(value);
  if (!day) return '—';
  const date = new Date(`${day}T12:00:00`);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Today in Europe/Brussels as YYYY-MM-DD. */
export function todayBrussels(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Brussels',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** A finite number, or 0. Guards displays against null, undefined and NaN. */
export function safeNumber(value: unknown): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

export function entryTypeKey(type: string | null | undefined): RegisterEntryType | null {
  return ENTRY_TYPES.find((t) => t === type) ?? null;
}

export function actorTypeKey(type: string | null | undefined): RegisterActorType | null {
  return ACTOR_TYPES.find((t) => t === type) ?? null;
}

/** Map the UI language (next-intl locale) to an extract language. */
export function extractLanguageFor(uiLocale: string | null | undefined): ExtractLanguage {
  const base = (uiLocale || '').slice(0, 2).toLowerCase();
  return EXTRACT_LANGUAGES.find((l) => l === base) ?? 'nl';
}

export function isValidFingerprint(value: string): boolean {
  return /^[0-9a-f]{64}$/i.test(value.trim());
}

/**
 * True when the API reports the register as not initialised: an existing coop that was
 * never backfilled. A new coop is initialised at creation, so an empty register is not
 * "uninitialised". Unknown data is not "uninitialised" either.
 */
export function isRegisterUninitialised(
  holdings: { registerInitialised?: unknown } | null | undefined,
): boolean {
  return holdings?.registerInitialised === false;
}

/** Message key (under `register.errors`) for an HTTP status from the register API. */
export function registerErrorKey(status: number | undefined, context: 'load' | 'extract'): string {
  if (status === 404) return context === 'extract' ? 'extractNotFound' : 'notEnabled';
  if (status === 403) return context === 'extract' ? 'extractForbidden' : 'forbidden';
  if (status === 409) return 'extractNotInitialised';
  if (status === 503) return 'extractUnavailable';
  return context === 'extract' ? 'extractFailed' : 'loadFailed';
}

/**
 * Paid-in effect to show on an entry row. A PAYMENT stores its sum in `amount`;
 * transfers and withdrawals store the paid-in capital they move in `paidInAmount`.
 */
export function paidInShown(entry: {
  entryType: string | null | undefined;
  amount: unknown;
  paidInAmount: unknown;
}): number {
  return entry.entryType === 'PAYMENT' ? safeNumber(entry.amount) : safeNumber(entry.paidInAmount);
}

/**
 * File name from a Content-Disposition header, or null when there is none.
 * Prefers the RFC 5987 `filename*`. Path parts are dropped.
 */
export function filenameFromContentDisposition(header: string | null | undefined): string | null {
  if (!header) return null;
  let name: string | null = null;
  const extended = /filename\*\s*=\s*([^;]+)/i.exec(header);
  if (extended) {
    const value = extended[1].trim().replace(/^[^']*'[^']*'/, '');
    try {
      name = decodeURIComponent(value.replace(/^"|"$/g, ''));
    } catch {
      return null;
    }
  } else {
    const plain = /filename\s*=\s*("([^"]*)"|[^;]*)/i.exec(header);
    if (plain) name = (plain[2] ?? plain[1]).trim();
  }
  const base = name?.split(/[\\/]/).pop()?.trim();
  return base ? base : null;
}

/**
 * The party on the other side of an entry, seen from the timeline of `memberId`.
 * An entry is booked on `shareholder` (for a TRANSFER: the transferor). When the viewed
 * member is the counterparty (the transferee), the other party is `shareholder`.
 */
export function otherParty<P>(
  entry: {
    counterpartyShareholderId: string | null;
    shareholder: P | null | undefined;
    counterparty: P | null | undefined;
  },
  memberId: string,
): P | null {
  if (entry.counterpartyShareholderId && entry.counterpartyShareholderId === memberId) {
    return entry.shareholder ?? null;
  }
  return entry.counterparty ?? null;
}
