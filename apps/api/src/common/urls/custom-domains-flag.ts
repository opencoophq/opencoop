import { PLATFORM_DOMAINS } from '@opencoop/shared';

/**
 * Feature flag for custom domains (epic #316). Only the exact value `true` turns it on;
 * anything else, including `1`, `TRUE` and `yes`, leaves it off. Read on every call.
 */
export function customDomainsEnabledFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CUSTOM_DOMAINS_ENABLED === 'true';
}

/**
 * True for a normalised host that is a platform apex (`opencoop.be`, `opencoop.eu`) or
 * any name under one. These hosts are platform or alias hosts, never a custom domain.
 */
export function isUnderPlatformZone(host: string): boolean {
  return Object.values(PLATFORM_DOMAINS).some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
}
