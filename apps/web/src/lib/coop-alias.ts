/** GET/PUT /admin/coops/:coopId/alias (CD-13). */
export interface CoopAliasState {
  aliasHost: string;
  cnameTarget: string;
  /** Effective: switched on and the coop is Professional. */
  enabled: boolean;
  /** Stored choice. True with `enabled` false means the plan no longer includes it. */
  requested: boolean;
  /** The coop may switch the alias on (Professional). */
  eligible: boolean;
}

export interface AliasToggleState {
  /** What the switch shows: the stored choice. */
  checked: boolean;
  /** Pro coops can toggle. Others can only switch off a stored true. */
  canToggle: boolean;
  showUpgradeHint: boolean;
  /** Switched on earlier, but the plan no longer includes it. */
  showInactiveNotice: boolean;
}

export function aliasToggleState(state: CoopAliasState | null | undefined): AliasToggleState {
  const requested = state?.requested === true;
  const eligible = state?.eligible === true;
  return {
    checked: requested,
    canToggle: !!state && (eligible || requested),
    showUpgradeHint: !!state && !eligible,
    showInactiveNotice: requested && !eligible,
  };
}
