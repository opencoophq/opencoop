import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { COOP_SLUG_PATTERN } from '@opencoop/shared';
import { randomUUID } from 'crypto';
import Redis from 'ioredis';
import type { HostResolution } from './host-resolver.types';

/** The Redis commands the cache uses. Tests inject a fake with this shape. */
export type HostCacheRedis = Pick<Redis, 'mget' | 'set' | 'del'>;

/** Optional provider token: a Redis client to use instead of creating one. */
export const HOST_RESOLVER_REDIS = Symbol('HOST_RESOLVER_REDIS');

export const HOST_CACHE_KEY_PREFIX = 'host-resolve:v2:';
export const HOST_CACHE_GENERATION_PREFIX = 'host-resolve-gen:v1:';
export const POSITIVE_TTL_SECONDS = 60;
export const NEGATIVE_TTL_SECONDS = 15;
/**
 * Lifetime of a host's generation key. It must far exceed POSITIVE_TTL_SECONDS plus the
 * longest resolve: if the key expires while a resolve is in flight, the generation falls
 * back to '0', and a value tagged '0' from before the invalidation could match again.
 */
export const GENERATION_TTL_SECONDS = 86400;
/** The generation of a host that has never been invalidated (no generation key). */
const INITIAL_GENERATION = '0';

/**
 * A hit, or a miss with the host's current generation. Pass that generation to `set`.
 * `generation` is null when Redis could not be read; `set` then writes nothing.
 */
export type HostCacheLookup =
  | { hit: true; value: HostResolution | null }
  | { hit: false; generation: string | null };

/**
 * Short-lived Redis cache for HostResolverService (CD-5, #323).
 *
 * The cache can only make the resolver skip the database. Every Redis error, and every
 * value that does not parse as a valid result, counts as a miss: a broken cache means
 * "ask the database", never a wrong coop and never a 500.
 *
 * Each host has a generation key next to its value key. A value is stored with the
 * generation that `get` read before the resolver went to the database, and it is a hit
 * only while that generation is still current. `del` writes a new random generation
 * before it deletes the value. So when an invalidation runs between a resolve's database
 * read and its `set`, the late `set` writes a value tagged with the old generation, and
 * `get` treats it as a miss: a stale result cannot come back after an invalidation.
 */
@Injectable()
export class HostResolverCache implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(HostResolverCache.name);
  private readonly client: HostCacheRedis;
  /** Set only when this class created the client and so manages its connection. */
  private readonly ownClient: Redis | null;

  constructor(
    config: ConfigService,
    @Optional() @Inject(HOST_RESOLVER_REDIS) client?: HostCacheRedis,
  ) {
    if (client) {
      this.client = client;
      this.ownClient = null;
      return;
    }
    const redis = new Redis(config.get<string>('REDIS_URL') || 'redis://localhost:6379', {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      // A stuck Redis must not hold up tenant page loads; a timeout is a miss.
      commandTimeout: 250,
    });
    redis.on('error', (err: Error) => this.logger.debug(`Redis error: ${err.message}`));
    this.client = redis;
    this.ownClient = redis;
  }

  /** Start connecting at boot. Without the offline queue, a command sent before then fails. */
  onModuleInit(): void {
    this.ownClient?.connect().catch((err: Error) => {
      this.logger.debug(`Redis connect failed: ${err.message}`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    const redis = this.ownClient;
    if (!redis) return;
    try {
      // QUIT needs a live connection; otherwise stop the reconnect loop directly.
      if (redis.status === 'ready') await redis.quit();
      else redis.disconnect();
    } catch (err) {
      this.logger.debug(`Redis quit failed: ${(err as Error).message}`);
      redis.disconnect();
    }
  }

  static key(host: string): string {
    return `${HOST_CACHE_KEY_PREFIX}${host}`;
  }

  static generationKey(host: string): string {
    return `${HOST_CACHE_GENERATION_PREFIX}${host}`;
  }

  async get(host: string): Promise<HostCacheLookup> {
    let raw: string | null | undefined;
    let generation: string;
    try {
      const [value, gen] = await this.client.mget(
        HostResolverCache.key(host),
        HostResolverCache.generationKey(host),
      );
      raw = value;
      generation = gen || INITIAL_GENERATION;
    } catch (err) {
      this.logger.debug(`Cache get failed: ${(err as Error).message}`);
      return { hit: false, generation: null };
    }
    if (raw === null || raw === undefined) return { hit: false, generation };
    const entry = parseEntry(raw);
    if (!entry || entry.generation !== generation) return { hit: false, generation };
    return { hit: true, value: entry.value };
  }

  /**
   * Stores `value` tagged with `generation`, the generation `get` returned before the
   * database read. Writes nothing when that generation is null (Redis could not be read).
   */
  async set(host: string, value: HostResolution | null, generation: string | null): Promise<void> {
    if (generation === null) return;
    const payload = JSON.stringify({
      g: generation,
      r: value ? { coopSlug: value.coopSlug, kind: value.kind } : null,
    });
    const ttl = value ? POSITIVE_TTL_SECONDS : NEGATIVE_TTL_SECONDS;
    try {
      await this.client.set(HostResolverCache.key(host), payload, 'EX', ttl);
    } catch (err) {
      this.logger.debug(`Cache set failed: ${(err as Error).message}`);
    }
  }

  /**
   * Invalidates each host: a new generation first, so a `set` still in flight is stale,
   * then the value key. A failure on one host does not stop the others.
   */
  async del(hosts: readonly string[]): Promise<void> {
    await Promise.all(hosts.map((host) => this.invalidateOne(host)));
  }

  private async invalidateOne(host: string): Promise<void> {
    try {
      await this.client.set(
        HostResolverCache.generationKey(host),
        randomUUID(),
        'EX',
        GENERATION_TTL_SECONDS,
      );
    } catch (err) {
      this.logger.debug(`Cache generation bump failed: ${(err as Error).message}`);
    }
    // Still drop the value when the bump failed: that at least ends the current entry.
    try {
      await this.client.del(HostResolverCache.key(host));
    } catch (err) {
      this.logger.debug(`Cache del failed: ${(err as Error).message}`);
    }
  }
}

/** A cached entry, or null when the value is not exactly what `set` writes. */
function parseEntry(raw: string): { generation: string; value: HostResolution | null } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const { g, r } = parsed as Record<string, unknown>;
  if (typeof g !== 'string' || g === '') return null;
  if (r === null) return { generation: g, value: null };
  const value = parseResolution(r);
  return value ? { generation: g, value } : null;
}

function parseResolution(raw: unknown): HostResolution | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { coopSlug, kind } = raw as Record<string, unknown>;
  if (typeof coopSlug !== 'string' || !COOP_SLUG_PATTERN.test(coopSlug)) return null;
  if (kind !== 'custom' && kind !== 'alias') return null;
  return { coopSlug, kind };
}
