/**
 * Paid plan amounts in EUR, excluding VAT. The public pricing page and the
 * admin billing page both read these numbers.
 *
 * The Stripe prices behind STRIPE_*_PRICE_ID must charge the same amounts.
 * plan-pricing.spec.ts checks that the `pricing.*` keys in every message file
 * still match.
 */
export type PaidPlan = 'ESSENTIALS' | 'PROFESSIONAL';

export interface PlanPrice {
  monthly: number;
  yearly: number;
  /** Yearly price shown per month on the pricing page. */
  yearlyPerMonth: number;
}

export const PLAN_PRICES: Record<PaidPlan, PlanPrice> = {
  ESSENTIALS: { monthly: 39, yearly: 399, yearlyPerMonth: 33 },
  PROFESSIONAL: { monthly: 89, yearly: 899, yearlyPerMonth: 75 },
};
