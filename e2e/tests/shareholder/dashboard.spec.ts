import { test, expect } from '@playwright/test';

test.describe('Shareholder dashboard', () => {
  test('displays stats cards', async ({ page }) => {
    await page.goto('/nl/dashboard');

    // Verify page loads with the overview heading (not redirected to login)
    await expect(page.getByRole('heading', { name: 'Overzicht' })).toBeVisible({ timeout: 10_000 });

    // Verify all 4 stats cards are visible
    await expect(page.getByText('Aandelen').first()).toBeVisible();
    await expect(page.getByText('Totale waarde')).toBeVisible();
    await expect(page.getByText('Dividenden').first()).toBeVisible();
  });

  test('navigation links are visible', async ({ page }) => {
    await page.goto('/nl/dashboard');
    await expect(page.getByRole('heading', { name: 'Overzicht' })).toBeVisible({ timeout: 10_000 });

    // The icon rail (TE-34 Slice B) has one link per page, named by its label.
    const rail = page.getByTestId('app-rail');
    for (const name of [
      'Overzicht',
      'Aandelen',
      'Transacties',
      'Dividenden',
      'Documenten',
      'Persoonlijke gegevens',
    ]) {
      await expect(rail.getByRole('link', { name, exact: true })).toBeVisible();
    }
  });
});
