import {
  EU_COUNTRY_CODES,
  decideVatTreatment,
  isReverseChargeApproved,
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

  it('reverse charges an EU customer outside BE with a valid, approved number', () => {
    expect(decideVatTreatment('NL', true, true)).toEqual({ kind: 'REVERSE_CHARGE' });
  });

  it('keeps a valid but unapproved EU number pending at Belgian VAT (#366)', () => {
    expect(decideVatTreatment('NL', true)).toEqual({ kind: 'EU_PENDING_APPROVAL' });
    expect(decideVatTreatment('DE', true, false)).toEqual({ kind: 'EU_PENDING_APPROVAL' });
  });

  it('never reverse charges on approval alone: VIES must still say valid', () => {
    expect(decideVatTreatment('NL', false, true)).toEqual({ kind: 'EU_NO_VALID_VAT' });
    expect(decideVatTreatment('BE', true, true)).toEqual({ kind: 'DOMESTIC' });
    expect(decideVatTreatment('US', true, true)).toEqual({ kind: 'NON_EU' });
  });

  it('charges Belgian VAT to an EU customer without a valid number', () => {
    expect(decideVatTreatment('FR', false)).toEqual({ kind: 'EU_NO_VALID_VAT' });
  });

  it('marks a customer outside the EU', () => {
    expect(decideVatTreatment('US', true)).toEqual({ kind: 'NON_EU' });
    expect(decideVatTreatment('GB', false)).toEqual({ kind: 'NON_EU' });
  });
});

describe('isReverseChargeApproved (#366)', () => {
  it('approves only the exact normalised number', () => {
    expect(isReverseChargeApproved('NL123456789B01', 'NL123456789B01')).toBe(true);
    expect(isReverseChargeApproved('NL123456789B01', 'NL999999999B01')).toBe(false);
  });

  it('is false when either side is missing', () => {
    expect(isReverseChargeApproved(null, 'NL123456789B01')).toBe(false);
    expect(isReverseChargeApproved(undefined, 'NL123456789B01')).toBe(false);
    expect(isReverseChargeApproved('', 'NL123456789B01')).toBe(false);
    expect(isReverseChargeApproved('NL123456789B01', null)).toBe(false);
    expect(isReverseChargeApproved(null, null)).toBe(false);
  });
});
