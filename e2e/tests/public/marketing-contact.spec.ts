import { test, expect } from '@playwright/test';

// Block 1 of the site brief: hero actions, Bronsgroen proof, contact page, company line.
test.describe('Marketing home and contact page', () => {
  test('home hero has one primary action, the demo and a contact link', async ({ page }) => {
    await page.goto('/nl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'nl');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Aandeelhoudersbeheer voor coöperaties',
    );
    await expect(page.getByRole('link', { name: 'Probeer de demo' }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Plan een gesprek' }).first()).toBeVisible();
    await expect(page.getByText('Open source onder AGPL-3.0.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Live bij Bronsgroen' })).toBeVisible();
    await expect(page.getByText(/beheert 731 aandeelhouders met OpenCoop/)).toBeVisible();
    await expect(
      page.getByText('OpenCoop is een product van Armlab BV (BE0899.277.201), Bilzen-Hoeselt.'),
    ).toBeVisible();
  });

  test('/nl/contact is the contact page, not a coop login', async ({ page }) => {
    const response = await page.goto('/nl/contact');
    expect(response?.status()).toBe(200);
    expect(page.url()).toMatch(/\/nl\/contact$/);
    await expect(page).toHaveTitle('Plan een gesprek | OpenCoop');
    await expect(page.getByRole('heading', { level: 1, name: 'Plan een gesprek' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Wie zit er achter OpenCoop?' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'support@opencoop.be' })).toHaveAttribute(
      'href',
      'mailto:support@opencoop.be',
    );
  });

  test('a contact request without a message is accepted', async ({ page }) => {
    await page.goto('/en/contact');
    await page.getByLabel(/^Name/).fill('E2E Contact');
    await page.getByLabel(/^Email/).fill('e2e-contact@example.com');
    await page.getByLabel(/^Cooperative or organisation/).fill('E2E Coop');
    await page.getByLabel('What would you like to talk about?').selectOption('migration');
    await page.getByRole('button', { name: 'Send request' }).click();
    await expect(
      page.getByText('Thank you. We will contact you within 2 working days to pick a time.'),
    ).toBeVisible({ timeout: 15_000 });
  });
});
