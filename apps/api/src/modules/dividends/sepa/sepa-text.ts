/**
 * Text for SEPA files. Banks only have to accept the SEPA basic Latin set:
 * a-z A-Z 0-9 / - ? : ( ) . , ' + and space.
 */

const REPLACEMENTS: Array<[RegExp, string]> = [
  [/ß/g, 'ss'],
  [/æ/g, 'ae'],
  [/Æ/g, 'AE'],
  [/ø/g, 'o'],
  [/Ø/g, 'O'],
  [/œ/g, 'oe'],
  [/Œ/g, 'OE'],
  [/&/g, '+'],
  [/[‘’ʼ]/g, "'"],
];
const DIACRITICS = /[̀-ͯ]/g;
const OUTSIDE_SET = /[^A-Za-z0-9/\-?:().,'+ ]/g;

/** Transliterates to the SEPA set, collapses spaces, trims, and cuts at `maxLength`. */
export function sepaText(value: string | null | undefined, maxLength: number): string {
  let text = value ?? '';
  for (const [pattern, replacement] of REPLACEMENTS) text = text.replace(pattern, replacement);
  return text
    .normalize('NFD')
    .replace(DIACRITICS, '')
    .replace(OUTSIDE_SET, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .trim();
}

/**
 * Identifier for MsgId, PmtInfId and EndToEndId: letters, digits and hyphens,
 * at most 35 characters. Slashes are dropped, so the EPC rules on `/` hold.
 */
export function sepaId(value: string): string {
  const id = value.replace(/[^A-Za-z0-9-]/g, '').slice(0, 35);
  if (id.length === 0) throw new Error('SEPA identifier is empty after sanitising');
  return id;
}
