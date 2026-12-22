import { test, expect } from '@playwright/test';
import {
  expectFitsWithBanner,
  expectNoFocusZoom,
  showCookieBanner,
} from '../../helpers/mobile-overflow';

// A first visit on an iPhone: cookie banner showing, login fields autofocused.
test.describe('Auth pages on a 390px phone with the cookie banner', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test.beforeEach(async ({ page }) => {
    await showCookieBanner(page);
  });

  test('login: email and password steps do not zoom in on focus', async ({ page }) => {
    await page.goto('/nl/login');
    await expect(page.locator('input[name="email"]')).toBeVisible();
    await expectFitsWithBanner(page);
    await expectNoFocusZoom(page);

    await page.locator('input[name="email"]').fill('admin@zonnecooperatie.be');
    await page.getByRole('button', { name: 'Doorgaan' }).click();
    await page.getByRole('button', { name: 'Gebruik wachtwoord' }).click();
    await expect(page.locator('input[name="password"]')).toBeVisible();
    await expectFitsWithBanner(page);
    await expectNoFocusZoom(page);
  });

  test('register does not zoom in on focus', async ({ page }) => {
    await page.goto('/nl/register');
    await expect(page.locator('input').first()).toBeVisible();
    await expectFitsWithBanner(page);
    await expectNoFocusZoom(page);
  });
});
