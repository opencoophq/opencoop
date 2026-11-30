// Reads the built template package, as register-extract.pdf.spec.ts does. @react-pdf/renderer
// is ESM-only and jest cannot load it, so it is stubbed: the components become plain tags and
// the template's element tree can be walked without rendering a PDF.
jest.mock('@react-pdf/renderer', () => ({
  Document: 'DOCUMENT',
  Page: 'PAGE',
  Text: 'TEXT',
  View: 'VIEW',
  StyleSheet: { create: <T>(s: T) => s },
}));

import type React from 'react';
import { CapitalStatementReport, REGISTER_NOT_INITIALISED_TEXT } from '@opencoop/pdf-templates';
import type { CapitalStatementReportProps } from '@opencoop/pdf-templates';

const PROPS: CapitalStatementReportProps = {
  coopName: 'Testcoop',
  fromDate: '2024-01-01',
  toDate: '2024-12-31',
  openingBalance: 0,
  closingBalance: 50,
  movements: [
    {
      date: '2024-05-01',
      type: 'BUY',
      shareholderName: 'Aandeelhouder #7',
      shareClass: 'Gewoon',
      quantity: 2,
      amount: 50,
    },
  ],
};

/** Every string in the element tree, function components called on the way. */
function texts(node: unknown): string[] {
  if (node === null || node === undefined || typeof node === 'boolean') return [];
  if (typeof node === 'string' || typeof node === 'number') return [String(node)];
  if (Array.isArray(node)) return node.flatMap(texts);
  const el = node as React.ReactElement<{ children?: unknown }>;
  if (typeof el.type === 'function') {
    return texts((el.type as (p: unknown) => unknown)(el.props));
  }
  return texts(el.props?.children);
}

function render(props: Partial<CapitalStatementReportProps>): string[] {
  return texts(CapitalStatementReport({ ...PROPS, ...props }));
}

describe('CapitalStatementReport template: register not initialised', () => {
  it('exports the notice in four languages', () => {
    expect(REGISTER_NOT_INITIALISED_TEXT).toEqual({
      nl: 'Aandelenregister niet geïnitialiseerd: deze cijfers komen uit de betalingen, niet uit het aandelenregister.',
      fr: 'Registre des parts non initialisé : ces chiffres proviennent des paiements, pas du registre des parts.',
      de: 'Anteilsregister nicht initialisiert: Diese Zahlen stammen aus den Zahlungen, nicht aus dem Anteilsregister.',
      en: 'Share register not initialised: these figures come from the payments, not from the share register.',
    });
  });

  it('shows the notice in the page language', () => {
    const out = render({ registerNotInitialised: true, locale: 'de' });
    expect(out).toContain(REGISTER_NOT_INITIALISED_TEXT.de);
    expect(out).not.toContain(REGISTER_NOT_INITIALISED_TEXT.nl);
  });

  it('defaults to Dutch and falls back to English for an unknown locale', () => {
    expect(render({ registerNotInitialised: true })).toContain(REGISTER_NOT_INITIALISED_TEXT.nl);
    expect(render({ registerNotInitialised: true, locale: 'es' })).toContain(
      REGISTER_NOT_INITIALISED_TEXT.en,
    );
  });

  it('shows the notice above the opening balance', () => {
    const out = render({ registerNotInitialised: true, locale: 'en' });
    const notice = out.indexOf(REGISTER_NOT_INITIALISED_TEXT.en);
    expect(notice).toBeGreaterThan(-1);
    expect(notice).toBeLessThan(out.indexOf('Opening Balance'));
  });

  it('shows no notice when the flag is false or missing', () => {
    const all = Object.values(REGISTER_NOT_INITIALISED_TEXT);
    for (const flag of [false, undefined]) {
      const out = render({ registerNotInitialised: flag, locale: 'de' });
      for (const text of all) expect(out).not.toContain(text);
    }
  });
});
