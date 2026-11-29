// @react-pdf/renderer is ESM-only and jest cannot load it. Its primitives are stubbed
// as plain element types, so the template's element tree can be read as text here.
// The real rendering runs in a child Node process below, on the built package.
jest.mock('@react-pdf/renderer', () => ({
  Document: 'DOCUMENT',
  Page: 'PAGE',
  Text: 'TEXT',
  View: 'VIEW',
  StyleSheet: { create: <T>(s: T) => s },
}));

import { execFileSync } from 'child_process';
import * as path from 'path';
import type { ReactElement, ReactNode } from 'react';
import { DividendStatement } from '@opencoop/pdf-templates';
import type { DividendStatementProps } from '@opencoop/pdf-templates';

const API_ROOT = path.resolve(__dirname, '../../..');

const RENDER_SCRIPT = `
const React = require('react');
const { renderToBuffer } = require('@react-pdf/renderer');
const { DividendStatement } = require('@opencoop/pdf-templates');
let input = '';
process.stdin.on('data', (c) => (input += c));
process.stdin.on('end', async () => {
  const buf = await renderToBuffer(React.createElement(DividendStatement, JSON.parse(input)));
  process.stdout.write(Buffer.from(buf).toString('base64'));
});
`;

function renderPdf(props: DividendStatementProps): Buffer {
  const out = execFileSync(process.execPath, ['-e', RENDER_SCRIPT], {
    cwd: API_ROOT,
    input: JSON.stringify(props),
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60_000,
  });
  return Buffer.from(out.toString(), 'base64');
}

/** The text of every TEXT element, in document order. */
function texts(props: DividendStatementProps): string[] {
  const out: string[] = [];
  const flatten = (node: ReactNode): string =>
    Array.isArray(node)
      ? node.map(flatten).join('')
      : typeof node === 'string' || typeof node === 'number'
        ? String(node)
        : '';
  const walk = (node: ReactNode): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object' || !('type' in node)) return;
    const el = node as ReactElement<{ children?: ReactNode }>;
    if (el.type === 'TEXT') out.push(flatten(el.props.children));
    else walk(el.props.children);
  };
  walk((DividendStatement as (p: DividendStatementProps) => ReactNode)(props));
  return out;
}

const base: DividendStatementProps = {
  coopName: 'Coop One',
  shareholderName: 'Ada Lovelace',
  shareholderType: 'INDIVIDUAL',
  year: 2025,
  periodName: '2025 dividend',
  exDividendDate: '2025-12-31',
  paymentDate: '2026-01-15',
  details: [
    {
      shareClassName: 'A',
      quantity: 10,
      totalValue: 1000,
      dividendRate: 0.1,
      dividendAmount: 100,
    },
  ],
  grossAmount: 60,
  withholdingTax: 18,
  withholdingTaxRate: 0.3,
  netAmount: 42,
};

const cap = {
  recordDate: '2025-12-30',
  paidInCapital: 1000,
  uncappedGrossAmount: 100,
  capRate: 0.06,
  capAmount: 60,
};

/** "€ 60,00" in nl-BE uses a narrow no-break space; compare on plain spaces. */
const plain = (lines: string[]) => lines.map((l) => l.replace(/\s/g, ' '));

describe('DividendStatement template', () => {
  it('renders a statement without cap exactly as before (nl)', () => {
    expect(plain(texts({ ...base, locale: 'nl' }))).toEqual([
      'Coop One',
      'Dividendafrekening 2025 dividend',
      'Aandeelhouder',
      'Naam',
      'Ada Lovelace',
      'Type',
      'Particulier',
      'Ex-dividenddatum',
      '2025-12-31',
      'Betaaldatum',
      '2026-01-15',
      'Dividendberekening',
      'Categorie',
      'Aantal',
      'Waarde',
      'Tarief',
      'Bedrag',
      'A',
      '10',
      '€ 1.000,00',
      '10.00%',
      '€ 100,00',
      'Samenvatting',
      'Bruto dividend',
      '€ 60,00',
      'Roerende voorheffing (30.00%)',
      '- € 18,00',
      'Netto dividend',
      '€ 42,00',
      'Dit document geldt als officieel dividendoverzicht voor belastingdoeleinden.',
      'Coop One - Dividendafrekening 2025',
    ]);
  });

  it('renders a statement without cap exactly as before (en)', () => {
    const lines = plain(texts({ ...base, locale: 'en' }));
    expect(lines.slice(lines.indexOf('Summary'))).toEqual([
      'Summary',
      'Gross Dividend',
      '€60.00',
      'Withholding Tax (30.00%)',
      '- €18.00',
      'Net Dividend',
      '€42.00',
      'This document serves as the official dividend statement for tax purposes.',
      'Coop One - Dividend Statement 2025',
    ]);
  });

  it('adds paid-in capital, gross before cap, the cap and gross after cap before the tax rows (nl)', () => {
    const lines = plain(texts({ ...base, locale: 'nl', cap }));
    expect(lines.slice(lines.indexOf('Samenvatting'), lines.indexOf('Netto dividend'))).toEqual([
      'Samenvatting',
      'Gestort kapitaal op 2025-12-30',
      '€ 1.000,00',
      'Bruto dividend vóór plafond',
      '€ 100,00',
      'Plafond (6.00% van het gestort kapitaal)',
      '€ 60,00',
      'Bruto dividend na plafond',
      '€ 60,00',
      'Roerende voorheffing (30.00%)',
      '- € 18,00',
    ]);
  });

  it('labels the cap rows in English for other locales', () => {
    const lines = plain(texts({ ...base, locale: 'en', cap }));
    expect(lines.slice(lines.indexOf('Summary'), lines.indexOf('Net Dividend'))).toEqual([
      'Summary',
      'Paid-in capital on 2025-12-30',
      '€1,000.00',
      'Gross dividend before cap',
      '€100.00',
      'Cap (6.00% of paid-in capital)',
      '€60.00',
      'Gross dividend after cap',
      '€60.00',
      'Withholding Tax (30.00%)',
      '- €18.00',
    ]);
  });

  it('renders a real PDF with and without the cap', () => {
    for (const props of [base, { ...base, cap }]) {
      const pdf = renderPdf(props);
      expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    }
  }, 120_000);
});
