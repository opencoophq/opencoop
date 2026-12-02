import { ForbiddenException } from '@nestjs/common';
import { DEMO_COOP_SLUG } from './plan-entitlements';

/** How long a lapsed coop keeps accepting public signups. Single source for the window. */
export const LAPSED_SIGNUP_GRACE_MS = 14 * 24 * 60 * 60 * 1000;

export const PUBLIC_SIGNUP_CLOSED_CODE = 'SIGNUP_CLOSED';

export const PUBLIC_SIGNUP_CLOSED_MESSAGE =
  'This cooperative is not accepting new registrations right now. Please contact the cooperative if you think this is a mistake.';

/**
 * Statuses that mean the paid subscription is no longer in good standing.
 * `UNPAID` includes Stripe statuses we do not recognise (fail closed).
 * `INCOMPLETE` includes `incomplete_expired`. `PAST_DUE` includes `paused`.
 * `TRIALING` and `ACTIVE` are not lapsed.
 */
const LAPSED_SUBSCRIPTION_STATUSES = new Set(['PAST_DUE', 'CANCELED', 'UNPAID', 'INCOMPLETE']);

export function isLapsedSubscriptionStatus(status: string | null | undefined): boolean {
  return !!status && LAPSED_SUBSCRIPTION_STATUSES.has(status);
}

/**
 * Public shareholder signup only. Admin read-only mode is `computeIsReadOnly`;
 * it gives the same 14-day window to PAST_DUE only (#354), not to the other
 * lapsed statuses.
 *
 * Never closed for FREE, invoiced (billingMode INVOICE), or the demo coop.
 * A paid Stripe coop closes when:
 * - its subscription lapsed more than 14 days ago (a lapse with no `lapsedAt`
 *   is treated as already past the grace period: fail closed); or
 * - its trial is over (no `trialEndsAt`, or `trialEndsAt` <= now) and it has no
 *   subscription in good standing: no row, or the `TRIALING` placeholder row
 *   that `createCheckoutSession` writes before payment. This closes at trial
 *   end with no grace, matching `computeIsReadOnly`.
 */
export function publicSignupClosed(input: {
  plan: string | null | undefined;
  slug: string | null | undefined;
  billingMode: string | null | undefined;
  trialEndsAt: Date | null | undefined;
  subscriptionStatus: string | null | undefined;
  lapsedAt: Date | null | undefined;
  now: Date;
}): boolean {
  if (!input.plan || input.plan === 'FREE') return false;
  if (input.billingMode === 'INVOICE') return false;
  if (input.slug === DEMO_COOP_SLUG) return false;
  if (isLapsedSubscriptionStatus(input.subscriptionStatus)) {
    if (!input.lapsedAt) return true;
    return input.now.getTime() >= input.lapsedAt.getTime() + LAPSED_SIGNUP_GRACE_MS;
  }
  if (input.subscriptionStatus === 'ACTIVE') return false;
  // No subscription, or the TRIALING placeholder: open only while the trial runs.
  if (input.trialEndsAt && input.trialEndsAt.getTime() > input.now.getTime()) return false;
  return true;
}

/** Keep the original lapse instant when an already-lapsed subscription changes status. Clear it when the subscription recovers. */
export function nextLapsedAt(
  nextStatus: string,
  currentLapsedAt: Date | null | undefined,
  now: Date,
): Date | null {
  if (!isLapsedSubscriptionStatus(nextStatus)) return null;
  return currentLapsedAt ?? now;
}

export class PublicSignupClosedException extends ForbiddenException {
  constructor() {
    super({
      statusCode: 403,
      error: 'Forbidden',
      message: PUBLIC_SIGNUP_CLOSED_MESSAGE,
      code: PUBLIC_SIGNUP_CLOSED_CODE,
    });
  }
}

/**
 * Throws `PublicSignupClosedException` when `publicSignupClosed` says so.
 * Callers pass the coop row they already loaded; every field is required so a
 * narrow `select` cannot silently drop one and change the outcome.
 */
export async function refusePublicSignupIfLapsed(
  prisma: {
    subscription: {
      findUnique(args: {
        where: { coopId: string };
        select: { status: true; lapsedAt: true };
      }): Promise<{ status: string; lapsedAt: Date | null } | null>;
    };
  },
  coop: {
    id: string;
    plan: string | null;
    slug: string;
    billingMode: string | null;
    trialEndsAt: Date | null;
  },
  now = new Date(),
): Promise<void> {
  if (!coop.plan || coop.plan === 'FREE') return;
  if (coop.billingMode === 'INVOICE' || coop.slug === DEMO_COOP_SLUG) return;
  const subscription = await prisma.subscription.findUnique({
    where: { coopId: coop.id },
    select: { status: true, lapsedAt: true },
  });
  if (
    publicSignupClosed({
      plan: coop.plan,
      slug: coop.slug,
      billingMode: coop.billingMode,
      trialEndsAt: coop.trialEndsAt,
      subscriptionStatus: subscription?.status ?? null,
      lapsedAt: subscription?.lapsedAt ?? null,
      now,
    })
  ) {
    throw new PublicSignupClosedException();
  }
}
