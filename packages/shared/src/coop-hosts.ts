/**
 * Host names for coop aliases on the platform zones (epic #316, CD-2).
 *
 * Pure helpers, no I/O. Nothing in request routing, auth or CORS uses them
 * yet; the alias itself ships with CD-13 (#328).
 *
 * A coop alias is `<slug>.opencoop.<zone>`; on acceptance it is the flat form
 * `acc-<slug>.opencoop.<zone>`, so one wildcard per zone covers both.
 */
import { COOP_SLUG_PATTERN } from './coop-slug';
import { normalizeCountryCode } from './country';

/** Zones that carry coop aliases: opencoop.be and opencoop.eu. */
export const ALIAS_ZONES = ['be', 'eu'] as const;
export type AliasZone = (typeof ALIAS_ZONES)[number];

/** The platform apex domain of each zone. */
export const PLATFORM_DOMAINS: Readonly<Record<AliasZone, string>> = {
  be: 'opencoop.be',
  eu: 'opencoop.eu',
};

/** Host labels the platform itself uses under each zone. Never a coop alias. */
export const PLATFORM_HOST_LABELS: readonly string[] = [
  'www',
  'acc',
  'docs',
  'proxy-fallback',
  'api',
  'api-acc',
  'mcp',
  'mcp-acc',
];

/** Every platform host on both zones, apex included (e.g. `acc.opencoop.eu`). */
export const PLATFORM_HOSTS: readonly string[] = ALIAS_ZONES.flatMap((zone) => [
  PLATFORM_DOMAINS[zone],
  ...PLATFORM_HOST_LABELS.map((label) => `${label}.${PLATFORM_DOMAINS[zone]}`),
]);

const ACC_ALIAS_PREFIX = 'acc-';

/** `<slug>.opencoop.<zone>` */
export function aliasHostFor(slug: string, zone: AliasZone): string {
  return `${slug}.${PLATFORM_DOMAINS[zone]}`;
}

/** `acc-<slug>.opencoop.<zone>`: the acceptance alias. */
export function accAliasHostFor(slug: string, zone: AliasZone): string {
  return `${ACC_ALIAS_PREFIX}${slug}.${PLATFORM_DOMAINS[zone]}`;
}

/**
 * Trims, drops a port and one trailing dot, then lower-cases. Returns '' for a
 * host with non-ASCII characters: lower-casing could turn one into ASCII (the
 * Kelvin sign U+212A becomes `k`), and a real host arrives as punycode.
 */
function normalizeHost(host: string): string {
  const trimmed = host.trim();
  if (/[^\x00-\x7f]/.test(trimmed)) return '';
  return trimmed.replace(/:\d+$/, '').replace(/\.$/, '').toLowerCase();
}

/** True for the apex and the platform hosts of either zone (any case, any port). */
export function isPlatformHost(host: string): boolean {
  return PLATFORM_HOSTS.includes(normalizeHost(host));
}

export interface ParsedAliasHost {
  slug: string;
  zone: AliasZone;
  /** True for the acceptance form `acc-<slug>`. */
  acc: boolean;
}

const ALIAS_HOST = /^([a-z0-9-]+)\.opencoop\.(be|eu)$/;

/**
 * Reads `<slug>.opencoop.<zone>` or `acc-<slug>.opencoop.<zone>`.
 * Returns null for platform hosts, hosts with more than one label before the
 * zone, other domains, and malformed slugs. It does not apply the reserved
 * slug list: that list guards NEW slugs only, and an existing coop may hold a
 * slug that was reserved later (e.g. `demo`). The coop lookup decides whether
 * the slug exists.
 */
export function parseAliasHost(host: string): ParsedAliasHost | null {
  const normalized = normalizeHost(host);
  if (isPlatformHost(normalized)) return null;
  const match = ALIAS_HOST.exec(normalized);
  if (!match) return null;
  const [, label, zone] = match;
  const acc = label.startsWith(ACC_ALIAS_PREFIX);
  const slug = acc ? label.slice(ACC_ALIAS_PREFIX.length) : label;
  if (!COOP_SLUG_PATTERN.test(slug)) return null;
  return { slug, zone: zone as AliasZone, acc };
}

/**
 * The one zone a coop's alias lives on, chosen by `Coop.country`: `be` for BE,
 * `eu` for any other valid ISO 3166-1 alpha-2 code. A missing, empty or invalid
 * country falls back to `be`, the zone of the platform's home market. Case and
 * surrounding spaces do not matter.
 */
export function aliasZoneFor(country?: string | null): AliasZone {
  const code = normalizeCountryCode(country);
  return code === null || code === 'BE' ? 'be' : 'eu';
}

/**
 * The host a coop's custom domain CNAMEs to: its alias on its own zone
 * (`aliasZoneFor`), so `<slug>.opencoop.be` or `<slug>.opencoop.eu`.
 */
export function cnameTargetFor(slug: string, country?: string | null): string {
  return aliasHostFor(slug, aliasZoneFor(country));
}

/** DNS limits, without the trailing dot. */
const MAX_HOST_LENGTH = 253;
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4_LITERAL = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * Normalises a request `Host` value for the host-to-coop lookup (CD-5, #323).
 * Lower-cases, drops a numeric port and one trailing dot.
 *
 * Returns null for anything that is not a plain DNS name: userinfo (`a@b`),
 * non-ASCII or whitespace, underscores, IP literals, empty or over-long labels,
 * a non-numeric port. A browser sends an internationalised name as punycode
 * (`xn--...`), so that is the only accepted form; custom hosts are stored the
 * same way (checkCustomDomainShape).
 */
export function normalizeRequestHost(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_HOST_LENGTH + 7) return null;
  // Printable ASCII only. Rejects non-ASCII (U+212A Kelvin lower-cases to `k`).
  if (/[^\x21-\x7e]/.test(trimmed)) return null;
  const match = /^([^:]+)(?::(\d{1,5}))?$/.exec(trimmed);
  if (!match) return null; // IPv6 literal, a second colon or a bad port
  const host = match[1].replace(/\.$/, '').toLowerCase();
  if (!host || host.length > MAX_HOST_LENGTH) return null;
  if (IPV4_LITERAL.test(host)) return null;
  const labels = host.split('.');
  if (!labels.every((label) => DNS_LABEL.test(label))) return null;
  // No top-level domain is all digits; this also refuses shortened IPv4 forms.
  if (/^\d+$/.test(labels[labels.length - 1])) return null;
  return host;
}

export type RequestHostClass =
  /** Serve the platform as today: platform hosts, single-label names, IP literals. */
  | { kind: 'platform' }
  /** A possible coop host. Only the resolver decides whether a coop owns it. */
  | { kind: 'tenant'; host: string }
  /** Not a usable host name. Never a coop. */
  | { kind: 'invalid' };

/**
 * Sorts a request `Host` for the web middleware.
 *
 * `extraPlatformHosts` adds the app's own configured hosts (for example the
 * host of `FRONTEND_URL`), normalised the same way. A single-label name
 * (`localhost`, a container name) and an IP literal are platform: they reach
 * the platform today and never a coop, and the public edge routes only the
 * platform zones and registered custom hosts.
 */
export function classifyRequestHost(
  raw: string | null | undefined,
  extraPlatformHosts: readonly string[] = [],
): RequestHostClass {
  if (typeof raw === 'string') {
    const unported = raw.trim().replace(/:\d{1,5}$/, '');
    if (IPV4_LITERAL.test(unported) || /^\[[0-9a-fA-F:.]+\]$/.test(unported)) {
      return { kind: 'platform' };
    }
  }
  const host = normalizeRequestHost(raw);
  if (!host) return { kind: 'invalid' };
  if (!host.includes('.') || isPlatformHost(host)) return { kind: 'platform' };
  if (extraPlatformHosts.some((extra) => normalizeRequestHost(extra) === host)) {
    return { kind: 'platform' };
  }
  return { kind: 'tenant', host };
}
