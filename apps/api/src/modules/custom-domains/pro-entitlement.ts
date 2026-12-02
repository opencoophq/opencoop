import type { CoopPlan } from '@opencoop/database';

/**
 * The one place that decides whether a coop holds the Professional
 * entitlement. The `<slug>.opencoop.be` alias (CD-13, #328) and hidden
 * OpenCoop branding (CD-11, #325) both read it.
 *
 * Today the plan alone decides. TODO(EE-75, #334): switch to the entitlement
 * and subscription status once plan limits land, here and nowhere else.
 */
export function isProEntitled(
  coop: { plan?: CoopPlan | string | null } | null | undefined,
): boolean {
  return coop?.plan === 'PROFESSIONAL';
}
