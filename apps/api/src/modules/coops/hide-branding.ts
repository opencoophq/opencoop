import type { CoopPlan } from '@opencoop/database';

/**
 * Hiding OpenCoop branding is a Professional-plan capability (CD-11, #325).
 * The stored flag survives a downgrade, so every reader must use the effective
 * value: it is true only while the coop is on PROFESSIONAL.
 */
export function canSetHideBranding(plan: CoopPlan | string | null | undefined): boolean {
  return plan === 'PROFESSIONAL';
}

export function effectiveHideBranding(
  coop: { hideBranding?: boolean | null; plan?: CoopPlan | string | null } | null | undefined,
): boolean {
  if (!coop) return false;
  return coop.hideBranding === true && canSetHideBranding(coop.plan);
}
