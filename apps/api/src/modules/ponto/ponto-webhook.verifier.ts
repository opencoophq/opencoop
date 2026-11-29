import { Inject, Injectable, Logger } from '@nestjs/common';
import { KeyObject, createHash, createPublicKey, timingSafeEqual, verify } from 'crypto';
import { PontoClient } from './ponto.client';
import { PONTO_REDIS_STORE, PontoRedisStore } from './ponto-redis.store';

export const PONTO_WEBHOOK_ISSUER = 'https://api.ibanity.com';
const KEY_CACHE_MS = 60 * 60 * 1000;
/** Any key fetch (cache refresh, unknown kid, empty or failed set) at most once a minute. */
const REFETCH_THROTTLE_MS = 60 * 1000;
const CLOCK_SKEW_S = 30;
const MAX_JTI_LENGTH = 200;

export type PontoWebhookVerification =
  | { ok: true; duplicate: boolean; jti: string }
  | { ok: false; reason: string };

/** Webhook keys could not be fetched; the caller answers 503 so Isabel retries. */
export class PontoWebhookKeysUnavailableError extends Error {
  constructor() {
    super('Ponto webhook keys are unavailable');
    this.name = 'PontoWebhookKeysUnavailableError';
  }
}

interface JwtHeader {
  alg?: unknown;
  kid?: unknown;
}

interface JwtClaims {
  iss?: unknown;
  aud?: unknown;
  exp?: unknown;
  iat?: unknown;
  jti?: unknown;
  digest?: unknown;
}

/**
 * Verifies the `Signature` JWT on Isabel webhooks: RS512 with a key from
 * GET /webhooks/keys, issuer, audience (application id), time window, body
 * digest, and jti replay. Node crypto only.
 */
@Injectable()
export class PontoWebhookVerifier {
  private readonly logger = new Logger(PontoWebhookVerifier.name);
  private keys = new Map<string, KeyObject>();
  private keysFetchedAt = 0;
  private lastFetchAttemptAt = Number.NEGATIVE_INFINITY;
  private inFlight: Promise<void> | null = null;

  constructor(
    private readonly pontoClient: PontoClient,
    @Inject(PONTO_REDIS_STORE) private readonly redis: PontoRedisStore,
  ) {}

  async verify(
    signature: string | undefined,
    rawBody: Buffer,
    applicationId: string,
  ): Promise<PontoWebhookVerification> {
    if (!signature || typeof signature !== 'string') return fail('missing-signature');

    const parts = signature.split('.');
    if (parts.length !== 3 || parts.some((p) => p.length === 0)) return fail('malformed');
    const [encodedHeader, encodedClaims, encodedSignature] = parts;

    const header = decodeJson<JwtHeader>(encodedHeader);
    const claims = decodeJson<JwtClaims>(encodedClaims);
    if (!header || !claims) return fail('malformed');
    // Hardcoded: never trust the token to choose its own algorithm.
    if (header.alg !== 'RS512') return fail('alg');
    if (typeof header.kid !== 'string' || header.kid.length === 0) return fail('kid');

    const key = await this.findKey(header.kid);
    if (!key) return fail('unknown-kid');

    const signed = Buffer.from(`${encodedHeader}.${encodedClaims}`);
    let valid = false;
    try {
      valid = verify('RSA-SHA512', signed, key, Buffer.from(encodedSignature, 'base64url'));
    } catch {
      valid = false;
    }
    if (!valid) return fail('signature');

    const now = Math.floor(Date.now() / 1000);
    if (claims.iss !== PONTO_WEBHOOK_ISSUER) return fail('iss');
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(applicationId)) return fail('aud');
    if (typeof claims.exp !== 'number' || claims.exp <= now - CLOCK_SKEW_S) return fail('exp');
    if (typeof claims.iat !== 'number' || claims.iat > now + CLOCK_SKEW_S) return fail('iat');
    if (typeof claims.digest !== 'string') return fail('digest');
    const expected = Buffer.from(createHash('sha512').update(rawBody).digest('base64'));
    const actual = Buffer.from(claims.digest);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return fail('digest');
    }
    if (
      typeof claims.jti !== 'string' ||
      claims.jti.length === 0 ||
      claims.jti.length > MAX_JTI_LENGTH
    ) {
      return fail('jti');
    }

    const duplicate = await this.isReplay(claims.jti, claims.exp - now);
    return { ok: true, duplicate, jti: claims.jti };
  }

  /**
   * Forget a jti after its work failed, so Isabel's retry with the same JWT is
   * processed instead of being dropped as a replay. Redis errors are ignored.
   */
  async releaseReplayMarker(jti: string): Promise<void> {
    try {
      await this.redis.delete(`ponto:webhook:jti:${jti}`);
    } catch {
      this.logger.warn('Could not release a webhook replay marker');
    }
  }

  /** SET NX on the jti. Redis errors fail open: processing is idempotent. */
  private async isReplay(jti: string, secondsUntilExp: number): Promise<boolean> {
    const ttlMs = (Math.max(0, secondsUntilExp) + 60) * 1000;
    try {
      const first = await this.redis.setIfAbsent(`ponto:webhook:jti:${jti}`, '1', ttlMs);
      return !first;
    } catch {
      this.logger.warn('Webhook replay check unavailable; accepting the event');
      return false;
    }
  }

  private async findKey(kid: string): Promise<KeyObject | null> {
    const now = Date.now();
    const stale = this.keys.size === 0 || now - this.keysFetchedAt > KEY_CACHE_MS;
    if (stale && !this.fetchThrottled(now)) {
      await this.refreshKeys();
    }
    // An empty set (failed or empty fetch) cannot verify anything: answer 503 so Isabel retries.
    if (this.keys.size === 0) throw new PontoWebhookKeysUnavailableError();

    const cached = this.keys.get(kid);
    if (cached) return cached;

    // An unknown kid may be a newly rotated key.
    if (this.fetchThrottled(Date.now())) return null;
    await this.refreshKeys();
    return this.keys.get(kid) ?? null;
  }

  private fetchThrottled(now: number): boolean {
    return now - this.lastFetchAttemptAt < REFETCH_THROTTLE_MS;
  }

  private async refreshKeys(): Promise<void> {
    if (!this.inFlight) {
      this.inFlight = this.loadKeys().finally(() => {
        this.inFlight = null;
      });
    }
    await this.inFlight;
  }

  private async loadKeys(): Promise<void> {
    this.lastFetchAttemptAt = Date.now();
    let jwks;
    try {
      jwks = await this.pontoClient.getWebhookKeys();
    } catch {
      // Keep using a cached set if there is one; without keys nothing can be verified.
      if (this.keys.size > 0) {
        this.logger.warn('Ponto webhook key refresh failed; using cached keys');
        return;
      }
      throw new PontoWebhookKeysUnavailableError();
    }

    const keys = new Map<string, KeyObject>();
    for (const jwk of jwks) {
      if (jwk.kty !== 'RSA') continue;
      try {
        keys.set(
          jwk.kid,
          createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' }),
        );
      } catch {
        this.logger.warn(`Ignoring unusable Ponto webhook key ${jwk.kid}`);
      }
    }
    this.keys = keys;
    this.keysFetchedAt = Date.now();
  }
}

function fail(reason: string): PontoWebhookVerification {
  return { ok: false, reason };
}

function decodeJson<T>(segment: string): T | null {
  try {
    const value = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as T) : null;
  } catch {
    return null;
  }
}
