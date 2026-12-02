import {
  EU_COUNTRY_CODES,
  decideVatTreatment,
  isEuCountry,
  normalizeVatNumber,
  vatPrefixFor,
} from './vat';
import { isValidCountryCode } from './country';

describe('EU_COUNTRY_CODES', () => {
  it('lists the 27 member states as valid, unique ISO codes', () => {
    expect(EU_COUNTRY_CODES).toHaveLength(27);
    expect(new Set(EU_COUNTRY_CODES).size).toBe(27);
    for (const code of EU_COUNTRY_CODES) expect(isValidCountryCode(code)).toBe(true);
    expect(isEuCountry('be')).toBe(true);
    for (const code of ['GB', 'CH', 'NO', 'US', 'XI']) expect(isEuCountry(code)).toBe(false);
  });

  it('uses EL as the Greek VAT prefix', () => {
    expect(vatPrefixFor('GR')).toBe('EL');
    expect(vatPrefixFor('nl')).toBe('NL');
  });
});

describe('normalizeVatNumber', () => {
  it.each([
    ['BE', 'BE 0123.456.789', 'BE0123456789'],
    ['BE', '0123456789', 'BE0123456789'],
    ['BE', '123.456.789', 'BE0123456789'],
    ['BE', 'BE123456789', 'BE0123456789'],
    ['FR', '40303265045', 'FR40303265045'],
    ['NL', 'nl123456789b01', 'NL123456789B01'],
    ['DE', 'DE-123 456 789', 'DE123456789'],
    ['FR', 'FR40303265045', 'FR40303265045'],
    ['AT', 'ATU12345678', 'ATU12345678'],
    ['GR', 'EL123456789', 'EL123456789'],
    ['GR', '123456789', 'EL123456789'],
    ['GR', 'GR123456789', 'EL123456789'],
    ['FR', 'AB123456789', 'FRAB123456789'],
    ['FR', 'FRAB123456789', 'FRAB123456789'],
    ['LU', 'LU12345678', 'LU12345678'],
  ])('%s %p -> %p', (country, raw, expected) => {
    expect(normalizeVatNumber(country, raw)).toBe(expected);
  });

  it.each([
    ['BE', '2123456789'],
    ['BE', 'NL123456789B01'],
    ['NL', '123456789'],
    ['GR', 'DE123456789'],
    ['FR', 'DE12345'],
    ['DE', ''],
    ['US', '123456789'],
    ['BE', null],
    ['BE', 42],
  ])('%s %p -> null', (country, raw) => {
    expect(normalizeVatNumber(country, raw)).toBeNull();
  });
});

describe('decideVatTreatment', () => {
  it('charges Belgian VAT to a BE customer, with or without a valid number', () => {
    expect(decideVatTreatment('BE', true)).toEqual({ kind: 'DOMESTIC' });
    expect(decideVatTreatment('be', false)).toEqual({ kind: 'DOMESTIC' });
  });

  it('reverse charges an EU customer outside BE with a valid number', () => {
    expect(decideVatTreatment('NL', true)).toEqual({ kind: 'REVERSE_CHARGE' });
  });

  it('charges Belgian VAT to an EU customer without a valid number', () => {
    expect(decideVatTreatment('FR', false)).toEqual({ kind: 'EU_NO_VALID_VAT' });
  });

  it('marks a customer outside the EU', () => {
    expect(decideVatTreatment('US', true)).toEqual({ kind: 'NON_EU' });
    expect(decideVatTreatment('GB', false)).toEqual({ kind: 'NON_EU' });
  });
});
