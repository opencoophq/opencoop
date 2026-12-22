import { readFileSync } from 'fs';
import { join } from 'path';
import { LEGAL_LOCALES } from './legal';
import { parseLegalDocument, serializeLegalDocument } from './legal-document';

const CONTENT_DIR = join(__dirname, '../../../apps/web/src/content/legal');
const KINDS = ['terms', 'privacy', 'dpa'] as const;

describe('parseLegalDocument', () => {
  const md = [
    '# Titel',
    'Laatst bijgewerkt: 1 december 2026',
    '',
    '1. Inleiding',
    '',
    'Eerste alinea.',
    '',
    'Adres 1',
    'Adres 2',
    '',
    'Lijst:',
    '- een',
    '- twee',
    '',
    '| A | B |',
    '|---|---|',
    '| 1 | 2 |',
    '',
    '2. Einde',
    '',
  ].join('\n');

  it('parses blocks without merging adjacent lines', () => {
    const doc = parseLegalDocument(md);
    expect(doc.title).toBe('Titel');
    expect(doc.lastUpdated).toBe('Laatst bijgewerkt: 1 december 2026');
    expect(doc.blocks).toEqual([
      { type: 'heading', text: '1. Inleiding' },
      { type: 'paragraph', text: 'Eerste alinea.' },
      { type: 'paragraph', text: 'Adres 1' },
      { type: 'paragraph', text: 'Adres 2', tight: true },
      { type: 'paragraph', text: 'Lijst:' },
      { type: 'bullets', items: ['een', 'twee'], tight: true },
      { type: 'table', header: ['A', 'B'], rows: [['1', '2']] },
      { type: 'heading', text: '2. Einde' },
    ]);
  });

  it('does not treat a numbered clause inside a run of lines as a heading', () => {
    const doc = parseLegalDocument('# T\nU\n\nTussen:\n1. punt');
    expect(doc.blocks.map((b) => b.type)).toEqual(['paragraph', 'paragraph']);
  });

  it('rejects text without a title line', () => {
    expect(() => parseLegalDocument('geen titel')).toThrow();
  });
});

describe('legal content round trip', () => {
  for (const kind of KINDS) {
    for (const locale of LEGAL_LOCALES) {
      it(`${kind}.${locale}.md survives parse + serialize byte for byte`, () => {
        const md = readFileSync(join(CONTENT_DIR, `${kind}.${locale}.md`), 'utf8');
        const doc = parseLegalDocument(md);
        expect(doc.blocks.length).toBeGreaterThan(10);
        expect(serializeLegalDocument(doc)).toBe(md);
      });
    }
  }
});
