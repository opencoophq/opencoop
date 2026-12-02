import { computeIsReadOnly } from '../auth/compute-readonly';

/**
 * The coop columns `isProEntitled` reads. Spread it into every Prisma `select`
 * whose row goes to `isProEntitled`, `effectiveHideBranding` or
 * `effectiveAliasEnabled`.
 */
export const PRO_ENTITLEMENT_SELECT = {
  plan: true,
  billingMode: true,
  trialEndsAt: true,
  subscription: { select: { status: true, lapsedAt: true } },
} as const;

/**
 * The input of `isProEntitled`. Every key is required, so a narrow `select`
 * that drops one is a type error instead of a silent "not entitled".
 */
export interface ProEntitlementCoop {
  plan: string | null;
  billingMode: string | null;
  trialEndsAt: Date | null;
  subscription: { status: string; lapsedAt: Date | null } | null;
}

/**
 * The one place that decides whether a coop holds the Professional
 * entitlement. The custom domain (CD-9), the `<slug>.opencoop.be` alias
 * (CD-13), hidden OpenCoop branding (CD-11), the host resolver and
 * `AppUrlService.forCoop` all read it.
 *
 * Entitled means both:
 * - the plan is PROFESSIONAL. Legacy FREE coops, invoiced or grandfathered
 *   Essentials coops and the demo coop are exempt from EE-75's plan *limits*
 *   (`entitlementsFor`), but those limits only keep features a coop already
 *   had. These Pro-only features are new, so the tier decides here.
 * - the coop is in good standing by EE-75's rule (`computeIsReadOnly`): an
 *   ACTIVE subscription, a running trial, or billingMode INVOICE. A lapsed,
 *   unpaid or cancelled Pro subscription, or an expired trial, is not entitled.
 */
export function isProEntitled(coop: ProEntitlementCoop | null | undefined): boolean {
  if (!coop || coop.plan !== 'PROFESSIONAL') return false;
  return !computeIsReadOnly({
    plan: coop.plan,
    billingMode: coop.billingMode,
    trialEndsAt: coop.trialEndsAt,
    subscription: coop.subscription,
  });
}
