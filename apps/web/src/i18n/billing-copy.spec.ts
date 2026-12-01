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
