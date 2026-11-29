import { createHash } from 'crypto';
import { Prisma } from '@opencoop/database';
import type {
  RegisterActorType,
  RegisterEntryOrigin,
  RegisterEntryType,
  RegisterSourceType,
  TransferReason,
} from '@opencoop/database';
import { formatRegisterDay } from './register-dates';

/** A decimal as Prisma returns it, a plain number, or a numeric string. */
export type DecimalValue = number | string | { toFixed(digits: number): string };

/** Every stored field of a register entry except `id`, `previousHash` and `entryHash`. */
export interface HashableEntry {
  coopId: string;
  sequenceNumber: number;
  entryType: RegisterEntryType;
  effectiveDate: Date;
  recordedAt: Date;
  shareholderId: string;
  counterpartyShareholderId: string | null;
  shareClassId: string;
  quantity: number;
  amount: DecimalValue;
  paidInAmount: DecimalValue;
  pricePerShare: DecimalValue | null;
  lotId: string | null;
  counterpartyLotId: string | null;
  groupId: string | null;
  transferReason: TransferReason | null;
  correctsEntryId: string | null;
  note: string | null;
  actorType: RegisterActorType;
  actorUserId: string | null;
  origin: RegisterEntryOrigin;
  sourceType: RegisterSourceType;
  sourceId: string | null;
  sourceRevision: number;
}

const money = (value: DecimalValue): string =>
  typeof value === 'object' ? value.toFixed(2) : new Prisma.Decimal(value).toFixed(2);

/**
 * Canonical form of an entry (documented in docs/register/formal-register.md, "Hash
 * chain format"): compact JSON of an object with exactly these keys in this order.
 * effectiveDate is YYYY-MM-DD; recordedAt is ISO 8601 UTC with milliseconds; amount,
 * paidInAmount and pricePerShare are strings with 2 decimals; absent values are JSON
 * null. The entry id is not part of the hash.
 */
export function canonicalEntry(e: HashableEntry): string {
  return JSON.stringify({
    coopId: e.coopId,
    sequenceNumber: e.sequenceNumber,
    entryType: e.entryType,
    effectiveDate: formatRegisterDay(e.effectiveDate),
    recordedAt: e.recordedAt.toISOString(),
    shareholderId: e.shareholderId,
    counterpartyShareholderId: e.counterpartyShareholderId ?? null,
    shareClassId: e.shareClassId,
    quantity: e.quantity,
    amount: money(e.amount),
    paidInAmount: money(e.paidInAmount),
    pricePerShare: e.pricePerShare === null ? null : money(e.pricePerShare),
    lotId: e.lotId ?? null,
    counterpartyLotId: e.counterpartyLotId ?? null,
    groupId: e.groupId ?? null,
    transferReason: e.transferReason ?? null,
    correctsEntryId: e.correctsEntryId ?? null,
    note: e.note ?? null,
    actorType: e.actorType,
    actorUserId: e.actorUserId ?? null,
    origin: e.origin,
    sourceType: e.sourceType,
    sourceId: e.sourceId ?? null,
    sourceRevision: e.sourceRevision,
  });
}

/** entryHash = sha256 hex of (previousHash ?? '') + '\n' + canonicalEntry(entry). */
export function computeEntryHash(previousHash: string | null, entry: HashableEntry): string {
  return createHash('sha256')
    .update(`${previousHash ?? ''}\n${canonicalEntry(entry)}`)
    .digest('hex');
}
