import { test, expect } from '@playwright/test';

// EE-75: no Free plan. Every signup starts one trial, 30 days of Essentials.
test.describe('Pricing trial (nl)', () => {
  test('shows the trial bar and two plans, no Free card', async ({ page }) => {
    await page.goto('/nl/pricing');

    await expect(
      page.getByRole('heading', { name: 'Probeer Essentials 30 dagen gratis' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Essentials', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Professional', exact: true })).toBeVisible();

    await expect(page.getByText('Early Access')).toHaveCount(0);
    await expect(page.getByText('Gratis starten')).toHaveCount(0);
    await expect(page.getByText('Gratis tijdens de early access periode')).toHaveCount(0);
  });

  test('both plans show the same dividend line, with no per-year or unlimited claim', async ({
    page,
  }) => {
    await page.goto('/nl/pricing');

    // Every plan has the same dividend feature; the database allows one period per year for all plans.
    await expect(
      page.getByText('Dividenduitkering met automatische roerende voorheffing', { exact: true }),
    ).toHaveCount(2);
    await expect(page.getByText('Onbeperkt dividenduitkeringen')).toHaveCount(0);
    await expect(page.getByText('1 dividenduitkering per jaar')).toHaveCount(0);
    await expect(page.getByText('Wat als ik meer aandelenklassen nodig heb?')).toBeVisible();
  });

  test('every trial button links to onboarding with plan=essentials', async ({ page }) => {
    await page.goto('/nl/pricing');

    // Trial bar, Essentials card, Professional card and the closing block.
    const buttons = page.getByRole('link', { name: 'Start uw proefperiode' });
    await expect(buttons).toHaveCount(4);
    for (const link of await buttons.all()) {
      await expect(link).toHaveAttribute('href', '/nl/onboarding?plan=essentials');
    }
  });

  test('the REScoop line links to the contact page', async ({ page }) => {
    await page.goto('/nl/pricing');
    // The nav has a "Plan een gesprek" link too; scope to the REScoop line.
    const rescoopLine = page.locator('p', { hasText: 'Lid van REScoop Vlaanderen' });
    await expect(rescoopLine.getByRole('link', { name: 'Plan een gesprek' })).toHaveAttribute(
      'href',
      '/nl/contact',
    );
  });

  test('has no horizontal scroll at 390px', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/nl/pricing');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe('Onboarding plan parameter', () => {
  for (const query of ['?plan=free', '?plan=professional', '?plan=bogus', '']) {
    test(`/nl/onboarding${query || ' (no plan)'} ends on plan=essentials`, async ({ page }) => {
      await page.goto(`/nl/onboarding${query}`);
      await page.waitForURL(/\/nl\/onboarding\?plan=essentials$/);
      await expect(page.getByRole('heading', { name: 'Start uw coöperatie' })).toBeVisible();
    });
  }

  test('the signup request sends plan essentials, never free', async ({ page }) => {
    const bodies: Record<string, unknown>[] = [];
    await page.route('**/auth/onboarding', async (route) => {
      bodies.push(route.request().postDataJSON());
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'stubbed' }),
      });
    });

    await page.goto('/nl/onboarding?plan=free');
    await page.waitForURL(/plan=essentials/);
    await page.locator('#email').fill('trial-plan@example.com');
    await page.locator('#password').fill('Sup3rSecret!pw');
    await page.locator('#confirmPassword').fill('Sup3rSecret!pw');
    await page.getByTestId('accept-terms-dpa').click();
    await page.locator('form button[type="submit"]').click();

    await expect(page.locator('#coopName')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('30 dagen Essentials gratis, zonder creditcard')).toBeVisible();
    await page.locator('#coopName').fill('Trial Plan Coop');
    await page.locator('#coopSlug').fill('trial-plan-coop');
    await page.locator('form button[type="submit"]').click();

    await expect.poll(() => bodies.length).toBe(1);
    expect(bodies[0].plan).toBe('essentials');
  });
});
