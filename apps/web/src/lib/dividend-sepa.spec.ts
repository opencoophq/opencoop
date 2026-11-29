import { SepaSummary, sepaConflictMessageKey, sepaPain001Blocker } from './dividend-sepa';

function summary(over: Partial<SepaSummary> = {}): SepaSummary {
  return {
    periodId: 'p-1',
    status: 'CALCULATED',
    debtor: { name: 'Coop', ibanValid: true, bicValid: true },
    executionDateDefault: '2026-12-15',
    includedCount: 2,
    includedTotal: 12.39,
    excludedCount: 0,
    excluded: [],
    previousExports: [],
    ...over,
  };
}

const earlier = {
  exportedAt: '2026-11-28T09:00:00.000Z',
  msgId: 'OCDIV-2025-0123456789ab',
  executionDate: '2026-12-01',
  transactionCount: 2,
  total: 12.39,
};

describe('sepaPain001Blocker', () => {
  it('allows a first export of a valid period', () => {
    expect(sepaPain001Blocker(summary(), false)).toBeNull();
  });

  it('blocks on an invalid coop IBAN first', () => {
    const debtor = { name: 'Coop', ibanValid: false, bicValid: false };
    expect(sepaPain001Blocker(summary({ debtor }), true)).toBe('IBAN');
  });

  it('blocks on an invalid coop BIC', () => {
    const debtor = { name: 'Coop', ibanValid: true, bicValid: false };
    expect(sepaPain001Blocker(summary({ debtor }), true)).toBe('BIC');
  });

  it('does not block on a missing coop BIC', () => {
    const debtor = { name: 'Coop', ibanValid: true, bicValid: null };
    expect(sepaPain001Blocker(summary({ debtor }), false)).toBeNull();
  });

  it('blocks when no payout can be included', () => {
    expect(sepaPain001Blocker(summary({ includedCount: 0, includedTotal: 0 }), true)).toBe(
      'NO_PAYOUTS',
    );
  });

  it('needs a confirmation after an earlier export, and allows it once confirmed', () => {
    const s = summary({ previousExports: [earlier] });
    expect(sepaPain001Blocker(s, false)).toBe('CONFIRM_REEXPORT');
    expect(sepaPain001Blocker(s, true)).toBeNull();
  });

  it('treats a missing previousExports list as no earlier export', () => {
    const s = { ...summary(), previousExports: undefined } as unknown as SepaSummary;
    expect(sepaPain001Blocker(s, false)).toBeNull();
  });
});

describe('sepaConflictMessageKey', () => {
  it.each([
    [{ ibanValid: false, bicValid: true }, 'errorIban'],
    [{ ibanValid: false, bicValid: false }, 'errorIban'],
    [{ ibanValid: true, bicValid: false }, 'errorBic'],
    [{ ibanValid: true, bicValid: null }, 'errorNoPayouts'],
    [{ ibanValid: true, bicValid: true }, 'errorNoPayouts'],
  ])('%j → %s', (debtor, key) => {
    expect(sepaConflictMessageKey({ name: 'Coop', ...debtor })).toBe(key);
  });
});
