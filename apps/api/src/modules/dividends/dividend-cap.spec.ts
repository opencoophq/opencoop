import {
  applyDividendCap,
  capRateFromPercent,
  capRateToPercent,
  DividendCapClassInput,
  payoutCapAsNumbers,
} from './dividend-cap';

const cls = (over: Partial<DividendCapClassInput> = {}): DividendCapClassInput => ({
  shareClassId: 'sc-A',
  shareClassName: 'A',
  uncappedGross: 50,
  paidIn: 1000,
  baseValue: 1000,
  ...over,
});

describe('applyDividendCap', () => {
  it('leaves a dividend under the cap unchanged', () => {
    const r = applyDividendCap({ capRate: 0.06, classes: [cls({ uncappedGross: 50 })] });
    expect(r.classes[0]).toEqual({
      ...cls({ uncappedGross: 50 }),
      cap: 60,
      capped: 50,
      baseMismatch: false,
    });
    expect(r.totals).toEqual({ uncappedGross: 50, paidIn: 1000, cap: 60, capped: 50 });
  });

  it('cuts a dividend over the cap down to the cap', () => {
    const r = applyDividendCap({ capRate: 0.06, classes: [cls({ uncappedGross: 80 })] });
    expect(r.classes[0].cap).toBe(60);
    expect(r.classes[0].capped).toBe(60);
    expect(r.totals.capped).toBe(60);
    expect(r.totals.uncappedGross).toBe(80);
  });

  it('pays a dividend exactly at the cap in full', () => {
    const r = applyDividendCap({ capRate: 0.06, classes: [cls({ uncappedGross: 60 })] });
    expect(r.classes[0].capped).toBe(60);
  });

  it('uses paid-in capital, not the subscribed base, for a partially paid holding', () => {
    // 1000 subscribed, 400 paid in: cap is 6% of 400 = 24.
    const r = applyDividendCap({
      capRate: 0.06,
      classes: [cls({ uncappedGross: 60, paidIn: 400, baseValue: 1000 })],
    });
    expect(r.classes[0].cap).toBe(24);
    expect(r.classes[0].capped).toBe(24);
    expect(r.classes[0].baseMismatch).toBe(true);
  });

  it('caps to zero when nothing is paid in', () => {
    const r = applyDividendCap({
      capRate: 0.06,
      classes: [cls({ uncappedGross: 30, paidIn: 0, baseValue: 500 })],
    });
    expect(r.classes[0].cap).toBe(0);
    expect(r.classes[0].capped).toBe(0);
    expect(r.totals.capped).toBe(0);
    expect(r.classes[0].baseMismatch).toBe(true);
  });

  it('caps per class: a class under the cap does not absorb the excess of another', () => {
    // Class A pays 10% (over the 6% cap), class B pays 2% (under it).
    const r = applyDividendCap({
      capRate: 0.06,
      classes: [
        cls({
          shareClassId: 'sc-A',
          shareClassName: 'A',
          uncappedGross: 100,
          paidIn: 1000,
          baseValue: 1000,
        }),
        cls({
          shareClassId: 'sc-B',
          shareClassName: 'B',
          uncappedGross: 20,
          paidIn: 1000,
          baseValue: 1000,
        }),
      ],
    });
    expect(r.classes.map((c) => c.capped)).toEqual([60, 20]);
    // A member-level cap would allow 120 in total; per class it is 80.
    expect(r.totals).toEqual({ uncappedGross: 120, paidIn: 2000, cap: 120, capped: 80 });
  });

  it('floors the cap to whole cents', () => {
    // 0.07 x 1234.56 = 86.4192 -> 86.41
    const r = applyDividendCap({
      capRate: 0.07,
      classes: [cls({ uncappedGross: 100, paidIn: 1234.56, baseValue: 1234.56 })],
    });
    expect(r.classes[0].cap).toBe(86.41);
    expect(r.classes[0].capped).toBe(86.41);
  });

  it('is not pushed one cent down by float noise', () => {
    // 100 cents x 0.57 is 56.99999999999999 in floating point.
    const r = applyDividendCap({
      capRate: 0.57,
      classes: [cls({ uncappedGross: 5, paidIn: 1, baseValue: 1 })],
    });
    expect(r.classes[0].cap).toBe(0.57);
  });

  it('keeps cent amounts exact when summing totals', () => {
    const r = applyDividendCap({
      capRate: 0.06,
      classes: [
        cls({ shareClassId: 'a', uncappedGross: 0.1, paidIn: 0.1, baseValue: 0.1 }),
        cls({ shareClassId: 'b', uncappedGross: 0.2, paidIn: 0.2, baseValue: 0.2 }),
      ],
    });
    expect(r.totals.uncappedGross).toBe(0.3);
    expect(r.totals.paidIn).toBe(0.3);
  });

  it('flags no mismatch when more is paid in than the dividend base', () => {
    const r = applyDividendCap({
      capRate: 0.06,
      classes: [cls({ paidIn: 1200, baseValue: 1000 })],
    });
    expect(r.classes[0].baseMismatch).toBe(false);
  });

  it('returns zero totals for no classes', () => {
    expect(applyDividendCap({ capRate: 0.06, classes: [] })).toEqual({
      classes: [],
      totals: { uncappedGross: 0, paidIn: 0, cap: 0, capped: 0 },
    });
  });

  it('rejects an invalid cap rate', () => {
    expect(() => applyDividendCap({ capRate: NaN, classes: [cls()] })).toThrow(RangeError);
    expect(() => applyDividendCap({ capRate: -0.01, classes: [cls()] })).toThrow(RangeError);
  });
});

describe('cap rate percent conversion', () => {
  it('turns a stored fraction (number, string or Decimal) into a clean percent', () => {
    expect(capRateToPercent(0.06)).toBe(6);
    expect(capRateToPercent('0.0600')).toBe(6);
    expect(capRateToPercent('0.0625')).toBe(6.25);
    expect(capRateToPercent({ toString: () => '0.0700' })).toBe(7);
    expect(capRateToPercent(0.0001)).toBe(0.01);
  });

  it('returns null for a missing rate', () => {
    expect(capRateToPercent(null)).toBeNull();
    expect(capRateToPercent(undefined)).toBeNull();
  });

  it('turns a percent into a fraction without float noise', () => {
    expect(capRateFromPercent(6)).toBe(0.06);
    expect(capRateFromPercent(6.25)).toBe(0.0625);
    expect(capRateFromPercent(0.07)).toBe(0.0007);
    expect(capRateFromPercent(100)).toBe(1);
  });
});

describe('payoutCapAsNumbers', () => {
  it('turns the cap Decimals of a payout and its period into numbers', () => {
    const payout = {
      id: 'p1',
      grossAmount: '60.00',
      uncappedGrossAmount: '100.00',
      paidInCapital: { toString: () => '1000.00' },
      capAmount: '60.00',
      dividendPeriod: { id: 'd1', capRate: '0.0600', coop: { name: 'X' } },
    };
    expect(payoutCapAsNumbers(payout)).toEqual({
      id: 'p1',
      grossAmount: '60.00',
      uncappedGrossAmount: 100,
      paidInCapital: 1000,
      capAmount: 60,
      dividendPeriod: { id: 'd1', capRate: 0.06, coop: { name: 'X' } },
    });
  });

  it('keeps null for a payout calculated without the cap', () => {
    expect(
      payoutCapAsNumbers({
        uncappedGrossAmount: null,
        paidInCapital: null,
        capAmount: null,
        dividendPeriod: { capRate: null },
      }),
    ).toEqual({
      uncappedGrossAmount: null,
      paidInCapital: null,
      capAmount: null,
      dividendPeriod: { capRate: null },
    });
  });
});
