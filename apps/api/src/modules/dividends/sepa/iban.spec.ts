import { isSepaCountry, isValidIban, normalizeIban } from './iban';

describe('normalizeIban', () => {
  it('strips spaces and upper-cases', () => {
    expect(normalizeIban(' be68 5390 0754 7034 ')).toBe('BE68539007547034');
  });

  it('returns an empty string for null, undefined and blanks', () => {
    expect(normalizeIban(null)).toBe('');
    expect(normalizeIban(undefined)).toBe('');
    expect(normalizeIban('   ')).toBe('');
  });
});

describe('isValidIban', () => {
  it.each([
    ['BE', 'BE68539007547034'],
    ['BE with spaces', 'BE68 5390 0754 7034'],
    ['BE lower case', 'be68 5390 0754 7034'],
    ['NL', 'NL91ABNA0417164300'],
    ['DE', 'DE89370400440532013000'],
    ['FR', 'FR1420041010050500013M02606'],
    ['GB', 'GB29NWBK60161331926819'],
    ['TR (valid, but not SEPA)', 'TR330006100519786457841326'],
  ])('accepts a valid %s IBAN', (_label, iban) => {
    expect(isValidIban(iban)).toBe(true);
  });

  it.each([
    ['bad checksum', 'BE68539007547035'],
    ['wrong length for the country', 'BE6853900754703'],
    ['too long for the country', 'NL91ABNA04171643001'],
    ['unknown country', 'XX68539007547034'],
    ['US (no IBAN system)', 'US64SVBKUS6S3300958879'],
    ['letters in the check digits', 'BEAB539007547034'],
    ['punctuation', 'BE68-5390-0754-7034'],
    ['empty', ''],
    ['null', null],
    ['undefined', undefined],
  ])('rejects %s', (_label, iban) => {
    expect(isValidIban(iban as string | null | undefined)).toBe(false);
  });
});

describe('isSepaCountry', () => {
  it.each([
    'BE68539007547034',
    'nl91abna0417164300',
    'GB29NWBK60161331926819',
    'CH9300762011623852957',
  ])('accepts %s', (iban) => {
    expect(isSepaCountry(iban)).toBe(true);
  });

  it.each(['TR330006100519786457841326', 'US64SVBKUS6S3300958879', 'AE070331234567890123456', ''])(
    'rejects %s',
    (iban) => {
      expect(isSepaCountry(iban)).toBe(false);
    },
  );
});
