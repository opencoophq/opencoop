export const DEFAULT_CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

export type CloudflareSaasConfig =
  | { enabled: false }
  | { enabled: true; ok: false; missing: string[] }
  | { enabled: true; ok: true; zoneId: string; apiToken: string };

const ZONE_ID = /^[A-Za-z0-9]+$/;
// Printable ASCII, no spaces, at least 20 characters (Cloudflare tokens are 40). A CR/LF inside
// the token would make fetch quote it in an error; a very short token is hard to redact safely.
const API_TOKEN = /^[\x21-\x7E]{20,}$/;

/**
 * Reads the Cloudflare for SaaS settings from the environment. Only the exact
 * value `true` (after trimming, case-sensitive) enables the client; `TRUE` or
 * `1` keep it off. `missing` lists variable names only, never values.
 */
export function readCloudflareSaasConfig(
  env: NodeJS.ProcessEnv = process.env,
): CloudflareSaasConfig {
  if (env.CLOUDFLARE_SAAS_ENABLED?.trim() !== 'true') return { enabled: false };

  const zoneId = env.CLOUDFLARE_SAAS_ZONE_ID?.trim() ?? '';
  const apiToken = env.CLOUDFLARE_SAAS_API_TOKEN?.trim() ?? '';
  const missing: string[] = [];
  if (!ZONE_ID.test(zoneId)) missing.push('CLOUDFLARE_SAAS_ZONE_ID');
  if (!API_TOKEN.test(apiToken)) missing.push('CLOUDFLARE_SAAS_API_TOKEN');
  if (missing.length) return { enabled: true, ok: false, missing };
  return { enabled: true, ok: true, zoneId, apiToken };
}
