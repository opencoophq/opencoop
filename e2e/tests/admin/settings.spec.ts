import { test, expect } from '@playwright/test';
import { enableChargeCards } from '../../helpers/charge-cards';

test.describe('Admin settings', () => {
  test('settings page loads with all sections', async ({ page }) => {
    await page.goto('/nl/dashboard/admin/settings');

    // Wait for settings heading in main content
    await expect(
      page.locator('main').getByRole('heading', { name: 'Instellingen', exact: true }),
    ).toBeVisible({ timeout: 10_000 });

    // Verify key sections
    await expect(page.getByRole('heading', { name: 'Algemene instellingen' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Bankgegevens' })).toBeVisible();
  });

  test('shows the charge-card settings when the feature is on', async ({ page }) => {
    await enableChargeCards();

    await page.goto('/nl/dashboard/admin/settings');

    await expect(page.getByRole('heading', { name: 'Laadpassen', exact: true })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByLabel('Laadpassen inschakelen')).toBeChecked();
    await expect(page.getByLabel('Prijs per pas (incl. btw)')).toHaveValue('6.00');
    await expect(
      page.getByLabel('Prijs vervangpas na verlies of diefstal (incl. btw)'),
    ).toHaveValue('12.00');
    await expect(page.getByLabel('Btw-tarief (%)')).toHaveValue('21');
  });

  test('manages charge card request notification recipients', async ({ page }) => {
    // Test data only: example.com is reserved (RFC 2606).
    const address = `e2e-${Date.now()}@example.com`;

    await page.goto('/nl/dashboard/admin/settings/charge-card-notifications');
    await expect(
      page.locator('main').getByRole('heading', { level: 1, name: 'Meldingen laadpasaanvragen' }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(
      page.getByText('De e-mail bevat geen persoonsgegevens van de aanvrager.', { exact: false }),
    ).toBeVisible();

    const field = page.getByLabel('E-mailadres ontvanger');
    await field.fill('geen-adres');
    await page.getByRole('button', { name: 'Toevoegen' }).click();
    await expect(page.getByRole('alert')).toHaveText(
      'Dit e-mailadres is niet geldig. Controleer het adres en probeer opnieuw.',
    );

    await field.fill(address);
    await page.getByRole('button', { name: 'Toevoegen' }).click();
    await expect(page.getByText(`${address} is toegevoegd.`)).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: address })).toBeVisible();

    await field.fill(address.toUpperCase());
    await page.getByRole('button', { name: 'Toevoegen' }).click();
    await expect(page.getByRole('alert')).toHaveText('Dit e-mailadres staat al in de lijst.');

    await page.getByRole('button', { name: `${address} verwijderen` }).click();
    await expect(page.getByText(`${address} is verwijderd.`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ongedaan maken' })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: address })).toHaveCount(0);
  });
});
