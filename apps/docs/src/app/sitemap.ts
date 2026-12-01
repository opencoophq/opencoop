import type { MetadataRoute } from 'next';
import { source } from '@/lib/source';
import { i18n } from '@/lib/i18n';

const baseUrl = 'https://docs.opencoop.be';

export default function sitemap(): MetadataRoute.Sitemap {
  return i18n.languages.flatMap((lang) =>
    source.getPages(lang).map((page) => ({
      url: [baseUrl, lang, 'docs', ...page.slugs].join('/'),
    })),
  );
}
