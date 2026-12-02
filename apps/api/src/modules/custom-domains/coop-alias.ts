import { cnameTargetFor } from '@opencoop/shared';
import { isProEntitled, type ProEntitlementCoop } from './pro-entitlement';

export interface CoopAliasSource extends ProEntitlementCoop {
  slug: string;
  country?: string | null;
  aliasEnabled?: boolean | null;
}

/**
 * The alias works only while the coop is Pro-entitled (`isProEntitled`). The
 * stored flag survives a downgrade or a lapsed subscription, so every reader
 * uses this value, not `aliasEnabled`.
 */
export function effectiveAliasEnabled(
  coop: (ProEntitlementCoop & Pick<CoopAliasSource, 'aliasEnabled'>) | null | undefined,
): boolean {
  if (!coop) return false;
  return coop.aliasEnabled === true && isProEntitled(coop);
}

export interface CoopAliasState {
  /** `<slug>.opencoop.be`, or `.eu` for a coop outside Belgium. */
  aliasHost: string;
  /** The host a custom domain CNAMEs to. Today this is the alias host. */
  cnameTarget: string;
  /** Effective value: stored flag and Pro entitlement. */
  enabled: boolean;
  /** The stored flag. True with `enabled` false means a downgraded coop. */
  requested: boolean;
  /** The coop may switch the alias on. */
  eligible: boolean;
}

/** Built from this coop's slug and country only. */
export function coopAliasState(coop: CoopAliasSource): CoopAliasState {
  const host = cnameTargetFor(coop.slug, coop.country);
  return {
    aliasHost: host,
    cnameTarget: host,
    enabled: effectiveAliasEnabled(coop),
    requested: coop.aliasEnabled === true,
    eligible: isProEntitled(coop),
  };
}
