import { isProEntitled, ProEntitlementCoop } from '../custom-domains/pro-entitlement';

/**
 * Hiding OpenCoop branding is a Professional capability (CD-11, #325). The
 * stored flag survives a downgrade or a lapsed subscription, so every reader
 * uses this effective value. Who may set it is `isProEntitled`, shared with the
 * coop alias and the custom domain.
 */
export function effectiveHideBranding(
  coop: (ProEntitlementCoop & { hideBranding: boolean | null }) | null | undefined,
): boolean {
  if (!coop) return false;
  return coop.hideBranding === true && isProEntitled(coop);
}
