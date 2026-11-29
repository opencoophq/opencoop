/**
 * SEPA Credit Transfer Initiation, ISO 20022 pain.001.001.09: one payment block
 * from the coop's account to many creditors. The caller validates and
 * transliterates every value; this builder only checks the invariants the file
 * itself depends on. Error messages never carry an IBAN, BIC or name.
 */

export const PAIN001_NAMESPACE = 'urn:iso:std:iso:20022:tech:xsd:pain.001.001.09';

export interface Pain001Transaction {
  /** Max 35, unique within the file. */
  endToEndId: string;
  /** Whole euro cents, > 0. */
  amountCents: number;
  creditorName: string;
  iban: string;
  /** Written as the creditor agent when present. */
  bic?: string | null;
  /** Unstructured remittance, max 140. */
  remittance: string;
}

export interface Pain001Input {
  messageId: string;
  paymentInfoId: string;
  createdAt: Date;
  /** Requested execution date, YYYY-MM-DD. */
  executionDate: string;
  initiatingPartyName: string;
  debtor: { name: string; iban: string; bic?: string | null };
  transactions: Pain001Transaction[];
}

const MAX_ID = 35;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function checkId(field: string, value: string): void {
  if (value.length === 0 || value.length > MAX_ID) {
    throw new Error(`pain.001: ${field} must be 1 to ${MAX_ID} characters`);
  }
}

/** 1234 → "12.34". */
export function formatCents(cents: number): string {
  const whole = Math.floor(cents / 100);
  const rest = String(cents % 100).padStart(2, '0');
  return `${whole}.${rest}`;
}

/** xs:dateTime in UTC, whole seconds: 2026-11-29T10:00:00Z. */
function isoSeconds(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Tiny indenting XML writer. Text is always escaped. */
class XmlWriter {
  private readonly lines: string[] = ['<?xml version="1.0" encoding="UTF-8"?>'];
  private depth = 0;

  open(tag: string, attrs = ''): this {
    this.lines.push(`${'  '.repeat(this.depth)}<${tag}${attrs}>`);
    this.depth += 1;
    return this;
  }

  close(tag: string): this {
    this.depth -= 1;
    this.lines.push(`${'  '.repeat(this.depth)}</${tag}>`);
    return this;
  }

  leaf(tag: string, text: string, attrs = ''): this {
    this.lines.push(`${'  '.repeat(this.depth)}<${tag}${attrs}>${escapeXml(text)}</${tag}>`);
    return this;
  }

  toString(): string {
    return `${this.lines.join('\n')}\n`;
  }
}

function writeAgent(
  xml: XmlWriter,
  tag: string,
  bic: string | null | undefined,
  fallback: boolean,
) {
  if (bic) {
    xml.open(tag).open('FinInstnId').leaf('BICFI', bic).close('FinInstnId').close(tag);
  } else if (fallback) {
    xml
      .open(tag)
      .open('FinInstnId')
      .open('Othr')
      .leaf('Id', 'NOTPROVIDED')
      .close('Othr')
      .close('FinInstnId')
      .close(tag);
  }
}

export function buildPain001(input: Pain001Input): string {
  const { transactions } = input;
  if (transactions.length === 0) throw new Error('pain.001: no transactions');
  checkId('MsgId', input.messageId);
  checkId('PmtInfId', input.paymentInfoId);

  const seen = new Set<string>();
  let totalCents = 0;
  transactions.forEach((tx, index) => {
    checkId('EndToEndId', tx.endToEndId);
    if (seen.has(tx.endToEndId)) {
      throw new Error(`pain.001: duplicate EndToEndId at transaction ${index + 1}`);
    }
    seen.add(tx.endToEndId);
    if (!Number.isSafeInteger(tx.amountCents) || tx.amountCents <= 0) {
      throw new Error(
        `pain.001: amount must be a positive whole number of cents (transaction ${index + 1})`,
      );
    }
    totalCents += tx.amountCents;
  });
  const count = String(transactions.length);
  const ctrlSum = formatCents(totalCents);

  const xml = new XmlWriter();
  xml.open('Document', ` xmlns="${PAIN001_NAMESPACE}"`).open('CstmrCdtTrfInitn');

  xml
    .open('GrpHdr')
    .leaf('MsgId', input.messageId)
    .leaf('CreDtTm', isoSeconds(input.createdAt))
    .leaf('NbOfTxs', count)
    .leaf('CtrlSum', ctrlSum)
    .open('InitgPty')
    .leaf('Nm', input.initiatingPartyName)
    .close('InitgPty')
    .close('GrpHdr');

  xml
    .open('PmtInf')
    .leaf('PmtInfId', input.paymentInfoId)
    .leaf('PmtMtd', 'TRF')
    .leaf('NbOfTxs', count)
    .leaf('CtrlSum', ctrlSum)
    .open('PmtTpInf')
    .open('SvcLvl')
    .leaf('Cd', 'SEPA')
    .close('SvcLvl')
    .close('PmtTpInf')
    .open('ReqdExctnDt')
    .leaf('Dt', input.executionDate)
    .close('ReqdExctnDt')
    .open('Dbtr')
    .leaf('Nm', input.debtor.name)
    .close('Dbtr')
    .open('DbtrAcct')
    .open('Id')
    .leaf('IBAN', input.debtor.iban)
    .close('Id')
    .close('DbtrAcct');
  writeAgent(xml, 'DbtrAgt', input.debtor.bic, true);
  xml.leaf('ChrgBr', 'SLEV');

  for (const tx of transactions) {
    xml
      .open('CdtTrfTxInf')
      .open('PmtId')
      .leaf('EndToEndId', tx.endToEndId)
      .close('PmtId')
      .open('Amt')
      .leaf('InstdAmt', formatCents(tx.amountCents), ' Ccy="EUR"')
      .close('Amt');
    writeAgent(xml, 'CdtrAgt', tx.bic, false);
    xml
      .open('Cdtr')
      .leaf('Nm', tx.creditorName)
      .close('Cdtr')
      .open('CdtrAcct')
      .open('Id')
      .leaf('IBAN', tx.iban)
      .close('Id')
      .close('CdtrAcct')
      .open('RmtInf')
      .leaf('Ustrd', tx.remittance)
      .close('RmtInf')
      .close('CdtTrfTxInf');
  }

  xml.close('PmtInf').close('CstmrCdtTrfInitn').close('Document');
  return xml.toString();
}
