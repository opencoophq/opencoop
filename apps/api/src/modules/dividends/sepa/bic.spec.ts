import { isValidBic, normalizeBic } from './bic';

describe('isValidBic', () => {
  it.each(['GEBABEBB', 'GEBABEBB036', 'gkcc bebb', 'ABNANL2A', 'DEUTDEFF500'])(
    'accepts %s',
    (bic) => {
      expect(isValidBic(bic)).toBe(true);
    },
  );

  it.each([
    ['too short', 'GEBABEB'],
    ['nine characters', 'GEBABEBB0'],
    ['digit in the bank code', 'GEB1BEBB'],
    ['digit in the country code', 'GEBAB3BB'],
    ['punctuation', 'GEBA-BEBB'],
    ['empty', ''],
    ['null', null],
  ])('rejects %s', (_label, bic) => {
    expect(isValidBic(bic as string | null)).toBe(false);
  });
});

describe('normalizeBic', () => {
  it('strips spaces and upper-cases', () => {
    expect(normalizeBic(' gkcc bebb ')).toBe('GKCCBEBB');
    expect(normalizeBic(null)).toBe('');
  });
});
