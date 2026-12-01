import { readFileSync } from 'fs';
import { join } from 'path';
import { PLAN_PRICES } from './plan-pricing';

const WEB_ROOT = join(__dirname, '..', '..');
const LOCALES = ['en', 'nl', 'fr', 'de'];

function readMessages(locale: string) {
  return JSON.parse(readFileSync(join(WEB_ROOT, 'messages', `${locale}.json`), 'utf8'));
}

describe('PLAN_PRICES', () => {
  it('holds the published amounts', () => {
    expect(PLAN_PRICES.ESSENTIALS).toEqual({ monthly: 39, yearly: 399, yearlyPerMonth: 33 });
    expect(PLAN_PRICES.PROFESSIONAL).toEqual({ monthly: 89, yearly: 899, yearlyPerMonth: 75 });
  });

  it.each(LOCALES)('matches the pricing.* amounts in messages/%s.json', (locale) => {
    const pricing = readMessages(locale).pricing;
    for (const [key, plan] of [
      ['essentials', PLAN_PRICES.ESSENTIALS],
      ['professional', PLAN_PRICES.PROFESSIONAL],
    ] as const) {
      expect(pricing[key].priceMonthly).toBe(String(plan.monthly));
      expect(pricing[key].priceYearly).toBe(String(plan.yearly));
      expect(pricing[key].priceYearlyPerMonth).toBe(String(plan.yearlyPerMonth));
    }
  });
});

describe('admin billing page amounts', () => {
  const source = readFileSync(
    join(WEB_ROOT, 'src', 'app', '[locale]', 'dashboard', 'admin', 'billing', 'page.tsx'),
    'utf8',
  );

  it('reads every subscribe amount from PLAN_PRICES', () => {
    expect(source).toContain("from '@/lib/plan-pricing'");
    expect(source).toContain('PLAN_PRICES.ESSENTIALS.yearly');
    expect(source).toContain('PLAN_PRICES.ESSENTIALS.monthly');
    expect(source).toContain('PLAN_PRICES.PROFESSIONAL.yearly');
    expect(source).toContain('PLAN_PRICES.PROFESSIONAL.monthly');
  });

  it('has no hardcoded price literal', () => {
    expect(source).not.toMatch(/price:\s*['"`]\d+['"`]/);
    expect(source).not.toMatch(/['"`](390|890|399|899|39|89)['"`]/);
  });
});
