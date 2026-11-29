// The strings table is read from the built template package. @react-pdf/renderer is
// ESM-only and jest cannot load it, so it is stubbed here; the real rendering runs in
// a child Node process below, which loads the same built package as the API does.
jest.mock('@react-pdf/renderer', () => ({
  Document: 'DOCUMENT',
  Page: 'PAGE',
  Text: 'TEXT',
  View: 'VIEW',
  StyleSheet: { create: <T>(s: T) => s },
}));

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { REGISTER_EXTRACT_LOCALES, REGISTER_EXTRACT_STRINGS } from '@opencoop/pdf-templates';
import type { RegisterExtractContent, RegisterExtractLocale } from '@opencoop/pdf-templates';
import { buildRegisterExtractContent, registerExtractHash } from './register-extract';
import type { RegisterEntryView } from './register.types';

const API_ROOT = path.resolve(__dirname, '../../..');

// Renders in a fresh Node process (Node >= 22 can require the ESM renderer).
const RENDER_SCRIPT = `
const React = require('react');
const { renderToBuffer } = require('@react-pdf/renderer');
const { RegisterExtract } = require('@opencoop/pdf-templates');
let input = '';
process.stdin.on('data', (c) => (input += c));
process.stdin.on('end', async () => {
  const props = JSON.parse(input);
  const buf = await renderToBuffer(React.createElement(RegisterExtract, props));
  process.stdout.write(Buffer.from(buf).toString('base64'));
});
`;

function renderPdf(content: RegisterExtractContent): Buffer {
  const props = {
    content,
    contentHash: registerExtractHash(content),
    generatedAt: '2026-11-29T10:15:00.000Z',
  };
  const out = execFileSync(process.execPath, ['-e', RENDER_SCRIPT], {
    cwd: API_ROOT,
    input: JSON.stringify(props),
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60_000,
  });
  return Buffer.from(out.toString(), 'base64');
}

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

function e(
  id: string,
  sequenceNumber: number,
  rest: Partial<RegisterEntryView>,
): RegisterEntryView {
  return {
    id,
    sequenceNumber,
    entryType: 'ISSUE',
    effectiveDate: day('2023-03-01'),
    recordedAt: new Date('2023-03-01T09:00:00Z'),
    shareholderId: 'm1',
    counterpartyShareholderId: null,
    shareClassId: 'A',
    quantity: 0,
    amount: 0,
    paidInAmount: 0,
    pricePerShare: null,
    transferReason: null,
    lotId: null,
    counterpartyLotId: null,
    groupId: null,
    correctsEntryId: null,
    reversed: false,
    actorType: 'SYSTEM',
    actorUserId: null,
    origin: 'BACKFILL',
    sourceType: 'REGISTRATION',
    sourceId: null,
    entryHash: id,
    ...rest,
  } as RegisterEntryView;
}

/** Fake coop with every entry type, used for the tests and the sample PDFs. */
function sampleContent(language: RegisterExtractLocale): RegisterExtractContent {
  const entries = [
    e('1', 1, { quantity: 4, amount: 1000, pricePerShare: 250 }),
    e('2', 2, { entryType: 'PAYMENT', amount: 1000, effectiveDate: day('2023-03-10') }),
    e('3', 3, {
      shareholderId: 'm2',
      quantity: 20,
      amount: 2000,
      pricePerShare: 100,
      shareClassId: 'B',
    }),
    e('4', 4, { shareholderId: 'm2', entryType: 'PAYMENT', amount: 1500, shareClassId: 'B' }),
    e('5', 5, {
      entryType: 'TRANSFER',
      effectiveDate: day('2024-05-02'),
      counterpartyShareholderId: 'm3',
      quantity: 1,
      amount: 250,
      paidInAmount: 250,
      pricePerShare: 250,
      transferReason: 'INHERITANCE',
    }),
    e('6', 6, { shareholderId: 'm4', quantity: 2, amount: 500, pricePerShare: 250 }),
    e('7', 7, { shareholderId: 'm4', entryType: 'PAYMENT', amount: 500 }),
    e('8', 8, {
      shareholderId: 'm4',
      entryType: 'WITHDRAWAL',
      effectiveDate: day('2025-06-30'),
      quantity: 2,
      amount: 500,
      paidInAmount: 500,
      pricePerShare: 250,
    }),
    e('9', 9, {
      shareholderId: 'm4',
      entryType: 'REPAYMENT',
      amount: 500,
      effectiveDate: day('2025-07-15'),
    }),
    e('10', 10, { shareholderId: 'm2', entryType: 'PAYMENT', amount: 300, shareClassId: 'B' }),
    e('11', 11, {
      shareholderId: 'm2',
      entryType: 'CORRECTION',
      amount: 300,
      shareClassId: 'B',
      correctsEntryId: '10',
    }),
  ];
  const cls = (id: string, shares: number, sub: number, paid: number) => ({
    shareClassId: id,
    shareClassCode: id,
    shareClassName: id === 'A' ? 'Coöperanten' : 'Sympathisanten',
    hasVotingRights: id === 'A',
    shares,
    subscribedAmount: sub,
    paidInAmount: paid,
    unpaidAmount: Math.max(0, sub - paid),
  });
  const member = (id: string, classes: ReturnType<typeof cls>[], extra = {}) => ({
    shareholderId: id,
    isMember: classes.some((c) => c.shares > 0),
    memberSince: classes.some((c) => c.shares > 0) ? day('2023-03-01') : null,
    deceasedAt: null,
    classes,
    totalShares: classes.reduce((s, c) => s + c.shares, 0),
    totalSubscribedAmount: classes.reduce((s, c) => s + c.subscribedAmount, 0),
    totalPaidInAmount: classes.reduce((s, c) => s + c.paidInAmount, 0),
    ...extra,
  });
  return buildRegisterExtractContent({
    scope: 'FULL',
    language,
    asOf: day('2026-11-29'),
    coop: {
      name: 'Zonnedak Proefcoöperatie CV',
      legalForm: 'Coöperatieve vennootschap erkend als sociale onderneming',
      vatNumber: 'BE0999.888.777',
      coopAddress: { street: 'Proeflaan', number: '12', postalCode: '9000', city: 'Gent' },
    },
    shareClasses: [
      {
        id: 'A',
        code: 'A',
        name: 'Coöperanten',
        pricePerShare: 250,
        hasVotingRights: true,
        dividendRateOverride: null,
      },
      {
        id: 'B',
        code: 'B',
        name: 'Sympathisanten',
        pricePerShare: 100,
        hasVotingRights: false,
        dividendRateOverride: 0.015,
      },
    ],
    holdings: {
      coopId: 'coop-sample',
      asOf: day('2026-11-29'),
      knownAt: new Date('2026-11-29T10:00:00Z'),
      lastSequenceNumber: 11,
      members: [
        member('m1', [cls('A', 3, 750, 750)]),
        member('m2', [cls('B', 20, 2000, 1500)]),
        member('m3', [cls('A', 1, 250, 250)], { memberSince: day('2024-05-02') }),
        member('m4', [], { isMember: false, memberSince: null }),
      ],
      classTotals: [
        {
          shareClassId: 'A',
          shareClassCode: 'A',
          shareClassName: 'Coöperanten',
          hasVotingRights: true,
          shares: 4,
          subscribedAmount: 1000,
          paidInAmount: 1000,
        },
        {
          shareClassId: 'B',
          shareClassCode: 'B',
          shareClassName: 'Sympathisanten',
          hasVotingRights: false,
          shares: 20,
          subscribedAmount: 2000,
          paidInAmount: 1500,
        },
      ],
    },
    entries,
    shareholders: [
      {
        id: 'm1',
        type: 'INDIVIDUAL',
        memberNumber: 1,
        firstName: 'Jana',
        lastName: 'Voorbeeld',
        companyName: null,
        companyId: null,
        address: { city: 'Gent' },
      },
      {
        id: 'm2',
        type: 'COMPANY',
        memberNumber: 2,
        firstName: null,
        lastName: null,
        companyName: 'Fictief Bouw BV',
        companyId: '0555.444.333',
        address: { city: 'Liège' },
      },
      {
        id: 'm3',
        type: 'MINOR',
        memberNumber: 3,
        firstName: 'Lou',
        lastName: 'Voorbeeld',
        companyName: null,
        companyId: null,
        address: { city: 'Eupen' },
      },
      {
        id: 'm4',
        type: 'INDIVIDUAL',
        memberNumber: 4,
        firstName: 'Pieter',
        lastName: 'Testmans',
        companyName: null,
        companyId: null,
        address: { city: 'Brussel' },
      },
    ],
  });
}

describe('register extract strings', () => {
  const keysOf = (o: object) => Object.keys(o).sort();

  it('covers nl, fr, de and en', () => {
    expect([...REGISTER_EXTRACT_LOCALES].sort()).toEqual(['de', 'en', 'fr', 'nl']);
    expect(keysOf(REGISTER_EXTRACT_STRINGS)).toEqual(['de', 'en', 'fr', 'nl']);
  });

  it.each(['fr', 'de', 'en'] as const)('%s has every key nl has, and no empty string', (locale) => {
    const nl = REGISTER_EXTRACT_STRINGS.nl as unknown as Record<string, unknown>;
    const other = REGISTER_EXTRACT_STRINGS[locale] as unknown as Record<string, unknown>;
    expect(keysOf(other)).toEqual(keysOf(nl));
    for (const key of Object.keys(nl)) {
      const value = other[key];
      if (typeof value === 'object' && value) {
        expect(keysOf(value)).toEqual(keysOf(nl[key] as object));
        for (const v of Object.values(value)) expect(String(v).trim()).not.toBe('');
      } else if (typeof value === 'function') {
        expect(String((value as (n: number) => string)(5))).toContain('5');
      } else {
        expect(String(value).trim()).not.toBe('');
      }
    }
  });

  it('carries the four register titles', () => {
    expect(REGISTER_EXTRACT_STRINGS.nl.title).toBe('Uittreksel uit het aandelenregister');
    expect(REGISTER_EXTRACT_STRINGS.fr.title).toBe('Extrait du registre des parts');
    expect(REGISTER_EXTRACT_STRINGS.de.title).toBe('Auszug aus dem Anteilsregister');
    expect(REGISTER_EXTRACT_STRINGS.en.title).toBe('Extract from the share register');
  });
});

describe('register extract PDF', () => {
  // Set REGISTER_EXTRACT_SAMPLE_DIR to keep the rendered PDFs for a visual check.
  const sampleDir = process.env.REGISTER_EXTRACT_SAMPLE_DIR;

  it.each(['nl', 'fr', 'de', 'en'] as const)(
    'renders a %s extract',
    (locale) => {
      const pdf = renderPdf(sampleContent(locale));
      expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(pdf.length).toBeGreaterThan(5_000);
      if (sampleDir) fs.writeFileSync(path.join(sampleDir, `extract-${locale}.pdf`), pdf);
    },
    60_000,
  );

  it('renders an empty register', () => {
    const empty = { ...sampleContent('nl'), members: [], classes: [], lastSequenceNumber: 0 };
    expect(renderPdf(empty).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  }, 60_000);
});
