/**
 * Final copy for the billing page keys added in #365 (Olaf). Each string must be
 * the approved text, without the `[Olaf]` placeholder prefix, and must format
 * through next-intl (ICU) unchanged.
 */
import { createTranslator } from 'next-intl';
import en from '../../messages/en.json';
import nl from '../../messages/nl.json';
import fr from '../../messages/fr.json';
import de from '../../messages/de.json';

const LOCALES = { en, nl, fr, de } as const;

const FINAL: Record<keyof typeof LOCALES, Record<string, string>> = {
  nl: {
    paymentProcessing: 'Uw abonnement wordt ingesteld. Even geduld.',
    paymentProcessingTimeout:
      'We hebben de bevestiging nog niet ontvangen. Vernieuw deze pagina over enkele minuten.',
    billingNoPermission:
      'U hebt geen toestemming om de facturatie te beheren. Vraag het aan een beheerder die de instellingen mag wijzigen.',
  },
  en: {
    paymentProcessing: 'Your subscription is being set up. Please wait.',
    paymentProcessingTimeout:
      'We have not confirmed your subscription yet. Refresh this page in a few minutes.',
    billingNoPermission:
      'You do not have permission to manage billing. Ask an administrator who can change the settings.',
  },
  fr: {
    paymentProcessing: "Votre abonnement est en cours d'activation. Veuillez patienter.",
    paymentProcessingTimeout:
      "Nous n'avons pas encore reçu la confirmation. Actualisez cette page dans quelques minutes.",
    billingNoPermission:
      "Vous n'avez pas l'autorisation de gérer la facturation. Demandez à un administrateur qui peut modifier les paramètres.",
  },
  de: {
    paymentProcessing: 'Ihr Abonnement wird eingerichtet. Bitte warten Sie.',
    paymentProcessingTimeout:
      'Wir haben die Bestätigung noch nicht erhalten. Laden Sie diese Seite in einigen Minuten neu.',
    billingNoPermission:
      'Sie haben keine Berechtigung, die Abrechnung zu verwalten. Fragen Sie einen Administrator, der die Einstellungen ändern darf.',
  },
};

describe('billing page copy from #365', () => {
  for (const [locale, messages] of Object.entries(LOCALES)) {
    const t = createTranslator({ locale, messages, namespace: 'admin.billing' });
    const expected = FINAL[locale as keyof typeof LOCALES];
    for (const key of Object.keys(expected)) {
      it(`${locale} ${key} is the final text`, () => {
        const raw = (messages.admin.billing as unknown as Record<string, unknown>)[key];
        expect(raw).not.toContain('[Olaf]');
        expect(raw).toBe(expected[key]);
        expect(t(key as Parameters<typeof t>[0])).toBe(expected[key]);
      });
    }
  }
});
