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
import Redis from 'ioredis';
import type { HostResolution } from './host-resolver.types';

/** The Redis commands the cache uses. Tests inject a fake with this shape. */
export type HostCacheRedis = Pick<Redis, 'get' | 'set' | 'del'>;

/** Optional provider token: a Redis client to use instead of creating one. */
export const HOST_RESOLVER_REDIS = Symbol('HOST_RESOLVER_REDIS');

export const HOST_CACHE_KEY_PREFIX = 'host-resolve:v1:';
export const POSITIVE_TTL_SECONDS = 60;
export const NEGATIVE_TTL_SECONDS = 15;
/** Stored for "no coop owns this host". */
export const NEGATIVE_SENTINEL = '-';

export type HostCacheLookup = { hit: true; value: HostResolution | null } | { hit: false };

/**
 * Short-lived Redis cache for HostResolverService (CD-5, #323).
 *
 * The cache can only make the resolver skip the database. Every Redis error, and every
 * value that does not parse as a valid result, counts as a miss: a broken cache means
 * "ask the database", never a wrong coop and never a 500.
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

  async get(host: string): Promise<HostCacheLookup> {
    let raw: string | null;
    try {
      raw = await this.client.get(HostResolverCache.key(host));
    } catch (err) {
      this.logger.debug(`Cache get failed: ${(err as Error).message}`);
      return { hit: false };
    }
    if (raw === null || raw === undefined) return { hit: false };
    if (raw === NEGATIVE_SENTINEL) return { hit: true, value: null };
    const value = parseResolution(raw);
    return value ? { hit: true, value } : { hit: false };
  }

  async set(host: string, value: HostResolution | null): Promise<void> {
    const payload = value
      ? JSON.stringify({ coopSlug: value.coopSlug, kind: value.kind })
      : NEGATIVE_SENTINEL;
    const ttl = value ? POSITIVE_TTL_SECONDS : NEGATIVE_TTL_SECONDS;
    try {
      await this.client.set(HostResolverCache.key(host), payload, 'EX', ttl);
    } catch (err) {
      this.logger.debug(`Cache set failed: ${(err as Error).message}`);
    }
  }

  async del(hosts: readonly string[]): Promise<void> {
    if (hosts.length === 0) return;
    try {
      await this.client.del(...hosts.map((host) => HostResolverCache.key(host)));
    } catch (err) {
      this.logger.debug(`Cache del failed: ${(err as Error).message}`);
    }
  }
}

/** A cached result, or null when the value is not exactly what `set` writes. */
function parseResolution(raw: string): HostResolution | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const { coopSlug, kind } = parsed as Record<string, unknown>;
  if (typeof coopSlug !== 'string' || !COOP_SLUG_PATTERN.test(coopSlug)) return null;
  if (kind !== 'custom' && kind !== 'alias') return null;
  return { coopSlug, kind };
}
