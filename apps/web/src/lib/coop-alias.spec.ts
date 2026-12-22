import { aliasToggleState, type CoopAliasState } from './coop-alias';

const base: CoopAliasState = {
  aliasHost: 'bronsgroen.opencoop.be',
  cnameTarget: 'bronsgroen.opencoop.be',
  enabled: false,
  requested: false,
  eligible: true,
};

describe('aliasToggleState', () => {
  it('lets a Pro coop switch the alias on and off', () => {
    expect(aliasToggleState(base)).toEqual({
      checked: false,
      canToggle: true,
      showUpgradeHint: false,
      showInactiveNotice: false,
    });
    expect(aliasToggleState({ ...base, enabled: true, requested: true }).checked).toBe(true);
  });

  it('disables the switch with an upgrade hint for a non-Pro coop', () => {
    expect(aliasToggleState({ ...base, eligible: false })).toEqual({
      checked: false,
      canToggle: false,
      showUpgradeHint: true,
      showInactiveNotice: false,
    });
  });

  it('lets a downgraded coop switch off a stored alias', () => {
    expect(aliasToggleState({ ...base, eligible: false, requested: true })).toEqual({
      checked: true,
      canToggle: true,
      showUpgradeHint: true,
      showInactiveNotice: true,
    });
  });

  it('shows nothing actionable before the state loads', () => {
    expect(aliasToggleState(null)).toEqual({
      checked: false,
      canToggle: false,
      showUpgradeHint: false,
      showInactiveNotice: false,
    });
  });
});
