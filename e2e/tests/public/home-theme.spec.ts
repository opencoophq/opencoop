import { test, expect } from '@playwright/test';

test('URL previews override saved appearance without changing the app theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/nl');
  const root = page.locator('html');
  const toggle = page.locator('header [data-theme-toggle]');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  const appTheme = await page.evaluate(() => localStorage.getItem('theme'));
  await toggle.click();
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(toggle).toHaveAccessibleName('Schakel naar donkere modus');
  await page.goto('/nl?theme=dark');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('header img:visible')).toHaveAttribute(
    'src',
    '/home/lockup-horizontal-dark.svg',
  );
  expect(await page.evaluate(() => localStorage.getItem('oc-theme'))).toBe('light');
  expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe(appTheme);
  await page.locator('#demo').click();
  await expect(page).toHaveURL(/\/nl\/demo$/);
  await expect(root).not.toHaveAttribute('data-theme', /light|dark/);
});

test('drawer shares the header switch, restores focus and closes at desktop width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/nl?theme=light');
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
