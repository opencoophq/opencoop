import { Injectable } from '@nestjs/common';
import { isPlatformHost, normalizeRequestHost } from '@opencoop/shared';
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

  /** Browser origins allowed by CORS. Today: the platform URL only. */
  allowedOrigins(): string[] {
    return [platformBaseUrlFromEnv()];
  }

  /**
   * WebAuthn relying party ID and origin.
   * This step ignores `host` and always uses the platform URL.
   */
  relyingParty(_host?: string): { rpId: string; origin: string } {
    return relyingPartyFromEnv();
  }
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
