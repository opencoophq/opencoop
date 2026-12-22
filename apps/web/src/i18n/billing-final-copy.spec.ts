/** Final billing copy from Olaf (#352-#356). A placeholder must never ship. */
import nl from '../../messages/nl.json';
import en from '../../messages/en.json';
import fr from '../../messages/fr.json';
import de from '../../messages/de.json';

const messages = { nl, en, fr, de } as const;

const FINAL = {
  nl: {
    billing: {
      fixPayment: 'Betaling herstellen',
      fixPaymentDescription:
        'Uw laatste betaling is mislukt. Wijzig uw betaalmethode, zodat u uw coöperatie kunt blijven beheren.',
      pastDueBanner:
        'Uw laatste betaling is mislukt. Wijzig uw betaalmethode om uw coöperatie te blijven beheren.',
      pastDueBannerButton: 'Betaling herstellen',
      upgradeTitle: 'Overstappen naar Professional',
      upgradeDescription:
        'Stap over naar Professional. Het verschil voor de lopende periode wordt vandaag aangerekend, excl. btw.',
      upgradeButton: 'Overstappen naar Professional',
      upgradeConfirm:
        'Wilt u nu overstappen naar Professional? Het verschil voor de lopende periode wordt vandaag aangerekend.',
      upgradeRequested: 'Uw upgrade is aangevraagd. Professional wordt zo actief.',
      checkoutConflict:
        'U hebt al een abonnement. U hoeft geen nieuw abonnement te starten. Een betaling aanpassen kan via het facturatieportaal.',
      subscribeDescription:
        'Kies Essentials of Professional, maandelijks of jaarlijks. Als er nog meer dan 48 uur van de proef overblijft, bewaren we uw betaalgegevens en start de betaling pas aan het einde van de proef. Zijn er 48 uur of minder over, dan start de betaling meteen.',
      checkoutSuccess: 'Bedankt. Uw abonnement is ingesteld.',
    },
    faqA5:
      'Nee. U maakt uw coöperatie aan met een e-mailadres en een wachtwoord, zonder creditcard. Betaalgegevens vult u pas in wanneer u een plan kiest. Als er dan nog meer dan 48 uur van de proef overblijft, bewaren we uw betaalgegevens en start de betaling pas aan het einde van de proef. Zijn er 48 uur of minder over, dan start de betaling meteen.',
  },
  en: {
    billing: {
      fixPayment: 'Fix payment',
      fixPaymentDescription:
        'Your last payment failed. Update your payment method so you can keep managing your cooperative.',
      pastDueBanner:
        'Your last payment failed. Update your payment method to keep managing your cooperative.',
      pastDueBannerButton: 'Fix payment',
      upgradeTitle: 'Upgrade to Professional',
      upgradeDescription:
        'Switch to Professional. The difference for the current period is charged today, excl. VAT.',
      upgradeButton: 'Upgrade to Professional',
      upgradeConfirm:
        'Upgrade to Professional now? The difference for the current period will be charged today.',
      upgradeRequested:
        'Your upgrade has been requested. Professional will become active in a moment.',
      checkoutConflict:
        'You already have a subscription. You do not need to start a new one. You can update a payment in the billing portal.',
      subscribeDescription:
        'Choose Essentials or Professional, monthly or yearly. If more than 48 hours of the trial remain, we store your payment details and charge you when the trial ends. If 48 hours or fewer remain, payment starts immediately.',
      checkoutSuccess: 'Thank you. Your subscription is set up.',
    },
    faqA5:
      'No. You create your cooperative with an email address and a password, and no credit card. You only enter payment details when you choose a plan. If more than 48 hours of the trial then remain, we store your payment details and charge you when the trial ends. If 48 hours or fewer remain, payment starts immediately.',
  },
  fr: {
    billing: {
      fixPayment: 'Corriger le paiement',
      fixPaymentDescription:
        'Votre dernier paiement a échoué. Modifiez votre moyen de paiement pour continuer à gérer votre coopérative.',
      pastDueBanner:
        'Votre dernier paiement a échoué. Modifiez votre moyen de paiement pour continuer à gérer votre coopérative.',
      pastDueBannerButton: 'Corriger le paiement',
      upgradeTitle: 'Passer à Professional',
      upgradeDescription:
        "Passez à Professional. La différence pour la période en cours est facturée aujourd'hui, HTVA.",
      upgradeButton: 'Passer à Professional',
      upgradeConfirm:
        "Voulez-vous passer à Professional maintenant\u00a0? La différence pour la période en cours sera facturée aujourd'hui.",
      upgradeRequested:
        'Votre passage à Professional a été demandé. La formule sera activée dans un instant.',
      checkoutConflict:
        "Vous avez déjà un abonnement. Vous n'avez pas besoin d'en commencer un nouveau. Vous pouvez adapter un paiement via le portail de facturation.",
      subscribeDescription:
        "Choisissez Essentials ou Professional, au mois ou à l'année. S'il reste plus de 48 heures d'essai, nous enregistrons vos données de paiement et le paiement commence à la fin de l'essai. S'il reste 48 heures ou moins, le paiement commence immédiatement.",
      checkoutSuccess: 'Merci. Votre abonnement est en place.',
    },
    faqA5:
      "Non. Vous créez votre coopérative avec une adresse e-mail et un mot de passe, sans carte de crédit. Vous saisissez vos données de paiement seulement lorsque vous choisissez une formule. S'il reste alors plus de 48 heures d'essai, nous enregistrons vos données de paiement et le paiement commence à la fin de l'essai. S'il reste 48 heures ou moins, le paiement commence immédiatement.",
  },
  de: {
    billing: {
      fixPayment: 'Zahlung korrigieren',
      fixPaymentDescription:
        'Ihre letzte Zahlung ist fehlgeschlagen. Ändern Sie Ihre Zahlungsmethode, damit Sie Ihre Genossenschaft weiter verwalten können.',
      pastDueBanner:
        'Ihre letzte Zahlung ist fehlgeschlagen. Ändern Sie Ihre Zahlungsmethode, um Ihre Genossenschaft weiter verwalten zu können.',
      pastDueBannerButton: 'Zahlung korrigieren',
      upgradeTitle: 'Auf Professional wechseln',
      upgradeDescription:
        'Wechseln Sie zu Professional. Die Differenz für den laufenden Zeitraum wird heute berechnet, zzgl. MwSt.',
      upgradeButton: 'Auf Professional wechseln',
      upgradeConfirm:
        'Möchten Sie jetzt auf Professional wechseln? Die Differenz für den laufenden Zeitraum wird heute berechnet.',
      upgradeRequested: 'Ihr Upgrade wurde angefordert. Professional wird in einem Moment aktiv.',
      checkoutConflict:
        'Sie haben bereits ein Abonnement. Sie müssen kein neues starten. Eine Zahlung können Sie über das Abrechnungsportal anpassen.',
      subscribeDescription:
        'Wählen Sie Essentials oder Professional, monatlich oder jährlich. Bleiben mehr als 48 Stunden der Testphase, speichern wir Ihre Zahlungsdaten und der Betrag wird erst am Ende der Testphase eingezogen. Bleiben 48 Stunden oder weniger, beginnt die Zahlung sofort.',
      checkoutSuccess: 'Danke. Ihr Abonnement ist eingerichtet.',
    },
    faqA5:
      'Nein. Sie legen Ihre Genossenschaft mit einer E-Mail-Adresse und einem Passwort an, ohne Kreditkarte. Zahlungsdaten geben Sie erst ein, wenn Sie einen Tarif wählen. Bleiben dann noch mehr als 48 Stunden der Testphase, speichern wir Ihre Zahlungsdaten und der Betrag wird erst am Ende der Testphase eingezogen. Bleiben 48 Stunden oder weniger, beginnt die Zahlung sofort.',
  },
};

describe.each(Object.keys(FINAL) as Array<keyof typeof FINAL>)('billing copy (%s)', (locale) => {
  const m = messages[locale];

  it('has no [Olaf] placeholder in admin.billing or pricing', () => {
    expect(JSON.stringify(m.admin.billing)).not.toContain('[Olaf]');
    expect(JSON.stringify(m.pricing)).not.toContain('[Olaf]');
  });

  it('has the exact final admin.billing copy', () => {
    for (const [key, value] of Object.entries(FINAL[locale].billing)) {
      expect([key, (m.admin.billing as Record<string, unknown>)[key]]).toEqual([key, value]);
    }
  });

  it('has the exact final FAQ 5, which names the 48-hour rule', () => {
    expect(m.pricing.faq.a5).toBe(FINAL[locale].faqA5);
    expect(m.pricing.faq.a5).toContain('48');
  });

  it('does not promise a plan change in the billing portal', () => {
    expect(m.admin.billing.checkoutConflict.toLowerCase()).not.toMatch(/plan|formule|tarif/);
  });
});
