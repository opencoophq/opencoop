import { Injectable, Logger } from '@nestjs/common';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { isPlatformHost, normalizeRequestHost } from '@opencoop/shared';
import { AppUrlService } from '../../common/urls/app-url.service';
import { customDomainsEnabledFromEnv } from '../../common/urls/custom-domains-flag';
import { PrismaService } from '../../prisma/prisma.service';
import { HostResolverService } from '../hosts/host-resolver.service';
import { RedisService } from './redis.service';

/**
 * OAuth relay for coop hosts (CD-7, #329).
 *
 * Google and Apple only know the central callback on the platform host. A login that
 * starts on a coop host (an ACTIVE custom domain or an enabled alias) carries a signed,
 * short-lived, single-use `state`. The central callback checks it, logs the user in, and
 * sends the browser back to the coop host with a one-time code. The coop host exchanges
 * that code, plus the verifier only its own browser tab holds, for the session tokens.
 * Tokens never travel in a URL, and tokens are minted only when the code is redeemed.
 *
 * Every check fails closed with OAuthRelayError. Error messages never contain a state,
 * a code, a verifier or a token.
 */

export type OAuthProvider = 'google' | 'apple';

/** Prefix of a relay state. A legacy state is JSON and never starts with it. */
export const RELAY_STATE_PREFIX = 'ocr1.';
/** How long a user may spend on the provider's consent screen. */
export const RELAY_STATE_TTL_SECONDS = 600;
/** How long the coop host has to redeem the one-time code. */
export const RELAY_CODE_TTL_SECONDS = 60;

const STATE_KEY_PREFIX = 'oauth-relay:state:';
const CODE_KEY_PREFIX = 'oauth-relay:code:';
/** base64url of 32 random bytes, or of a SHA-256 digest. */
const B64URL_32 = /^[A-Za-z0-9_-]{43}$/;
/** RFC 7636 verifier length, base64url alphabet. */
const VERIFIER_PATTERN = /^[A-Za-z0-9_-]{43,128}$/;
const NONCE_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const MIN_SECRET_LENGTH = 32;
const MAX_REDIRECT_LENGTH = 512;

export type OAuthRelayFailure =
  | 'disabled'
  | 'bad_request'
  | 'unknown_host'
  | 'bad_state'
  | 'expired'
  | 'wrong_env'
  | 'wrong_provider'
  | 'replayed'
  | 'host_mismatch'
  | 'bad_code'
  | 'bad_verifier';

export class OAuthRelayError extends Error {
  constructor(readonly reason: OAuthRelayFailure) {
    super(`OAuth relay refused: ${reason}`);
    this.name = 'OAuthRelayError';
  }
}

/** The signed contents of a relay state. */
export interface RelayState {
  provider: OAuthProvider;
  nonce: string;
  /** Normalised coop host the login started on. */
  host: string;
  coopId: string;
  /** Platform origin that minted the state (acc and prod differ). */
  env: string;
  /** Expiry, unix seconds. */
  exp: number;
  /** base64url(SHA-256(verifier)); the verifier stays in the coop host's tab. */
  challenge: string;
  /** Registration prefill path on the coop host, when the login is a prefill. */
  prefill?: string;
}

interface StatePayload {
  v: 1;
  p: OAuthProvider;
  n: string;
  h: string;
  c: string;
  e: string;
  x: number;
  k: string;
  r?: string;
}

interface CodeRecord {
  v: 1;
  h: string;
  c: string;
  u: string;
  k: string;
}

export function base64UrlSha256(value: string): string {
  return createHash('sha256').update(value).digest('base64url');
}

/**
 * A path on the coop host, for the prefill redirect. Stricter than the legacy check:
 * no `//`, no backslash, no control or non-ASCII characters, no scheme.
 */
export function isSafeRelayPath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    path.length <= MAX_REDIRECT_LENGTH &&
    /^\/(?![/\\])[\x21-\x7e]*$/.test(path) &&
    !path.includes('\\')
  );
}

@Injectable()
export class OAuthRelayService {
  private readonly logger = new Logger(OAuthRelayService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly hosts: HostResolverService,
    private readonly redis: RedisService,
    private readonly urls: AppUrlService,
  ) {}

  /** Read on every call, like the other custom-domain checks. */
  isEnabled(): boolean {
    return customDomainsEnabledFromEnv();
  }

  isRelayState(raw: unknown): raw is string {
    return typeof raw === 'string' && raw.startsWith(RELAY_STATE_PREFIX);
  }

  /**
   * Mints a state for a login that starts on `rawHost`. The host must resolve to a coop
   * now; otherwise the login is refused (it never falls back to the platform).
   */
  async createState(
    provider: OAuthProvider,
    rawHost: unknown,
    challenge: unknown,
    prefill?: unknown,
    now = Date.now(),
  ): Promise<string> {
    const key = this.requireKey();
    if (typeof challenge !== 'string' || !B64URL_32.test(challenge)) {
      throw new OAuthRelayError('bad_request');
    }
    if (prefill !== undefined && !isSafeRelayPath(prefill)) {
      throw new OAuthRelayError('bad_request');
    }
    const host = this.coopHostShape(rawHost);
    const coopId = await this.coopIdForHost(host);
    if (!coopId) throw new OAuthRelayError('unknown_host');

    const payload: StatePayload = {
      v: 1,
      p: provider,
      n: randomBytes(16).toString('base64url'),
      h: host,
      c: coopId,
      e: this.envOrigin(),
      x: Math.floor(now / 1000) + RELAY_STATE_TTL_SECONDS,
      k: challenge,
      ...(prefill !== undefined ? { r: prefill as string } : {}),
    };
    const body = `${RELAY_STATE_PREFIX}${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
    return `${body}.${sign(key, body)}`;
  }

  /**
   * Checks signature, shape, provider, expiry and environment. Pure: it does not use the
   * state up, so the exception filter can still read the return host from it.
   */
  verifyState(raw: unknown, provider: OAuthProvider, now = Date.now()): RelayState {
    const key = this.requireKey();
    if (!this.isRelayState(raw) || raw.length > 4096) throw new OAuthRelayError('bad_state');
    const lastDot = raw.lastIndexOf('.');
    const body = raw.slice(0, lastDot);
    const signature = raw.slice(lastDot + 1);
    if (body.length <= RELAY_STATE_PREFIX.length || !safeEqual(signature, sign(key, body))) {
      throw new OAuthRelayError('bad_state');
    }
    let payload: StatePayload;
    try {
      payload = JSON.parse(
        Buffer.from(body.slice(RELAY_STATE_PREFIX.length), 'base64url').toString('utf8'),
      );
    } catch {
      throw new OAuthRelayError('bad_state');
    }
    if (!isStatePayload(payload)) throw new OAuthRelayError('bad_state');
    if (payload.p !== provider) throw new OAuthRelayError('wrong_provider');
    if (payload.e !== this.envOrigin()) throw new OAuthRelayError('wrong_env');
    const nowSeconds = Math.floor(now / 1000);
    if (payload.x <= nowSeconds || payload.x > nowSeconds + RELAY_STATE_TTL_SECONDS) {
      throw new OAuthRelayError('expired');
    }
    if (normalizeRequestHost(payload.h) !== payload.h || isPlatformHost(payload.h)) {
      throw new OAuthRelayError('bad_state');
    }
    return {
      provider: payload.p,
      nonce: payload.n,
      host: payload.h,
      coopId: payload.c,
      env: payload.e,
      exp: payload.x,
      challenge: payload.k,
      ...(payload.r !== undefined ? { prefill: payload.r } : {}),
    };
  }

  /**
   * Uses the state up (single use) and checks that its host still belongs to its coop.
   * Call before the provider code exchange.
   */
  async consumeState(state: RelayState, now = Date.now()): Promise<void> {
    const ttl = Math.max(1, state.exp - Math.floor(now / 1000));
    const first = await this.redis.claimOnce(`${STATE_KEY_PREFIX}${state.nonce}`, ttl);
    if (!first) throw new OAuthRelayError('replayed');
    await this.requireHostOwnedBy(state.host, state.coopId);
  }

  /**
   * Stores a one-time code for the user the provider logged in. The record holds the
   * host, coop, user and challenge, never a token. Returns the code for the redirect.
   */
  async mintCode(state: RelayState, userId: string): Promise<string> {
    if (typeof userId !== 'string' || !userId) throw new OAuthRelayError('bad_request');
    const code = randomBytes(32).toString('base64url');
    const record: CodeRecord = {
      v: 1,
      h: state.host,
      c: state.coopId,
      u: userId,
      k: state.challenge,
    };
    await this.redis.setChallenge(codeKey(code), JSON.stringify(record), RELAY_CODE_TTL_SECONDS);
    return code;
  }

  /**
   * Redeems a one-time code on the host it was minted for. The code is deleted on the
   * first attempt, whether or not the rest of the checks pass. Returns the user id.
   */
  async redeemCode(code: unknown, verifier: unknown, rawHost: unknown): Promise<string> {
    if (!this.isEnabled()) throw new OAuthRelayError('disabled');
    if (typeof code !== 'string' || !B64URL_32.test(code)) throw new OAuthRelayError('bad_code');
    const stored = await this.redis.getChallenge(codeKey(code));
    if (!stored) throw new OAuthRelayError('bad_code');
    let record: CodeRecord;
    try {
      record = JSON.parse(stored);
    } catch {
      throw new OAuthRelayError('bad_code');
    }
    if (!isCodeRecord(record)) throw new OAuthRelayError('bad_code');

    const host = normalizeRequestHost(typeof rawHost === 'string' ? rawHost : null);
    if (!host || host !== record.h) throw new OAuthRelayError('host_mismatch');
    await this.requireHostOwnedBy(host, record.c);

    if (typeof verifier !== 'string' || !VERIFIER_PATTERN.test(verifier)) {
      throw new OAuthRelayError('bad_verifier');
    }
    if (!safeEqual(base64UrlSha256(verifier), record.k)) {
      throw new OAuthRelayError('bad_verifier');
    }
    return record.u;
  }

  /** `https://<coop host><path>`. The host comes from a verified state only. */
  hostUrl(state: RelayState, path: string): string {
    return `https://${state.host}${path}`;
  }

  private async requireHostOwnedBy(host: string, coopId: string): Promise<void> {
    const owner = await this.coopIdForHost(host);
    if (!owner || owner !== coopId) throw new OAuthRelayError('host_mismatch');
  }

  /** The coop that owns `host` now, through the CD-5 resolver; null when none does. */
  private async coopIdForHost(host: string): Promise<string | null> {
    const resolution = await this.hosts.resolve(host);
    if (!resolution) return null;
    const coop = await this.prisma.coop.findUnique({
      where: { slug: resolution.coopSlug },
      select: { id: true },
    });
    return coop?.id ?? null;
  }

  private coopHostShape(rawHost: unknown): string {
    const host = normalizeRequestHost(typeof rawHost === 'string' ? rawHost : null);
    if (!host || isPlatformHost(host)) throw new OAuthRelayError('unknown_host');
    return host;
  }

  private envOrigin(): string {
    return new URL(this.urls.platformBaseUrl()).origin;
  }

  /** HMAC key for states, derived from JWT_SECRET and kept apart from JWT signing. */
  private requireKey(): Buffer {
    if (!this.isEnabled()) throw new OAuthRelayError('disabled');
    const secret = process.env.JWT_SECRET;
    if (!secret || secret.length < MIN_SECRET_LENGTH) {
      this.logger.error(
        `JWT_SECRET is unset or shorter than ${MIN_SECRET_LENGTH} characters; OAuth relay refused`,
      );
      throw new OAuthRelayError('disabled');
    }
    return createHmac('sha256', secret).update('opencoop:oauth-relay-state:v1').digest();
  }
}

function sign(key: Buffer, body: string): string {
  return createHmac('sha256', key).update(body).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Redis key for a code: its hash, so a key listing does not reveal live codes. */
function codeKey(code: string): string {
  return `${CODE_KEY_PREFIX}${base64UrlSha256(code)}`;
}

function isStatePayload(value: unknown): value is StatePayload {
  if (!value || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  return (
    p.v === 1 &&
    (p.p === 'google' || p.p === 'apple') &&
    typeof p.n === 'string' &&
    NONCE_PATTERN.test(p.n) &&
    typeof p.h === 'string' &&
    typeof p.c === 'string' &&
    p.c.length > 0 &&
    typeof p.e === 'string' &&
    typeof p.x === 'number' &&
    Number.isInteger(p.x) &&
    typeof p.k === 'string' &&
    B64URL_32.test(p.k) &&
    (p.r === undefined || isSafeRelayPath(p.r))
  );
}

function isCodeRecord(value: unknown): value is CodeRecord {
  if (!value || typeof value !== 'object') return false;
  const r = value as Record<string, unknown>;
  return (
    r.v === 1 &&
    typeof r.h === 'string' &&
    typeof r.c === 'string' &&
    typeof r.u === 'string' &&
    r.u.length > 0 &&
    typeof r.k === 'string'
  );
}
