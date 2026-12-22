/**
 * VAT treatment for OpenCoop subscriptions (issue #351). Pure helpers, no I/O.
 *
 * OpenCoop is a Belgian supplier with fixed Stripe tax rates (no Stripe Tax):
 * - BE customer: Belgian VAT (21%).
 * - EU customer outside BE with a VIES-valid VAT number that a system admin
 *   approved for this coop: reverse charge (0%) (#366).
 * - EU customer outside BE with a VIES-valid VAT number not yet approved:
 *   Belgian VAT (21%) until a system admin approves it.
 * - EU customer without a valid VAT number: Belgian VAT (21%).
 * - Customer outside the EU: not supported yet, checkout is refused.
 */

/** The country whose VAT OpenCoop charges. */
export const SUPPLIER_VAT_COUNTRY = 'BE';

/** The 27 EU member states, as ISO 3166-1 alpha-2 codes. */
export const EU_COUNTRY_CODES: readonly string[] =
  'AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK'.split(' ');

const EU_SET: ReadonlySet<string> = new Set(EU_COUNTRY_CODES);

export function isEuCountry(country: string): boolean {
  return EU_SET.has(country.trim().toUpperCase());
}

/** The VAT number prefix for an EU country. Greece uses EL, not GR. */
export function vatPrefixFor(country: string): string {
  const code = country.trim().toUpperCase();
  return code === 'GR' ? 'EL' : code;
}

/**
 * Rough per-country shape of the part after the prefix. It rejects typos
 * before VIES is asked; VIES decides validity.
 */
const VAT_BODY_PATTERN: Record<string, RegExp> = {
  AT: /^U\d{8}$/,
  BE: /^[01]\d{9}$/,
  BG: /^\d{9,10}$/,
  CY: /^\d{8}[A-Z]$/,
  CZ: /^\d{8,10}$/,
  DE: /^\d{9}$/,
  DK: /^\d{8}$/,
  EE: /^\d{9}$/,
  EL: /^\d{9}$/,
  ES: /^[A-Z0-9]\d{7}[A-Z0-9]$/,
  FI: /^\d{8}$/,
  FR: /^[A-HJ-NP-Z0-9]{2}\d{9}$/,
  HR: /^\d{11}$/,
  HU: /^\d{8}$/,
  IE: /^\d[A-Z0-9+*]\d{5}[A-Z]{1,2}$/,
  IT: /^\d{11}$/,
  LT: /^(\d{9}|\d{12})$/,
  LU: /^\d{8}$/,
  LV: /^\d{11}$/,
  MT: /^\d{8}$/,
  NL: /^\d{9}B\d{2}$/,
  PL: /^\d{10}$/,
  PT: /^\d{9}$/,
  RO: /^\d{2,10}$/,
  SE: /^\d{12}$/,
  SI: /^\d{8}$/,
  SK: /^\d{10}$/,
};

/**
 * Normalises a VAT number for an EU country to `<prefix><body>`, for example
 * `BE0123456789`. Spaces, dots and dashes are dropped. A Belgian enterprise
 * number without prefix (`0123.456.789`) gets `BE`. Returns null when the
 * country is not in the EU, the prefix belongs to another country, or the
 * body does not have the expected shape.
 */
export function normalizeVatNumber(country: string, raw: unknown): string | null {
  if (typeof raw !== 'string' || !isEuCountry(country)) return null;
  const prefix = vatPrefixFor(country);
  let value = raw.toUpperCase().replace(/[\s.\-/]/g, '');
  if (!value) return null;
  const pattern = VAT_BODY_PATTERN[prefix];
  // A Belgian enterprise number written with 9 digits gets its leading 0 back.
  const body = (v: string) => (prefix === 'BE' && /^\d{9}$/.test(v) ? `0${v}` : v);
  // Strip our own prefix (GR is accepted for Greece too). Other leading letters
  // stay: a French key can be two letters (FRAB123456789 or AB123456789).
  const prefixes = prefix === 'EL' ? ['EL', 'GR'] : [prefix];
  if (prefixes.some((p) => value.startsWith(p)) && pattern?.test(body(value.slice(2)))) {
    value = value.slice(2);
  }
  value = body(value);
  return pattern && pattern.test(value) ? `${prefix}${value}` : null;
}

export type VatTreatment =
  | { kind: 'DOMESTIC' }
  | { kind: 'EU_NO_VALID_VAT' }
  | { kind: 'EU_PENDING_APPROVAL' }
  | { kind: 'REVERSE_CHARGE' }
  | { kind: 'NON_EU' };

/**
 * True when a system admin approved exactly this normalised VAT number for
 * reverse charge (#366). VIES only proves the number exists, not that it
 * belongs to the coop. Both values must be normalised, e.g. `NL123456789B01`.
 */
export function isReverseChargeApproved(
  approvedVat: string | null | undefined,
  checkoutVat: string | null | undefined,
): boolean {
  return !!approvedVat && !!checkoutVat && approvedVat === checkoutVat;
}

/**
 * The VAT treatment for a customer country, whether its VAT number is
 * VIES-valid, and whether a system admin approved that number for reverse
 * charge. DOMESTIC, EU_NO_VALID_VAT and EU_PENDING_APPROVAL all charge
 * Belgian VAT.
 */
export function decideVatTreatment(
  country: string,
  vatNumberValid: boolean,
  reverseChargeApproved = false,
): VatTreatment {
  const code = country.trim().toUpperCase();
  if (code === SUPPLIER_VAT_COUNTRY) return { kind: 'DOMESTIC' };
  if (!isEuCountry(code)) return { kind: 'NON_EU' };
  if (!vatNumberValid) return { kind: 'EU_NO_VALID_VAT' };
  return reverseChargeApproved ? { kind: 'REVERSE_CHARGE' } : { kind: 'EU_PENDING_APPROVAL' };
}
