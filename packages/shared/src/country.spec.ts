import {
  COUNTRY_CODES,
  DEFAULT_COOP_COUNTRY,
  isValidCountryCode,
  normalizeCountryCode,
} from './country';

describe('COUNTRY_CODES', () => {
  it('lists the 249 assigned ISO 3166-1 alpha-2 codes plus XK, upper-case and unique', () => {
    expect(COUNTRY_CODES).toHaveLength(250);
    expect(new Set(COUNTRY_CODES).size).toBe(250);
    expect(COUNTRY_CODES).toContain('XK');
    for (const code of COUNTRY_CODES) expect(code).toMatch(/^[A-Z]{2}$/);
    expect(COUNTRY_CODES).toEqual(expect.arrayContaining(['BE', 'NL', 'DE', 'FR', 'LU']));
  });

  it('defaults a coop to BE', () => {
    expect(DEFAULT_COOP_COUNTRY).toBe('BE');
    expect(isValidCountryCode(DEFAULT_COOP_COUNTRY)).toBe(true);
  });
});

describe('normalizeCountryCode', () => {
  it('upper-cases and trims a valid code', () => {
    expect(normalizeCountryCode('be')).toBe('BE');
    expect(normalizeCountryCode(' nl ')).toBe('NL');
    expect(normalizeCountryCode('DE')).toBe('DE');
  });

  it('returns null for anything that is not an assigned code', () => {
    for (const value of ['', ' ', 'XX', 'B', 'BEL', 'Belgium', 'B3', null, undefined, 32, {}]) {
      expect(normalizeCountryCode(value)).toBeNull();
      expect(isValidCountryCode(value)).toBe(false);
    }
  });
});
