import { test, expect, type Page } from '@playwright/test';

// TE-34 Slice B: the logged-in app shell. One Day/Night preference for the whole site
// (next-themes, storage key oc-theme), the rail, sidebar drawer, phone tab bar and Cmd+K.

const root = (page: Page) => page.locator('html');
const shell = (page: Page) => page.getByTestId('app-shell');

async function open(page: Page, path = '/nl/dashboard/admin') {
  await page.goto(path);
  await expect(shell(page)).toBeVisible({ timeout: 20_000 });
}

async function themeKeys(page: Page) {
  return page.evaluate(() =>
    Object.keys(localStorage).filter((k) => /theme/i.test(k) || /dark|light/.test(localStorage[k])),
  );
}

test.describe('Day and Night in the app', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`follows prefers-color-scheme: ${scheme} and stores nothing`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page);
      await expect(root(page)).toHaveAttribute('data-theme', scheme);
      await expect(root(page)).toHaveClass(new RegExp(`\\b${scheme}\\b`));
      expect(await page.evaluate(() => localStorage.getItem('oc-theme'))).toBeNull();
      expect(await themeKeys(page)).toEqual([]);
    });
  }

  test('the 36x36 rail toggle persists in oc-theme only, across reloads', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await open(page);
    const toggle = page.getByTestId('app-rail').locator('[data-theme-toggle]');
    await expect(toggle).toHaveAccessibleName('Schakel naar lichte modus');
    const box = await toggle.boundingBox();
    expect([Math.round(box!.width), Math.round(box!.height)]).toEqual([36, 36]);

    await toggle.click();
    await expect(root(page)).toHaveAttribute('data-theme', 'light');
    expect(await page.evaluate(() => localStorage.getItem('oc-theme'))).toBe('light');
    expect(await themeKeys(page)).toEqual(['oc-theme']);

    await page.reload();
    await expect(shell(page)).toBeVisible({ timeout: 20_000 });
    await expect(root(page)).toHaveAttribute('data-theme', 'light');
    await expect(page.getByTestId('app-rail').locator('[data-theme-toggle]')).toHaveAccessibleName(
      'Schakel naar donkere modus',
    );

    // Shift+T switches back.
    await page.locator('body').press('Shift+T');
    await expect(root(page)).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate(() => localStorage.getItem('oc-theme'))).toBe('dark');
  });
});

test.describe('Desktop shell', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('rail and contextual sidebar navigate', async ({ page }) => {
    await open(page);
    const rail = page.getByTestId('app-rail');
    await expect(page.getByTestId('app-tabbar')).toBeHidden();
    await expect(page.getByTestId('app-status')).toBeVisible();

    await rail.getByRole('link', { name: 'Aandelen en transacties' }).click();
    await expect(page).toHaveURL(/\/nl\/dashboard\/admin\/transactions$/);
    await expect(rail.getByRole('link', { name: 'Aandelen en transacties' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    const sidebar = page.locator('#oc-side');
    await expect(sidebar).toBeVisible();
    await sidebar.getByRole('link', { name: 'Aandelenklassen' }).click();
    await expect(page).toHaveURL(/\/nl\/dashboard\/admin\/share-classes$/);
    await expect(page.getByRole('navigation', { name: 'Kruimelpad' })).toContainText(
      'Aandelenklassen',
    );

    // [ collapses the sidebar.
    await page.locator('body').press('[');
    await expect(sidebar).toBeHidden();
    await page.locator('body').press('[');
    await expect(sidebar).toBeVisible();
  });

  test('the account menu has one compact language row, reachable by keyboard', async ({ page }) => {
    await open(page);
    await page.getByTestId('account-menu').click();
    const menu = page.getByRole('menu');
    const langs = menu.getByRole('group', { name: 'Taal' });
    const names = ['Nederlands', 'English', 'Français', 'Deutsch'];
    for (const [i, name] of names.entries()) {
      const item = langs.getByRole('menuitemradio', { name });
      await expect(item).toHaveText(['NL', 'EN', 'FR', 'DE'][i]);
      await expect(item).toHaveAttribute('aria-checked', i === 0 ? 'true' : 'false');
    }
    // The old section with a "Taal" heading and four full rows is gone.
    await expect(menu.locator('.oc-menu-label')).toHaveCount(0);
    await expect(menu.getByRole('menuitem', { name: 'Uitloggen' })).toBeVisible();

    // Keyboard: End lands on the last code (DE), Enter switches the language.
    await page.keyboard.press('End');
    await expect(langs.getByRole('menuitemradio', { name: 'Deutsch' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/de\/dashboard\/admin$/);
  });

  test('Cmd+K and Ctrl+K open the palette; it filters, navigates and closes', async ({ page }) => {
    await open(page);
    for (const combo of ['Meta+k', 'Control+k']) {
      await page.keyboard.press(combo);
      const palette = page.getByTestId('command-palette');
      await expect(palette).toBeVisible();
      await expect(palette.getByRole('combobox')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(palette).toBeHidden();
    }

    await page.getByTestId('search-trigger').click();
    const palette = page.getByTestId('command-palette');
    await palette.getByRole('combobox').fill('dividend');
    await expect(palette.getByRole('option', { name: /Dividenden/ }).first()).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/nl\/dashboard\/admin\/dividends$/);
    await expect(palette).toBeHidden();

    await page.keyboard.press('Meta+k');
    await palette.getByRole('combobox').fill('zzqqxx');
    await expect(palette).toContainText('Geen resultaten voor "zzqqxx"');
  });

  test('the palette finds shareholders by name', async ({ page }) => {
    await open(page);
    await page.keyboard.press('Meta+k');
    const palette = page.getByTestId('command-palette');
    await palette.getByRole('combobox').fill('Peeters');
    const hit = palette.getByRole('option', { name: /Jan Peeters/ });
    await expect(hit).toBeVisible();
    await hit.click();
    await expect(page).toHaveURL(/\/nl\/dashboard\/admin\/shareholders\/[^/]+$/);
  });

  test('G then A, D, I jump to Aandeelhouders, Dividenden, Bank import', async ({ page }) => {
    await open(page);
    for (const [key, path] of [
      ['a', 'shareholders'],
      ['d', 'dividends'],
      ['i', 'bank-import'],
    ] as const) {
      await page.locator('body').press('g');
      await page.locator('body').press(key);
      await expect(page).toHaveURL(new RegExp(`/nl/dashboard/admin/${path}$`));
    }
  });
});

test.describe('Tablet shell', () => {
  test.use({ viewport: { width: 820, height: 1180 } });

  test('the sidebar is a drawer opened from the top bar', async ({ page }) => {
    await open(page, '/nl/dashboard/admin/transactions');
    await expect(page.getByTestId('app-rail')).toBeVisible();
    await expect(page.getByTestId('app-tabbar')).toBeHidden();
    const sidebar = page.locator('#oc-side');
    await expect(sidebar).toBeHidden();
    await page.getByRole('button', { name: 'Weergaven openen' }).click();
    await expect(sidebar).toBeVisible();
    await sidebar.getByRole('link', { name: 'Projecten' }).click();
    await expect(page).toHaveURL(/\/nl\/dashboard\/admin\/projects$/);
    await expect(sidebar).toBeHidden();
  });

  test('the drawer takes focus, keeps Tab inside, and Esc returns focus to its button', async ({
    page,
  }) => {
    await open(page, '/nl/dashboard/admin/transactions');
    const toggle = page.getByRole('button', { name: 'Weergaven openen' });
    const sidebar = page.locator('#oc-side');
    await toggle.click();
    await expect(sidebar).toBeVisible();
    const inside = () => page.evaluate(() => !!document.activeElement?.closest('#oc-side'));
    await expect.poll(inside).toBe(true);
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      expect(await inside()).toBe(true);
    }
    // Row and app shortcuts stand down behind the modal drawer.
    for (const key of ['j', 'k', '[', '?']) await page.keyboard.press(key);
    expect(await inside()).toBe(true);
    await expect(sidebar).toBeVisible();
    await expect(page.locator('.oc-shell')).toHaveAttribute('data-insp-open', 'false');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(sidebar).toBeHidden();
    await expect(toggle).toBeFocused();
  });
});

test.describe('Phone shell', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('bottom tab bar and the Meer sheet replace the rail', async ({ page }) => {
    await open(page);
    await expect(page.getByTestId('app-rail')).toBeHidden();
    await expect(page.getByTestId('app-status')).toBeHidden();
    const tabs = page.getByTestId('app-tabbar');
    await expect(tabs).toBeVisible();
    for (const name of ['Overzicht', 'Leden', 'Dividend', 'Bank', 'Meer']) {
      const target = tabs.getByRole(name === 'Meer' ? 'button' : 'link', { name });
      await expect(target).toBeVisible();
      const box = await target.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }

    await tabs.getByRole('link', { name: 'Leden' }).click();
    await expect(page).toHaveURL(/\/nl\/dashboard\/admin\/shareholders$/);

    await tabs.getByRole('button', { name: 'Meer' }).click();
    const sheet = page.getByTestId('more-sheet');
    await expect(sheet).toBeVisible();
    await sheet.getByRole('link', { name: 'Rapporten' }).click();
    await expect(page).toHaveURL(/\/nl\/dashboard\/admin\/reports$/);
    await expect(sheet).toBeHidden();
  });

  test('the Meer sheet offers language, add account and logout', async ({ page }) => {
    await open(page);
    await page.getByTestId('app-tabbar').getByRole('button', { name: 'Meer' }).click();
    const sheet = page.getByTestId('more-sheet');
    for (const name of ['Nederlands', 'English', 'Français', 'Deutsch']) {
      await expect(sheet.getByRole('button', { name })).toBeVisible();
    }
    await expect(sheet.getByRole('link', { name: 'Account toevoegen' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Uitloggen' })).toBeVisible();

    await sheet.getByRole('button', { name: 'English' }).click();
    await expect(page).toHaveURL(/\/en\/dashboard\/admin$/);
  });
});

test.describe('Bank import', () => {
  test('a coop without bank lines can pick its bank before the first upload', async ({ page }) => {
    await page.route('**/bank-transactions', (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
        : route.continue(),
    );
    await open(page, '/nl/dashboard/admin/bank-import');
    const empty = page.locator('.oc-empty');
    await expect(empty).toBeVisible();
    const bank = empty.getByRole('combobox', { name: 'Selecteer bank' });
    await expect(bank).toBeVisible();
    await bank.click();
    await page.getByRole('option', { name: 'KBC' }).click();
    await expect(bank).toHaveText(/KBC/);
    await expect(empty.getByRole('button', { name: 'CSV uploaden' })).toBeVisible();
  });
});
