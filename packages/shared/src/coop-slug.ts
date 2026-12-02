/**
 * Names a cooperative slug may not take.
 *
 * A slug is used in two places, and a collision breaks either one:
 * - the path: public coop pages live at /<locale>/<coopSlug>, so a slug equal
 *   to a site page would shadow it, now or when the page is added;
 * - the host: a coop alias is `<slug>.opencoop.be` or `<slug>.opencoop.eu`
 *   (wildcards on both zones), so a slug equal to a platform host label would
 *   collide with that host.
 *
 * The list applies to both zones, opencoop.be and opencoop.eu.
 *
 * Only NEW slugs are checked (signup, system create, any future rename).
 * Existing coops keep their slug: never call this on a lookup.
 */
export const RESERVED_COOP_SLUGS: readonly string[] = [
  // Planned or new public site pages (site brief, 2026-12-01).
  'blog',
  'contact',
  'partners',
  'cases',
  'about',
  'over-ons',
  'features',
  'gidsen',
  'nieuwsbrief',
  // Routes that already exist under app/[locale] (a static route shadows the coop).
  'dashboard',
  'demo',
  'dpa',
  'emancipate',
  'feature-request',
  'forgot-password',
  'invite',
  'login',
  'magic-link',
  'meetings',
  'migration',
  'oauth-callback',
  'oauth-confirm',
  'onboarding',
  'pricing',
  'privacy',
  'register',
  'reset-password',
  'signup',
  'terms',
  'verify-email',
  'vrijwilligers',
  // Platform host labels under opencoop.be and opencoop.eu (epic #316, CD-2).
  'acc',
  'api',
  'mcp',
  'docs',
  'www',
  'mail',
  'app',
  'custom',
  'customers',
  'nieuws',
  'proxy-fallback',
  'admin',
  'status',
  'staging',
  'test',
  'cdn',
  'static',
  'assets',
  'auth',
  'sso',
  // Mail and DNS host names (slugs are never released, so reserve them now).
  'autodiscover',
  'autoconfig',
  'mta-sts',
  'smtp',
  'imap',
  'webmail',
  'email',
  'ns1',
  'ns2',
  'support',
  'help',
  // Further platform and environment names (review of #341).
  'wpad',
  'dev',
  'beta',
  'preview',
  'prod',
  'ftp',
  'pop',
  'pop3',
  'mx',
  'news',
  'newsletter',
  'billing',
  'account',
  'secure',
];

/**
 * Slug prefixes a coop may not take, on both zones. `acc-<slug>` is the flat
 * acceptance alias of a coop (`acc-<slug>.opencoop.be`), and `api-acc` and
 * `mcp-acc` are platform hosts, so `acc-foo`, `api-foo` and `mcp-foo` could
 * collide. The dash is part of the prefix: `accountants` is allowed.
 */
export const RESERVED_COOP_SLUG_PREFIXES: readonly string[] = ['acc-', 'api-', 'mcp-'];

/** Shape a coop slug must have: lowercase letters, digits, single dashes. */
export const COOP_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** True when the slug is a reserved name or starts with a reserved prefix. */
export function isReservedCoopSlug(slug: string): boolean {
  const normalized = slug.trim().toLowerCase();
  return (
    RESERVED_COOP_SLUGS.includes(normalized) ||
    RESERVED_COOP_SLUG_PREFIXES.some((prefix) => normalized.startsWith(prefix))
  );
}
