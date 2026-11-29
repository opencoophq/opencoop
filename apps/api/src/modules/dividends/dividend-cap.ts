/**
 * Dividend cap for NCR-accredited coops: the gross dividend on a share class is at
 * most `capRate` of the capital paid in (gestort) on that class. The cap applies per
 * member per class; a class under the cap does not absorb the excess of another.
 * Withholding tax is computed afterwards, on the capped gross.
 *
 * All money is in euros; the math runs in whole cents.
 */
export interface DividendCapClassInput {
  shareClassId: string;
  shareClassName: string;
  /** Gross dividend before the cap. */
  uncappedGross: number;
  /** Paid-in capital on the record day, from the share register. */
  paidIn: number;
  /** Dividend base: held quantity x price per share. */
  baseValue: number;
}

export interface DividendCapClassResult extends DividendCapClassInput {
  /** floor_cents(capRate x paidIn). */
  cap: number;
  /** min(uncappedGross, cap). */
  capped: number;
  /** The register shows less paid in than the dividend base. */
  baseMismatch: boolean;
}

export interface DividendCapTotals {
  uncappedGross: number;
  paidIn: number;
  cap: number;
  capped: number;
}

export interface DividendCapResult {
  classes: DividendCapClassResult[];
  totals: DividendCapTotals;
}

const toCents = (euros: number): number => Math.round(euros * 100);
const toEuros = (cents: number): number => cents / 100;

/** Rate in millionths: integer math keeps 0.57 x 100 cents at 57, not 56.99999. */
const RATE_SCALE = 1_000_000;

export function applyDividendCap(input: {
  capRate: number;
  classes: DividendCapClassInput[];
}): DividendCapResult {
  const { capRate } = input;
  if (!Number.isFinite(capRate) || capRate < 0) {
    throw new RangeError(`Invalid dividend cap rate: ${capRate}`);
  }
  const rate = Math.round(capRate * RATE_SCALE);

  const totals = { uncappedGross: 0, paidIn: 0, cap: 0, capped: 0 };
  const classes = input.classes.map((c) => {
    const uncappedCents = Math.max(0, toCents(c.uncappedGross));
    const paidInCents = Math.max(0, toCents(c.paidIn));
    const capCents = Math.floor((paidInCents * rate) / RATE_SCALE);
    const cappedCents = Math.min(uncappedCents, capCents);

    totals.uncappedGross += uncappedCents;
    totals.paidIn += paidInCents;
    totals.cap += capCents;
    totals.capped += cappedCents;

    return {
      ...c,
      cap: toEuros(capCents),
      capped: toEuros(cappedCents),
      baseMismatch: paidInCents < toCents(c.baseValue),
    };
  });

  return {
    classes,
    totals: {
      uncappedGross: toEuros(totals.uncappedGross),
      paidIn: toEuros(totals.paidIn),
      cap: toEuros(totals.cap),
      capped: toEuros(totals.capped),
    },
  };
}

/**
 * The API speaks percent (6 = 6%); the database stores a fraction (Decimal(5,4), 0.0600).
 * Both directions round to the stored precision, so 0.06 never comes back as 6.000000000000001.
 */
export function capRateToPercent(
  fraction: number | string | { toString(): string } | null | undefined,
): number | null {
  if (fraction === null || fraction === undefined) return null;
  return Math.round(Number(fraction.toString()) * 10_000) / 100;
}

export function capRateFromPercent(percent: number): number {
  return Math.round(percent * 100) / 10_000;
}

type DecimalLike = number | string | { toString(): string } | null | undefined;

const decimalToNumber = (value: DecimalLike): number | null =>
  value === null || value === undefined ? null : Number(value.toString());

/**
 * Shareholder-facing payout rows: the cap figures and the period cap rate as numbers,
 * null when the payout was calculated without the cap. Other fields are unchanged.
 */
export function payoutCapAsNumbers<
  P extends {
    uncappedGrossAmount: DecimalLike;
    paidInCapital: DecimalLike;
    capAmount: DecimalLike;
    dividendPeriod: { capRate: DecimalLike };
  },
>(payout: P) {
  return {
    ...payout,
    uncappedGrossAmount: decimalToNumber(payout.uncappedGrossAmount),
    paidInCapital: decimalToNumber(payout.paidInCapital),
    capAmount: decimalToNumber(payout.capAmount),
    dividendPeriod: {
      ...payout.dividendPeriod,
      capRate: decimalToNumber(payout.dividendPeriod.capRate),
    },
  };
}
