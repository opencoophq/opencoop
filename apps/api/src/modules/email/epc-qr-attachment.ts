import * as QRCode from 'qrcode';
import { generateEpcQrPayload } from '@opencoop/shared';
import type { InlineEmailAttachment } from './email-attachments';

/** Content-ID of the EPC-QR image; the HTML references it as `cid:epc-qr@opencoop`. */
export const EPC_QR_CID = 'epc-qr@opencoop';

export interface EpcQrParams {
  beneficiaryName?: string | null;
  iban?: string | null;
  bic?: string | null;
  amount?: number | null;
  /** Structured reference (OGM). */
  reference?: string | null;
}

/**
 * Builds the SEPA (EPC) payment QR as an inline PNG attachment.
 * Returns null when the data cannot make a payable QR: no IBAN, no beneficiary,
 * or an amount that is not a positive number.
 */
export async function buildEpcQrInlineAttachment(
  params: EpcQrParams,
): Promise<InlineEmailAttachment | null> {
  const iban = typeof params.iban === 'string' ? params.iban.trim() : '';
  const beneficiaryName =
    typeof params.beneficiaryName === 'string' ? params.beneficiaryName.trim() : '';
  const amount = params.amount;
  if (!iban || !beneficiaryName) return null;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return null;

  const payload = generateEpcQrPayload({
    beneficiaryName,
    iban,
    bic: params.bic ?? undefined,
    amount,
    reference: params.reference ?? undefined,
  });

  const content = await QRCode.toBuffer(payload, {
    type: 'png',
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 240,
  });

  return { filename: 'epc-qr.png', content, contentType: 'image/png', cid: EPC_QR_CID };
}
