import { test, expect } from '@playwright/test';
import {
  PHONE_VIEWPORTS,
  expectFitsWithBanner,
  expectNoFocusZoom,
  expectNoHorizontalOverflow,
  showCookieBanner,
} from '../../helpers/mobile-overflow';

const ROUTES = [
  '/nl/dashboard/admin',
  '/nl/dashboard/admin/shareholders',
  '/nl/dashboard/admin/transactions',
  '/nl/dashboard/admin/share-classes',
  '/nl/dashboard/admin/projects',
  '/nl/dashboard/admin/dividends',
  '/nl/dashboard/admin/meetings',
  '/nl/dashboard/admin/messages',
  '/nl/dashboard/admin/bank-import',
  '/nl/dashboard/admin/reports',
  '/nl/dashboard/admin/settings',
  '/nl/dashboard/admin/billing',
  '/nl/dashboard/admin/team',
  '/nl/dashboard/admin/volunteers',
  '/nl/dashboard/admin/changelog',
];

for (const viewport of PHONE_VIEWPORTS) {
  test.describe(`Admin pages fit a ${viewport.width}px phone`, () => {
    test.use({ viewport });

    for (const route of ROUTES) {
      test(route, async ({ page }) => {
        await expectNoHorizontalOverflow(page, route);
      });
    }
  });
}

// A first visit on an iPhone: the cookie banner still shows over the dashboard.
test.describe('Admin dashboard on a 390px phone with the cookie banner', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  for (const route of ['/nl/dashboard/admin', '/nl/dashboard/admin/shareholders']) {
    test(route, async ({ page }) => {
      await showCookieBanner(page);
      await page.goto(route);
      await expect(page.locator('main')).toBeVisible({ timeout: 10_000 });
      await page.waitForLoadState('networkidle');
      await expectFitsWithBanner(page);
      await expectNoFocusZoom(page);
      await expect(page.getByTestId('app-view')).not.toContainText(/\b(NaN|null|undefined)\b/);
    });
  }
});
