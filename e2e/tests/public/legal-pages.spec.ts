import { test, expect } from '@playwright/test';

const DPA_VERSION = '2026-12-01';

const TITLES = {
  terms: {
    nl: 'Algemene Voorwaarden',
    en: 'Terms & Conditions',
    fr: 'Conditions Générales',
    de: 'Allgemeine Geschäftsbedingungen',
  },
  privacy: {
    nl: 'Privacybeleid',
    en: 'Privacy Policy',
    fr: 'Politique de Confidentialité',
    de: 'Datenschutzerklärung',
  },
  dpa: {
    nl: 'Verwerkersovereenkomst',
    en: 'Data Processing Agreement',
    fr: 'Contrat de Sous-traitance',
    de: 'Auftragsverarbeitungsvereinbarung',
  },
} as const;

const LAST_UPDATED = {
  nl: 'Laatst bijgewerkt: 1 december 2026',
  en: 'Last updated: 1 December 2026',
  fr: 'Dernière mise à jour : 1er décembre 2026',
  de: 'Zuletzt aktualisiert: 1. Dezember 2026',
} as const;

type Locale = keyof typeof LAST_UPDATED;
const LOCALES = Object.keys(LAST_UPDATED) as Locale[];

test.describe('Public legal pages', () => {
  for (const kind of ['terms', 'privacy', 'dpa'] as const) {
    for (const locale of LOCALES) {
      test(`/${locale}/${kind} shows the approved title and date`, async ({ page }) => {
        await page.goto(`/${locale}/${kind}`);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(TITLES[kind][locale]);
        await expect(page.getByText(LAST_UPDATED[locale], { exact: true })).toBeVisible();
      });
    }
  }

  for (const locale of LOCALES) {
    test(`/${locale}/dpa links a downloadable PDF`, async ({ page, request }) => {
      await page.goto(`/${locale}/dpa`);
      const href = `/legal/opencoop-dpa-${locale}-${DPA_VERSION}.pdf`;
      const link = page.locator(`a[href="${href}"]`);
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('download', '');

      const response = await request.get(href);
      expect(response.status()).toBe(200);
      expect(response.headers()['content-type']).toContain('application/pdf');
    });
  }
});
