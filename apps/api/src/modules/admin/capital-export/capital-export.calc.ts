import type { RegisterEntryType } from '@opencoop/database';
import { formatRegisterDay } from '../../register/register-dates';
import type { MemberHoldingAsOf, RegisterEntryView } from '../../register/register.types';
import type {
  CapitalExportClassLine,
  CapitalExportRow,
  CapitalExportTypeTotal,
  CapitalMeasures,
  RegisterCapitalStatement,
} from './capital-export.types';

/**
 * Pure math of the register-based capital statement. No database access: the service
 * reads one register prefix (one lastSequenceNumber) and passes it in.
 * Money is summed in integer cents and returned in euros.
 */

/** The fields of a register entry that the statement needs. */
export type ExportEntry = Pick<
  RegisterEntryView,
  | 'id'
  | 'sequenceNumber'
  | 'entryType'
  | 'effectiveDate'
  | 'shareholderId'
  | 'counterpartyShareholderId'
  | 'shareClassId'
  | 'quantity'
  | 'amount'
  | 'paidInAmount'
  | 'pricePerShare'
  | 'transferReason'
  | 'correctsEntryId'
>;

export interface EntryLookup {
  /** Member reference of a shareholder id (member number, else the id). */
  memberRef(shareholderId: string): string;
  /** Class code of a share class id. */
  classCode(shareClassId: string): string;
  /** An entry of the same register prefix, by id. */
  entry(id: string): ExportEntry | undefined;
}

export interface StatementShareClass {
  id: string;
  code: string;
  name: string;
}

export interface BuildStatementInput {
  /** YYYY-MM-DD, inclusive. */
  from: string;
  /** YYYY-MM-DD, inclusive. */
  to: string;
  lastSequenceNumber: number;
  /** Every entry of the register prefix with effectiveDate <= to. */
  entries: readonly ExportEntry[];
  /** Holdings-as-of on the day before `from`, per share class id. */
  opening: ReadonlyMap<string, CapitalMeasures>;
  /** Holdings-as-of on `to`, per share class id. */
  closing: ReadonlyMap<string, CapitalMeasures>;
  /** Every share class of the coop. */
  classes: readonly StatementShareClass[];
  /** Member number (as text) per shareholder id. */
  memberRefs: ReadonlyMap<string, string>;
  generatedAt?: Date;
}

/** Fixed order of the type totals. */
export const ENTRY_TYPES: readonly RegisterEntryType[] = [
  'ISSUE',
  'PAYMENT',
  'TRANSFER',
  'WITHDRAWAL',
  'EXCLUSION',
  'REPAYMENT',
  'CORRECTION',
];

const toCents = (euros: number) => Math.round(euros * 100);
const toEuros = (cents: number) => cents / 100;
/** Avoid -0 in output. */
const clean = (n: number) => (n === 0 ? 0 : n);

interface MeasureCents {
  shares: number;
  subscribedCents: number;
  paidInCents: number;
}

const zeroCents = (): MeasureCents => ({ shares: 0, subscribedCents: 0, paidInCents: 0 });

const toMeasureCents = (m: CapitalMeasures | undefined): MeasureCents => ({
  shares: m?.shares ?? 0,
  subscribedCents: toCents(m?.subscribed ?? 0),
  paidInCents: toCents(m?.paidIn ?? 0),
});

const toMeasures = (m: MeasureCents): CapitalMeasures => ({
  shares: clean(m.shares),
  subscribed: clean(toEuros(m.subscribedCents)),
  paidIn: clean(toEuros(m.paidInCents)),
});

const addCents = (a: MeasureCents, b: MeasureCents): MeasureCents => ({
  shares: a.shares + b.shares,
  subscribedCents: a.subscribedCents + b.subscribedCents,
  paidInCents: a.paidInCents + b.paidInCents,
});

const subCents = (a: MeasureCents, b: MeasureCents): MeasureCents => ({
  shares: a.shares - b.shares,
  subscribedCents: a.subscribedCents - b.subscribedCents,
  paidInCents: a.paidInCents - b.paidInCents,
});

const isZero = (m: MeasureCents) =>
  m.shares === 0 && m.subscribedCents === 0 && m.paidInCents === 0;

/** Sum of members[].classes per share class id. */
export function measuresByClass(
  members: readonly Pick<MemberHoldingAsOf, 'classes'>[],
): Map<string, CapitalMeasures> {
  const cents = new Map<string, MeasureCents>();
  for (const m of members) {
    for (const c of m.classes) {
      const sum = cents.get(c.shareClassId) ?? zeroCents();
      sum.shares += c.shares;
      sum.subscribedCents += toCents(c.subscribedAmount);
      sum.paidInCents += toCents(c.paidInAmount);
      cents.set(c.shareClassId, sum);
    }
  }
  return new Map([...cents].map(([id, m]) => [id, toMeasures(m)]));
}

/**
 * The rows of one register entry, signed from the member's point of view.
 *
 * This MIRRORS `deltas()` in register/holdings-calculator.ts (private there): the same
 * subscribed value rule (pricePerShare null ⇒ amount, else quantity × price, in integer
 * cents) and the same sign per type. Keep the two in step. If they drift, the
 * reconciliation of every statement (closing − (opening + mutations)) shows it.
 *
 * A CORRECTION gives the negated rows of the entry it reverses, as `effectiveEntries()`
 * drops both. A correction whose target is not in the prefix, or whose target is itself
 * a CORRECTION, changes no holding there, so it gives no rows here either.
 */
export function entryRows(entry: ExportEntry, lookup: EntryLookup): CapitalExportRow[] {
  if (entry.entryType === 'CORRECTION') {
    const target = entry.correctsEntryId ? lookup.entry(entry.correctsEntryId) : undefined;
    if (!target || target.entryType === 'CORRECTION') return [];
    return entryRows(target, lookup).map((row) => ({
      ...row,
      date: formatRegisterDay(entry.effectiveDate),
      sequenceNumber: entry.sequenceNumber,
      entryType: 'CORRECTION',
      shares: clean(-row.shares),
      subscribed: clean(-row.subscribed),
      paidIn: clean(-row.paidIn),
      exitValue: row.exitValue === null ? null : clean(-row.exitValue),
      repaid: row.repaid === null ? null : clean(-row.repaid),
      correctsSequenceNumber: target.sequenceNumber,
    }));
  }

  const qty = entry.quantity;
  const amountCents = toCents(entry.amount);
  const paidInCents = toCents(entry.paidInAmount);
  const valueCents =
    entry.pricePerShare === null ? amountCents : qty * toCents(entry.pricePerShare);

  const row = (
    shareholderId: string,
    shares: number,
    subscribedCents: number,
    paidCents: number,
    extra: Partial<CapitalExportRow> = {},
  ): CapitalExportRow => ({
    date: formatRegisterDay(entry.effectiveDate),
    sequenceNumber: entry.sequenceNumber,
    entryType: entry.entryType,
    shareholderId,
    memberRef: lookup.memberRef(shareholderId),
    shareClassId: entry.shareClassId,
    shareClassCode: lookup.classCode(entry.shareClassId),
    shares: clean(shares),
    subscribed: clean(toEuros(subscribedCents)),
    paidIn: clean(toEuros(paidCents)),
    exitValue: null,
    repaid: null,
    counterpartyMemberRef: null,
    transferReason: null,
    correctsSequenceNumber: null,
    ...extra,
  });

  switch (entry.entryType) {
    case 'ISSUE':
      return [row(entry.shareholderId, qty, amountCents, 0)];
    case 'PAYMENT':
      return [row(entry.shareholderId, 0, 0, amountCents)];
    case 'TRANSFER': {
      const to = entry.counterpartyShareholderId;
      const out = [
        row(entry.shareholderId, -qty, -valueCents, -paidInCents, {
          counterpartyMemberRef: to ? lookup.memberRef(to) : null,
          transferReason: entry.transferReason,
        }),
      ];
      if (to) {
        out.push(
          row(to, qty, valueCents, paidInCents, {
            counterpartyMemberRef: lookup.memberRef(entry.shareholderId),
            transferReason: entry.transferReason,
          }),
        );
      }
      return out;
    }
    case 'WITHDRAWAL':
    case 'EXCLUSION':
      return [
        row(entry.shareholderId, -qty, -valueCents, -paidInCents, {
          exitValue: toEuros(amountCents),
        }),
      ];
    case 'REPAYMENT':
      // A payout to the member, not a capital movement.
      return [row(entry.shareholderId, 0, 0, 0, { repaid: toEuros(amountCents) })];
    default:
      return [];
  }
}

const rowCents = (r: CapitalExportRow): MeasureCents => ({
  shares: r.shares,
  subscribedCents: toCents(r.subscribed),
  paidInCents: toCents(r.paidIn),
});

/** Build the statement for [from, to] from one register prefix. */
export function buildStatement(input: BuildStatementInput): RegisterCapitalStatement {
  const entryById = new Map(input.entries.map((e) => [e.id, e]));
  const classById = new Map(input.classes.map((c) => [c.id, c]));
  const lookup: EntryLookup = {
    memberRef: (id) => input.memberRefs.get(id) ?? id,
    classCode: (id) => classById.get(id)?.code ?? '',
    entry: (id) => entryById.get(id),
  };

  const rows = input.entries
    .flatMap((entry) => entryRows(entry, lookup))
    .filter((r) => r.date >= input.from && r.date <= input.to)
    .map((r, index) => ({ r, index }))
    // Stable: the two rows of a transfer keep their order (transferor first).
    .sort(
      (a, b) =>
        a.r.date.localeCompare(b.r.date) ||
        a.r.sequenceNumber - b.r.sequenceNumber ||
        a.index - b.index,
    )
    .map(({ r }) => r);

  const mutationCents = new Map<string, MeasureCents>();
  for (const r of rows) {
    mutationCents.set(
      r.shareClassId,
      addCents(mutationCents.get(r.shareClassId) ?? zeroCents(), rowCents(r)),
    );
  }

  // Every class of the coop, plus any class id seen only in the data.
  const classIds = new Set<string>(input.classes.map((c) => c.id));
  for (const id of [...input.opening.keys(), ...input.closing.keys(), ...mutationCents.keys()]) {
    classIds.add(id);
  }
  const classMeta = [...classIds]
    .map((id) => classById.get(id) ?? { id, code: '', name: '' })
    .sort((a, b) => a.code.localeCompare(b.code) || a.id.localeCompare(b.id));

  let totalOpening = zeroCents();
  let totalMutations = zeroCents();
  let totalClosing = zeroCents();
  const classes: CapitalExportClassLine[] = classMeta.map((cls) => {
    const opening = toMeasureCents(input.opening.get(cls.id));
    const mutations = mutationCents.get(cls.id) ?? zeroCents();
    const closing = toMeasureCents(input.closing.get(cls.id));
    totalOpening = addCents(totalOpening, opening);
    totalMutations = addCents(totalMutations, mutations);
    totalClosing = addCents(totalClosing, closing);
    return {
      shareClassId: cls.id,
      shareClassCode: cls.code,
      shareClassName: cls.name,
      ...line(opening, mutations, closing),
    };
  });
  const total = line(totalOpening, totalMutations, totalClosing);

  const byType: CapitalExportTypeTotal[] = ENTRY_TYPES.map((entryType) => {
    const ofType = rows.filter((r) => r.entryType === entryType);
    const sum = (pick: (r: CapitalExportRow) => number | null) =>
      clean(toEuros(ofType.reduce((s, r) => s + toCents(pick(r) ?? 0), 0)));
    return {
      entryType,
      rows: ofType.length,
      shares: clean(ofType.reduce((s, r) => s + r.shares, 0)),
      subscribed: sum((r) => r.subscribed),
      paidIn: sum((r) => r.paidIn),
      exitValue: sum((r) => r.exitValue),
      repaid: sum((r) => r.repaid),
    };
  });

  return {
    basis: 'register',
    from: input.from,
    to: input.to,
    lastSequenceNumber: input.lastSequenceNumber,
    generatedAt: (input.generatedAt ?? new Date()).toISOString(),
    rows,
    classes,
    total,
    byType,
    reconciled: classes.every((c) => c.reconciled),
  };
}

function line(
  opening: MeasureCents,
  mutations: MeasureCents,
  closing: MeasureCents,
): Omit<CapitalExportClassLine, 'shareClassId' | 'shareClassCode' | 'shareClassName'> {
  const expectedClosing = addCents(opening, mutations);
  const difference = subCents(closing, expectedClosing);
  return {
    opening: toMeasures(opening),
    mutations: toMeasures(mutations),
    expectedClosing: toMeasures(expectedClosing),
    closing: toMeasures(closing),
    difference: toMeasures(difference),
    reconciled: isZero(difference),
  };
}
