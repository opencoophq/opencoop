import { createHash } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { brusselsDay, parseDay } from '../../common/utils/brussels-day';
import { maskedShareholderName } from '../../common/utils/mask-pii';
import { AuditService } from '../audit/audit.service';
import { isValidBic, normalizeBic } from './sepa/bic';
import { isSepaCountry, isValidIban, normalizeIban } from './sepa/iban';
import { buildPain001, Pain001Transaction } from './sepa/pain001';
import { sepaId, sepaText } from './sepa/sepa-text';

/**
 * SEPA payout file (pain.001.001.09) for a dividend period. The XML is built in
 * memory and returned to the caller; it is never stored. Logs and audit entries
 * carry ids, counts and totals only, never an IBAN, BIC or name.
 */

export type SepaExclusionReason =
  | 'ZERO_AMOUNT'
  | 'NO_IBAN'
  | 'INVALID_IBAN'
  | 'NON_SEPA_IBAN'
  | 'INVALID_BIC';

export interface SepaExcludedPayout {
  shareholderId: string;
  memberNumber: number | null;
  /** Display name as stored, not transliterated. The masked label without canViewPII. */
  name: string;
  reason: SepaExclusionReason;
  netAmount: number;
}

export interface SepaSummary {
  periodId: string;
  status: string;
  debtor: { name: string; ibanValid: boolean; bicValid: boolean | null };
  executionDateDefault: string;
  includedCount: number;
  includedTotal: number;
  excludedCount: number;
  excluded: SepaExcludedPayout[];
  /** Earlier pain.001 downloads of this period, newest first. */
  previousExports: SepaPreviousExport[];
}

export interface SepaPreviousExport {
  exportedAt: string;
  msgId: string;
  executionDate: string;
  transactionCount: number;
  total: number;
}

export interface SepaFileOptions {
  /** YYYY-MM-DD, today or later in Brussels. Defaults to the period's payment date or today. */
  executionDate?: string;
  actorId?: string;
  ipAddress?: string;
  userAgent?: string;
}

const NAME_MAX = 70;
const REMITTANCE_MAX = 140;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const EXPORTABLE = new Set(['CALCULATED', 'PAID']);

const IBAN_MESSAGE = 'Coop bank account (IBAN) is missing or invalid; set it in the coop settings';
const BIC_MESSAGE = 'Coop bank BIC is invalid; correct it or leave it empty in the coop settings';

const SHAREHOLDER_SELECT = {
  id: true,
  memberNumber: true,
  type: true,
  firstName: true,
  lastName: true,
  companyName: true,
  bankIban: true,
  bankBic: true,
} as const;

type Coop = { name: string; bankIban: string | null; bankBic: string | null };

type ShareholderRow = {
  id: string;
  memberNumber: number | null;
  type: string;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  bankIban: string | null;
  bankBic: string | null;
};

type Period = {
  id: string;
  year: number;
  name: string | null;
  status: string;
  paymentDate: Date | null;
  payouts: Array<{ id: string; netAmount: { toString(): string }; shareholder: ShareholderRow }>;
};

type Included = {
  payoutId: string;
  shareholder: ShareholderRow;
  cents: number;
  iban: string;
  bic: string | null;
};

type Classified = { included: Included[]; excluded: SepaExcludedPayout[] };

function toCents(value: { toString(): string }): number {
  return Math.round(Number(value.toString()) * 100);
}

function displayName(sh: ShareholderRow): string {
  return sh.type === 'COMPANY'
    ? (sh.companyName ?? '').trim()
    : `${sh.firstName ?? ''} ${sh.lastName ?? ''}`.trim();
}

function creditorName(sh: ShareholderRow): string {
  const name = sepaText(displayName(sh), NAME_MAX);
  if (name) return name;
  return sh.memberNumber !== null ? `Member ${sh.memberNumber}` : 'Member';
}

/**
 * MsgId that only changes when the file's content changes: the same payouts and
 * execution date give the same id on every download, so the bank's duplicate check
 * rejects a second upload. Preimage, joined with `|`: period id, execution date,
 * debtor IBAN, then the sorted `EndToEndId:amountCents:creditorIban` entries. IBANs
 * are normalised, so a corrected IBAN gives a new id.
 */
function stableMessageId(
  periodId: string,
  year: number,
  executionDate: string,
  debtorIban: string,
  transactions: Pain001Transaction[],
): string {
  const entries = transactions
    .map((tx) => `${tx.endToEndId}:${tx.amountCents}:${normalizeIban(tx.iban)}`)
    .sort();
  const hash = createHash('sha256')
    .update([periodId, executionDate, normalizeIban(debtorIban), ...entries].join('|'))
    .digest('hex')
    .slice(0, 12);
  return sepaId(`OCDIV-${year}-${hash}`);
}

// A spreadsheet runs a cell that starts with one of these as a formula.
const FORMULA_START = /^[=+\-@\t\r]/;

/** Quoted CSV text cell; a leading `'` keeps a spreadsheet from running it as a formula. */
export function csvTextCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

function csvRow(cells: string[]): string {
  return cells.join(';');
}

@Injectable()
export class DividendSepaService {
  private readonly logger = new Logger(DividendSepaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Without `canViewPII` the excluded members carry the masked label
   * (`Aandeelhouder #<member number>`) instead of their name, as the reports do.
   */
  async getSummary(coopId: string, periodId: string, canViewPII: boolean): Promise<SepaSummary> {
    const { coop, period } = await this.load(coopId, periodId);
    const classified = this.classify(period);
    const { included } = classified;
    const excluded = canViewPII
      ? classified.excluded
      : classified.excluded.map((row) => ({
          ...row,
          name: maskedShareholderName(row.memberNumber, row.shareholderId),
        }));
    const iban = normalizeIban(coop.bankIban);
    const bic = normalizeBic(coop.bankBic);
    return {
      periodId: period.id,
      status: period.status,
      debtor: {
        name: coop.name,
        ibanValid: isValidIban(iban) && isSepaCountry(iban),
        bicValid: bic ? isValidBic(bic) : null,
      },
      executionDateDefault: this.defaultExecutionDate(period),
      includedCount: included.length,
      includedTotal: included.reduce((sum, row) => sum + row.cents, 0) / 100,
      excludedCount: excluded.length,
      excluded,
      previousExports: await this.previousExports(coopId, period.id),
    };
  }

  async buildFile(
    coopId: string,
    periodId: string,
    options: SepaFileOptions,
  ): Promise<{ filename: string; xml: string }> {
    const { coop, period } = await this.load(coopId, periodId);
    const executionDate =
      this.checkExecutionDate(options.executionDate) ?? this.defaultExecutionDate(period);

    const debtorIban = normalizeIban(coop.bankIban);
    if (!isValidIban(debtorIban) || !isSepaCountry(debtorIban)) {
      throw new ConflictException(IBAN_MESSAGE);
    }
    const debtorBic = normalizeBic(coop.bankBic);
    if (debtorBic && !isValidBic(debtorBic)) throw new ConflictException(BIC_MESSAGE);

    const { included, excluded } = this.classify(period);
    if (included.length === 0) {
      throw new ConflictException('No payouts with a valid IBAN to include');
    }

    const coopName = sepaText(coop.name, NAME_MAX) || 'Cooperative';
    const remittance = sepaText(
      `Dividend ${period.name || period.year} ${coop.name}`,
      REMITTANCE_MAX,
    );
    const transactions = this.transactions(period.year, included, remittance);
    const messageId = stableMessageId(
      period.id,
      period.year,
      executionDate,
      debtorIban,
      transactions,
    );

    const xml = buildPain001({
      messageId,
      paymentInfoId: `${messageId}-1`,
      createdAt: new Date(),
      executionDate,
      initiatingPartyName: coopName,
      debtor: { name: coopName, iban: debtorIban, bic: debtorBic || null },
      transactions,
    });

    const totalCents = included.reduce((sum, row) => sum + row.cents, 0);
    await this.audit.log({
      coopId,
      entity: 'DividendPeriod',
      entityId: period.id,
      action: 'EXPORT',
      changes: [
        {
          field: 'sepaExport',
          oldValue: null,
          newValue: {
            format: 'pain.001.001.09',
            messageId,
            executionDate,
            includedCount: included.length,
            includedTotal: totalCents / 100,
            excludedCount: excluded.length,
          },
        },
      ],
      actorId: options.actorId,
      ipAddress: options.ipAddress,
      userAgent: options.userAgent,
    });
    this.logger.log(
      `SEPA export period=${period.id} coop=${coopId} included=${included.length} ` +
        `excluded=${excluded.length} totalCents=${totalCents}`,
    );

    return { filename: `dividend-${period.year}-pain.001.001.09.xml`, xml };
  }

  async buildExcludedCsv(
    coopId: string,
    periodId: string,
  ): Promise<{ filename: string; csv: string }> {
    const { period } = await this.load(coopId, periodId);
    const { excluded } = this.classify(period);
    const rows = excluded.map((row) =>
      csvRow([
        row.memberNumber === null ? '' : String(row.memberNumber),
        csvTextCell(row.name),
        row.reason,
        row.netAmount.toFixed(2),
      ]),
    );
    return {
      filename: `dividend-${period.year}-sepa-excluded.csv`,
      csv: [csvRow(['Member number', 'Name', 'Reason', 'Net amount']), ...rows].join('\n'),
    };
  }

  private async previousExports(coopId: string, periodId: string): Promise<SepaPreviousExport[]> {
    const entries = await this.prisma.auditLog.findMany({
      where: { coopId, entity: 'DividendPeriod', entityId: periodId, action: 'EXPORT' },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true, changes: true },
    });
    const result: SepaPreviousExport[] = [];
    for (const entry of entries) {
      const change = Array.isArray(entry.changes)
        ? (entry.changes as Array<{ field?: unknown; newValue?: unknown }>).find(
            (c) => c && c.field === 'sepaExport',
          )
        : undefined;
      const value = change?.newValue as Record<string, unknown> | null | undefined;
      if (
        !value ||
        typeof value.messageId !== 'string' ||
        typeof value.executionDate !== 'string' ||
        typeof value.includedCount !== 'number' ||
        typeof value.includedTotal !== 'number' ||
        !Number.isFinite(value.includedTotal)
      ) {
        continue;
      }
      result.push({
        exportedAt: entry.createdAt.toISOString(),
        msgId: value.messageId,
        executionDate: value.executionDate,
        transactionCount: value.includedCount,
        total: value.includedTotal,
      });
    }
    return result;
  }

  private async load(coopId: string, periodId: string): Promise<{ coop: Coop; period: Period }> {
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { name: true, bankIban: true, bankBic: true, dividendSepaExportEnabled: true },
    });
    if (!coop?.dividendSepaExportEnabled) {
      throw new NotFoundException('SEPA export is not enabled for this coop');
    }

    const period = await this.prisma.dividendPeriod.findFirst({
      where: { id: periodId, coopId },
      select: {
        id: true,
        year: true,
        name: true,
        status: true,
        paymentDate: true,
        payouts: {
          where: { shareholder: { coopId } },
          select: { id: true, netAmount: true, shareholder: { select: SHAREHOLDER_SELECT } },
          orderBy: [{ shareholder: { memberNumber: 'asc' } }, { id: 'asc' }],
        },
      },
    });
    if (!period) throw new NotFoundException('Dividend period not found');
    if (!EXPORTABLE.has(period.status)) {
      throw new ConflictException(
        'Dividend period must be calculated before a SEPA export can be made',
      );
    }
    return { coop, period };
  }

  private classify(period: Period): Classified {
    const included: Included[] = [];
    const excluded: SepaExcludedPayout[] = [];
    for (const payout of period.payouts) {
      const sh = payout.shareholder;
      const cents = toCents(payout.netAmount);
      const iban = normalizeIban(sh.bankIban);
      const bic = normalizeBic(sh.bankBic);
      let reason: SepaExclusionReason | null = null;
      if (!(cents > 0)) reason = 'ZERO_AMOUNT';
      else if (!iban) reason = 'NO_IBAN';
      else if (!isValidIban(iban)) reason = 'INVALID_IBAN';
      else if (!isSepaCountry(iban)) reason = 'NON_SEPA_IBAN';
      else if (bic && !isValidBic(bic)) reason = 'INVALID_BIC';

      if (reason) {
        excluded.push({
          shareholderId: sh.id,
          memberNumber: sh.memberNumber,
          name: displayName(sh),
          reason,
          netAmount: Number.isFinite(cents) ? cents / 100 : 0,
        });
      } else {
        included.push({ payoutId: payout.id, shareholder: sh, cents, iban, bic: bic || null });
      }
    }
    return { included, excluded };
  }

  private transactions(year: number, rows: Included[], remittance: string): Pain001Transaction[] {
    const used = new Set<string>();
    return rows.map((row) => {
      const sh = row.shareholder;
      let endToEndId = sepaId(
        `DIV${year}-${sh.memberNumber !== null ? sh.memberNumber : row.payoutId.slice(-10)}`,
      );
      // Payout ids are unique, so the full id resolves any collision.
      if (used.has(endToEndId)) endToEndId = sepaId(`DIV${year}-${row.payoutId}`);
      used.add(endToEndId);
      return {
        endToEndId,
        amountCents: row.cents,
        creditorName: creditorName(sh),
        iban: row.iban,
        bic: row.bic,
        remittance,
      };
    });
  }

  /** The payment date when it is today or later in Brussels, else today. */
  private defaultExecutionDate(period: Pick<Period, 'paymentDate'>): string {
    const today = brusselsDay(new Date());
    const payment = parseDay(period.paymentDate)?.day;
    return payment && payment >= today ? payment : today;
  }

  private checkExecutionDate(value: string | undefined): string | undefined {
    if (value === undefined || value === '') return undefined;
    const parsed = DATE_ONLY.test(value) ? parseDay(value) : null;
    if (!parsed) {
      throw new BadRequestException('executionDate must be a date in YYYY-MM-DD format');
    }
    if (parsed.day < brusselsDay(new Date())) {
      throw new BadRequestException('executionDate must be today or later');
    }
    return parsed.day;
  }
}
