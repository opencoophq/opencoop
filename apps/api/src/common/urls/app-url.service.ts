import { Injectable } from '@nestjs/common';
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
 * Today that is always the platform URL. Later custom-domain steps (epic #316) make
 * `forCoop()` return a coop's own host, so callers that know the coop pass it now.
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
   * This step always returns the platform base URL and ignores `coop`.
   * Later steps return the coop's custom host when it has a verified one.
   */
  forCoop(_coop?: CoopUrlRef, options?: BaseUrlOptions): string {
    return this.platformBaseUrl(options);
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
