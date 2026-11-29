import { PAIN001_NAMESPACE, buildPain001, formatCents } from './pain001';
import { sampleInput } from './pain001-test-utils';

/** Text of every `<tag>` in document order. */
function values(xml: string, tag: string): string[] {
  return [...xml.matchAll(new RegExp(`<${tag}(?: [^>]*)?>([^<]*)</${tag}>`, 'g'))].map((m) => m[1]);
}

function inOrder(xml: string, tags: string[]): boolean {
  const positions = tags.map((tag) => xml.indexOf(`<${tag}>`));
  return positions.every((p, i) => p >= 0 && (i === 0 || p > positions[i - 1]));
}

describe('formatCents', () => {
  it.each([
    [1, '0.01'],
    [5, '0.05'],
    [1234, '12.34'],
    [100000, '1000.00'],
  ])('%i cents → %s', (cents, text) => {
    expect(formatCents(cents)).toBe(text);
  });
});

describe('buildPain001', () => {
  it('declares UTF-8 and the pain.001.001.09 namespace', () => {
    const xml = buildPain001(sampleInput());
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(PAIN001_NAMESPACE).toBe('urn:iso:std:iso:20022:tech:xsd:pain.001.001.09');
    expect(xml).toContain(`<Document xmlns="${PAIN001_NAMESPACE}">`);
    expect(xml).toContain('<CstmrCdtTrfInitn>');
  });

  it('counts transactions and sums amounts in the header and the payment block', () => {
    const xml = buildPain001(sampleInput());
    expect(values(xml, 'NbOfTxs')).toEqual(['2', '2']);
    expect(values(xml, 'CtrlSum')).toEqual(['12.39', '12.39']);
    expect(values(xml, 'InstdAmt')).toEqual(['12.34', '0.05']);
    expect(xml).toContain('<InstdAmt Ccy="EUR">12.34</InstdAmt>');
  });

  it('sums without floating-point drift', () => {
    const tx = sampleInput().transactions[0];
    const transactions = Array.from({ length: 10 }, (_, i) => ({
      ...tx,
      endToEndId: `DIV2025-${i}`,
      amountCents: 10, // 0.10 ten times is 1.00, not 0.9999999999999999
    }));
    expect(values(buildPain001(sampleInput({ transactions })), 'CtrlSum')).toEqual([
      '1.00',
      '1.00',
    ]);
  });

  it('writes the group header, payment block and transactions in XSD order', () => {
    const xml = buildPain001(sampleInput());
    expect(inOrder(xml, ['GrpHdr', 'MsgId', 'CreDtTm', 'NbOfTxs', 'CtrlSum', 'InitgPty'])).toBe(
      true,
    );
    expect(
      inOrder(xml, [
        'PmtInf',
        'PmtInfId',
        'PmtMtd',
        'PmtTpInf',
        'SvcLvl',
        'ReqdExctnDt',
        'Dbtr',
        'DbtrAcct',
        'DbtrAgt',
        'ChrgBr',
        'CdtTrfTxInf',
        'PmtId',
        'EndToEndId',
        'Amt',
        'CdtrAgt',
        'Cdtr',
        'CdtrAcct',
        'RmtInf',
        'Ustrd',
      ]),
    ).toBe(true);
    expect(values(xml, 'MsgId')).toEqual(['OCDIV-2025-0123456789ab']);
    expect(values(xml, 'CreDtTm')).toEqual(['2026-11-29T10:00:00Z']);
    expect(values(xml, 'PmtMtd')).toEqual(['TRF']);
    expect(values(xml, 'Cd')).toEqual(['SEPA']);
    expect(values(xml, 'Dt')).toEqual(['2026-12-01']);
    expect(values(xml, 'ChrgBr')).toEqual(['SLEV']);
    expect(values(xml, 'EndToEndId')).toEqual(['DIV2025-1', 'DIV2025-2']);
    expect(values(xml, 'IBAN')).toEqual([
      'BE68539007547034',
      'NL91ABNA0417164300',
      'DE89370400440532013000',
    ]);
  });

  it('writes a creditor agent only when the creditor has a BIC', () => {
    const xml = buildPain001(sampleInput());
    expect(values(xml, 'BICFI')).toEqual(['GKCCBEBB', 'ABNANL2A']);
    const second = xml.slice(xml.lastIndexOf('<CdtTrfTxInf>'));
    expect(second).not.toContain('<CdtrAgt>');
  });

  it('writes NOTPROVIDED as the debtor agent without a debtor BIC', () => {
    const xml = buildPain001(sampleInput({ debtor: { name: 'Coop', iban: 'BE68539007547034' } }));
    const dbtrAgt = xml.slice(xml.indexOf('<DbtrAgt>'), xml.indexOf('</DbtrAgt>'));
    expect(dbtrAgt).toContain('<Othr>');
    expect(values(dbtrAgt + '</DbtrAgt>', 'Id')).toEqual(['NOTPROVIDED']);
    expect(dbtrAgt).not.toContain('<BICFI>');
  });

  it('escapes XML special characters', () => {
    const tx = { ...sampleInput().transactions[0], creditorName: `A&B <x> "q" 'y'` };
    const xml = buildPain001(sampleInput({ transactions: [tx] }));
    expect(xml).toContain('<Nm>A&amp;B &lt;x&gt; &quot;q&quot; &apos;y&apos;</Nm>');
  });

  it('throws on an empty transaction list', () => {
    expect(() => buildPain001(sampleInput({ transactions: [] }))).toThrow(/no transactions/);
  });

  it.each([0, -1, 1.5, Number.NaN])('throws on amount %p', (amountCents) => {
    const tx = { ...sampleInput().transactions[0], amountCents };
    expect(() => buildPain001(sampleInput({ transactions: [tx] }))).toThrow(/amount/);
  });

  it('throws on an over-long or empty identifier', () => {
    expect(() => buildPain001(sampleInput({ messageId: 'M'.repeat(36) }))).toThrow(/MsgId/);
    expect(() => buildPain001(sampleInput({ paymentInfoId: '' }))).toThrow(/PmtInfId/);
    const tx = { ...sampleInput().transactions[0], endToEndId: 'E'.repeat(36) };
    expect(() => buildPain001(sampleInput({ transactions: [tx] }))).toThrow(/EndToEndId/);
  });

  it('throws on a duplicate EndToEndId', () => {
    const [a, b] = sampleInput().transactions;
    const transactions = [a, { ...b, endToEndId: a.endToEndId }];
    expect(() => buildPain001(sampleInput({ transactions }))).toThrow(/EndToEndId/);
  });

  it('keeps IBANs out of error messages', () => {
    const tx = { ...sampleInput().transactions[0], amountCents: 0 };
    try {
      buildPain001(sampleInput({ transactions: [tx] }));
      throw new Error('expected a throw');
    } catch (err) {
      expect(String(err)).not.toContain('NL91');
    }
  });
});
