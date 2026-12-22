/**
 * Plain `FRONTEND_URL` readers with no imports, so `instrument.ts` can use them before
 * Sentry instruments Nest. `AppUrlService` (app-url.service.ts) is built on these; see
 * that file for which code may call them directly.
 */

export const DEFAULT_PLATFORM_URL = 'http://localhost:3002';

/**
 * A coop as far as URL building cares. Either only `id`/`slug` (always the platform
 * URL), or the custom-domain columns together with every gate the host resolver checks:
 * `active` and the `isProEntitled` columns (`PRO_ENTITLEMENT_SELECT`: plan, billingMode,
 * trialEndsAt, subscription status). The union makes a caller that selects the
 * custom-domain columns select the gates too (AppUrlService.forCoop).
 */
export type CoopUrlRef =
  | {
      id?: string | null;
      slug?: string | null;
      customDomain?: undefined;
      customDomainStatus?: undefined;
    }
  | {
      id?: string | null;
      slug?: string | null;
      customDomain: string | null;
      customDomainStatus: string | null;
      active: boolean | null;
      plan: string | null;
      billingMode: string | null;
      trialEndsAt: Date | null;
      subscription: { status: string; lapsedAt: Date | null } | null;
    }
  | null
  | undefined;

export interface BaseUrlOptions {
  /** Remove one trailing `/`. Some call sites always did this; others never did. */
  trimTrailingSlash?: boolean;
}

/** `FRONTEND_URL` exactly as set, `undefined` when unset. For labels and checks, not links. */
export function frontendUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.FRONTEND_URL;
}

/** The platform base URL: `FRONTEND_URL`, or the local default when unset or empty. */
export function platformBaseUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return frontendUrlFromEnv(env) || DEFAULT_PLATFORM_URL;
}

export function applyBaseUrlOptions(base: string, options?: BaseUrlOptions): string {
  return options?.trimTrailingSlash ? base.replace(/\/$/, '') : base;
}

/**
 * WebAuthn relying party. Both values come from the platform URL: a passkey is bound to
 * the exact hostname the user visits, so a second setting could only drift from it.
 * An empty `FRONTEND_URL` is not replaced by the default here (it never was), so it fails
 * the absolute-URL check at boot.
 */
export function relyingPartyFromEnv(env: NodeJS.ProcessEnv = process.env): {
  rpId: string;
  origin: string;
} {
  const frontendUrl = frontendUrlFromEnv(env) ?? DEFAULT_PLATFORM_URL;
  let url: URL;
  try {
    url = new URL(frontendUrl);
  } catch {
    throw new Error(
      `FRONTEND_URL must be an absolute URL (e.g. https://opencoop.be), got "${frontendUrl}". ` +
        'WebAuthn cannot determine its relying party without it.',
    );
  }
  return { rpId: url.hostname, origin: url.origin };
}
