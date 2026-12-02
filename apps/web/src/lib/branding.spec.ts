import { hideBrandingToggleState, isBrandingHidden } from './branding';

describe('isBrandingHidden', () => {
  it('is true only for an explicit true', () => {
    expect(isBrandingHidden({ hideBranding: true })).toBe(true);
  });

  it.each([
    { hideBranding: false },
    {},
    null,
    undefined,
    { hideBranding: 'true' },
    { hideBranding: 1 },
  ])('shows branding for %p', (source) => {
    expect(isBrandingHidden(source as { hideBranding?: unknown } | null | undefined)).toBe(false);
  });
});

describe('hideBrandingToggleState', () => {
  it('lets an entitled coop toggle', () => {
    expect(hideBrandingToggleState(true, true)).toEqual({
      canToggle: true,
      checked: true,
      showUpgradeHint: false,
      showInactiveNotice: false,
    });
    expect(hideBrandingToggleState(true, false).checked).toBe(false);
  });

  it.each([false, undefined, null] as const)(
    'disables the switch and hints an upgrade when entitled is %p (Essentials, lapsed Pro, expired trial)',
    (entitled) => {
      const state = hideBrandingToggleState(entitled, false);
      expect(state.canToggle).toBe(false);
      expect(state.checked).toBe(false);
      expect(state.showUpgradeHint).toBe(true);
      expect(state.showInactiveNotice).toBe(false);
    },
  );

  it('lets a coop that lost the entitlement clear a stored true, with a notice', () => {
    const state = hideBrandingToggleState(false, true);
    expect(state.checked).toBe(true);
    expect(state.canToggle).toBe(true);
    expect(state.showInactiveNotice).toBe(true);
  });
});
