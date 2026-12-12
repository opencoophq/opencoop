import type { Metadata } from 'next';
import { routing } from '@/i18n/routing';

export const SITE_URL = 'https://opencoop.be';
export const SITE_NAME = 'OpenCoop';
export const DEFAULT_LOCALE = routing.defaultLocale;

/** Share image with the approved OpenCoop logo (PR #389). Pages that set openGraph repeat it. */
export const OG_IMAGE = { url: '/home/og-image-1200x630.png', width: 1200, height: 630 };

export type SiteLocale = (typeof routing.locales)[number];

/** Absolute URL of a site path in one locale. `path` is '' for the home page or starts with '/'. */
export function localeUrl(locale: string, path: string): string {
  return `${SITE_URL}/${locale}${path}`;
}

/**
 * Canonical (the page itself) and hreflang alternates, including x-default.
 * `locales` lists the languages the page really exists in (all four by default).
 * x-default points to Dutch when the page has Dutch, otherwise to its first language.
 */
export function localeAlternates(
  locale: string,
  path: string,
  locales: readonly string[] = routing.locales,
): NonNullable<Metadata['alternates']> {
  const languages: Record<string, string> = {};
  for (const loc of locales) languages[loc] = localeUrl(loc, path);
  const xDefault = locales.includes(DEFAULT_LOCALE) ? DEFAULT_LOCALE : locales[0];
  languages['x-default'] = localeUrl(xDefault, path);
  return { canonical: localeUrl(locale, path), languages };
}

interface PageMetadataInput {
  locale: string;
  path: string;
  /** Page title without the brand; the [locale] layout template adds " | OpenCoop". */
  title: string;
  description: string;
  locales?: readonly string[];
}

/** Metadata for an indexable public page: title, description, canonical, hreflang, Open Graph. */
export function pageMetadata({
  locale,
  path,
  title,
  description,
  locales,
}: PageMetadataInput): Metadata {
  return {
    title,
    description,
    alternates: localeAlternates(locale, path, locales),
    manifest: '/home/site.webmanifest',
    openGraph: {
      title: `${title} | ${SITE_NAME}`,
      description,
      url: localeUrl(locale, path),
      images: [OG_IMAGE],
    },
    twitter: { card: 'summary_large_image', images: [OG_IMAGE.url] },
  };
}

/** Robots value for pages that must stay out of search results. */
export const NOINDEX: Metadata['robots'] = { index: false, follow: true };
