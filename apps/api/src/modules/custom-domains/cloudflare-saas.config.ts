import { PLATFORM_DOMAINS } from '@opencoop/shared';

export const DEFAULT_CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

export type CloudflareSaasConfig =
  | { enabled: false }
  | { enabled: true; ok: false; missing: string[] }
  | {
      enabled: true;
      ok: true;
      zoneId: string;
      apiToken: string;
      /** Sent as `custom_origin_server` on every created custom hostname. */
      customOriginServer: string;
    };

const ZONE_ID = /^[A-Za-z0-9]+$/;
// Printable ASCII, no spaces, at least 20 characters (Cloudflare tokens are 40). A CR/LF inside
// the token would make fetch quote it in an error; a very short token is hard to redact safely.
const API_TOKEN = /^[\x21-\x7E]{20,}$/;
const HOSTNAME_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The origin Cloudflare sends this environment's custom hostnames to, for example
 * `acc.opencoop.be` on acc. It must be a plain DNS name (no scheme, port, path or
 * wildcard) in the SaaS zone `opencoop.be`: Cloudflare only accepts an origin in that
 * zone, and a typo must not send customer traffic to a host OpenCoop does not run.
 * Returns the lower-cased name, or null when the value is not acceptable.
 */
export function parseCustomOriginServer(value: string | undefined): string | null {
  const host = value?.trim().toLowerCase() ?? '';
  if (!host || host.length > 253) return null;
  if (!host.split('.').every((label) => HOSTNAME_LABEL.test(label))) return null;
  const zone = PLATFORM_DOMAINS.be;
  return host === zone || host.endsWith(`.${zone}`) ? host : null;
}

/**
 * Reads the Cloudflare for SaaS settings from the environment. Only the exact
 * value `true` (after trimming, case-sensitive) enables the client; `TRUE` or
 * `1` keep it off. `missing` lists variable names only, never values.
 *
 * An enabled client also needs CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER. Without it,
 * Cloudflare sends a new custom hostname to the zone's fallback origin, which is
 * prod: an acc test host would land on prod. So no origin means not configured.
 */
export function readCloudflareSaasConfig(
  env: NodeJS.ProcessEnv = process.env,
): CloudflareSaasConfig {
  if (env.CLOUDFLARE_SAAS_ENABLED?.trim() !== 'true') return { enabled: false };

  const zoneId = env.CLOUDFLARE_SAAS_ZONE_ID?.trim() ?? '';
  const apiToken = env.CLOUDFLARE_SAAS_API_TOKEN?.trim() ?? '';
  const customOriginServer = parseCustomOriginServer(env.CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER);
  const missing: string[] = [];
  if (!ZONE_ID.test(zoneId)) missing.push('CLOUDFLARE_SAAS_ZONE_ID');
  if (!API_TOKEN.test(apiToken)) missing.push('CLOUDFLARE_SAAS_API_TOKEN');
  if (!customOriginServer) missing.push('CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER');
  if (missing.length || !customOriginServer) return { enabled: true, ok: false, missing };
  return { enabled: true, ok: true, zoneId, apiToken, customOriginServer };
}
