import { getCopy } from './email-copy';
import { EmailProcessor } from './email.processor';

/** Final copy for the 3-D Secure email (#357). No placeholder text may ship. */
const FINAL_COPY: Record<'nl' | 'en' | 'fr' | 'de', Record<string, string>> = {
  nl: {
    subject: '{coopName}: bevestig uw betaling',
    heading: 'Uw betaling wacht op een bevestiging.',
    body: 'Uw bank vraagt een extra bevestiging voor de betaling van het abonnement van {coopName}, bijvoorbeeld in uw bankapp. Bevestig de betaling zodat het abonnement kan doorlopen.',
    button: 'Betaling bevestigen',
  },
  en: {
    subject: '{coopName}: confirm your payment',
    heading: 'Your payment needs confirmation.',
    body: 'Your bank is asking for an extra confirmation of the subscription payment for {coopName}, for example in your banking app. Confirm the payment so the subscription can continue.',
    button: 'Confirm payment',
  },
  fr: {
    // U+00A0 before the colon, French typography.
    subject: '{coopName} : confirmez votre paiement',
    heading: 'Votre paiement doit être confirmé.',
    body: "Votre banque demande une confirmation supplémentaire pour le paiement de l'abonnement de {coopName}, par exemple dans votre application bancaire. Confirmez le paiement afin que l'abonnement puisse se poursuivre.",
    button: 'Confirmer le paiement',
  },
  de: {
    subject: '{coopName}: Bestätigen Sie Ihre Zahlung',
    heading: 'Ihre Zahlung muss bestätigt werden.',
    body: 'Ihre Bank verlangt eine zusätzliche Bestätigung für die Abonnementzahlung von {coopName}, zum Beispiel in Ihrer Banking-App. Bestätigen Sie die Zahlung, damit das Abonnement weiterlaufen kann.',
    button: 'Zahlung bestätigen',
  },
};

describe('payment-action-required email copy', () => {
  const languages = Object.keys(FINAL_COPY) as Array<keyof typeof FINAL_COPY>;

  it.each(languages)('has the exact final strings in %s', (lang) => {
    expect(getCopy('payment-action-required', lang)).toEqual(FINAL_COPY[lang]);
  });

  it.each(languages)('renders in %s with every token replaced and no placeholder', (lang) => {
    const html = new EmailProcessor({} as any).renderTemplate(
      'payment-action-required',
      { language: lang, actionUrl: 'https://pay.test/i/1' },
      'Zon & Co',
    );
    const copy = FINAL_COPY[lang];
    expect(html).toContain(`<h1>${copy.heading}</h1>`);
    expect(html).toContain(copy.body.replace('{coopName}', 'Zon &amp; Co'));
    expect(html).toContain(copy.button);
    expect(html).toContain('href="https://pay.test/i/1"');
    expect(html).not.toContain('[Olaf]');
    // The layout's inline <style> uses braces; the template body must not.
    const body = html.slice(html.indexOf('<body>'));
    expect(body).not.toMatch(/\{\w*\}?/);
  });
});
