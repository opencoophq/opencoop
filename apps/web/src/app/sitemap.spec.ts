/** @jest-environment node */
import sitemap from './sitemap';

const urls = () => sitemap().map((e) => e.url);

describe('sitemap', () => {
  it('lists every public page in all four locales', () => {
    const paths = [
      '',
      '/pricing',
      '/demo',
      '/migration',
      '/feature-request',
      '/contact',
      '/blog',
      '/terms',
      '/privacy',
      '/dpa',
    ];
    for (const locale of ['nl', 'en', 'fr', 'de']) {
      for (const path of paths) expect(urls()).toContain(`https://opencoop.be/${locale}${path}`);
    }
  });

  it('leaves out unpublished guides', () => {
    expect(urls().some((u) => u.includes('/blog/testgids'))).toBe(false);
  });

  it('gives each entry a fixed lastmod and hreflang alternates with x-default', () => {
    for (const entry of sitemap().filter((e) => !e.url.includes('/blog/'))) {
      expect(entry.lastModified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.alternates?.languages).toHaveProperty('x-default');
    }
  });

  it('has no duplicate URLs', () => {
    expect(new Set(urls()).size).toBe(urls().length);
  });
});
