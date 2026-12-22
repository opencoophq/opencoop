import { test, expect, type Page } from '@playwright/test';

// One Day/Night preference for the whole site (next-themes, storage key oc-theme).
// It follows prefers-color-scheme until the visitor picks a mode with the switch.

const root = (page: Page) => page.locator('html');

// The theme next-themes applied while the HTML was parsed, before first paint.
async function themeAtFirstParse(page: Page, path: string) {
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      (window as unknown as { __ocTheme?: string }).__ocTheme =
        document.documentElement.dataset.theme;
    });
  });
  await page.goto(path);
  return page.evaluate(() => (window as unknown as { __ocTheme?: string }).__ocTheme);
}

test.describe('Day and Night follow the browser by default', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`prefers-color-scheme: ${scheme} on public, auth and error pages`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      for (const path of ['/nl', '/nl/pricing', '/nl/login', '/nl/privacy']) {
        expect(await themeAtFirstParse(page, path), path).toBe(scheme);
        await expect(root(page)).toHaveClass(new RegExp(`\\b${scheme}\\b`));
        expect(await page.evaluate(() => localStorage.getItem('oc-theme')), path).toBeNull();
      }
      // Next renders 404s on the client from an empty shell (its color-scheme meta follows
      // the OS), so check the theme once the page is there rather than at first parse.
      await page.goto('/nl/no-such-coop-xyz');
      await expect(page.getByTestId('locale-not-found')).toBeVisible({ timeout: 15_000 });
      await expect(root(page)).toHaveAttribute('data-theme', scheme);
    });
  }
});

test('the switch persists in oc-theme across pages and reloads', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/nl');
  const toggle = page.locator('header [data-theme-toggle]');
  await expect(root(page)).toHaveAttribute('data-theme', 'dark');
  await expect(toggle).toHaveAccessibleName('Schakel naar lichte modus');
  await toggle.click();
  await expect(root(page)).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => localStorage.getItem('oc-theme'))).toBe('light');

  // Client-side navigation to another public page keeps the choice.
  await page.locator('#demo').click();
  await expect(page).toHaveURL(/\/nl\/demo$/);
  await expect(root(page)).toHaveAttribute('data-theme', 'light');

  // A full load of an auth page applies it before first paint, despite the dark OS setting.
  expect(await themeAtFirstParse(page, '/nl/login')).toBe('light');
  await expect(page.locator('header [data-theme-toggle]')).toHaveAccessibleName(
    'Schakel naar donkere modus',
  );
});

test('a dashboard choice saved under the old key carries over once', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('theme', 'dark');
      sessionStorage.setItem('seeded', '1');
    }
  });
  expect(await themeAtFirstParse(page, '/nl/pricing')).toBe('dark');
  expect(await page.evaluate(() => localStorage.getItem('oc-theme'))).toBe('dark');
});

test.describe('new OpenCoop logo', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`shows the ${scheme} lockup on key public and auth routes`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const lockup = `/home/lockup-horizontal-${scheme}.svg`;
      for (const path of [
        '/nl',
        '/en/pricing',
        '/fr/contact',
        '/de/privacy',
        '/nl/login',
        '/nl/register',
      ]) {
        await page.goto(path);
        await expect(
          page.locator(`header img[src="${lockup}"]:visible`).first(),
          path,
        ).toBeVisible();
        await expect(page.locator('img[src="/logo.png"], img[src="/logo-icon.png"]')).toHaveCount(
          0,
        );
      }
    });
  }
});

test('drawer shares the header switch, restores focus and closes at desktop width', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/nl');
  const menu = page.getByRole('button', { name: 'Menu openen' });
  await menu.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Schakel naar donkere modus' }).click();
  await expect(dialog.getByText('Lichte modus')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await menu.click();
  await page.setViewportSize({ width: 900, height: 844 });
  await expect(dialog).toBeHidden();
  await expect(page.locator('header nav')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(900);
});
