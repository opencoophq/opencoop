/**
 * Host-to-coop resolution for the web middleware (CD-5, #323).
 *
 * Pure helpers: no Next.js imports, so the middleware stays edge-safe and the
 * logic is unit-testable.
 *
 * Environment (web container, read per request):
 * - CUSTOM_DOMAINS_ENABLED: exactly `true` turns host resolution on. Any other
 *   value (or unset) keeps the middleware identical to plain next-intl routing.
 * - HOST_RESOLVER_SECRET: shared secret sent to `GET /hosts/resolve` on the API
 *   as `x-opencoop-resolver-secret`. Must match the API's value. Missing ⇒ every
 *   tenant host gets a 503 (fail closed).
 * - API_URL: internal API base URL (http or https). Missing ⇒ 503 as above.
 * - FRONTEND_URL: optional. Its host counts as a platform host, so a deployment
 *   on another domain keeps serving the platform site.
 */
import { COOP_SLUG_PATTERN } from '@opencoop/shared';

type Env = Record<string, string | undefined>;

export function customDomainsEnabled(env: Env = process.env): boolean {
  return env.CUSTOM_DOMAINS_ENABLED === 'true';
}

export function platformExtraHosts(env: Env = process.env): string[] {
  const raw = env.FRONTEND_URL;
  if (!raw) return [];
  try {
    const { hostname } = new URL(raw);
    return hostname ? [hostname] : [];
  } catch {
    return [];
  }
}

/**
 * First path segments (after the locale) that stay on the global app routes on
 * a tenant host. Each one is a directory under `app/[locale]` or
 * `app/[locale]/(auth)`, and each is a reserved coop slug.
 */
export const TENANT_PASSTHROUGH_SEGMENTS: readonly string[] = Object.freeze([
  'dashboard',
  'forgot-password',
  'reset-password',
  'verify-email',
  'invite',
  'meetings',
  'emancipate',
  'privacy',
  'terms',
  'dpa',
  // The OAuth relay (CD-7) sends the browser back here with a one-time code.
  'oauth-callback',
]);

/**
 * Maps a locale-prefixed pathname on a tenant host to the internal coop route.
 * The caller guarantees `pathname` starts with `/<locale>` for one of `locales`.
 * Returns null when the path must stay as it is.
 */
export function tenantRewritePath(
  pathname: string,
  coopSlug: string,
  locales: readonly string[],
): string | null {
  const match = /^\/([^/]+)(?:\/(.*))?$/.exec(pathname);
  if (!match || !locales.includes(match[1])) return null;
  const locale = match[1];
  const rest = match[2] ?? '';
  if (rest === '') return `/${locale}/${coopSlug}`;
  const first = rest.split('/')[0];
  if (first === coopSlug || TENANT_PASSTHROUGH_SEGMENTS.includes(first)) return null;
  return `/${locale}/${coopSlug}/${rest}`;
}

/**
 * True when an internal (already rewritten) pathname stays inside the resolved
 * coop or a passthrough route. The middleware checks the final rewrite target
 * with this, because next-intl decodes the path once more (`%252e` becomes
 * `%2e`, which a URL parser then treats as a `..` segment).
 */
export function isAllowedTenantTarget(
  pathname: string,
  coopSlug: string,
  locales: readonly string[],
): boolean {
  const match = /^\/([^/]+)\/([^/]+)(?:\/.*)?$/.exec(pathname);
  if (!match || !locales.includes(match[1])) return false;
  return match[2] === coopSlug || TENANT_PASSTHROUGH_SEGMENTS.includes(match[2]);
}

/**
 * Paths the middleware matcher skipped before CD-5: `/api...`, `/_next...`,
 * `/_vercel...` and any path with a dot. The matcher now lets them in so a
 * tenant host can refuse them; with the flag off and on platform hosts the
 * middleware passes them straight on, as before.
 */
export function isLegacySkippedPath(pathname: string): boolean {
  return /^\/(?:api|_next|_vercel|.*\.)/.test(pathname);
}

/** Folders under `apps/web/public` whose files a tenant host serves. */
export const TENANT_STATIC_DIRS: readonly string[] = ['home', 'legal', 'marketing'];

/**
 * A plain static file on a tenant host: a root file (`/logo.png`,
 * `/robots.txt`, `/icon.svg`) or a file in TENANT_STATIC_DIRS
 * (`/marketing/x.webp`). Only letters, digits, `.`, `_` and `-`, no empty,
 * `.` or `..` segment, and a dot in the file name. Such a path can reach at
 * most `app/[locale]/page.tsx` (a one-segment path) or a public file, never
 * `app/[locale]/[coopSlug]/...`, so it cannot show another coop. Every other
 * path goes through next-intl and the rewrite check in the middleware.
 */
export function isTenantStaticPath(pathname: string, locales: readonly string[]): boolean {
  if (!/^(?:\/[A-Za-z0-9._-]+)+$/.test(pathname)) return false;
  const segments = pathname.split('/').slice(1);
  if (segments.some((segment) => /^\.+$/.test(segment))) return false;
  const file = segments[segments.length - 1];
  if (!file.includes('.')) return false;
  if (segments.length === 1) return !locales.includes(file);
  return segments.length === 2 && TENANT_STATIC_DIRS.includes(segments[0]);
}

export type TenantResolution =
  | { status: 'found'; coopSlug: string; kind: 'custom' | 'alias' }
  | { status: 'not-found' }
  | { status: 'error' };

export interface ResolveTenantHostOptions {
  apiUrl: string | undefined;
  secret: string | undefined;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export const RESOLVER_SECRET_HEADER = 'x-opencoop-resolver-secret';

/**
 * Asks the API which coop owns `host`. Fails closed: any doubt is `error`.
 * Never logs or returns the secret.
 */
export async function resolveTenantHost(
  host: string,
  { apiUrl, secret, fetchImpl = fetch, timeoutMs = 1500 }: ResolveTenantHostOptions,
): Promise<TenantResolution> {
  if (!apiUrl || !/^https?:\/\//i.test(apiUrl) || !secret) return { status: 'error' };

  const base = apiUrl.replace(/\/+$/, '');
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<TenantResolution>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ status: 'error' });
    }, timeoutMs);
  });

  const lookup = (async (): Promise<TenantResolution> => {
    const res = await fetchImpl(`${base}/hosts/resolve?host=${encodeURIComponent(host)}`, {
      method: 'GET',
      headers: { [RESOLVER_SECRET_HEADER]: secret, accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    });
    if (res.status === 404) return { status: 'not-found' };
    if (res.status !== 200) return { status: 'error' };
    const body: unknown = await res.json();
    if (!body || typeof body !== 'object') return { status: 'error' };
    const { coopSlug, kind } = body as { coopSlug?: unknown; kind?: unknown };
    if (typeof coopSlug !== 'string' || !COOP_SLUG_PATTERN.test(coopSlug)) {
      return { status: 'error' };
    }
    if (kind !== 'custom' && kind !== 'alias') return { status: 'error' };
    return { status: 'found', coopSlug, kind };
  })().catch((): TenantResolution => ({ status: 'error' }));

  try {
    return await Promise.race([lookup, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export interface TenantErrorPage {
  body: string;
  init: { status: number; headers: Record<string, string> };
}

const BASE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex',
};

function page(title: string, nl: string, en: string): string {
  return (
    '<!doctype html><html lang="nl"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex">' +
    `<title>${title}</title>` +
    '<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;color:#222}</style>' +
    `</head><body><h1>${title}</h1><p>${nl}</p><p lang="en">${en}</p></body></html>`
  );
}

/** Static 404 for an unknown or invalid host. Names no coop. */
export function tenantNotFoundPage(): TenantErrorPage {
  return {
    body: page(
      'Niet gevonden / Not found',
      'Op dit adres staat geen website.',
      'There is no website at this address.',
    ),
    init: { status: 404, headers: { ...BASE_HEADERS } },
  };
}

/** Static 503 when the resolver cannot answer. Names no coop. */
export function tenantUnavailablePage(): TenantErrorPage {
  return {
    body: page(
      'Tijdelijk niet beschikbaar / Temporarily unavailable',
      'Deze website is tijdelijk niet bereikbaar. Probeer het straks opnieuw.',
      'This website is temporarily unavailable. Please try again shortly.',
    ),
    init: { status: 503, headers: { ...BASE_HEADERS, 'retry-after': '30' } },
  };
}
