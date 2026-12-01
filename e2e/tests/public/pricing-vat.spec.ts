import { test, expect } from '@playwright/test';

// Block 3 of the site brief: every amount above €0 says it excludes VAT, in the page language.
const CASES = [
  { locale: 'nl', yearly: 'Jaarlijks', vat: 'excl. btw' },
  { locale: 'en', yearly: 'Yearly', vat: 'excl. VAT' },
  { locale: 'fr', yearly: 'Annuel', vat: 'HTVA' },
  { locale: 'de', yearly: 'Jährlich', vat: 'zzgl. MwSt.' },
];

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

for (const { locale, yearly, vat } of CASES) {
  test(`pricing (${locale}) shows "${vat}" for monthly and yearly prices`, async ({ page }) => {
    await page.goto(`/${locale}/pricing`);
    // Monthly: one mention per paid plan (Essentials, Professional), none for Free.
    await expect(page.getByText(vat, { exact: true })).toHaveCount(2);

    await page.getByRole('button', { name: yearly, exact: true }).click();
    // Yearly: the per-month figure and the yearly total, for both paid plans.
    await expect(page.getByText(vat, { exact: true })).toHaveCount(2);
    await expect(page.getByText(new RegExp(`€399.*\\(${escape(vat)}\\)`))).toBeVisible();
    await expect(page.getByText(new RegExp(`€899.*\\(${escape(vat)}\\)`))).toBeVisible();
  });
}
