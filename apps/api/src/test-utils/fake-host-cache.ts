import {
  HostCacheLookup,
  NEGATIVE_TTL_SECONDS,
  POSITIVE_TTL_SECONDS,
} from '../modules/hosts/host-resolver.cache';
import type { HostResolution } from '../modules/hosts/host-resolver.types';

/** A stored entry. A missing `generation` means the initial one, '0'. */
export interface FakeHostCacheEntry {
  value: HostResolution | null;
  ttl: number;
  generation?: string;
}

const INITIAL_GENERATION = '0';

/**
 * In-memory stand-in for HostResolverCache, shared by the resolver specs. It models the
 * real cache's generations: `del` gives each host a new generation, and an entry is a hit
 * only while its generation is current. It records each set with the TTL the real cache
 * would use, and can be told to fail like Redis.
 */
export class FakeHostCache {
  readonly store = new Map<string, FakeHostCacheEntry>();
  readonly generations = new Map<string, string>();
  readonly deleted: string[] = [];
  failing = false;
  private bumps = 0;

  generationOf(host: string): string {
    return this.generations.get(host) ?? INITIAL_GENERATION;
  }

  get = jest.fn(async (host: string): Promise<HostCacheLookup> => {
    // The real cache swallows Redis errors and reports a miss with no generation.
    if (this.failing) return { hit: false, generation: null };
    const generation = this.generationOf(host);
    const entry = this.store.get(host);
    if (entry && (entry.generation ?? INITIAL_GENERATION) === generation) {
      return { hit: true, value: entry.value };
    }
    return { hit: false, generation };
  });

  set = jest.fn(
    async (
      host: string,
      value: HostResolution | null,
      generation: string | null,
    ): Promise<void> => {
      if (this.failing || generation === null) return;
      this.store.set(host, {
        value,
        ttl: value ? POSITIVE_TTL_SECONDS : NEGATIVE_TTL_SECONDS,
        generation,
      });
    },
  );

  del = jest.fn(async (hosts: readonly string[]): Promise<void> => {
    this.deleted.push(...hosts);
    for (const host of hosts) {
      this.bumps += 1;
      this.generations.set(host, `gen-${this.bumps}`);
      this.store.delete(host);
    }
  });
}
