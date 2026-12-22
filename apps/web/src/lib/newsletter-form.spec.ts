import { validateNewsletterForm } from './newsletter-form';
import nl from '../../messages/nl.json';
import en from '../../messages/en.json';
import fr from '../../messages/fr.json';
import de from '../../messages/de.json';

describe('validateNewsletterForm', () => {
  it('requires an email and the consent box', () => {
    expect(validateNewsletterForm({ email: ' ', consent: false })).toEqual([
      'emailEmpty',
      'consent',
    ]);
  });

  it('flags an email that does not look right', () => {
    expect(validateNewsletterForm({ email: 'ada@', consent: true })).toEqual(['emailInvalid']);
  });

  it('accepts a valid email with consent', () => {
    expect(validateNewsletterForm({ email: 'ada@example.com', consent: true })).toEqual([]);
  });
});

describe('newsletter messages', () => {
  const keysOf = (o: object, prefix = ''): string[] =>
    Object.entries(o).flatMap(([k, v]) =>
      typeof v === 'object' ? keysOf(v as object, `${prefix}${k}.`) : [`${prefix}${k}`],
    );

  it('has the same keys in all four languages', () => {
    const base = keysOf(nl.newsletter).sort();
    for (const m of [en, fr, de]) expect(keysOf(m.newsletter).sort()).toEqual(base);
  });

  it('uses the literal Dutch copy for the form title and button', () => {
    expect(nl.newsletter.form.title).toBe('Blijf op de hoogte');
    expect(nl.newsletter.form.submit).toBe('Inschrijven');
  });
});
