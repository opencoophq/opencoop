/**
 * Coop country codes (epic #316): ISO 3166-1 alpha-2, stored upper-case on
 * `Coop.country`. Pure helpers, no I/O.
 */

/** The country a coop gets when nobody names one. */
export const DEFAULT_COOP_COUNTRY = 'BE';

/**
 * Every officially assigned ISO 3166-1 alpha-2 code (249), plus XK for Kosovo.
 * XK is a user-assigned code that the EU and most registries use.
 */
export const COUNTRY_CODES: readonly string[] = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ ' +
  'BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM ' +
  'DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS ' +
  'GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN ' +
  'KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ ' +
  'MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM ' +
  'PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV ' +
  'SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG ' +
  'VI VN VU WF WS XK YE YT ZA ZM ZW'
).split(' ');

const COUNTRY_CODE_SET: ReadonlySet<string> = new Set(COUNTRY_CODES);

/**
 * Trims and upper-cases a country code. Returns null unless the result is an
 * assigned ISO 3166-1 alpha-2 code. Free text such as "Belgium" is null: it
 * is never guessed into a code.
 */
export function normalizeCountryCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return COUNTRY_CODE_SET.has(code) ? code : null;
}

/** True for an assigned ISO 3166-1 alpha-2 code, in any case, with spaces around it. */
export function isValidCountryCode(value: unknown): boolean {
  return normalizeCountryCode(value) !== null;
}
