import { test, expect } from '@playwright/test';

// Block 1 of the site brief: hero actions, dividend example, contact page, company line.
test.describe('Marketing home and contact page', () => {
  test('home links to pricing, demo and contact and shows fictional dividends', async ({
    page,
  }) => {
    await page.goto('/nl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'nl');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Aandeel\u00adhouders\u00adbeheer voor coöperaties',
    );
    await expect(page.getByRole('link', { name: 'Probeer de demo' }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Plan een gesprek' }).first()).toBeVisible();
    await expect(page.getByText('Open source onder AGPL-3.0', { exact: true })).toBeVisible();
    await expect(page.locator('#aan-de-slag')).toHaveAttribute('href', '/nl/pricing');
    await expect(page.locator('#gesprek')).toHaveAttribute('href', '/nl/contact');
    await expect(page.getByText(/Vlaamse Wind cv · Burgerwindcoöperatie/)).toBeVisible();
    await expect(page.getByRole('table').getByRole('row')).toHaveCount(5);
    await expect(page.getByText('© 2026 OpenCoop · Armlab BV · AGPL-3.0')).toBeVisible();
    await expect(page.locator('main')).not.toContainText(/Bronsgroen|Wegrecht/);
  });

  test('/nl/contact is the contact page, not a coop login', async ({ page }) => {
    const response = await page.goto('/nl/contact');
    expect(response?.status()).toBe(200);
    expect(page.url()).toMatch(/\/nl\/contact$/);
    await expect(page).toHaveTitle('Plan een gesprek | OpenCoop');
    await expect(page.getByRole('heading', { level: 1, name: 'Plan een gesprek' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Wie zit er achter OpenCoop?' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'support@opencoop.be' })).toHaveAttribute(
      'href',
      'mailto:support@opencoop.be',
    );
  });

  test('a contact request without a message is accepted', async ({ page }) => {
    await page.goto('/en/contact');
    // Scope to <main>: the footer has its own email field (newsletter).
    const main = page.locator('main');
    await main.getByLabel(/^Name/).fill('E2E Contact');
    await main.getByLabel(/^Email/).fill('e2e-contact@example.com');
    await main.getByLabel(/^Cooperative or organisation/).fill('E2E Coop');
    await main.getByLabel('What would you like to talk about?').selectOption('migration');
    await main.getByRole('button', { name: 'Send request' }).click();
    await expect(
      page.getByText('Thank you. We will contact you within 2 working days to pick a time.'),
    ).toBeVisible({ timeout: 15_000 });
  });
});

test.describe('Cookie banner on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, storageState: { cookies: [], origins: [] } });

  test('keeps the hero actions visible and lets the feature section and footer scroll clear', async ({
    page,
  }) => {
    await page.goto('/de');
    const banner = page.getByRole('button', { name: 'OK', exact: true });
    await expect(banner).toBeVisible();
    const bannerTop = async () =>
      (await page.locator('div.fixed.bottom-0').boundingBox())?.y ?? Number.POSITIVE_INFINITY;

    const demo = await page.getByRole('link', { name: 'Demo ausprobieren' }).first().boundingBox();
    expect(demo!.y + demo!.height).toBeLessThanOrEqual(await bannerTop());

    await page
      .locator('#functionaliteiten h2')
      .evaluate((el) => el.closest('section')!.scrollIntoView({ block: 'end' }));
    const features = await page
      .locator('#functionaliteiten h2')
      .evaluate((el) => el.closest('section')!.getBoundingClientRect().bottom);
    expect(features).toBeLessThanOrEqual((await bannerTop()) + 1);

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const company = await page.locator('footer summary').boundingBox();
    expect(company!.y + company!.height).toBeLessThanOrEqual(await bannerTop());
  });
});
