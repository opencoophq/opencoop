import type { CoopPlan } from '@opencoop/database';
import { isProEntitled } from '../custom-domains/pro-entitlement';

/**
 * Hiding OpenCoop branding is a Professional-plan capability (CD-11, #325).
 * The stored flag survives a downgrade, so every reader must use the effective
 * value: it is true only while the coop is on PROFESSIONAL. The plan check is
 * isProEntitled, shared with the coop alias (CD-13).
 */
export function canSetHideBranding(plan: CoopPlan | string | null | undefined): boolean {
  return isProEntitled({ plan });
}

export function effectiveHideBranding(
  coop: { hideBranding?: boolean | null; plan?: CoopPlan | string | null } | null | undefined,
): boolean {
  if (!coop) return false;
  return coop.hideBranding === true && canSetHideBranding(coop.plan);
}
