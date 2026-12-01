import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import {
  DPA_VERSION,
  LEGAL_LOCALES,
  parseLegalDocument,
  type LegalLocale,
} from '@opencoop/shared';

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
