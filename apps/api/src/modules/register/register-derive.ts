import type {
  RegisterActorType,
  RegisterEntryOrigin,
  RegisterEntryType,
  RegistrationStatus,
  RegistrationType,
  TransferReason,
} from '@opencoop/database';
import type { DecimalValue } from './register-hash';
import { toRegisterDay } from './register-dates';
import { compareIds } from './register-plan';

/**
 * Pure mapping from operational rows to the register entries they imply (see the
 * table in docs/register/formal-register.md). No database access. Money is kept in
 * integer cents so comparisons are exact.
 */

export interface SourceRegistration {
  id: string;
  shareholderId: string;
  shareClassId: string;
  type: RegistrationType;
  status: RegistrationStatus;
  quantity: number;
  pricePerShare: DecimalValue;
  totalAmount: DecimalValue;
  registerDate: Date;
  processedAt: Date | null;
  createdAt: Date;
  sellsRegistrationId: string | null;
  fromShareholderId: string | null;
  toShareholderId: string | null;
  shareTransferId: string | null;
  processedByUserId: string | null;
}

export interface SourcePayment {
  id: string;
  registrationId: string;
  amount: DecimalValue;
  bankDate: Date;
  createdAt: Date;
  matchedByUserId: string | null;
}

export interface SourceShareTransfer {
  id: string;
  reason: TransferReason;
  processedByUserId: string | null;
}

export interface RegisterSources {
  registrations: SourceRegistration[];
  payments: SourcePayment[];
  shareTransfers: SourceShareTransfer[];
}

export type DerivedEntryType = Exclude<RegisterEntryType, 'CORRECTION' | 'EXCLUSION'>;

/** One entry the source rows imply. Identity: (sourceType, sourceId, entryType). */
export interface DesiredEntry {
  entryType: DerivedEntryType;
  sourceType: 'REGISTRATION' | 'PAYMENT';
  sourceId: string;
  effectiveDate: Date;
  shareholderId: string;
  counterpartyShareholderId: string | null;
  shareClassId: string;
  quantity: number;
  amountCents: number;
  paidInCents: number;
  priceCents: number | null;
  lotId: string | null;
  counterpartyLotId: string | null;
  groupId: string | null;
  transferReason: TransferReason | null;
  actorType: RegisterActorType;
  actorUserId: string | null;
  origin: RegisterEntryOrigin;
  /** Creation time of the source row; tie-breaker for numbering. */
  sourceCreatedAt: Date;
}

export const toCents = (value: DecimalValue): number =>
  Math.round(Number(typeof value === 'object' ? value.toFixed(2) : value) * 100);

const isHeldBuy = (r: SourceRegistration) =>
  r.type === 'BUY' && (r.status === 'ACTIVE' || r.status === 'COMPLETED');
const isCompletedSell = (r: SourceRegistration) => r.type === 'SELL' && r.status === 'COMPLETED';
const byCreated = (a: SourceRegistration, b: SourceRegistration) =>
  a.createdAt.getTime() - b.createdAt.getTime() || compareIds(a.id, b.id);

function actor(
  userId: string | null | undefined,
  origin: RegisterEntryOrigin,
): Pick<DesiredEntry, 'actorType' | 'actorUserId' | 'origin'> {
  if (userId) return { actorType: 'USER', actorUserId: userId, origin };
  return {
    actorType: origin === 'LIVE' ? 'SYSTEM' : 'UNKNOWN_BACKFILL',
    actorUserId: null,
    origin,
  };
}

/**
 * The BUY written for the transferee of each transfer SELL.
 * - ShareTransfer rows: same shareTransferId; per SELL in creation order, the first
 *   unused BUY with the same quantity and price, else the same quantity.
 * - Legacy transfers (no shareTransferId): BUY with fromShareholderId = seller,
 *   shareholderId = recipient, same quantity, createdAt closest to the SELL's.
 */
function pairTransferBuys(registrations: SourceRegistration[]): Map<string, string> {
  const sells = registrations
    .filter((r) => isCompletedSell(r) && r.toShareholderId)
    .sort(byCreated);
  const buys = registrations.filter((r) => r.type === 'BUY' && r.fromShareholderId).sort(byCreated);
  const used = new Set<string>();
  const pairs = new Map<string, string>();

  for (const sell of sells) {
    let match: SourceRegistration | undefined;
    if (sell.shareTransferId) {
      const candidates = buys.filter(
        (b) =>
          !used.has(b.id) &&
          b.shareTransferId === sell.shareTransferId &&
          b.quantity === sell.quantity,
      );
      match =
        candidates.find((b) => toCents(b.pricePerShare) === toCents(sell.pricePerShare)) ??
        candidates[0];
    } else {
      const at = sell.createdAt.getTime();
      match = buys
        .filter(
          (b) =>
            !used.has(b.id) &&
            !b.shareTransferId &&
            b.fromShareholderId === sell.shareholderId &&
            b.shareholderId === sell.toShareholderId &&
            b.quantity === sell.quantity,
        )
        .sort(
          (a, b) =>
            Math.abs(a.createdAt.getTime() - at) - Math.abs(b.createdAt.getTime() - at) ||
            compareIds(a.id, b.id),
        )[0];
    }
    if (match) {
      used.add(match.id);
      pairs.set(sell.id, match.id);
    }
  }
  return pairs;
}

/**
 * How a COMPLETED SELL enters the register. `cancels` is the entry type for shares
 * that leave the member; `repaidBySellPayments` says whether payments on the SELL row
 * become REPAYMENT entries. Wave 2 adds one branch here: a SELL with `memberExitId`
 * becomes WITHDRAWAL or EXCLUSION by MemberExit.kind, with repaidBySellPayments false
 * (payouts then come from EXIT_PAYOUT rows). For that SELL, amount and paidInAmount are
 * both its totalAmount (the paid-in capital that lapses), not quantity x lot price: an
 * exit can cancel shares that are not fully paid. See "Agreements with wave 2" in
 * docs/register/holdings-as-of.md.
 */
type SellKind =
  | { entryType: 'TRANSFER'; repaidBySellPayments: false }
  | { entryType: 'WITHDRAWAL'; repaidBySellPayments: true };

function classifySell(sell: SourceRegistration): SellKind {
  if (sell.toShareholderId) return { entryType: 'TRANSFER', repaidBySellPayments: false };
  return { entryType: 'WITHDRAWAL', repaidBySellPayments: true };
}

export function deriveRegisterEntries(
  sources: RegisterSources,
  origin: RegisterEntryOrigin,
): DesiredEntry[] {
  const byId = new Map(sources.registrations.map((r) => [r.id, r]));
  const transfers = new Map(sources.shareTransfers.map((t) => [t.id, t]));
  const transferBuys = pairTransferBuys(sources.registrations);
  const out: DesiredEntry[] = [];

  const base = (r: SourceRegistration) => ({
    shareholderId: r.shareholderId,
    shareClassId: r.shareClassId,
    counterpartyShareholderId: null,
    counterpartyLotId: null,
    groupId: null,
    transferReason: null,
  });
  /** Price and paid-in moved for a SELL: the sold BUY's price, else the SELL's own. */
  const sold = (sell: SourceRegistration) => {
    const lot = sell.sellsRegistrationId ? byId.get(sell.sellsRegistrationId) : undefined;
    const priceCents = toCents((lot ?? sell).pricePerShare);
    return { priceCents, paidInCents: sell.quantity * priceCents };
  };

  for (const r of sources.registrations) {
    if (isHeldBuy(r) && !r.fromShareholderId) {
      out.push({
        ...base(r),
        entryType: 'ISSUE',
        sourceType: 'REGISTRATION',
        sourceId: r.id,
        effectiveDate: toRegisterDay(r.registerDate),
        quantity: r.quantity,
        amountCents: toCents(r.totalAmount),
        paidInCents: 0,
        priceCents: toCents(r.pricePerShare),
        lotId: r.id,
        ...actor(r.processedByUserId, origin),
        sourceCreatedAt: r.createdAt,
      });
    } else if (isCompletedSell(r)) {
      const transfer = r.shareTransferId ? transfers.get(r.shareTransferId) : undefined;
      const kind = classifySell(r);
      const isTransfer = kind.entryType === 'TRANSFER';
      // amount = the SELL's value (totalAmount); paidInAmount = capital on the
      // cancelled or moved shares (quantity x sold-lot price). That is the paid-in
      // capital because only fully paid shares can be sold or transferred
      // (RegistrationsService.getAvailableShares).
      out.push({
        ...base(r),
        entryType: kind.entryType,
        sourceType: 'REGISTRATION',
        sourceId: r.id,
        effectiveDate: toRegisterDay(r.processedAt ?? r.registerDate),
        quantity: r.quantity,
        amountCents: toCents(r.totalAmount),
        ...sold(r),
        lotId: r.sellsRegistrationId,
        ...(isTransfer && {
          counterpartyShareholderId: r.toShareholderId,
          counterpartyLotId: transferBuys.get(r.id) ?? null,
          groupId: r.shareTransferId,
          transferReason: transfer?.reason ?? 'OTHER',
        }),
        ...actor(
          isTransfer ? (transfer?.processedByUserId ?? r.processedByUserId) : r.processedByUserId,
          origin,
        ),
        sourceCreatedAt: r.createdAt,
      });
    }
  }

  for (const p of sources.payments) {
    const r = byId.get(p.registrationId);
    if (!r) continue;
    let entryType: DerivedEntryType;
    if (isHeldBuy(r) && !r.fromShareholderId) entryType = 'PAYMENT';
    else if (isCompletedSell(r) && classifySell(r).repaidBySellPayments) entryType = 'REPAYMENT';
    else continue;
    out.push({
      ...base(r),
      entryType,
      sourceType: 'PAYMENT',
      sourceId: p.id,
      effectiveDate: toRegisterDay(p.bankDate),
      quantity: 0,
      amountCents: toCents(p.amount),
      paidInCents: 0,
      priceCents: null,
      lotId: entryType === 'PAYMENT' ? r.id : r.sellsRegistrationId,
      ...actor(p.matchedByUserId, origin),
      sourceCreatedAt: p.createdAt,
    });
  }

  return out;
}

export interface OperationalHolding {
  shareholderId: string;
  shareClassId: string;
  shares: number;
  paidInCents: number;
}

/**
 * Holdings per member and class as the app counts them today, for reconciliation:
 * shares = BUY (ACTIVE/COMPLETED) quantity - COMPLETED SELL quantity; paid-in =
 * payments on those BUYs - COMPLETED SELL quantity x the sold BUY's price (else the
 * SELL's own price). Transfer rows count on both sides, as they do in the app.
 */
export function countOperationalHoldings(
  sources: Pick<RegisterSources, 'registrations' | 'payments'>,
): OperationalHolding[] {
  const byId = new Map(sources.registrations.map((r) => [r.id, r]));
  const rows = new Map<string, OperationalHolding>();
  const row = (r: SourceRegistration) => {
    const key = `${r.shareholderId}:${r.shareClassId}`;
    let h = rows.get(key);
    if (!h) {
      h = {
        shareholderId: r.shareholderId,
        shareClassId: r.shareClassId,
        shares: 0,
        paidInCents: 0,
      };
      rows.set(key, h);
    }
    return h;
  };

  for (const r of sources.registrations) {
    if (isHeldBuy(r)) {
      row(r).shares += r.quantity;
    } else if (isCompletedSell(r)) {
      const lot = r.sellsRegistrationId ? byId.get(r.sellsRegistrationId) : undefined;
      const h = row(r);
      h.shares -= r.quantity;
      h.paidInCents -= r.quantity * toCents((lot ?? r).pricePerShare);
    }
  }
  for (const p of sources.payments) {
    const r = byId.get(p.registrationId);
    if (r && isHeldBuy(r)) row(r).paidInCents += toCents(p.amount);
  }
  return [...rows.values()];
}
