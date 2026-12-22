import { test, expect } from '@playwright/test';

// Block 4 of the site brief. No test here reaches Brevo: the browser tests stub the
// API call, and CI runs the API without NEWSLETTER_BREVO_API_KEY (signup disabled).
const API_URL = process.env.API_URL || 'http://localhost:3001';

// The consent label also contains the words "e-mailadres", so the email field is
// found by role and exact name, not by label text.
test.describe('Newsletter signup', () => {
  // CI runs the API without the Brevo settings, so /newsletter/status says disabled.
  // The form tests below stub it as enabled; the next test checks the real answer.
  test('the form stays hidden while the API reports the signup as disabled', async ({
    page,
    request,
  }) => {
    const status = await request.get(`${API_URL}/newsletter/status`);
    expect(await status.json()).toEqual({ enabled: false });
    await page.goto('/nl');
    await expect(
      page.getByRole('heading', { name: 'Alles voor modern coöperatief beheer' }),
    ).toBeVisible();
    await expect(
      page.locator('footer').getByRole('heading', { name: 'Blijf op de hoogte' }),
    ).toHaveCount(0);
  });

  test.describe('when the signup is configured', () => {
    test.beforeEach(async ({ page }) => {
      await page.route('**/newsletter/status', (route) =>
        route.fulfill({ status: 200, json: { enabled: true } }),
      );
    });

    test('footer form shows the literal errors and an unticked consent box', async ({ page }) => {
      await page.goto('/nl');
      const footer = page.locator('footer');
      await expect(footer.getByRole('heading', { name: 'Blijf op de hoogte' })).toBeVisible();
      await expect(footer.getByRole('checkbox')).not.toBeChecked();
      await footer.getByRole('button', { name: 'Inschrijven' }).click();
      await expect(footer.getByText('Vul een e-mailadres in.')).toBeVisible();
      await expect(footer.getByText('Bevestig dat u de nieuwsbrief wilt ontvangen.')).toBeVisible();
      await expect(
        footer.getByRole('link', { name: 'privacybeleid', exact: true }),
      ).toHaveAttribute('href', '/nl/privacy');
    });

    test('a valid signup sends language and source, then shows the check-your-inbox page', async ({
      page,
    }) => {
      let body: Record<string, unknown> | null = null;
      await page.route('**/newsletter/subscriptions', async (route) => {
        body = route.request().postDataJSON();
        await route.fulfill({ status: 202, json: { status: 'pending_confirmation' } });
      });
      await page.goto('/de');
      const footer = page.locator('footer');
      await footer
        .getByRole('textbox', { name: 'E-Mail-Adresse', exact: true })
        .fill('e2e-newsletter@example.com');
      await footer.getByRole('checkbox').check();
      await footer.getByRole('button', { name: 'Anmelden' }).click();
      await expect(page).toHaveURL(/\/de\/nieuwsbrief\/bevestig$/);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Schauen Sie in Ihr Postfach',
      );
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
      expect(body).toEqual({
        email: 'e2e-newsletter@example.com',
        consent: true,
        locale: 'de',
        source: 'website-footer',
      });
    });

    test('the guide form uses source website-gids', async ({ page }) => {
      let body: Record<string, unknown> | null = null;
      await page.route('**/newsletter/subscriptions', async (route) => {
        body = route.request().postDataJSON();
        await route.fulfill({ status: 202, json: { status: 'pending_confirmation' } });
      });
      await page.goto('/nl/blog/testgids');
      const form = page.locator('article');
      await form
        .getByRole('textbox', { name: 'E-mailadres', exact: true })
        .fill('e2e-gids@example.com');
      await form.getByRole('checkbox').check();
      await form.getByRole('button', { name: 'Inschrijven' }).click();
      await expect(page).toHaveURL(/\/nl\/nieuwsbrief\/bevestig$/);
      expect(body).toMatchObject({ locale: 'nl', source: 'website-gids' });
    });

    test('the confirmed page is noindex and uses the approved copy', async ({ page }) => {
      await page.goto('/en/nieuwsbrief/bevestigd');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('You are subscribed');
      await expect(page.getByRole('link', { name: 'guides', exact: true })).toHaveAttribute(
        'href',
        '/en/blog',
      );
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    });
  });

  test('the API refuses a signup without consent', async ({ request }) => {
    const res = await request.post(`${API_URL}/newsletter/subscriptions`, {
      data: { email: 'e2e@example.com', consent: false, locale: 'nl', source: 'website-footer' },
    });
    expect(res.status()).toBe(400);
  });
});
