/**
 * Path segments a cooperative slug may not take. Public coop pages live at
 * /<locale>/<coopSlug>, so a coop with one of these slugs would collide with a
 * site page, either now or with a planned one.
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
  'onboarding',
  'pricing',
  'privacy',
  'register',
  'reset-password',
  'signup',
  'terms',
  'verify-email',
  'vrijwilligers',
  // Infrastructure prefixes.
  'api',
  'mcp',
];

/** Shape a coop slug must have: lowercase letters, digits, single dashes. */
export const COOP_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isReservedCoopSlug(slug: string): boolean {
  return RESERVED_COOP_SLUGS.includes(slug.trim().toLowerCase());
}
