/**
 * True when the coop has a Stripe subscription that still exists in Stripe:
 * any row with a `stripeSubscriptionId` that is not CANCELED (ACTIVE, PAST_DUE,
 * UNPAID, INCOMPLETE, or a Stripe trial, which we store as ACTIVE).
 *
 * The TRIALING checkout placeholder has no `stripeSubscriptionId`, so it is not
 * live. A second checkout for a live subscription would bill the coop twice
 * (#355); trial reminders skip such a coop (#353).
 */
export function hasLiveStripeSubscription(
  sub: { stripeSubscriptionId: string | null; status: string } | null | undefined,
): boolean {
  return !!sub?.stripeSubscriptionId && sub.status !== 'CANCELED';
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Stripe needs `trial_end` at least 48 hours in the future; keep a clear margin. */
export const MIN_CHECKOUT_TRIAL_MS = 48 * 60 * 60 * 1000;

/**
 * `subscription_data.trial_end` (Unix seconds) for a checkout during the
 * OpenCoop trial, so the coop keeps its remaining trial days and is first
 * charged when the trial ends (#352). Undefined when the trial is over, ends
 * within 48 hours, or is not set: the coop is charged at checkout.
 */
export function checkoutTrialEnd(trialEndsAt: Date | null, now: Date): number | undefined {
  if (!trialEndsAt) return undefined;
  if (trialEndsAt.getTime() - now.getTime() <= MIN_CHECKOUT_TRIAL_MS) return undefined;
  return Math.floor(trialEndsAt.getTime() / 1000);
}

export type TrialReminderKindValue = 'DAYS_7' | 'DAYS_1' | 'ENDED';

/**
 * Which trial reminder is due for `(trialEndsAt, now)`, for a once-daily cron.
 * Each window is 24 hours wide, so a daily run hits each one exactly once:
 * - DAYS_7: 6 days < remaining <= 7 days
 * - DAYS_1: 0 < remaining <= 1 day
 * - ENDED: -1 day < remaining <= 0
 */
export function dueTrialReminder(trialEndsAt: Date, now: Date): TrialReminderKindValue | null {
  const remaining = trialEndsAt.getTime() - now.getTime();
  if (remaining > 6 * DAY_MS && remaining <= 7 * DAY_MS) return 'DAYS_7';
  if (remaining > 0 && remaining <= DAY_MS) return 'DAYS_1';
  if (remaining > -DAY_MS && remaining <= 0) return 'ENDED';
  return null;
}
