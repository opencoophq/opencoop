import { Injectable } from '@nestjs/common';
import { isPlatformHost, normalizeRequestHost, PLATFORM_DOMAINS } from '@opencoop/shared';
import { isProEntitled } from '../../modules/custom-domains/pro-entitlement';
import { customDomainsEnabledFromEnv, isUnderPlatformZone } from './custom-domains-flag';
import {
  applyBaseUrlOptions,
  BaseUrlOptions,
  CoopUrlRef,
  platformBaseUrlFromEnv,
  relyingPartyFromEnv,
} from './frontend-url';

export {
  DEFAULT_PLATFORM_URL,
  frontendUrlFromEnv,
  platformBaseUrlFromEnv,
  relyingPartyFromEnv,
} from './frontend-url';
export type { BaseUrlOptions, CoopUrlRef } from './frontend-url';

/**
 * The one place in the API that reads `FRONTEND_URL`.
 *
 * Every link the API builds (emails, redirects, CORS, WebAuthn) gets its base URL here.
 * `forCoop()` returns a coop's own host when custom domains are on and the coop's custom
 * domain is ACTIVE (CD-5, #323); every other case gets the platform URL.
 *
 * Links are often built in background jobs (Bull processors, cron), where there is no
 * request. The base URL therefore never comes from the request host.
 *
 * Exceptions: code that runs before Nest DI exists, or that takes an injectable `env`
 * for tests, calls the plain functions in `frontend-url.ts` instead of the service:
 * - `instrument.ts` (Sentry bootstrap, imported before the app is created)
 * - `email/coop-signup-notice.ts`, `newsletter/newsletter.config.ts` (take `env`)
 * - `mcp/feedback/feedback.service.ts` (Sentry environment label)
 * The guardrail `scripts/guardrails/frontend-url-reads.test.mjs` fails on any other read.
 */

@Injectable()
export class AppUrlService {
  /** The platform base URL. Read on every call, so tests can change `process.env`. */
  platformBaseUrl(options?: BaseUrlOptions): string {
    return applyBaseUrlOptions(platformBaseUrlFromEnv(), options);
  }

  /**
   * Base URL for links that belong to a coop.
   *
   * Returns `https://<customDomain>` (no trailing slash; `options` do not apply) only when
   * all of these hold:
   * - `CUSTOM_DOMAINS_ENABLED` is exactly `true`;
   * - `coop.customDomainStatus` is `ACTIVE`;
   * - `coop.active` is true and the coop is Pro-entitled (`isProEntitled`: Professional
   *   plan in good billing standing), the same gates as the host resolver, so a link
   *   never points at a host that answers 404;
   * - `coop.customDomain` is already a normalised host (lower-case, no port, no
   *   trailing dot) and is not a platform host or a name under the platform zones.
   *
   * Otherwise it returns `platformBaseUrl(options)`, as before. A caller that does not
   * select the custom-domain columns always gets the platform URL.
   */
  forCoop(coop?: CoopUrlRef, options?: BaseUrlOptions): string {
    const customHost = activeCustomHost(coop);
    return customHost ? `https://${customHost}` : this.platformBaseUrl(options);
  }

  /** `forCoop(coop)` followed by `path`, with no separator added or removed. */
  link(coop: CoopUrlRef, path: string): string {
    return `${this.forCoop(coop)}${path}`;
  }

  /**
   * The static CORS origin list used while `CUSTOM_DOMAINS_ENABLED` is off: the platform
   * URL only, as configured. With the flag on, `RequestHostService.corsOptions()` checks
   * each origin instead (CD-6, #326).
   */
  allowedOrigins(): string[] {
    return [platformBaseUrlFromEnv()];
  }

  /**
   * The platform web origins: the origin of `FRONTEND_URL` and, when that host is on
   * opencoop.be or opencoop.eu, the same host on the other zone (`acc.opencoop.be` and
   * `acc.opencoop.eu`). Each is a separate exact origin; no wildcard.
   */
  platformOrigins(): string[] {
    const url = new URL(relyingPartyFromEnv().origin);
    const twin = zoneTwinHost(url.hostname);
    if (!twin) return [url.origin];
    const other = new URL(url.origin);
    other.hostname = twin;
    return [url.origin, other.origin];
  }

  /**
   * The platform WebAuthn relying party ID and origin, from `FRONTEND_URL`.
   * Per-host relying parties come from `RequestHostService.relyingParty(host)`.
   */
  relyingParty(): { rpId: string; origin: string } {
    return relyingPartyFromEnv();
  }

  /**
   * Which alias form this deployment serves, from the `FRONTEND_URL` hostname:
   * - `'acc'` for exactly `acc.opencoop.be` or `acc.opencoop.eu` (only `acc-<slug>.` hosts);
   * - `'prod'` for exactly `opencoop.be` or `opencoop.eu` (only `<slug>.` hosts);
   * - `null` for anything else (localhost, unset, another host): both forms, as in dev.
   * Read on every call, so tests can change `process.env`.
   */
  aliasEnvironment(): AliasEnvironment | null {
    let hostname: string;
    try {
      hostname = new URL(platformBaseUrlFromEnv()).hostname;
    } catch {
      return null;
    }
    const apexes = Object.values(PLATFORM_DOMAINS);
    if (apexes.includes(hostname)) return 'prod';
    if (apexes.some((apex) => hostname === `acc.${apex}`)) return 'acc';
    return null;
  }
}

export type AliasEnvironment = 'acc' | 'prod';

/** `x.opencoop.be` <-> `x.opencoop.eu` (apex included), else null. */
function zoneTwinHost(host: string): string | null {
  const domains = Object.values(PLATFORM_DOMAINS);
  for (const [i, domain] of domains.entries()) {
    const twin = domains[(i + 1) % domains.length];
    if (host === domain) return twin;
    if (host.endsWith(`.${domain}`)) return `${host.slice(0, -domain.length)}${twin}`;
  }
  return null;
}

/** The coop's custom host when links may use it, else null. See `forCoop`. */
function activeCustomHost(coop: CoopUrlRef): string | null {
  if (!customDomainsEnabledFromEnv()) return null;
  if (coop?.customDomainStatus !== 'ACTIVE') return null;
  if (coop.active !== true || !isProEntitled(coop)) return null;
  const stored = coop.customDomain;
  const host = normalizeRequestHost(stored);
  if (!host || host !== stored) return null;
  if (isPlatformHost(host) || isUnderPlatformZone(host)) return null;
  return host;
}
