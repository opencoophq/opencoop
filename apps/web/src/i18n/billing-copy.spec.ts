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

/** Olaf's final copy for the VAT block (#351). French uses U+00A0 before %. */
const FINAL_VAT_COPY = {
  nl: {
    billingDetailsTitle: 'Factuurgegevens',
    billingCountry: 'Land van facturatie',
    billingCountryOutsideEu: 'Buiten de EU',
    vatNumber: 'Btw-nummer (optioneel)',
    vatNumberPlaceholder: 'BE0123456789',
    vatHintDomestic: 'Er geldt 21% Belgische btw.',
    vatHintReverseCharge: 'Als het btw-nummer geldig is, geldt btw-verlegging (0% btw).',
    vatHintEuNoVat: 'Zonder geldig btw-nummer geldt 21% Belgische btw.',
    errorVatInvalid:
      'Dit btw-nummer is niet geldig. Controleer het, of laat het veld leeg om verder te gaan met 21% btw.',
    errorVatCheckUnavailable:
      'We konden het btw-nummer nu niet controleren. Probeer het later opnieuw, of laat het veld leeg om verder te gaan met 21% btw.',
    errorCountryNotSupported:
      'Abonnementen zijn voorlopig alleen beschikbaar in de EU. Schrijf ons gerust via support@opencoop.be als u toch wilt starten.',
    errorCheckoutFailed: 'Het starten van de betaling is niet gelukt. Probeer het opnieuw.',
  },
  en: {
    billingDetailsTitle: 'Billing details',
    billingCountry: 'Billing country',
    billingCountryOutsideEu: 'Outside the EU',
    vatNumber: 'VAT number (optional)',
    vatNumberPlaceholder: 'BE0123456789',
    vatHintDomestic: 'Belgian VAT (21%) applies.',
    vatHintReverseCharge: 'If the VAT number is valid, reverse charge applies (0% VAT).',
    vatHintEuNoVat: 'Without a valid VAT number, Belgian VAT (21%) applies.',
    errorVatInvalid:
      'This VAT number is not valid. Check it, or leave the field empty to continue with 21% Belgian VAT.',
    errorVatCheckUnavailable:
      'We could not check the VAT number right now. Try again later, or leave the field empty to continue with 21% Belgian VAT.',
    errorCountryNotSupported:
      'Subscriptions are currently available in the EU only. Please write to us at support@opencoop.be if you still want to get started.',
    errorCheckoutFailed: 'Starting the payment did not work. Please try again.',
  },
  fr: {
    billingDetailsTitle: 'Données de facturation',
    billingCountry: 'Pays de facturation',
    billingCountryOutsideEu: "Hors de l'UE",
    vatNumber: 'Numéro de TVA (facultatif)',
    vatNumberPlaceholder: 'BE0123456789',
    vatHintDomestic: "La TVA belge (21\u00a0%) s'applique.",
    vatHintReverseCharge:
      "Si le numéro de TVA est valide, l'autoliquidation s'applique (0\u00a0% de TVA).",
    vatHintEuNoVat: "Sans numéro de TVA valide, la TVA belge (21\u00a0%) s'applique.",
    errorVatInvalid:
      "Ce numéro de TVA n'est pas valide. Vérifiez-le, ou laissez le champ vide pour continuer avec 21\u00a0% de TVA belge.",
    errorVatCheckUnavailable:
      "Nous n'avons pas pu vérifier le numéro de TVA pour le moment. Réessayez plus tard, ou laissez le champ vide pour continuer avec 21\u00a0% de TVA belge.",
    errorCountryNotSupported:
      "Les abonnements sont pour l'instant disponibles uniquement dans l'UE. Écrivez-nous à support@opencoop.be si vous souhaitez tout de même commencer.",
    errorCheckoutFailed: 'Le démarrage du paiement a échoué. Veuillez réessayer.',
  },
  de: {
    billingDetailsTitle: 'Rechnungsdaten',
    billingCountry: 'Rechnungsland',
    billingCountryOutsideEu: 'Außerhalb der EU',
    vatNumber: 'USt-IdNr. (optional)',
    vatNumberPlaceholder: 'BE0123456789',
    vatHintDomestic: 'Es gilt die belgische Mehrwertsteuer (21%).',
    vatHintReverseCharge: 'Bei gültiger USt-IdNr. gilt das Reverse-Charge-Verfahren (0% MwSt.).',
    vatHintEuNoVat: 'Ohne gültige USt-IdNr. gilt die belgische Mehrwertsteuer (21%).',
    errorVatInvalid:
      'Diese USt-IdNr. ist ungültig. Prüfen Sie die Nummer, oder lassen Sie das Feld leer, um mit 21% belgischer MwSt. fortzufahren.',
    errorVatCheckUnavailable:
      'Wir konnten die USt-IdNr. gerade nicht prüfen. Versuchen Sie es später erneut, oder lassen Sie das Feld leer, um mit 21% belgischer MwSt. fortzufahren.',
    errorCountryNotSupported:
      'Abonnements sind vorerst nur in der EU verfügbar. Schreiben Sie uns gerne an support@opencoop.be, wenn Sie trotzdem starten möchten.',
    errorCheckoutFailed: 'Der Start der Zahlung ist fehlgeschlagen. Bitte versuchen Sie es erneut.',
  },
} as const;

describe.each(Object.entries({ nl, en, fr, de }))('admin.billing VAT copy (%s)', (locale, m) => {
  const billing = m.admin.billing as Record<string, unknown>;
  const expected = FINAL_VAT_COPY[locale as keyof typeof FINAL_VAT_COPY];

  it("matches Olaf's final copy exactly", () => {
    for (const [key, value] of Object.entries(expected)) {
      expect(billing[key]).toBe(value);
    }
  });

  it('has no copywriter placeholder left and no en or em dashes', () => {
    for (const key of Object.keys(expected)) {
      expect(billing[key] as string).not.toContain('[Olaf]');
      expect(billing[key] as string).not.toMatch(/[–—]/);
    }
  });
});

it('French puts a no-break space (U+00A0) before every % in the VAT copy', () => {
  const billing = fr.admin.billing as unknown as Record<string, string>;
  for (const key of Object.keys(FINAL_VAT_COPY.fr)) {
    expect(billing[key]).not.toMatch(/[^\u00a0]%/);
  }
  expect(billing.vatHintDomestic).toContain('21\u00a0%');
});
