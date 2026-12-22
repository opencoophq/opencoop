import type { MetadataRoute } from 'next';
import { GUIDES } from '@/content/guides';
import { routing } from '@/i18n/routing';
import { localeAlternates, localeUrl } from '@/lib/seo';

/**
 * Public, indexable pages. `lastModified` is the date the page last changed
 * (copy, layout or metadata). Update it in the same change as the page.
 */
export const SITEMAP_PAGES: {
  path: string;
  lastModified: string;
  changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'];
  priority: number;
}[] = [
  { path: '', lastModified: '2026-12-01', changeFrequency: 'weekly', priority: 1.0 },
  { path: '/pricing', lastModified: '2026-12-01', changeFrequency: 'weekly', priority: 0.9 },
  { path: '/demo', lastModified: '2026-12-01', changeFrequency: 'monthly', priority: 0.8 },
  { path: '/migration', lastModified: '2026-12-01', changeFrequency: 'monthly', priority: 0.7 },
  { path: '/contact', lastModified: '2026-12-01', changeFrequency: 'monthly', priority: 0.7 },
  { path: '/blog', lastModified: '2026-12-01', changeFrequency: 'weekly', priority: 0.7 },
  {
    path: '/feature-request',
    lastModified: '2026-12-01',
    changeFrequency: 'monthly',
    priority: 0.5,
  },
  { path: '/terms', lastModified: '2026-12-01', changeFrequency: 'yearly', priority: 0.3 },
  { path: '/privacy', lastModified: '2026-12-01', changeFrequency: 'yearly', priority: 0.3 },
  { path: '/dpa', lastModified: '2026-12-01', changeFrequency: 'yearly', priority: 0.3 },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const entries: MetadataRoute.Sitemap = [];

  for (const page of SITEMAP_PAGES) {
    for (const locale of routing.locales) {
      entries.push({
        url: localeUrl(locale, page.path),
        lastModified: page.lastModified,
        changeFrequency: page.changeFrequency,
        priority: page.priority,
        alternates: {
          languages: localeAlternates(locale, page.path).languages as Record<string, string>,
        },
      });
    }
  }

  // Published guides only, each in the languages it exists in.
  for (const guide of GUIDES.filter((g) => g.published)) {
    const languages: Record<string, string> = {};
    for (const v of guide.variants) languages[v.locale] = localeUrl(v.locale, `/blog/${v.slug}`);
    for (const variant of guide.variants) {
      entries.push({
        url: localeUrl(variant.locale, `/blog/${variant.slug}`),
        lastModified: guide.updatedAt,
        changeFrequency: 'monthly',
        priority: 0.6,
        alternates: { languages },
      });
    }
  }

  return entries;
}
