import { Injectable, Logger } from '@nestjs/common';
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import { isPlatformHost, normalizeRequestHost } from '@opencoop/shared';
import { AppUrlService } from '../../common/urls/app-url.service';
import { customDomainsEnabledFromEnv } from '../../common/urls/custom-domains-flag';
import { HostResolverService } from './host-resolver.service';

/**
 * WebAuthn relying party for one request.
 *
 * - `platform`: the RP from `FRONTEND_URL`, exactly as before custom domains.
 * - `tenant`: an ACTIVE custom domain or an enabled alias that the resolver maps to
 *   `coopSlug`. RP ID is that host; the origin is `https://<host>`.
 */
export type RelyingParty =
  | { scope: 'platform'; rpId: string; origin: string }
  | {
      scope: 'tenant';
      rpId: string;
      origin: string;
      coopSlug: string;
      kind: 'custom' | 'alias';
    };

/**
 * The `Host` header of a request, the only input for `relyingParty`. `X-Forwarded-Host`
 * and `Origin` are ignored on purpose: Cloudflare and Caddy pass the original Host to
 * the API unchanged (the CD-5 resolver relies on the same fact).
 */
export function requestHostHeader(req: { headers: { host?: string } }): string | undefined {
  const host = req.headers.host;
  return typeof host === 'string' ? host : undefined;
}

/**
 * Express middleware: adds `Vary: Origin` to every response, allowed or not. The cors
 * package adds it only when it allows an origin; a denied response cached without it
 * could otherwise be reused for an allowed origin (and the reverse). Flag on only.
 */
export function varyOnOrigin(
  _req: unknown,
  res: { vary(field: string): unknown },
  next: () => void,
): void {
  res.vary('Origin');
  next();
}

/** Response headers the browser may read. See the comment in `corsOptions`. */
export const CORS_EXPOSED_HEADERS = [
  'X-Session-Token',
  'Content-Disposition',
  'X-Register-Extract-Hash',
  'X-Register-Extract-Id',
];

/**
 * Trust decisions that depend on the request host (CD-6, #326): the WebAuthn relying
 * party and the CORS origin allowlist.
 *
 * With `CUSTOM_DOMAINS_ENABLED` off, both return what the API used before custom domains:
 * the platform RP for every host, and the static CORS origin from `AppUrlService`.
 *
 * With the flag on, a host is a tenant host only when `HostResolverService` maps it to a
 * coop (ACTIVE custom domain or enabled alias; cached in Redis, fails closed). A host the
 * resolver does not map gets the platform RP and no CORS headers. It never falls back to
 * an arbitrary or reflected value.
 */
@Injectable()
export class RequestHostService {
  private readonly logger = new Logger(RequestHostService.name);

  constructor(
    private readonly urls: AppUrlService,
    private readonly resolver: HostResolverService,
  ) {}

  /**
   * The relying party for a request that arrived with `Host: rawHost`.
   *
   * Pass the `Host` header only, never `X-Forwarded-Host` or `Origin`. The resolver is
   * the validation: a spoofed Host can only select an RP ID that a coop really owns, and
   * the browser signs only for the RP ID of the page it shows.
   */
  async relyingParty(rawHost: unknown): Promise<RelyingParty> {
    const platform: RelyingParty = { scope: 'platform', ...this.urls.relyingParty() };
    if (!customDomainsEnabledFromEnv()) return platform;

    const host = normalizeRequestHost(typeof rawHost === 'string' ? rawHost : null);
    if (!host || isPlatformHost(host)) return platform;

    const resolution = await this.resolver.resolve(host);
    if (!resolution) return platform;
    return {
      scope: 'tenant',
      rpId: host,
      origin: `https://${host}`,
      coopSlug: resolution.coopSlug,
      kind: resolution.kind,
    };
  }

  /**
   * True when a browser on `origin` may read API responses (flag on).
   *
   * Allowed: an exact platform web origin (`AppUrlService.platformOrigins()`), or
   * `https://<host>` with no port, path or user info, where the resolver maps `<host>`
   * to a coop. Anything else, a resolver error included, is false.
   */
  async isAllowedOrigin(origin: unknown): Promise<boolean> {
    if (typeof origin !== 'string' || origin.length === 0) return false;
    if (this.urls.platformOrigins().includes(origin)) return true;
    if (!customDomainsEnabledFromEnv()) return false;

    let url: URL;
    try {
      url = new URL(origin);
    } catch {
      return false;
    }
    // `url.origin === origin` rejects a path, query, user info, an explicit :443 and
    // any spelling the browser would not send. A tenant host serves on 443 only, so any
    // other port is a different origin (and possibly a different service): refuse it.
    if (url.protocol !== 'https:' || url.origin !== origin || url.port !== '') return false;
    const host = normalizeRequestHost(url.hostname);
    if (!host || host !== url.hostname || isPlatformHost(host)) return false;

    try {
      return (await this.resolver.resolve(host)) !== null;
    } catch (err) {
      this.logger.warn(`CORS origin check failed closed: ${(err as Error).message}`);
      return false;
    }
  }

  /**
   * Options for `app.enableCors`.
   *
   * Flag off: exactly the options the API used before. A single origin is passed as a
   * string, not a one-item array: the cors package then always echoes that origin.
   *
   * Flag on: a per-request check. An allowed origin is echoed (with `Vary: Origin`) and
   * gets `Access-Control-Allow-Credentials`; any other origin gets no CORS headers at
   * all, preflight included.
   *
   * The browser hides response headers unless they are listed. X-Session-Token carries a
   * replacement refresh token for clients that opted into rotation; the register extract
   * headers carry the PDF's file name, log id and fingerprint.
   */
  corsOptions(): CorsOptions {
    const base = { credentials: true, exposedHeaders: [...CORS_EXPOSED_HEADERS] };
    if (!customDomainsEnabledFromEnv()) {
      const origins = this.urls.allowedOrigins();
      return { ...base, origin: origins.length === 1 ? origins[0] : origins };
    }
    return {
      ...base,
      origin: (requestOrigin, callback) => {
        this.isAllowedOrigin(requestOrigin).then(
          (allowed) => callback(null, allowed ? requestOrigin : false),
          () => callback(null, false),
        );
      },
    };
  }
}
