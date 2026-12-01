import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import {
  DPA_VERSION,
  LEGAL_LOCALES,
  parseLegalDocument,
  type LegalBlock,
  type LegalLocale,
} from '@opencoop/shared';
import { getLegalMarkdown } from './index';

const KINDS = ['terms', 'privacy', 'dpa'] as const;
type Kind = (typeof KINDS)[number];

const TITLES: Record<Kind, Record<LegalLocale, string>> = {
  terms: {
    nl: 'Algemene Voorwaarden',
    en: 'Terms & Conditions',
    fr: 'Conditions Générales',
    de: 'Allgemeine Geschäftsbedingungen',
  },
  privacy: {
    nl: 'Privacybeleid',
    en: 'Privacy Policy',
    fr: 'Politique de Confidentialité',
    de: 'Datenschutzerklärung',
  },
  dpa: {
    nl: 'Verwerkersovereenkomst',
    en: 'Data Processing Agreement',
    fr: 'Contrat de Sous-traitance',
    de: 'Auftragsverarbeitungsvereinbarung',
  },
};

const LAST_UPDATED: Record<LegalLocale, string> = {
  nl: 'Laatst bijgewerkt: 1 december 2026',
  en: 'Last updated: 1 December 2026',
  fr: 'Dernière mise à jour : 1er décembre 2026',
  de: 'Zuletzt aktualisiert: 1. Dezember 2026',
};

const INTERNAL_MARKERS = [
  'terms-corrected',
  'todo',
  'interne nota',
  'internal note',
  'versiegeschiedenis',
  'version history',
  '<!--',
  '[note',
];

const read = (file: string) => readFileSync(join(__dirname, file), 'utf8');

describe.each(KINDS)('legal text %s', (kind) => {
  describe.each(LEGAL_LOCALES)('%s', (locale) => {
    const md = read(`${kind}.${locale}.md`);
    const lines = md.split('\n');

    it('starts with the approved title and last-updated line', () => {
      expect(lines[0]).toBe(`# ${TITLES[kind][locale]}`);
      expect(lines[1]).toBe(LAST_UPDATED[locale]);
    });

    it('parses to the same title and last-updated line', () => {
      const doc = parseLegalDocument(md);
      expect(doc.title).toBe(TITLES[kind][locale]);
      expect(doc.lastUpdated).toBe(LAST_UPDATED[locale]);
    });

    it('contains no internal-note markers', () => {
      const lower = md.toLowerCase();
      for (const marker of INTERNAL_MARKERS) {
        expect(lower).not.toContain(marker);
      }
    });
  });
});

describe.each(LEGAL_LOCALES)('DPA PDF %s', (locale) => {
  const file = join(__dirname, `../../../public/legal/opencoop-dpa-${locale}-${DPA_VERSION}.pdf`);

  it('exists and is a PDF', () => {
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file).subarray(0, 4).toString('latin1')).toBe('%PDF');
  });
});

// Newsletter and product-update additions (approved wording, December 2026). Each line must
// sit in the right section of the parsed text, which is what the /privacy page renders.
type Section = 'data' | 'purposes' | 'basis' | 'retention' | 'subprocessors';

const SECTION_HEADING: Record<Section, string> = {
  data: '3. ',
  purposes: '4. ',
  basis: '5. ',
  retention: '6. ',
  subprocessors: '8. ',
};

const NEWSLETTER_BULLETS: Record<
  LegalLocale,
  Record<Exclude<Section, 'subprocessors'>, string[]>
> = {
  nl: {
    data: [
      'Nieuwsbrief- en productupdategegevens: e-mailadres, optioneel de naam, taalvoorkeur, bron en datum van inschrijving; bij productupdates aan beheerders ook de naam van de coöperatie en de rol',
    ],
    purposes: [
      'Het sturen van productupdates over OpenCoop aan beheerders van klantcoöperaties',
      'Het sturen van de OpenCoop-nieuwsbrief aan personen die zich daarvoor inschrijven',
    ],
    basis: [
      'Gerechtvaardigd belang (Art. 6(1)(f)): productupdates aan beheerders van coöperaties die OpenCoop gebruiken, steeds met een uitschrijflink',
      'Gerechtvaardigd belang (Art. 6(1)(f)): Platformbeveiliging, fraudepreventie en serviceverbetering',
      'Toestemming (Art. 6(1)(a)): Waar uitdrukkelijk verleend, zoals voor marketingcommunicatie',
    ],
    retention: [
      'Nieuwsbrief- en productupdatecontacten: bewaard tot uitschrijving, of tot de klantrelatie van de coöperatie stopt en de persoon geen beheerder meer is, plus een korte administratieve termijn',
    ],
  },
  en: {
    data: [
      "Newsletter and product-update data: email address, optional name, language preference, source and date of sign-up; for product updates to administrators also the cooperative's name and the role",
    ],
    purposes: [
      'Sending product updates about OpenCoop to administrators of customer cooperatives',
      'Sending the OpenCoop newsletter to people who subscribe to it',
    ],
    basis: [
      'Legitimate interest (Art. 6(1)(f)): product updates to administrators of cooperatives that use OpenCoop, always with an unsubscribe link',
      'Legitimate interests (Art. 6(1)(f)): Platform security, fraud prevention, and service improvement',
      'Consent (Art. 6(1)(a)): Where explicitly provided, such as for marketing communications',
    ],
    retention: [
      "Newsletter and product-update contacts: kept until the person unsubscribes, or until the cooperative's customer relationship ends and the person is no longer an administrator, plus a short administrative period",
    ],
  },
  fr: {
    data: [
      "Données de lettre d'information et de mises à jour produit : adresse e-mail, nom facultatif, langue préférée, source et date d'inscription ; pour les mises à jour aux administrateurs, également le nom de la coopérative et le rôle",
    ],
    purposes: [
      "L'envoi de mises à jour produit sur OpenCoop aux administrateurs des coopératives clientes",
      "L'envoi de la lettre d'information OpenCoop aux personnes qui s'y inscrivent",
    ],
    basis: [
      'Intérêt légitime (Art. 6(1)(f)) : mises à jour produit aux administrateurs des coopératives qui utilisent OpenCoop, toujours avec un lien de désinscription',
      'Intérêts légitimes (Art. 6(1)(f)) : Sécurité de la Plateforme, prévention de la fraude et amélioration du service',
      "Consentement (Art. 6(1)(a)) : Lorsqu'il est expressément donné, par exemple pour les communications marketing",
    ],
    retention: [
      "Contacts de la lettre d'information et des mises à jour produit : conservés jusqu'à la désinscription, ou jusqu'à la fin de la relation client de la coopérative et de la fonction d'administrateur, plus un court délai administratif",
    ],
  },
  de: {
    data: [
      'Daten für den Newsletter und für Produktupdates: E-Mail-Adresse, optional der Name, Sprache, Quelle und Datum der Anmeldung; bei Produktupdates an Verwalterinnen und Verwalter auch der Name der Genossenschaft und die Rolle',
    ],
    purposes: [
      'den Versand von Produktupdates zu OpenCoop an Verwalterinnen und Verwalter von Kundengenossenschaften',
      'den Versand des OpenCoop-Newsletters an Personen, die sich dafür anmelden',
    ],
    basis: [
      'Berechtigtes Interesse (Art. 6(1)(f)): Produktupdates an Verwalterinnen und Verwalter von Genossenschaften, die OpenCoop nutzen, stets mit einem Abmeldelink',
      'Berechtigte Interessen (Art. 6(1)(f)): Plattformsicherheit, Betrugsprävention und Serviceverbesserung',
      'Einwilligung (Art. 6(1)(a)): Wenn ausdrücklich erteilt, z. B. für Marketingkommunikation',
    ],
    retention: [
      'Newsletter- und Produktupdate-Kontakte: gespeichert bis zur Abmeldung, oder bis die Kundenbeziehung der Genossenschaft endet und die Person keine Verwaltungsrolle mehr hat, plus eine kurze administrative Frist',
    ],
  },
};

const BREVO_PURPOSE: Record<LegalLocale, string> = {
  nl: 'Transactionele e-mail, productupdates aan beheerders en de OpenCoop-nieuwsbrief',
  en: 'Transactional email, product updates to administrators and the OpenCoop newsletter',
  fr: "E-mail transactionnel, mises à jour produit aux administrateurs et lettre d'information OpenCoop",
  de: 'Transaktionale E-Mail, Produktupdates an Verwalterinnen und Verwalter und der OpenCoop-Newsletter',
};

/** Blocks between the heading that starts with `prefix` and the next heading. */
function sectionBlocks(blocks: LegalBlock[], prefix: string): LegalBlock[] {
  const start = blocks.findIndex((b) => b.type === 'heading' && b.text.startsWith(prefix));
  expect(start).toBeGreaterThanOrEqual(0);
  const end = blocks.findIndex((b, i) => i > start && b.type === 'heading');
  return blocks.slice(start + 1, end === -1 ? undefined : end);
}

describe.each(LEGAL_LOCALES)('privacy %s: newsletter and product updates', (locale) => {
  const doc = parseLegalDocument(getLegalMarkdown('privacy', locale));

  it.each(['data', 'purposes', 'basis', 'retention'] as const)(
    'lists the approved bullets in section %s',
    (section) => {
      const items = sectionBlocks(doc.blocks, SECTION_HEADING[section]).flatMap((b) =>
        b.type === 'bullets' ? b.items : [],
      );
      for (const bullet of NEWSLETTER_BULLETS[locale][section]) {
        expect(items).toContain(bullet);
      }
    },
  );

  it('names the newsletter and product updates as the Brevo purpose', () => {
    const tables = sectionBlocks(doc.blocks, SECTION_HEADING.subprocessors).filter(
      (b): b is Extract<LegalBlock, { type: 'table' }> => b.type === 'table',
    );
    expect(tables).toHaveLength(1);
    const brevo = tables[0].rows.filter((row) => row[0] === 'Sendinblue SAS (Brevo)');
    expect(brevo).toHaveLength(1);
    expect(brevo[0][1]).toBe(BREVO_PURPOSE[locale]);
  });
});
