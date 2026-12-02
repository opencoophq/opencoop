/** Billing plan buttons: no em or en dashes (site copy rule); the amount stays a parameter. */
import nl from '../../messages/nl.json';
import en from '../../messages/en.json';
import fr from '../../messages/fr.json';
import de from '../../messages/de.json';

describe.each(Object.entries({ nl, en, fr, de }))('admin.billing buttons (%s)', (_locale, m) => {
  it('have no dashes and keep the {price} parameter', () => {
    for (const text of [m.admin.billing.subscribeYearly, m.admin.billing.subscribeMonthly]) {
      expect(text).not.toMatch(/[–—]/);
      expect(text).toContain('€{price}');
    }
  });
});

const VAT_KEYS = [
  'billingDetailsTitle',
  'billingCountry',
  'billingCountryOutsideEu',
  'vatNumber',
  'vatNumberPlaceholder',
  'vatHintDomestic',
  'vatHintReverseCharge',
  'vatHintEuNoVat',
  'errorVatInvalid',
  'errorVatCheckUnavailable',
  'errorCountryNotSupported',
  'errorCheckoutFailed',
] as const;
const OLAF_KEYS = [
  'errorVatInvalid',
  'errorVatCheckUnavailable',
  'errorCountryNotSupported',
  'errorCheckoutFailed',
] as const;

describe.each(Object.entries({ nl, en, fr, de }))('admin.billing VAT copy (%s)', (_locale, m) => {
  const billing = m.admin.billing as Record<string, unknown>;

  it('has every VAT key as a non-empty string', () => {
    for (const key of VAT_KEYS) {
      expect(typeof billing[key]).toBe('string');
      expect((billing[key] as string).length).toBeGreaterThan(0);
    }
  });

  it('marks the error placeholders for the copywriter', () => {
    for (const key of OLAF_KEYS) {
      expect(billing[key] as string).toMatch(/^\[Olaf\] /);
    }
  });

  it('has no en or em dashes', () => {
    for (const key of VAT_KEYS) {
      expect(billing[key] as string).not.toMatch(/[–—]/);
    }
  });
});
