import { test, expect } from '@playwright/test';

// Block 2 of the site brief: real 404s, redirects, guides hub, metadata, sitemap.
test.describe('SEO routing and metadata', () => {
  test('an unknown coop slug is a real 404, not a login redirect', async ({ request }) => {
    const res = await request.get('/nl/blog-test-xyz', { maxRedirects: 0 });
    expect(res.status()).toBe(404);
  });

  test('an unknown guide is a 404', async ({ request }) => {
    const res = await request.get('/nl/blog/no-such-guide', { maxRedirects: 0 });
    expect(res.status()).toBe(404);
  });

  test('old URLs redirect with 301', async ({ request }) => {
    for (const locale of ['nl', 'en', 'fr', 'de']) {
      const features = await request.get(`/${locale}/features`, { maxRedirects: 0 });
      expect(features.status()).toBe(301);
      expect(features.headers().location).toMatch(new RegExp(`/${locale}$`));
      const signup = await request.get(`/${locale}/signup`, { maxRedirects: 0 });
      expect(signup.status()).toBe(301);
      expect(signup.headers().location).toMatch(new RegExp(`/${locale}/onboarding$`));
    }
  });

  test('bare /features and /signup are a single 301', async ({ request }) => {
    const features = await request.get('/features', { maxRedirects: 0 });
    expect(features.status()).toBe(301);
    expect(features.headers().location).toMatch(/\/nl$/);
    const signup = await request.get('/signup', { maxRedirects: 0 });
    expect(signup.status()).toBe(301);
    expect(signup.headers().location).toMatch(/\/nl\/onboarding$/);
  });

  test('the guides hub is indexable with its own title and canonical', async ({ page }) => {
    const res = await page.goto('/nl/blog');
    expect(res?.status()).toBe(200);
    await expect(page).toHaveTitle('Gidsen voor coöperaties | OpenCoop');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Gidsen voor coöperaties');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      'https://opencoop.be/nl/blog',
    );
    await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveAttribute(
      'href',
      'https://opencoop.be/nl/blog',
    );
  });

  test('the test guide is noindex and links only the languages it exists in', async ({ page }) => {
    await page.goto('/nl/blog/testgids');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page.locator('link[rel="alternate"][hreflang]')).toHaveCount(2); // nl + x-default
    const jsonLd = await page.locator('script[type="application/ld+json"]').textContent();
    expect(jsonLd).toContain('"Article"');
    expect(jsonLd).toContain('"BreadcrumbList"');
  });

  test('titles carry the brand once and only the home page has canonical /nl', async ({ page }) => {
    const expected: Record<string, string> = {
      '/nl': 'Aandeelhoudersbeheer voor coöperaties | OpenCoop',
      '/nl/pricing': 'Prijzen voor coöperaties | OpenCoop',
      '/nl/demo': 'Probeer de demo | OpenCoop',
      '/nl/onboarding': 'Start uw coöperatie | OpenCoop',
      '/nl/register': 'Account aanmaken | OpenCoop',
    };
    for (const [path, title] of Object.entries(expected)) {
      await page.goto(path);
      await expect(page).toHaveTitle(title);
      const canonical = page.locator('link[rel="canonical"]');
      if (path === '/nl') await expect(canonical).toHaveAttribute('href', 'https://opencoop.be/nl');
      else if ((await canonical.count()) > 0) {
        await expect(canonical).not.toHaveAttribute('href', 'https://opencoop.be/nl');
      }
    }
  });

  test('onboarding and register are noindex; register has an H1', async ({ page }) => {
    await page.goto('/nl/onboarding');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await page.goto('/nl/register');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page.getByRole('heading', { level: 1, name: 'Account aanmaken' })).toBeVisible();
  });

  test('the sitemap lists the public pages in all four locales', async ({ request }) => {
    const xml = await (await request.get('/sitemap.xml')).text();
    for (const locale of ['nl', 'en', 'fr', 'de']) {
      for (const path of [
        '',
        '/pricing',
        '/demo',
        '/migration',
        '/feature-request',
        '/contact',
        '/blog',
        '/privacy',
      ]) {
        expect(xml).toContain(`<loc>https://opencoop.be/${locale}${path}</loc>`);
      }
    }
    expect(xml).not.toContain('/blog/testgids');
    expect(xml).toContain('hreflang="x-default"');
  });
});
