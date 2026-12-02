/**
 * New coops start one trial: 30 days of Essentials, no credit card. Old links
 * (`?plan=free`, `?plan=professional`) and bad values all land on the same plan.
 */
export const ONBOARDING_PLAN = 'essentials';

type Param = string | null | undefined;

export function resolveOnboardingPlan(_raw?: Param): typeof ONBOARDING_PLAN {
  return ONBOARDING_PLAN;
}

/**
 * Returns the query string (without `?`) the onboarding URL must have, or null
 * when the URL is already `plan=essentials`. Other parameters are kept.
 */
export function onboardingCanonicalQuery(search: string): string | null {
  const params = new URLSearchParams(search);
  const plans = params.getAll('plan');
  if (plans.length === 1 && plans[0] === ONBOARDING_PLAN) return null;
  params.set('plan', ONBOARDING_PLAN);
  return params.toString();
}
