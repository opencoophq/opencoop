export const DEFAULT_CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

export type CloudflareSaasConfig =
  | { enabled: false }
  | { enabled: true; ok: false; missing: string[] }
  | { enabled: true; ok: true; zoneId: string; apiToken: string; apiBase: string };

const ZONE_ID = /^[A-Za-z0-9]+$/;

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
  if (!apiToken) missing.push('CLOUDFLARE_SAAS_API_TOKEN');
  if (missing.length) return { enabled: true, ok: false, missing };

  const apiBase =
    (env.CLOUDFLARE_SAAS_API_BASE?.trim() || DEFAULT_CLOUDFLARE_API_BASE).replace(/\/+$/, '') ||
    DEFAULT_CLOUDFLARE_API_BASE;
  return { enabled: true, ok: true, zoneId, apiToken, apiBase };
}
