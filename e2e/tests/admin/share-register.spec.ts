import { test, expect } from '@playwright/test';
import {
  backfillDemoRegister,
  demoCoopId,
  formalRegisterEnabled,
  setFormalRegister,
} from '../../helpers/share-register';

test.describe('Admin share register', () => {
  let coopId: string;
  let wasEnabled: boolean;

  test.beforeAll(async () => {
    // ts-node start-up plus the backfill can take longer than the default 30 s.
    test.setTimeout(150_000);
    coopId = await demoCoopId();
    wasEnabled = await formalRegisterEnabled(coopId);
    // The API refuses the flag until the register is initialised.
    backfillDemoRegister();
    await setFormalRegister(coopId, true);
  });

  test.afterAll(async () => {
    if (coopId !== undefined && wasEnabled !== undefined) {
      await setFormalRegister(coopId, wasEnabled);
    }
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
    // The backfilled register has members: at least one member row renders.
    await expect(
      page.getByRole('button', { name: /^Toon inschrijvingen van / }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Volledig register downloaden (PDF)' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Afstemming' })).toBeVisible();
  });

  test('is listed in the admin navigation once the flag is on', async ({ page }) => {
    // The app shell lists the register in the Aandeelhouders section's sidebar.
    await page.goto('/nl/dashboard/admin/shareholders');
    await expect(page.getByRole('link', { name: 'Aandelenregister' })).toBeVisible({
      timeout: 10_000,
    });
  });
});
