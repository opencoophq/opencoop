import { test, expect } from '@playwright/test';
import { enableFormalRegister } from '../../helpers/share-register';

test.describe('Admin share register', () => {
  test.beforeAll(async () => {
    await enableFormalRegister();
  });

  test('shows the register on a reference date with class totals and members', async ({ page }) => {
    await page.goto('/nl/dashboard/admin/register');

    await expect(
      page.locator('main').getByRole('heading', { name: 'Aandelenregister', level: 1 }),
    ).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText('Laatste volgnummer')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Vennoten' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Volledig register downloaden (PDF)' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Afstemming' })).toBeVisible();
  });

  test('is listed in the admin navigation once the flag is on', async ({ page }) => {
    await page.goto('/nl/dashboard/admin');
    await expect(page.getByRole('link', { name: 'Aandelenregister' })).toBeVisible({
      timeout: 10_000,
    });
  });
});
