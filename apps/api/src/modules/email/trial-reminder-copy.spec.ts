import nl from './i18n/nl.json';
import en from './i18n/en.json';
import fr from './i18n/fr.json';
import de from './i18n/de.json';

const NBSP = ' ';
const bundles = { nl, en, fr, de } as Record<string, Record<string, Record<string, string>>>;

/** Final copy from Olaf (#353). A placeholder must never ship. */
describe('trial-reminder email copy', () => {
  it.each(Object.keys(bundles))('%s has no [Olaf] placeholder in any email template', (lang) => {
    expect(JSON.stringify(bundles[lang])).not.toContain('[Olaf]');
  });

  it.each(Object.keys(bundles))('%s subjects use only {coopName}', (lang) => {
    const copy = bundles[lang]['trial-reminder'];
    for (const key of ['subjectDays7', 'subjectDays1', 'subjectEnded']) {
      expect(copy[key]).toContain('{coopName}');
      expect(copy[key]).not.toContain('{date}');
    }
  });

  it.each(Object.keys(bundles))('%s DAYS_1 copy never says "tomorrow"', (lang) => {
    const copy = bundles[lang]['trial-reminder'];
    const days1 = [copy.subjectDays1, copy.titleDays1, copy.bodyDays1].join(' ').toLowerCase();
    for (const word of ['tomorrow', 'morgen', 'demain']) expect(days1).not.toContain(word);
  });

  it('has the exact final copy', () => {
    expect(nl['trial-reminder']).toEqual({
      subjectDays7: '{coopName}: uw proefperiode eindigt over 7 dagen',
      subjectDays1: '{coopName}: uw proefperiode is bijna afgelopen',
      subjectEnded: '{coopName}: uw proefperiode is afgelopen',
      dear: 'Beste beheerder,',
      titleDays7: 'Uw proefperiode eindigt over 7 dagen.',
      bodyDays7:
        'De proefperiode van {coopName} eindigt op {date}. Als u nu een plan kiest, bewaren we uw betaalgegevens en start de betaling pas op die dag. Al uw gegevens blijven bewaard.',
      titleDays1: 'Uw proefperiode is bijna afgelopen.',
      bodyDays1:
        'De proefperiode van {coopName} eindigt op {date}. Als u nu een plan kiest, start de betaling meteen. Al uw gegevens blijven bewaard.',
      titleEnded: 'Uw proefperiode is afgelopen.',
      bodyEnded:
        'De proefperiode van {coopName} is afgelopen op {date}. Al uw gegevens blijven zichtbaar en er gaat niets verloren, maar u kunt niets wijzigen tot u een plan kiest.',
      cta: 'Plan kiezen',
    });
    expect(en['trial-reminder']).toEqual({
      subjectDays7: '{coopName}: your trial ends in 7 days',
      subjectDays1: '{coopName}: your trial is almost over',
      subjectEnded: '{coopName}: your trial has ended',
      dear: 'Hello,',
      titleDays7: 'Your trial ends in 7 days.',
      bodyDays7:
        'The trial of {coopName} ends on {date}. If you choose a plan now, we store your payment details and charge you only on that day. All your data is kept.',
      titleDays1: 'Your trial is almost over.',
      bodyDays1:
        'The trial of {coopName} ends on {date}. If you choose a plan now, payment starts immediately. All your data is kept.',
      titleEnded: 'Your trial has ended.',
      bodyEnded:
        'The trial of {coopName} ended on {date}. All your data stays visible and nothing is lost, but you cannot change anything until you choose a plan.',
      cta: 'Choose a plan',
    });
    expect(fr['trial-reminder']).toEqual({
      subjectDays7: `{coopName}${NBSP}: votre période d'essai se termine dans 7 jours`,
      subjectDays1: `{coopName}${NBSP}: votre période d'essai est presque terminée`,
      subjectEnded: `{coopName}${NBSP}: votre période d'essai est terminée`,
      dear: 'Bonjour,',
      titleDays7: "Votre période d'essai se termine dans 7 jours.",
      bodyDays7:
        "La période d'essai de {coopName} se termine le {date}. Si vous choisissez une formule maintenant, nous enregistrons vos données de paiement et le paiement ne commence que ce jour-là. Toutes vos données sont conservées.",
      titleDays1: "Votre période d'essai est presque terminée.",
      bodyDays1:
        "La période d'essai de {coopName} se termine le {date}. Si vous choisissez une formule maintenant, le paiement commence immédiatement. Toutes vos données sont conservées.",
      titleEnded: "Votre période d'essai est terminée.",
      bodyEnded:
        "La période d'essai de {coopName} s'est terminée le {date}. Toutes vos données restent visibles et rien n'est perdu, mais vous ne pouvez rien modifier tant que vous n'avez pas choisi de formule.",
      cta: 'Choisir une formule',
    });
    expect(de['trial-reminder']).toEqual({
      subjectDays7: '{coopName}: Ihre Testphase endet in 7 Tagen',
      subjectDays1: '{coopName}: Ihre Testphase endet bald',
      subjectEnded: '{coopName}: Ihre Testphase ist abgelaufen',
      dear: 'Guten Tag,',
      titleDays7: 'Ihre Testphase endet in 7 Tagen.',
      bodyDays7:
        'Die Testphase von {coopName} endet am {date}. Wenn Sie jetzt einen Tarif wählen, speichern wir Ihre Zahlungsdaten und der Betrag wird erst an diesem Tag eingezogen. Alle Ihre Daten bleiben erhalten.',
      titleDays1: 'Ihre Testphase endet bald.',
      bodyDays1:
        'Die Testphase von {coopName} endet am {date}. Wenn Sie jetzt einen Tarif wählen, beginnt die Zahlung sofort. Alle Ihre Daten bleiben erhalten.',
      titleEnded: 'Ihre Testphase ist abgelaufen.',
      bodyEnded:
        'Die Testphase von {coopName} ist am {date} abgelaufen. Alle Ihre Daten bleiben sichtbar und nichts geht verloren, aber Sie können nichts ändern, bis Sie einen Tarif wählen.',
      cta: 'Tarif wählen',
    });
  });
});
