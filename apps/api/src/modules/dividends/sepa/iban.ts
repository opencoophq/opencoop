/**
 * IBAN checks for the SEPA payout file (ISO 13616). Pure functions; nothing here
 * logs or throws with the IBAN in the message.
 */

// IBAN length per country, from the SWIFT IBAN registry.
// prettier-ignore
const IBAN_LENGTH: Record<string, number> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BI: 27,
  BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24, DE: 22, DJ: 27, DK: 18, DO: 28,
  EE: 20, EG: 29, ES: 24, FI: 18, FK: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23,
  GL: 18, GR: 27, GT: 28, HN: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26,
  IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20, LV: 21,
  LY: 25, MC: 27, MD: 24, ME: 22, MK: 19, MN: 20, MR: 27, MT: 31, MU: 30, NI: 28,
  NL: 18, NO: 15, OM: 23, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22,
  RU: 33, SA: 24, SC: 31, SD: 18, SE: 24, SI: 19, SK: 24, SM: 27, SO: 23, ST: 25,
  SV: 28, TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20, YE: 30,
};

/**
 * Countries in the SEPA scheme, as of 2026-11 (source: EPC "List of countries in
 * the SEPA schemes' geographical scope", EPC409-09): EU27, the EEA (IS, LI, NO),
 * CH, GB, MC, SM, VA, AD, and GI, GG, JE, IM. GG, JE and IM accounts carry GB
 * IBANs in practice. Open check: the EPC admitted AL, ME, MK and MD later; they
 * are left out until we confirm their banks reach SEPA credit transfers.
 */
// prettier-ignore
const SEPA_COUNTRIES = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE',
  'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
  'IS', 'LI', 'NO',
  'CH', 'GB', 'MC', 'SM', 'VA', 'AD',
  'GI', 'GG', 'JE', 'IM',
]);

const IBAN_SHAPE = /^[A-Z]{2}\d{2}[A-Z0-9]+$/;

/** Strips spaces and upper-cases. Null and undefined become an empty string. */
export function normalizeIban(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, '').toUpperCase();
}

// ISO 7064 mod 97-10 over the rearranged IBAN, digit by digit, so no number
// grows past a few digits and nothing loses precision.
function mod97(iban: string): number {
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const value = ch >= 'A' && ch <= 'Z' ? ch.charCodeAt(0) - 55 : Number(ch);
    remainder = value >= 10 ? (remainder * 100 + value) % 97 : (remainder * 10 + value) % 97;
  }
  return remainder;
}

/** Country length and ISO 13616 check digits. Spaces and lower case are accepted. */
export function isValidIban(value: string | null | undefined): boolean {
  const iban = normalizeIban(value);
  if (!IBAN_SHAPE.test(iban)) return false;
  const length = IBAN_LENGTH[iban.slice(0, 2)];
  if (length === undefined || iban.length !== length) return false;
  return mod97(iban) === 1;
}

/** True when the IBAN's country code is in the SEPA scheme. Does not check validity. */
export function isSepaCountry(value: string | null | undefined): boolean {
  return SEPA_COUNTRIES.has(normalizeIban(value).slice(0, 2));
}
