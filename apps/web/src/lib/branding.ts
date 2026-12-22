/**
 * Public pages: hide optional OpenCoop mentions only when the API says so.
 * The API sends the effective value (Professional coop that enabled it).
 * A missing or non-boolean field counts as "show branding".
 */
export function isBrandingHidden(source: { hideBranding?: unknown } | null | undefined): boolean {
  return source?.hideBranding === true;
}

export interface HideBrandingToggleState {
  /**
   * The admin can change the switch. A Pro-entitled coop can. Any other coop
   * can only clear a stored true (the API allows switching off on any plan).
   */
  canToggle: boolean;
  /** What the switch shows: the current form value. */
  checked: boolean;
  /** Show the upgrade hint. */
  showUpgradeHint: boolean;
  /** Saved true, but the coop is no longer entitled: branding shows again. */
  showInactiveNotice: boolean;
}

/**
 * `entitled` is the API's `hideBrandingAllowed`: Professional plan in good
 * billing standing. Anything but `true` counts as not entitled.
 * `formValue` is what the switch shows now; `saved` is the value as loaded
 * (defaults to `formValue`). Unticking a saved true must not lock the switch
 * before the form is saved.
 */
export function hideBrandingToggleState(
  entitled: boolean | null | undefined,
  formValue: boolean,
  saved: boolean = formValue,
): HideBrandingToggleState {
  const isPro = entitled === true;
  return {
    canToggle: isPro || saved,
    checked: formValue,
    showUpgradeHint: !isPro,
    showInactiveNotice: !isPro && saved,
  };
}
