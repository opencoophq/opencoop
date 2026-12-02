/**
 * Cache invalidation hook for the host resolver (CD-5, #323).
 *
 * The custom-domain lifecycle (CustomDomainService, #327) calls it on every status
 * change, release and removal, and CoopAliasService on every alias toggle, so a resolver
 * result never outlives the row it came from by more than the write.
 */

export interface HostCacheInvalidator {
  invalidateHost(host: string): Promise<void>;
  invalidateCoop(coopId: string): Promise<void>;
}

/**
 * Drops every cached host the coop row names now, then each host it named before the
 * change (a removed or replaced custom domain, a host the row no longer lists).
 */
export async function invalidateCustomDomainHosts(
  invalidator: HostCacheInvalidator,
  coopId: string,
  previousHosts: readonly string[] = [],
): Promise<void> {
  await invalidator.invalidateCoop(coopId);
  for (const host of previousHosts) {
    await invalidator.invalidateHost(host);
  }
}
