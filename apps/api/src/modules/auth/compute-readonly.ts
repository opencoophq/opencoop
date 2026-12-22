import { LAPSED_SIGNUP_GRACE_MS } from '../billing/signup-grace';

/**
 * Determine whether a coop is in read-only mode based on its plan,
 * trial window, and subscription status. Pure function — extracted from
 * AuthService so both TokenService and AuthService.getProfile can share it.
 *
 * A paid-plan coop becomes read-only once it has no subscription in good
 * standing AND its trial has lapsed. FREE-plan coops are never read-only.
 * Invoiced coops (billingMode INVOICE, billed outside Stripe) are never
 * read-only.
 *
 * A PAST_DUE subscription (failed renewal, Stripe still retrying) stays
 * writable for 14 days after `lapsedAt` (#354). A PAST_DUE row without
 * `lapsedAt` gets no grace (fail closed). UNPAID, CANCELED and INCOMPLETE get
 * no grace.
 */
export function computeIsReadOnly(
  coop: {
    plan: string;
    trialEndsAt: Date | null;
    /** `lapsedAt` is required so a narrow select cannot drop the grace window silently. */
    subscription: { status: string; lapsedAt: Date | null } | null;
    /** Required: a narrow select that drops it would lock an invoiced coop. */
    billingMode: string | null;
  },
  now: Date = new Date(),
): boolean {
  if (coop.plan === 'FREE') return false;
  if (coop.billingMode === 'INVOICE') return false;
  if (coop.subscription?.status === 'ACTIVE') return false;
  if (coop.subscription?.status === 'PAST_DUE' && coop.subscription.lapsedAt) {
    if (now.getTime() < coop.subscription.lapsedAt.getTime() + LAPSED_SIGNUP_GRACE_MS) {
      return false;
    }
  }
  if (coop.trialEndsAt && coop.trialEndsAt > now) return false;
  return true;
}
