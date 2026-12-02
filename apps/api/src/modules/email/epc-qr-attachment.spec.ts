import { buildEpcQrInlineAttachment, EPC_QR_CID } from './epc-qr-attachment';

// Real PNG encoding is slow inside Jest's VM sandbox (seconds, against ~150 ms
// in plain Node), so the tests that encode a PNG get a longer timeout.
const PNG_TIMEOUT_MS = 30_000;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('buildEpcQrInlineAttachment', () => {
  const base = {
    beneficiaryName: 'Coöp & Co',
    iban: 'BE68 5390 0754 7034',
    bic: 'GKCCBEBB',
    amount: 75,
    reference: '+++123/4567/89012+++',
  };

  it(
    'returns an inline PNG attachment with the fixed cid',
    async () => {
      const att = await buildEpcQrInlineAttachment(base);

      expect(att).not.toBeNull();
      expect(att!.cid).toBe(EPC_QR_CID);
      expect(EPC_QR_CID).toBe('epc-qr@opencoop');
      expect(att!.filename).toBe('epc-qr.png');
      expect(att!.contentType).toBe('image/png');
      expect(Buffer.isBuffer(att!.content)).toBe(true);
      expect(att!.content.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
    },
    PNG_TIMEOUT_MS,
  );

  it(
    'works without bic and reference',
    async () => {
      const att = await buildEpcQrInlineAttachment({
        beneficiaryName: 'Coop',
        iban: 'BE68539007547034',
        amount: 250,
      });
      expect(att).not.toBeNull();
    },
    PNG_TIMEOUT_MS,
  );

  it.each([
    ['missing IBAN', { iban: undefined }],
    ['empty IBAN', { iban: '  ' }],
    ['missing beneficiary', { beneficiaryName: '' }],
    ['zero amount', { amount: 0 }],
    ['negative amount', { amount: -5 }],
    ['NaN amount', { amount: NaN }],
    ['missing amount', { amount: undefined }],
    ['string amount', { amount: '75' }],
  ])('returns null for %s', async (_name, override) => {
    const att = await buildEpcQrInlineAttachment({ ...base, ...(override as object) } as any);
    expect(att).toBeNull();
  });
});
