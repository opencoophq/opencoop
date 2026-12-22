import { createHash } from 'crypto';
import type {
  RegisterExtractContent,
  RegisterExtractIdentity,
  RegisterExtractLine,
  RegisterExtractLocale,
  RegisterExtractMember,
} from '@opencoop/pdf-templates';
import type { ShareholderType } from '@opencoop/database';
import { formatRegisterDay, toRegisterDay } from './register-dates';
import type { HoldingsAsOf, RegisterEntryView } from './register.types';

/**
 * Pure builder of the canonical content of a register extract (WVV art. 6:25).
 *
 * The content is what the PDF prints and what the fingerprint covers:
 * contentHash = sha256 hex of canonicalJson(content). It holds only what an
 * extract prints: no national id, email, phone, birth date or bank account.
 */

export type ExtractScope = 'FULL' | 'MEMBER';

export interface ExtractCoop {
  name: string;
  legalForm: string | null;
  /** Coop.vatNumber: the KBO/BCE number doubles as the VAT number in Belgium. */
  vatNumber: string | null;
  coopAddress: unknown;
}

export interface ExtractShareClass {
  id: string;
  code: string;
  name: string;
  pricePerShare: number;
  hasVotingRights: boolean;
  dividendRateOverride: number | null;
}

/** The shareholder fields the extract may read. Other fields are ignored. */
export interface ExtractShareholder {
  id: string;
  type: ShareholderType;
  memberNumber: number | null;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  companyId: string | null;
  address: unknown;
}

export interface BuildRegisterExtractInput {
  scope: ExtractScope;
  language: RegisterExtractLocale;
  /** Register day (00:00 UTC form). */
  asOf: Date;
  coop: ExtractCoop;
  shareClasses: ExtractShareClass[];
  /** Holdings of the whole coop on asOf, former members included (class totals come from here). */
  holdings: HoldingsAsOf;
  /** MEMBER scope: the member the extract is for. */
  shareholderId?: string;
  /** Entries up to asOf. FULL: all; MEMBER: at least those touching the member. */
  entries: RegisterEntryView[];
  /** Every member that appears in holdings or entries (parties and counterparties). */
  shareholders: ExtractShareholder[];
}

const cents = (n: number) => Math.round(n * 100) / 100;

const text = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

const addressField = (address: unknown, key: string): string | null =>
  address && typeof address === 'object' ? text((address as Record<string, unknown>)[key]) : null;

/** "Street 1 box 2, 9000 Gent" from a { street, number, box, postalCode, city } object. */
export function formatAddress(address: unknown): string | null {
  const street = [
    addressField(address, 'street'),
    addressField(address, 'number'),
    addressField(address, 'box'),
  ]
    .filter(Boolean)
    .join(' ');
  const place = [addressField(address, 'postalCode'), addressField(address, 'city')]
    .filter(Boolean)
    .join(' ');
  const line = [street, place].filter(Boolean).join(', ');
  return line === '' ? null : line;
}

export function displayName(
  s: Pick<ExtractShareholder, 'type' | 'firstName' | 'lastName' | 'companyName'>,
): string {
  if (s.type === 'COMPANY') {
    return (
      text(s.companyName) ?? ([s.firstName, s.lastName].map(text).filter(Boolean).join(' ') || '-')
    );
  }
  return (
    [s.firstName, s.lastName].map(text).filter(Boolean).join(' ') || text(s.companyName) || '-'
  );
}

/**
 * Art. 6:25 identity: a natural person (or minor) by name and place of residence;
 * a legal person by name, company number and registered office.
 */
export function extractIdentity(s: ExtractShareholder): RegisterExtractIdentity {
  const city = addressField(s.address, 'city');
  if (s.type === 'COMPANY') {
    return {
      name: displayName(s),
      residence: null,
      companyNumber: text(s.companyId),
      registeredOffice: city,
    };
  }
  return { name: displayName(s), residence: city, companyNumber: null, registeredOffice: null };
}

/** The entry fields that decide who its parties are. */
export type PartyEntry = Pick<
  RegisterEntryView,
  'id' | 'entryType' | 'shareholderId' | 'counterpartyShareholderId' | 'correctsEntryId'
>;

/**
 * Parties of an entry as an extract prints them: `from` is the member, `to` the
 * transferee of a TRANSFER. A correction normally copies its target's parties; fall
 * back to the target if not. `type` is the act (for a correction: the reversed act).
 */
export function entryParties(e: PartyEntry, entryById: ReadonlyMap<string, PartyEntry>) {
  const target = e.correctsEntryId ? entryById.get(e.correctsEntryId) : undefined;
  return {
    from: e.shareholderId ?? target?.shareholderId,
    to: e.counterpartyShareholderId ?? target?.counterpartyShareholderId ?? null,
    type: e.entryType === 'CORRECTION' ? (target?.entryType ?? null) : e.entryType,
  };
}

const day = (d: Date | null): string | null => (d ? formatRegisterDay(toRegisterDay(d)) : null);

/** Entry days are already register days (00:00 UTC); never shift them through a time zone. */
const entryDay = (d: Date): string => formatRegisterDay(d);

export function buildRegisterExtractContent(
  input: BuildRegisterExtractInput,
): RegisterExtractContent {
  const { holdings, entries } = input;
  const classById = new Map(input.shareClasses.map((c) => [c.id, c]));
  const holderById = new Map(input.shareholders.map((s) => [s.id, s]));
  const entryById = new Map(entries.map((e) => [e.id, e]));
  const codeOf = (shareClassId: string) => classById.get(shareClassId)?.code ?? '?';

  const totalsById = new Map(holdings.classTotals.map((t) => [t.shareClassId, t]));
  const classes = [...input.shareClasses]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((c) => {
      const totals = totalsById.get(c.id);
      return {
        code: c.code,
        name: c.name,
        pricePerShare: cents(c.pricePerShare),
        hasVotingRights: c.hasVotingRights,
        dividendRate: c.dividendRateOverride,
        totalShares: totals?.shares ?? 0,
        subscribedAmount: cents(totals?.subscribedAmount ?? 0),
        paidInAmount: cents(totals?.paidInAmount ?? 0),
      };
    });

  const reversedBy = new Map<string, number>();
  for (const e of entries) {
    if (e.entryType === 'CORRECTION' && e.correctsEntryId) {
      reversedBy.set(e.correctsEntryId, e.sequenceNumber);
    }
  }

  const counterpartyOf = (id: string | null) => {
    if (!id) return null;
    const s = holderById.get(id);
    return { memberNumber: s?.memberNumber ?? null, name: s ? displayName(s) : '?' };
  };

  const partiesOf = (e: RegisterEntryView) => entryParties(e, entryById);

  const historyOf = (shareholderId: string): RegisterExtractLine[] =>
    entries
      .filter((e) => {
        const p = partiesOf(e);
        return p.from === shareholderId || p.to === shareholderId;
      })
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
      .map((e): RegisterExtractLine => {
        const p = partiesOf(e);
        const isTransfer = p.type === 'TRANSFER';
        const outgoing = p.from === shareholderId;
        const correctsSeq = e.correctsEntryId
          ? (entryById.get(e.correctsEntryId)?.sequenceNumber ?? null)
          : null;
        return {
          sequenceNumber: e.sequenceNumber,
          date: entryDay(e.effectiveDate),
          entryType: e.entryType,
          correctedEntryType: e.entryType === 'CORRECTION' ? p.type : null,
          direction: isTransfer ? (outgoing ? 'OUT' : 'IN') : null,
          classCode: codeOf(e.shareClassId),
          quantity: e.quantity,
          amount: cents(e.amount),
          paidInAmount: cents(e.paidInAmount),
          pricePerShare: e.pricePerShare === null ? null : cents(e.pricePerShare),
          counterparty: isTransfer ? counterpartyOf(outgoing ? p.to : p.from) : null,
          transferReason: isTransfer ? e.transferReason : null,
          correctsSequenceNumber: correctsSeq,
          reversedBySequenceNumber: reversedBy.get(e.id) ?? null,
        };
      });

  const scoped =
    input.scope === 'MEMBER'
      ? holdings.members.filter((m) => m.shareholderId === input.shareholderId)
      : holdings.members;

  const members: RegisterExtractMember[] = scoped.map((m) => {
    const holder = holderById.get(m.shareholderId);
    const fallback: ExtractShareholder = {
      id: m.shareholderId,
      type: 'INDIVIDUAL',
      memberNumber: null,
      firstName: null,
      lastName: null,
      companyName: null,
      companyId: null,
      address: null,
    };
    const s = holder ?? fallback;
    return {
      memberNumber: s.memberNumber,
      shareholderType: s.type,
      identity: extractIdentity(s),
      isMember: m.isMember,
      memberSince: day(m.memberSince),
      deceasedAt: day(m.deceasedAt),
      holdings: m.classes
        .filter((c) => c.shares !== 0 || c.subscribedAmount !== 0 || c.paidInAmount !== 0)
        .map((c) => ({
          classCode: c.shareClassCode,
          shares: c.shares,
          subscribedAmount: cents(c.subscribedAmount),
          paidInAmount: cents(c.paidInAmount),
          unpaidAmount: cents(c.unpaidAmount),
        }))
        .sort((a, b) => a.classCode.localeCompare(b.classCode)),
      totalShares: m.totalShares,
      subscribedAmount: cents(m.totalSubscribedAmount),
      paidInAmount: cents(m.totalPaidInAmount),
      history: historyOf(m.shareholderId),
    };
  });

  const included = members.flatMap((m) => m.history.map((l) => l.sequenceNumber));
  const lastSequenceNumber =
    input.scope === 'FULL'
      ? Math.max(holdings.lastSequenceNumber, 0, ...entries.map((e) => e.sequenceNumber))
      : Math.max(0, ...included);

  return {
    version: 1,
    scope: input.scope,
    language: input.language,
    asOf: formatRegisterDay(input.asOf),
    lastSequenceNumber,
    coop: {
      name: input.coop.name,
      legalForm: text(input.coop.legalForm),
      companyNumber: text(input.coop.vatNumber),
      registeredOffice: formatAddress(input.coop.coopAddress),
    },
    classes,
    members,
  };
}

/** JSON with object keys sorted at every level and no whitespace. Arrays keep their order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new RangeError('Non-finite number in canonical JSON');
    }
    return JSON.stringify(value ?? null);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

export function registerExtractHash(content: RegisterExtractContent): string {
  return createHash('sha256').update(canonicalJson(content)).digest('hex');
}
