import type { SiteLocale } from '@/lib/seo';
import testgids_nl from './testgids.nl.md';

/** One language version of a guide. Its URL is /<locale>/blog/<slug>. */
export interface GuideVariant {
  locale: SiteLocale;
  slug: string;
  title: string;
  description: string;
  /** Markdown subset, see lib/guide-markdown.ts. */
  body: string;
}

export interface Guide {
  id: string;
  /** false: reachable by URL, `noindex`, left out of the hub and the sitemap. */
  published: boolean;
  /** ISO dates (YYYY-MM-DD). */
  publishedAt: string;
  updatedAt: string;
  variants: GuideVariant[];
}

/**
 * Guides on /<locale>/blog. A guide exists only in the languages listed in
 * `variants`; hreflang links only those. Set `published: true` only after
 * Wouter has approved the text.
 */
export const GUIDES: Guide[] = [
  {
    id: 'test-guide',
    published: false,
    publishedAt: '2026-12-01',
    updatedAt: '2026-12-01',
    variants: [
      {
        locale: 'nl',
        slug: 'testgids',
        title: 'Testgids voor de gidsenpagina',
        description:
          'Een testpagina die toont hoe een gids op opencoop.be eruitziet. Niet bedoeld voor zoekmachines.',
        body: testgids_nl,
      },
    ],
  },
];

export function findGuide(
  locale: string,
  slug: string,
): { guide: Guide; variant: GuideVariant } | null {
  for (const guide of GUIDES) {
    const variant = guide.variants.find((v) => v.locale === locale && v.slug === slug);
    if (variant) return { guide, variant };
  }
  return null;
}

/** Published guides in one language, newest first. */
export function publishedGuides(locale: string): { guide: Guide; variant: GuideVariant }[] {
  return GUIDES.filter((guide) => guide.published)
    .flatMap((guide) =>
      guide.variants.filter((v) => v.locale === locale).map((variant) => ({ guide, variant })),
    )
    .sort((a, b) => b.guide.publishedAt.localeCompare(a.guide.publishedAt));
}
