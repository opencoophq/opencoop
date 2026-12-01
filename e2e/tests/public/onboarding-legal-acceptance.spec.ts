import { test, expect, type Page } from '@playwright/test';

async function fillAccount(page: Page) {
  await page.locator('#email').fill('legal-acceptance@example.com');
  await page.locator('#password').fill('Sup3rSecret!pw');
  await page.locator('#confirmPassword').fill('Sup3rSecret!pw');
}

test.describe('Onboarding - legal acceptance (Terms + DPA)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/nl/onboarding');
    await expect(page.locator('#email')).toBeVisible({ timeout: 15_000 });
  });

  test('shows one unchecked control with authority wording and correct links', async ({ page }) => {
    const checkbox = page.getByTestId('accept-terms-dpa');
    await expect(checkbox).toBeVisible();
    await expect(checkbox).not.toBeChecked();

    const group = page.getByTestId('accept-terms-dpa-group');
    await expect(group).toContainText('verklaar bevoegd te zijn om de Coöperatie te verbinden');

    await expect(page.getByTestId('accept-terms-dpa-terms-link')).toHaveAttribute(
      'href',
      /\/terms$/,
    );
    await expect(page.getByTestId('accept-terms-dpa-dpa-link')).toHaveAttribute('href', /\/dpa$/);
    await expect(page.getByTestId('accept-terms-dpa-pdf-link')).toHaveAttribute(
      'href',
      '/legal/opencoop-dpa-nl-2026-12-01.pdf',
    );
    for (const id of ['terms-link', 'dpa-link', 'dpa-pdf-link']) {
      const link = page.getByTestId(`accept-terms-dpa-${id}`);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', /noopener/);
    }
  });

  test('blocks submit while unchecked and sends both flags once checked', async ({ page }) => {
    const bodies: Record<string, unknown>[] = [];
    await page.route('**/auth/onboarding', async (route) => {
      bodies.push(route.request().postDataJSON());
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'stubbed' }),
      });
    });

    await fillAccount(page);
    await page.locator('form button[type="submit"]').click();

    await expect(
      page.getByRole('alert').filter({ hasText: 'verwerkersovereenkomst' }),
    ).toBeVisible();
    // Still on the account step, nothing sent.
    await expect(page.locator('#email')).toBeVisible();
    expect(bodies).toHaveLength(0);

    await page.getByTestId('accept-terms-dpa').click();
    await expect(page.getByTestId('accept-terms-dpa')).toBeChecked();
    await page.locator('form button[type="submit"]').click();

    await expect(page.locator('#coopName')).toBeVisible({ timeout: 10_000 });
    await page.locator('#coopName').fill('Legal Test Coop');
    await page.locator('#coopSlug').fill('legal-test-coop');
    await page.locator('form button[type="submit"]').click();

    await expect.poll(() => bodies.length).toBe(1);
    expect(bodies[0].termsAccepted).toBe(true);
    expect(bodies[0].dpaAccepted).toBe(true);
  });
});
