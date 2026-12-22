import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { DEFAULT_CLOUDFLARE_API_BASE, readCloudflareSaasConfig } from './cloudflare-saas.config';
import {
  CloudflareApiErrorDetail,
  CloudflareSaasClientError,
  CloudflareSaasConfigError,
  CloudflareSaasConflictError,
  CloudflareSaasDisabledError,
  CloudflareSaasNetworkError,
  CloudflareSaasNotFoundError,
  CloudflareSaasRateLimitError,
  CloudflareSaasResponseError,
  CloudflareSaasServerError,
  CloudflareSaasValidationError,
} from './cloudflare-saas.errors';
import type {
  CreateCustomHostnameOptions,
  CustomHostname,
  DeleteCustomHostnameResult,
  CustomHostnameList,
  CustomHostnameSsl,
  ListCustomHostnamesFilter,
  ValidationRecord,
} from './cloudflare-saas.types';

export const CLOUDFLARE_SAAS_CLIENT_OPTIONS = Symbol('CLOUDFLARE_SAAS_CLIENT_OPTIONS');

export interface CloudflareSaasClientOptions {
  /** Read per call, so a flag change takes effect without a restart. */
  env?: NodeJS.ProcessEnv;
  /** Resolved per call; defaults to globalThis.fetch. */
  fetch?: typeof fetch;
  /** Tests only. Not read from the environment, so config cannot send the token elsewhere. */
  apiBase?: string;
  /** Per attempt. Default 10000. */
  timeoutMs?: number;
  /** Extra attempts for idempotent calls. Default 2; clamped to an integer 0..5. */
  maxRetries?: number;
  /** Default 500. */
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  logger?: Pick<Logger, 'warn' | 'debug'>;
}

const MAX_BACKOFF_MS = 30_000;
const MAX_RETRY_AFTER_MS = 60_000;
const MAX_PER_PAGE = 50;
const MAX_RETRIES = 5;
// Cloudflare custom hostname ids are UUIDs. Letters, digits and '-' only, so an id can never
// be '.', '..', contain '/' or a percent escape, and change the request path.
const CUSTOM_HOSTNAME_ID = /^[A-Za-z0-9-]{1,64}$/;
const HTTP_DATE = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;
const REDACTED = '[REDACTED]';
const HOSTNAME_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

type ReadyConfig = {
  zoneId: string;
  apiToken: string;
  apiBase: string;
  customOriginServer: string;
};
type HttpMethod = 'GET' | 'POST' | 'DELETE';
type JsonRecord = Record<string, unknown>;

interface RequestSpec {
  method: HttpMethod;
  path: string;
  query?: URLSearchParams;
  body?: unknown;
  idempotent: boolean;
  /** DELETE answers with a bare `{ id }`, not the usual `{ success, result }` envelope. */
  bareBodyOk?: boolean;
}

/**
 * Client for the Cloudflare for SaaS custom hostnames API (design doc section 3.4).
 * With CLOUDFLARE_SAAS_ENABLED not `true`, every method throws
 * CloudflareSaasDisabledError and makes no network call.
 * Enabled without a valid zone id, token or CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER,
 * every method throws CloudflareSaasConfigError and makes no network call.
 */
@Injectable()
export class CloudflareSaasClient {
  private readonly logger: Pick<Logger, 'warn' | 'debug'>;

  constructor(
    @Optional()
    @Inject(CLOUDFLARE_SAAS_CLIENT_OPTIONS)
    private readonly options: CloudflareSaasClientOptions = {},
  ) {
    this.options = options ?? {};
    this.logger = this.options.logger ?? new Logger(CloudflareSaasClient.name);
  }

  async createCustomHostname(
    hostname: string,
    opts: CreateCustomHostnameOptions = {},
  ): Promise<CustomHostname> {
    const cfg = this.config();
    const host = validateHostname(hostname);
    const minTls = opts.minTlsVersion ?? '1.2';
    if (!['1.0', '1.1', '1.2', '1.3'].includes(minTls)) {
      throw new CloudflareSaasValidationError('minTlsVersion must be 1.0, 1.1, 1.2 or 1.3');
    }
    if (host === cfg.customOriginServer) {
      throw new CloudflareSaasValidationError('hostname must not be the custom origin server');
    }
    const body: JsonRecord = {
      hostname: host,
      // Per environment (acc.opencoop.be on acc). Without it Cloudflare routes the host to the
      // zone's fallback origin, which is prod. config() refuses to run without a valid origin.
      custom_origin_server: cfg.customOriginServer,
      ssl: {
        method: 'http',
        type: 'dv',
        settings: { min_tls_version: minTls, http2: 'on', tls_1_3: 'on' },
        bundle_method: 'ubiquitous',
        wildcard: false,
      },
    };
    if (opts.customMetadata) body.custom_metadata = opts.customMetadata;

    const env = await this.request(cfg, {
      method: 'POST',
      path: this.collectionPath(cfg),
      body,
      idempotent: false,
    });
    return this.requireHostname(env.result, 'POST');
  }

  async getCustomHostname(id: string): Promise<CustomHostname> {
    const cfg = this.config();
    const safeId = validateId(id);
    const env = await this.request(cfg, {
      method: 'GET',
      path: `${this.collectionPath(cfg)}/${encodeURIComponent(safeId)}`,
      idempotent: true,
    });
    return this.requireHostname(env.result, 'GET');
  }

  async listCustomHostnames(filter: ListCustomHostnamesFilter = {}): Promise<CustomHostnameList> {
    const cfg = this.config();
    const query = new URLSearchParams();
    if (filter.id !== undefined) {
      if (
        filter.hostname !== undefined ||
        filter.page !== undefined ||
        filter.perPage !== undefined
      ) {
        throw new CloudflareSaasValidationError(
          'id cannot be combined with hostname, page or perPage (Cloudflare error 1438)',
        );
      }
      query.set('id', validateId(filter.id));
    }
    if (filter.hostname !== undefined) {
      const host = typeof filter.hostname === 'string' ? filter.hostname.trim().toLowerCase() : '';
      if (!host)
        throw new CloudflareSaasValidationError('hostname filter must be a non-empty string');
      query.set('hostname', host);
    }
    const page = optionalPositiveInt(filter.page, 'page');
    const perPage = optionalPositiveInt(filter.perPage, 'perPage');
    if (page !== undefined) query.set('page', String(page));
    if (perPage !== undefined) query.set('per_page', String(Math.min(perPage, MAX_PER_PAGE)));

    const env = await this.request(cfg, {
      method: 'GET',
      path: this.collectionPath(cfg),
      query,
      idempotent: true,
    });
    const items = (Array.isArray(env.result) ? env.result : [])
      .map(mapCustomHostname)
      .filter((h): h is CustomHostname => h !== null);
    const info = isRecord(env.result_info) ? env.result_info : {};
    const resolvedPerPage =
      num(info.per_page) ??
      (perPage !== undefined ? Math.min(perPage, MAX_PER_PAGE) : items.length);
    const totalCount = num(info.total_count) ?? items.length;
    return {
      items,
      page: num(info.page) ?? page ?? 1,
      perPage: resolvedPerPage,
      totalCount,
      totalPages:
        num(info.total_pages) ??
        (resolvedPerPage > 0 ? Math.max(1, Math.ceil(totalCount / resolvedPerPage)) : 1),
    };
  }

  /**
   * A 404 means the hostname is already gone and counts as success (`alreadyGone: true`), on the
   * first attempt and on a retry alike. Delete is idempotent, so callers need not tell them apart.
   */
  async deleteCustomHostname(id: string): Promise<DeleteCustomHostnameResult> {
    const cfg = this.config();
    const safeId = validateId(id);
    let body: JsonRecord;
    try {
      body = await this.request(cfg, {
        method: 'DELETE',
        path: `${this.collectionPath(cfg)}/${encodeURIComponent(safeId)}`,
        idempotent: true,
        bareBodyOk: true,
      });
    } catch (err) {
      if (err instanceof CloudflareSaasNotFoundError) return { id: safeId, alreadyGone: true };
      throw err;
    }
    const result = isRecord(body.result) ? body.result : body;
    return { id: str(result.id) ?? safeId, alreadyGone: false };
  }

  /** Flag first, then config. Throws before any input validation or fetch. */
  private config(): ReadyConfig {
    const cfg = readCloudflareSaasConfig(this.options.env ?? process.env);
    if (!cfg.enabled) throw new CloudflareSaasDisabledError();
    if (!cfg.ok) throw new CloudflareSaasConfigError(cfg.missing);
    const apiBase =
      (this.options.apiBase ?? DEFAULT_CLOUDFLARE_API_BASE).replace(/\/+$/, '') ||
      DEFAULT_CLOUDFLARE_API_BASE;
    return {
      zoneId: cfg.zoneId,
      apiToken: cfg.apiToken,
      apiBase,
      customOriginServer: cfg.customOriginServer,
    };
  }

  private collectionPath(cfg: ReadyConfig): string {
    return `/zones/${cfg.zoneId}/custom_hostnames`;
  }

  private requireHostname(result: unknown, method: HttpMethod): CustomHostname {
    const mapped = mapCustomHostname(result);
    if (!mapped) {
      throw new CloudflareSaasResponseError(
        `Cloudflare ${method} custom hostname response has no id or hostname`,
        200,
      );
    }
    return mapped;
  }

  private async request(cfg: ReadyConfig, spec: RequestSpec): Promise<JsonRecord> {
    const maxRetries = spec.idempotent ? clampRetries(this.options.maxRetries) : 0;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.attempt(cfg, spec, attempt);
      } catch (err) {
        const retryable =
          err instanceof CloudflareSaasRateLimitError ||
          err instanceof CloudflareSaasServerError ||
          err instanceof CloudflareSaasNetworkError;
        if (!retryable || attempt >= maxRetries) throw err;
        const delay = this.backoffMs(attempt, err);
        this.logger.warn(
          redact(
            `Cloudflare ${spec.method} ${spec.path} failed (${err.code}, attempt ${attempt + 1}); retrying in ${delay}ms`,
            cfg.apiToken,
          ),
        );
        await (this.options.sleep ?? defaultSleep)(delay);
      }
    }
  }

  private async attempt(cfg: ReadyConfig, spec: RequestSpec, attempt: number): Promise<JsonRecord> {
    const fetchImpl = this.options.fetch ?? globalThis.fetch;
    const qs = spec.query?.toString();
    const url = `${cfg.apiBase}${spec.path}${qs ? `?${qs}` : ''}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${cfg.apiToken}`,
      Accept: 'application/json',
    };
    if (spec.body !== undefined) headers['Content-Type'] = 'application/json';

    const timeoutMs = this.options.timeoutMs ?? 10_000;
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    let status: number;
    let retryAfter: string | null;
    let text: string;
    try {
      const res = await fetchImpl(url, {
        method: spec.method,
        headers,
        body: spec.body === undefined ? undefined : JSON.stringify(spec.body),
        signal: controller.signal,
        redirect: 'error',
      });
      status = res.status;
      retryAfter = res.headers?.get?.('retry-after') ?? null;
      text = await res.text();
    } catch (err) {
      // Copy only name and message, redacted. Never keep the raw error as `cause`.
      const detail = timedOut ? `timed out after ${timeoutMs}ms` : `failed: ${errorSummary(err)}`;
      throw new CloudflareSaasNetworkError(
        redact(`Cloudflare ${spec.method} ${spec.path} ${detail}`, cfg.apiToken),
        timedOut,
      );
    } finally {
      clearTimeout(timer);
    }

    this.logger.debug(
      redact(
        `Cloudflare ${spec.method} ${spec.path} -> ${status} (attempt ${attempt + 1})`,
        cfg.apiToken,
      ),
    );
    return parseEnvelope(cfg, spec, status, retryAfter, text);
  }

  private backoffMs(attempt: number, err: Error): number {
    if (
      (err instanceof CloudflareSaasRateLimitError || err instanceof CloudflareSaasServerError) &&
      err.retryAfterSeconds !== null
    ) {
      return Math.min(err.retryAfterSeconds * 1000, MAX_RETRY_AFTER_MS);
    }
    const base = Math.max(0, this.options.baseDelayMs ?? 500);
    const jitter = 0.5 + Math.random() * 0.5;
    return Math.min(Math.round(base * 2 ** attempt * jitter), MAX_BACKOFF_MS);
  }
}

function parseEnvelope(
  cfg: ReadyConfig,
  spec: RequestSpec,
  status: number,
  retryAfter: string | null,
  text: string,
): JsonRecord {
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  const envelope = isRecord(parsed) ? parsed : null;
  const errors = mapApiErrors(envelope?.errors, cfg.apiToken);
  const suffix = errors.length
    ? `: ${errors.map((e) => `[${e.code}] ${e.message}`).join('; ')}`
    : '';
  const msg = (what: string) =>
    redact(`Cloudflare ${spec.method} ${spec.path} ${what}${suffix}`, cfg.apiToken);

  if (status === 429) {
    return fail(
      new CloudflareSaasRateLimitError(
        msg('rate limited (HTTP 429)'),
        parseRetryAfter(retryAfter),
        errors,
      ),
    );
  }
  if (status === 404)
    return fail(new CloudflareSaasNotFoundError(msg('not found (HTTP 404)'), errors));
  if (status === 409)
    return fail(new CloudflareSaasConflictError(msg('conflict (HTTP 409)'), errors));
  if (status >= 400 && status < 500) {
    return fail(new CloudflareSaasClientError(msg(`failed with HTTP ${status}`), status, errors));
  }
  if (status >= 500) {
    return fail(
      new CloudflareSaasServerError(
        msg(`failed with HTTP ${status}`),
        status,
        errors,
        parseRetryAfter(retryAfter),
      ),
    );
  }
  if (status < 200 || status >= 300) {
    return fail(
      new CloudflareSaasResponseError(msg(`returned unexpected HTTP ${status}`), status, errors),
    );
  }
  if (!envelope) {
    return fail(
      new CloudflareSaasResponseError(msg('returned a body that is not a JSON object'), status),
    );
  }
  if (spec.bareBodyOk && envelope.success === undefined) return envelope;
  if (envelope.success !== true) {
    return fail(new CloudflareSaasResponseError(msg('returned success: false'), status, errors));
  }
  return envelope;
}

function fail(err: Error): never {
  throw err;
}

/** Replaces the token and any `Bearer <value>` with [REDACTED]. */
function redact(text: string, token: string): string {
  // Token first: the Bearer pattern stops at whitespace and could leave part of a token behind.
  const out = token ? text.split(token).join(REDACTED) : text;
  return out.replace(/Bearer\s+\S+/gi, REDACTED);
}

function errorSummary(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return 'unknown error';
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Integer seconds, or an IMF-fixdate HTTP-date (`Wed, 02 Dec 2026 10:00:30 GMT`).
 * Anything else (`1.5`, `soon`, other date formats) returns null. The caller caps the wait.
 */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d{1,9}$/.test(trimmed)) return Number(trimmed);
  if (!HTTP_DATE.test(trimmed)) return null;
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.ceil((date - now) / 1000));
}

function clampRetries(value: number | undefined): number {
  if (value === undefined) return 2;
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_RETRIES, Math.max(0, Math.trunc(value)));
}

/** Lowercases and trims, then requires a subdomain DNS name (3+ labels, no wildcard). */
function validateHostname(input: unknown): string {
  if (typeof input !== 'string')
    throw new CloudflareSaasValidationError('hostname must be a string');
  const host = input.trim().toLowerCase();
  if (!host) throw new CloudflareSaasValidationError('hostname is empty');
  if (host.length > 253)
    throw new CloudflareSaasValidationError('hostname is longer than 253 characters');
  if (host.includes('*'))
    throw new CloudflareSaasValidationError('wildcard hostnames are not supported');
  const labels = host.split('.');
  if (!labels.every((l) => HOSTNAME_LABEL.test(l))) {
    throw new CloudflareSaasValidationError('hostname is not a valid DNS name');
  }
  if (labels.length < 3) {
    throw new CloudflareSaasValidationError(
      'hostname must be a subdomain (apex domains are not supported)',
    );
  }
  if (/^\d+$/.test(labels[labels.length - 1])) {
    throw new CloudflareSaasValidationError('hostname must not be an IP address');
  }
  return host;
}

function validateId(input: unknown): string {
  if (typeof input !== 'string' || !CUSTOM_HOSTNAME_ID.test(input)) {
    throw new CloudflareSaasValidationError(
      'custom hostname id must be 1-64 letters, digits or hyphens',
    );
  }
  return input;
}

function optionalPositiveInt(value: unknown, name: string): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new CloudflareSaasValidationError(`${name} must be a positive integer`);
  }
  return value;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Strings as-is; objects with a string `message` (Cloudflare's validation_errors shape). */
function messages(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === 'string') out.push(item);
    else if (isRecord(item) && typeof item.message === 'string') out.push(item.message);
  }
  return out;
}

function mapApiErrors(value: unknown, token: string): CloudflareApiErrorDetail[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).map((e) => ({
    code: num(e.code) ?? 0,
    message: redact(str(e.message) ?? '', token),
  }));
}

const VALIDATION_RECORD_FIELDS: Array<[string, keyof ValidationRecord]> = [
  ['status', 'status'],
  ['txt_name', 'txtName'],
  ['txt_value', 'txtValue'],
  ['http_url', 'httpUrl'],
  ['http_body', 'httpBody'],
  ['cname', 'cname'],
  ['cname_target', 'cnameTarget'],
];

function mapValidationRecord(value: unknown): ValidationRecord | null {
  if (!isRecord(value)) return null;
  const record: ValidationRecord = {};
  for (const [from, to] of VALIDATION_RECORD_FIELDS) {
    const v = str(value[from]);
    if (v !== null) record[to] = v;
  }
  return record;
}

function mapSsl(value: unknown): CustomHostnameSsl | null {
  if (!isRecord(value)) return null;
  return {
    id: str(value.id),
    status: str(value.status),
    method: str(value.method),
    type: str(value.type),
    validationRecords: (Array.isArray(value.validation_records) ? value.validation_records : [])
      .map(mapValidationRecord)
      .filter((r): r is ValidationRecord => r !== null),
    validationErrors: messages(value.validation_errors),
  };
}

function mapCustomHostname(value: unknown): CustomHostname | null {
  if (!isRecord(value)) return null;
  const id = str(value.id);
  const hostname = str(value.hostname);
  if (!id || !hostname) return null;
  const ov = isRecord(value.ownership_verification) ? value.ownership_verification : null;
  const ovType = str(ov?.type);
  const ovName = str(ov?.name);
  const ovValue = str(ov?.value);
  const ovh = isRecord(value.ownership_verification_http)
    ? value.ownership_verification_http
    : null;
  const ovhUrl = str(ovh?.http_url);
  const ovhBody = str(ovh?.http_body);
  return {
    id,
    hostname,
    status: str(value.status) ?? 'unknown',
    ssl: mapSsl(value.ssl),
    verificationErrors: messages(value.verification_errors),
    ownershipVerification:
      ovType !== null && ovName !== null && ovValue !== null
        ? { type: ovType, name: ovName, value: ovValue }
        : null,
    ownershipVerificationHttp:
      ovhUrl !== null && ovhBody !== null ? { httpUrl: ovhUrl, httpBody: ovhBody } : null,
    customOriginServer: str(value.custom_origin_server),
    createdAt: str(value.created_at),
  };
}
