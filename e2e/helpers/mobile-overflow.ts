import { expect, type Page } from '@playwright/test';

// iPhone mini / SE (375) and iPhone 12-16 (390) widths.
export const PHONE_VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 390, height: 844 },
];

const COOKIE_NOTICE_KEY = 'opencoop-cookie-notice-dismissed';

/** Shows the cookie banner again, as on a first visit, for every page this test opens. */
export async function showCookieBanner(page: Page) {
  await page.addInitScript((key) => localStorage.removeItem(key), COOKIE_NOTICE_KEY);
}

/**
 * Fails when a form field is smaller than 16px. iOS Safari zooms in when such a
 * field gets focus (the login fields autofocus), and a client-side redirect keeps
 * that zoom: the dashboard then opens zoomed in and shifted until a reload.
 */
export async function expectNoFocusZoom(page: Page) {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll('input, textarea, select')]
      .filter((el) => {
        const type = el.getAttribute('type');
        if (type && ['checkbox', 'radio', 'hidden', 'file', 'submit', 'button'].includes(type)) {
          return false;
        }
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      })
      .map((el) => ({
        field: `<${el.tagName.toLowerCase()} name="${el.getAttribute('name') ?? ''}">`,
        size: parseFloat(getComputedStyle(el).fontSize),
      }))
      .filter((f) => f.size < 16),
  );
  expect(small, `fields under 16px zoom iOS Safari in on focus`).toEqual([]);
}

/** Fails when the page or the cookie banner is wider than the screen. */
export async function expectFitsWithBanner(page: Page) {
  const banner = page.getByRole('button', { name: 'OK', exact: true });
  await expect(banner).toBeVisible();
  const r = await page.evaluate(() => ({
    width: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  expect(r.scrollWidth, 'page is wider than the screen').toBeLessThanOrEqual(r.width);
  const box = (await banner.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(r.width);
}

/**
 * Fails when a page is wider than the phone screen. On iOS Safari such a page
 * widens the layout viewport, so the whole dashboard (fixed top bar included)
 * shifts and clips at the left edge.
 */
export async function expectNoHorizontalOverflow(page: Page, route: string) {
  await page.goto(route);
  await expect(page.locator('main')).toBeVisible({ timeout: 10_000 });
  await page.waitForLoadState('networkidle');

  const result = await page.evaluate(() => {
    const width = window.innerWidth;
    const offenders: string[] = [];
    for (const el of document.querySelectorAll('main *')) {
      const r = el.getBoundingClientRect();
      const parent = el.parentElement!.getBoundingClientRect();
      // Report the element that sticks out of an in-bounds parent: that is the culprit.
      if (r.width > 0 && r.right > width + 1 && parent.right <= width + 1) {
        offenders.push(
          `<${el.tagName.toLowerCase()} class="${el.getAttribute('class') ?? ''}"> right=${Math.round(r.right)}`,
        );
      }
    }
    // The app shell scrolls inside its view panel, not the page: measure both.
    const view = document.querySelector('[data-testid="app-view"]');
    const viewOverflow = view ? view.scrollWidth - view.clientWidth : 0;
    return {
      overflow: Math.max(document.documentElement.scrollWidth - width, viewOverflow),
      offenders: offenders.slice(0, 5),
    };
  });

  expect(
    result.overflow,
    `${route} overflows by ${result.overflow}px:\n${result.offenders.join('\n')}`,
  ).toBeLessThanOrEqual(0);
}
