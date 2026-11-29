import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import * as fs from 'fs';
import { randomBytes } from 'crypto';
import { Agent } from 'undici';
import { PontoConnection } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';
import { encryptField, decryptField } from '../../common/crypto/field-encryption';
import { PONTO_REDIS_STORE, PontoRedisStore } from './ponto-redis.store';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PontoTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface PontoTransaction {
  id: string;
  amount: number;
  currency: string | null;
  remittanceInformation: string | null;
  remittanceInformationType: string | null;
  counterpartName: string | null;
  counterpartReference: string | null;
  valueDate: string | null;
  executionDate: string | null;
  description: string | null;
}

/** A Ponto account as the API returns it. `iban` comes from `reference` when it is an IBAN. */
export interface PontoApiAccount {
  id: string;
  iban: string | null;
  currency: string | null;
  description: string | null;
}

/** One RSA public key from GET https://api.ibanity.com/webhooks/keys. */
export interface PontoWebhookJwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
  use?: string;
  status?: string;
}

/**
 * A failed Ponto call. Carries the method, the path template, the status and the
 * Ponto error codes only. The response body never leaves this class.
 */
export class PontoApiError extends Error {
  constructor(
    readonly method: string,
    readonly pathTemplate: string,
    readonly status: number,
    readonly codes: string[],
  ) {
    super(
      `Ponto API ${method} ${pathTemplate} failed: ${status}` +
        (codes.length ? ` [${codes.join(', ')}]` : ''),
    );
    this.name = 'PontoApiError';
  }
}

/** The stored refresh token no longer works: the connection must be reauthorised. */
export class PontoRefreshTokenInvalidError extends Error {
  constructor(readonly connectionId: string) {
    super(`Ponto refresh token for connection ${connectionId} is no longer valid`);
    this.name = 'PontoRefreshTokenInvalidError';
  }
}

const API_ORIGIN = 'https://api.ibanity.com/';
const ACCESS_TOKEN_BUFFER_MS = 60_000;
/** Ponto: a refresh token expires after 90 days without use. */
export const PONTO_REFRESH_TOKEN_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;
const REFRESH_LOCK_TTL_MS = 30_000;
const REFRESH_LOCK_WAIT_STEPS = 20;
const REFRESH_LOCK_WAIT_MS = 500;
const PAGE_LIMIT = 100;
const REQUEST_TIMEOUT_MS = 20_000;
/** The webhook must answer Isabel within 5 s, and the key fetch happens inside it. */
const WEBHOOK_KEYS_TIMEOUT_MS = 4_000;
const MAX_ACCOUNT_PAGES = 50;
const MAX_UPDATED_PAGES = 50;
/** Ponto error codes are short identifiers. Anything else is dropped, not logged. */
const SAFE_CODE = /^[A-Za-z0-9_.:-]{1,64}$/;

interface JsonApiResource {
  id: string;
  attributes?: Record<string, unknown>;
}

interface JsonApiPage {
  data?: JsonApiResource[];
  links?: { next?: string | null };
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

@Injectable()
export class PontoClient {
  private readonly logger = new Logger(PontoClient.name);
  private readonly apiBase = 'https://api.ibanity.com/ponto-connect';
  private readonly authBase: string;
  private readonly dispatcher: Agent | undefined;
  private mtlsUnavailableReason: string | undefined;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PONTO_REDIS_STORE) private readonly redis: PontoRedisStore,
  ) {
    this.authBase =
      process.env.PONTO_SANDBOX === 'true'
        ? 'https://sandbox-authorization.myponto.com'
        : 'https://authorization.myponto.com';

    try {
      const certPath = process.env.PONTO_CERT_PATH;
      const keyPath = process.env.PONTO_KEY_PATH;
      if (certPath && keyPath) {
        this.dispatcher = new Agent({
          connect: {
            cert: fs.readFileSync(certPath),
            key: fs.readFileSync(keyPath),
            passphrase: process.env.PONTO_KEY_PASSPHRASE,
          },
        });
        this.logger.log('mTLS dispatcher initialized');
      } else {
        this.mtlsUnavailableReason = 'PONTO_CERT_PATH and PONTO_KEY_PATH are not configured.';
        this.logger.warn('PONTO_CERT_PATH / PONTO_KEY_PATH not set; mTLS disabled');
      }
    } catch {
      this.mtlsUnavailableReason = 'PONTO_CERT_PATH / PONTO_KEY_PATH failed to load.';
      this.logger.warn('Failed to initialize mTLS dispatcher');
    }
  }

  // -------------------------------------------------------------------------
  // OAuth
  // -------------------------------------------------------------------------

  /** Build the Ponto OAuth authorization URL (PKCE flow). */
  generateAuthorizationUrl(redirectUri: string, codeChallenge: string, state: string): string {
    const params = new URLSearchParams({
      client_id: this.requireEnv('PONTO_CLIENT_ID'),
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'ai offline_access',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state,
    });
    return `${this.authBase}/oauth2/auth?${params.toString()}`;
  }

  async exchangeAuthorizationCode(
    code: string,
    codeVerifier: string,
    redirectUri: string,
  ): Promise<PontoTokens> {
    return this.postTokenRequest({
      grant_type: 'authorization_code',
      code,
      code_verifier: codeVerifier,
      redirect_uri: redirectUri,
    });
  }

  async refreshAccessToken(refreshToken: string): Promise<PontoTokens> {
    return this.postTokenRequest({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
  }

  /** Client-credentials token for application-level calls (integration delete). */
  async getClientAccessToken(): Promise<string> {
    const json = await this.postToken({ grant_type: 'client_credentials' });
    if (typeof json.access_token !== 'string') {
      throw new PontoApiError('POST', '/oauth2/token', 200, ['missing_access_token']);
    }
    return json.access_token;
  }

  /** POST /oauth2/revoke with a refresh token. Works only while the token is valid. */
  async revokeRefreshToken(refreshToken: string): Promise<void> {
    await this.request('POST', `${this.apiBase}/oauth2/revoke`, '/oauth2/revoke', {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${this.basicAuth()}`,
      },
      body: new URLSearchParams({ token: refreshToken }).toString(),
    });
  }

  /**
   * DELETE /organizations/{id}/integration with a client token. Works when the
   * refresh token is lost or expired. A 404 means the integration is already gone.
   */
  async deleteIntegration(organizationId: string): Promise<{ alreadyGone: boolean }> {
    const clientToken = await this.getClientAccessToken();
    try {
      await this.request(
        'DELETE',
        `${this.apiBase}/organizations/${encodeURIComponent(organizationId)}/integration`,
        '/organizations/{organizationId}/integration',
        {
          headers: {
            Accept: 'application/vnd.api+json',
            Authorization: `Bearer ${clientToken}`,
          },
        },
      );
      return { alreadyGone: false };
    } catch (err) {
      if (err instanceof PontoApiError && err.status === 404) {
        return { alreadyGone: true };
      }
      throw err;
    }
  }

  /** GET /userinfo: `sub` is the Ponto organisation id. */
  async getUserInfo(accessToken: string): Promise<{ organizationId: string }> {
    const res = await this.request('GET', `${this.apiBase}/userinfo`, '/userinfo', {
      headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
    });
    const json = (await res.json()) as { sub?: unknown };
    if (typeof json.sub !== 'string' || json.sub.length === 0) {
      throw new PontoApiError('GET', '/userinfo', res.status, ['missing_sub']);
    }
    return { organizationId: json.sub };
  }

  // -------------------------------------------------------------------------
  // Webhook keys
  // -------------------------------------------------------------------------

  /** GET https://api.ibanity.com/webhooks/keys with the application certificate. */
  async getWebhookKeys(): Promise<PontoWebhookJwk[]> {
    const res = await this.request('GET', `${API_ORIGIN}webhooks/keys`, '/webhooks/keys', {
      headers: { Accept: 'application/vnd.api+json' },
      timeoutMs: WEBHOOK_KEYS_TIMEOUT_MS,
    });
    const json = (await res.json()) as { keys?: unknown };
    if (!Array.isArray(json.keys)) {
      throw new PontoApiError('GET', '/webhooks/keys', res.status, ['missing_keys']);
    }
    return json.keys.filter(
      (k): k is PontoWebhookJwk =>
        !!k &&
        typeof k === 'object' &&
        typeof (k as PontoWebhookJwk).kid === 'string' &&
        typeof (k as PontoWebhookJwk).kty === 'string' &&
        typeof (k as PontoWebhookJwk).n === 'string' &&
        typeof (k as PontoWebhookJwk).e === 'string',
    );
  }

  // -------------------------------------------------------------------------
  // Accounts and transactions
  // -------------------------------------------------------------------------

  async listAccounts(accessToken: string): Promise<PontoApiAccount[]> {
    return this.fetchPages(
      `${this.apiBase}/accounts?page[limit]=${PAGE_LIMIT}`,
      '/accounts',
      accessToken,
      MAX_ACCOUNT_PAGES,
      (item) => this.mapAccount(item),
    );
  }

  /** Transactions updated during one synchronization (all pages). */
  async getUpdatedTransactions(
    accessToken: string,
    synchronizationId: string,
  ): Promise<PontoTransaction[]> {
    return this.fetchPages(
      `${this.apiBase}/synchronizations/${encodeURIComponent(synchronizationId)}/updated-transactions?page[limit]=${PAGE_LIMIT}`,
      '/synchronizations/{id}/updated-transactions',
      accessToken,
      MAX_UPDATED_PAGES,
      (item) => this.mapTransaction(item),
    );
  }

  /**
   * An account's transactions, newest first. Stops after the page whose oldest
   * transaction is older than `since`, or after `maxPages` pages.
   */
  async listTransactions(
    accessToken: string,
    accountId: string,
    options: { since: Date; maxPages: number },
  ): Promise<PontoTransaction[]> {
    const sinceMs = options.since.getTime();
    return this.fetchPages(
      `${this.apiBase}/accounts/${encodeURIComponent(accountId)}/transactions?page[limit]=${PAGE_LIMIT}`,
      '/accounts/{id}/transactions',
      accessToken,
      options.maxPages,
      (item) => this.mapTransaction(item),
      (page) => page.some((txn) => transactionTime(txn) < sinceMs),
    );
  }

  // -------------------------------------------------------------------------
  // Token lifecycle
  // -------------------------------------------------------------------------

  /**
   * A valid access token for a stored connection. Refreshes under a Redis lock
   * when the token expires within 60 s, and persists the rotated refresh token.
   * Throws PontoRefreshTokenInvalidError when Ponto rejects the refresh token.
   */
  async getValidAccessToken(connectionId: string): Promise<string> {
    const conn = await this.loadConnection(connectionId);
    if (isAccessTokenFresh(conn)) return decryptField(conn.accessToken!);

    const lockKey = `ponto:refresh:${connectionId}`;
    const lockValue = randomBytes(16).toString('hex');
    let locked: boolean;
    try {
      locked = await this.redis.setIfAbsent(lockKey, lockValue, REFRESH_LOCK_TTL_MS);
    } catch {
      // Fail open: the invalid_grant re-read below still protects a lost race.
      this.logger.warn(
        `Refresh lock unavailable for connection ${connectionId}; refreshing without it`,
      );
      return this.refreshUnderLock(connectionId);
    }

    if (!locked) return this.waitForOtherRefresh(connectionId);

    try {
      return await this.refreshUnderLock(connectionId);
    } finally {
      await this.redis.deleteIfEquals(lockKey, lockValue).catch(() => undefined);
    }
  }

  private async refreshUnderLock(connectionId: string): Promise<string> {
    // Another worker may have refreshed while this one waited for the lock.
    const conn = await this.loadConnection(connectionId);
    if (isAccessTokenFresh(conn)) return decryptField(conn.accessToken!);
    return this.refreshAndPersist(conn, true);
  }

  private async refreshAndPersist(conn: PontoConnection, allowRetry: boolean): Promise<string> {
    if (!conn.refreshToken) throw new PontoRefreshTokenInvalidError(conn.id);
    const usedRefreshToken = decryptField(conn.refreshToken);

    let tokens: PontoTokens;
    try {
      tokens = await this.refreshAccessToken(usedRefreshToken);
    } catch (err) {
      // Only invalid_grant means the refresh token is dead. invalid_client (a wrong
      // PONTO_CLIENT_SECRET) and every other error must not expire the connection.
      if (!(err instanceof PontoApiError) || !err.codes.includes('invalid_grant')) throw err;
      // A concurrent refresh may have rotated the token: re-read.
      const latest = await this.loadConnection(conn.id);
      const latestRefresh = latest.refreshToken ? decryptField(latest.refreshToken) : null;
      if (allowRetry && latestRefresh && latestRefresh !== usedRefreshToken) {
        if (isAccessTokenFresh(latest)) return decryptField(latest.accessToken!);
        return this.refreshAndPersist(latest, false);
      }
      throw new PontoRefreshTokenInvalidError(conn.id);
    }

    const now = Date.now();
    await this.prisma.pontoConnection.update({
      where: { id: conn.id },
      data: {
        accessToken: encryptField(tokens.accessToken),
        refreshToken: encryptField(tokens.refreshToken),
        tokenExpiresAt: new Date(now + tokens.expiresIn * 1000),
        lastRefreshAt: new Date(now),
        authExpiresAt: new Date(now + PONTO_REFRESH_TOKEN_LIFETIME_MS),
        expiryNotifiedAt: null,
      },
    });
    this.logger.log(`Refreshed Ponto token for connection ${conn.id}`);
    return tokens.accessToken;
  }

  private async waitForOtherRefresh(connectionId: string): Promise<string> {
    for (let step = 0; step < REFRESH_LOCK_WAIT_STEPS; step++) {
      await this.sleep(REFRESH_LOCK_WAIT_MS);
      const conn = await this.loadConnection(connectionId);
      if (isAccessTokenFresh(conn)) return decryptField(conn.accessToken!);
    }
    throw new Error(`Ponto token refresh for connection ${connectionId} is still in progress`);
  }

  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async loadConnection(connectionId: string): Promise<PontoConnection> {
    const conn = await this.prisma.pontoConnection.findUnique({ where: { id: connectionId } });
    if (!conn) throw new Error(`PontoConnection ${connectionId} not found`);
    return conn;
  }

  // -------------------------------------------------------------------------
  // Configuration
  // -------------------------------------------------------------------------

  /**
   * Assert that everything the OAuth handshake needs is present, so callers can fail
   * before taking any side effect rather than part-way through one.
   */
  assertOAuthConfigured(): void {
    this.requireEnv('PONTO_CLIENT_ID');
    this.requireEnv('PONTO_CLIENT_SECRET');
  }

  /** True when client credentials are set. Jobs use it to stay idle on unconfigured servers. */
  isConfigured(): boolean {
    return !!process.env.PONTO_CLIENT_ID && !!process.env.PONTO_CLIENT_SECRET;
  }

  private requireEnv(name: string): string {
    const value = process.env[name];
    if (!value) {
      throw new ServiceUnavailableException(
        `Ponto is not configured on this server: ${name} is not set.`,
      );
    }
    return value;
  }

  private basicAuth(): string {
    const clientId = this.requireEnv('PONTO_CLIENT_ID');
    const clientSecret = this.requireEnv('PONTO_CLIENT_SECRET');
    return Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  }

  // -------------------------------------------------------------------------
  // HTTP
  // -------------------------------------------------------------------------

  private async postTokenRequest(params: Record<string, string>): Promise<PontoTokens> {
    const json = await this.postToken(params);
    if (typeof json.access_token !== 'string' || typeof json.refresh_token !== 'string') {
      throw new PontoApiError('POST', '/oauth2/token', 200, ['missing_tokens']);
    }
    return {
      accessToken: json.access_token,
      refreshToken: json.refresh_token,
      expiresIn: Number(json.expires_in) || 1800,
    };
  }

  private async postToken(params: Record<string, string>): Promise<Record<string, unknown>> {
    const res = await this.request('POST', `${this.apiBase}/oauth2/token`, '/oauth2/token', {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${this.basicAuth()}`,
      },
      body: new URLSearchParams(params).toString(),
    });
    return (await res.json()) as Record<string, unknown>;
  }

  private async fetchPages<T>(
    firstUrl: string,
    pathTemplate: string,
    accessToken: string,
    maxPages: number,
    map: (item: JsonApiResource) => T,
    stopAfter?: (page: T[]) => boolean,
  ): Promise<T[]> {
    const all: T[] = [];
    let url: string | null = firstUrl;
    for (let page = 0; url && page < maxPages; page++) {
      const res = await this.request('GET', url, pathTemplate, {
        headers: { Accept: 'application/vnd.api+json', Authorization: `Bearer ${accessToken}` },
      });
      const json = (await res.json()) as JsonApiPage;
      const items = (Array.isArray(json.data) ? json.data : []).map(map);
      all.push(...items);
      if (stopAfter?.(items)) break;

      const next = json.links?.next;
      if (!next) break;
      if (typeof next !== 'string' || !next.startsWith(API_ORIGIN)) {
        throw new Error(`Ponto pagination link for ${pathTemplate} points outside ${API_ORIGIN}`);
      }
      url = next;
    }
    return all;
  }

  private mapAccount(item: JsonApiResource): PontoApiAccount {
    const a = item.attributes ?? {};
    return {
      id: item.id,
      iban: a.referenceType === 'IBAN' && typeof a.reference === 'string' ? a.reference : null,
      currency: str(a.currency),
      description: str(a.description),
    };
  }

  private mapTransaction(item: JsonApiResource): PontoTransaction {
    const a = item.attributes ?? {};
    return {
      id: item.id,
      amount: Number(a.amount),
      currency: str(a.currency),
      remittanceInformation: str(a.remittanceInformation),
      remittanceInformationType: str(a.remittanceInformationType),
      counterpartName: str(a.counterpartName),
      counterpartReference: str(a.counterpartReference),
      valueDate: str(a.valueDate),
      executionDate: str(a.executionDate),
      description: str(a.description),
    };
  }

  /**
   * Low-level request with the mTLS agent. On a non-2xx status it throws a
   * PontoApiError that holds the status and Ponto error codes, never the body.
   */
  private async request(
    method: string,
    url: string,
    pathTemplate: string,
    options: { headers: Record<string, string>; body?: string; timeoutMs?: number },
  ): Promise<Response> {
    if (!this.dispatcher) {
      throw new ServiceUnavailableException(
        `Ponto requires mTLS but it is not available: ${this.mtlsUnavailableReason}`,
      );
    }

    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: options.headers,
        body: options.body,
        dispatcher: this.dispatcher,
        signal: AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS),
      } as RequestInit);
    } catch (err) {
      // Timeout or network failure. Keep only the kind, never the message.
      const name = (err as Error)?.name;
      const code = name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network_error';
      const error = new PontoApiError(method, pathTemplate, 0, [code]);
      this.logger.warn(error.message);
      throw error;
    }

    if (!res.ok) {
      const codes = await readErrorCodes(res);
      const error = new PontoApiError(method, pathTemplate, res.status, codes);
      this.logger.warn(error.message);
      throw error;
    }
    return res;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function isAccessTokenFresh(conn: PontoConnection): boolean {
  return (
    !!conn.accessToken &&
    !!conn.tokenExpiresAt &&
    conn.tokenExpiresAt.getTime() - ACCESS_TOKEN_BUFFER_MS > Date.now()
  );
}

/** Epoch ms of a transaction's execution date (or value date). NaN when absent. */
export function transactionTime(txn: PontoTransaction): number {
  return new Date(txn.executionDate || txn.valueDate || NaN).getTime();
}

/** Ponto error codes from `{errors:[{code}]}` or an OAuth `{error}`. Nothing else. */
async function readErrorCodes(res: Response): Promise<string[]> {
  try {
    const json = (await res.json()) as { errors?: Array<{ code?: unknown }>; error?: unknown };
    const codes: unknown[] = [];
    if (Array.isArray(json?.errors)) codes.push(...json.errors.map((e) => e?.code));
    if (json?.error !== undefined) codes.push(json.error);
    return codes.filter((c): c is string => typeof c === 'string' && SAFE_CODE.test(c)).slice(0, 5);
  } catch {
    return [];
  }
}
