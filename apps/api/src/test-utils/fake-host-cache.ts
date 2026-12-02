import {
  HostCacheLookup,
  NEGATIVE_TTL_SECONDS,
  POSITIVE_TTL_SECONDS,
} from '../modules/hosts/host-resolver.cache';
import type { HostResolution } from '../modules/hosts/host-resolver.types';

/**
 * In-memory stand-in for HostResolverCache, shared by the resolver specs. It records
 * each set with the TTL the real cache would use, and can be told to fail like Redis.
 */
export class FakeHostCache {
  readonly store = new Map<string, { value: HostResolution | null; ttl: number }>();
  readonly deleted: string[] = [];
  failing = false;

  get = jest.fn(async (host: string): Promise<HostCacheLookup> => {
    // The real cache swallows Redis errors and reports a miss.
    if (this.failing) return { hit: false };
    const entry = this.store.get(host);
    return entry ? { hit: true, value: entry.value } : { hit: false };
  });

  set = jest.fn(async (host: string, value: HostResolution | null): Promise<void> => {
    if (this.failing) return;
    this.store.set(host, { value, ttl: value ? POSITIVE_TTL_SECONDS : NEGATIVE_TTL_SECONDS });
  });

  del = jest.fn(async (hosts: readonly string[]): Promise<void> => {
    this.deleted.push(...hosts);
    for (const host of hosts) this.store.delete(host);
  });
}
