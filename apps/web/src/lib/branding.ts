export type CoopPlan = 'FREE' | 'ESSENTIALS' | 'PROFESSIONAL';

/**
 * Public pages: hide optional OpenCoop mentions only when the API says so.
 * The API sends the effective value (Professional coop that enabled it).
 * A missing or non-boolean field counts as "show branding".
 */
export function isBrandingHidden(source: { hideBranding?: unknown } | null | undefined): boolean {
  return source?.hideBranding === true;
}

export interface HideBrandingToggleState {
  /** The admin can change the switch. Only Professional coops can. */
  canToggle: boolean;
  /** What the switch shows. A stored true on a non-Pro plan shows as off. */
  checked: boolean;
  /** Show the upgrade hint. */
  showUpgradeHint: boolean;
  /** Stored true, but the plan no longer allows it: branding shows again. */
  showInactiveNotice: boolean;
}

export function hideBrandingToggleState(
  plan: CoopPlan | null | undefined,
  stored: boolean,
): HideBrandingToggleState {
  const canToggle = plan === 'PROFESSIONAL';
  return {
    canToggle,
    checked: canToggle && stored,
    showUpgradeHint: !canToggle,
    showInactiveNotice: !canToggle && stored,
  };
}
