import { Injectable, Logger } from '@nestjs/common';
import type { Prisma, RegisterEntryOrigin } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';
import { HoldingsAsOfService } from './holdings-as-of.service';
import { toRegisterDay } from './register-dates';
import {
  countOperationalHoldings,
  deriveRegisterEntries,
  RegisterSources,
  toCents,
} from './register-derive';
import { computeEntryHash, HashableEntry } from './register-hash';
import {
  assertCorrectionLimit,
  DEFAULT_MAX_CORRECTIONS,
  ExistingEntry,
  planRegisterSync,
} from './register-plan';
import type {
  ReconciliationClassRow,
  ReconciliationReport,
  RegisterSyncOptions,
  RegisterSyncResult,
} from './register.types';

type Tx = Prisma.TransactionClient;
/** The last entry of a coop's chain: the next entry links to it. */
type ChainTip = { sequenceNumber: number; entryHash: string };

/** A coop backfill may write ~10k entries in one transaction. */
const SYNC_TIMEOUT_MS = 10 * 60 * 1000;
/** Waiting for a pooled connection; the advisory lock wait itself counts toward the timeout. */
const SYNC_MAX_WAIT_MS = 60 * 1000;
/**
 * How long a live hook waits for the per-coop lock. The hook runs inside a request
 * whose business write has already committed, so it must not wait for a coop-wide
 * sync (nightly, extract, backfill) to finish. A live sync that gives up loses
 * nothing: the nightly catch-up and the sync before an extract write the entries.
 */
export const LIVE_LOCK_TIMEOUT_MS = 5000;
const INSERT_CHUNK = 1000;
const VERIFY_CHUNK = 2000;

const REGISTRATION_SELECT = {
  id: true,
  shareholderId: true,
  shareClassId: true,
  type: true,
  status: true,
  quantity: true,
  pricePerShare: true,
  totalAmount: true,
  registerDate: true,
  processedAt: true,
  createdAt: true,
  sellsRegistrationId: true,
  fromShareholderId: true,
  toShareholderId: true,
  shareTransferId: true,
  processedByUserId: true,
} as const;

const PAYMENT_SELECT = {
  id: true,
  registrationId: true,
  amount: true,
  bankDate: true,
  createdAt: true,
  matchedByUserId: true,
} as const;

const EXISTING_SELECT = {
  id: true,
  sequenceNumber: true,
  entryType: true,
  sourceType: true,
  sourceId: true,
  sourceRevision: true,
  correctsEntryId: true,
  effectiveDate: true,
  shareholderId: true,
  counterpartyShareholderId: true,
  shareClassId: true,
  quantity: true,
  amount: true,
  paidInAmount: true,
  pricePerShare: true,
  lotId: true,
  counterpartyLotId: true,
  groupId: true,
  transferReason: true,
} as const;

/** Integer cents as a 2-decimal string, exact (no float rounding). */
const centsToDecimal = (cents: number): string => {
  const abs = Math.abs(cents);
  return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
};

/**
 * The only writer of register_entries. It derives the entries that the
 * operational rows (registrations, payments, share transfers) imply, and appends
 * the ones that are missing. A source row that changed gets a CORRECTION of the
 * old entry plus a new entry (sourceRevision + 1). Live hooks, the nightly
 * catch-up and the one-off backfill all call this same code, so it is idempotent.
 *
 * Each write transaction first takes pg_advisory_xact_lock for the coop, then
 * reads existing entries and source rows, diffs, and appends. The insert trigger
 * requires sequenceNumber = previous + 1 and previousHash = previous entryHash,
 * so numbers are gap-free and never reused.
 *
 * Coop-wide syncs wait for the lock. The live hook (syncAfterOperation) takes the
 * lock once per call, waits at most LIVE_LOCK_TIMEOUT_MS and then skips; a later
 * sync writes what it skipped.
 */
@Injectable()
export class RegisterSyncService {
  private readonly logger = new Logger(RegisterSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly holdings: HoldingsAsOfService,
  ) {}

  /**
   * Sync the entries of one member: entries where the member is a party, and entries
   * of source rows that involve the member. Entries outside that scope are never
   * corrected. A shareholder id that is not in this coop writes nothing and returns
   * zero counts. With opts.lockTimeoutMs the call rejects when the coop lock is not
   * free in time; without it the call waits.
   */
  async syncShareholder(
    coopId: string,
    shareholderId: string,
    origin: RegisterEntryOrigin = 'LIVE',
    opts: RegisterSyncOptions = {},
  ): Promise<RegisterSyncResult> {
    return this.sync(coopId, [shareholderId], origin, opts);
  }

  /**
   * Sync several members in one transaction under one coop lock, one member after
   * the other (same scope rules as syncShareholder). An entry two members share,
   * such as a TRANSFER, is written once: the second member's sync sees it. Counts are
   * summed. Any failure rolls back the whole call. Not for dry runs: a member's plan
   * does not see what the plan of an earlier member would have written.
   */
  async syncShareholders(
    coopId: string,
    shareholderIds: string[],
    origin: RegisterEntryOrigin = 'LIVE',
    opts: RegisterSyncOptions = {},
  ): Promise<RegisterSyncResult> {
    return this.sync(coopId, [...new Set(shareholderIds)], origin, opts);
  }

  /**
   * Sync a whole coop. Backfill uses origin BACKFILL; new entries get chronological
   * numbers. Waits for the coop lock unless opts.lockTimeoutMs is set.
   */
  async syncCoop(
    coopId: string,
    origin: RegisterEntryOrigin,
    opts: RegisterSyncOptions = {},
  ): Promise<RegisterSyncResult> {
    return this.sync(coopId, null, origin, opts);
  }

  /**
   * Best-effort live hook for services: syncs the given members after an operation
   * has committed. Never throws; failures are logged (ids only) and the nightly
   * catch-up fills the gap. A coop without Coop.registerInitialisedAt is skipped:
   * its register starts with the explicit backfill, which derives everything from
   * the source rows. A new coop gets the marker at creation.
   *
   * One call is one transaction under one coop lock, for all members together
   * (syncShareholders). It waits at most LIVE_LOCK_TIMEOUT_MS for the lock
   * (opts.lockTimeoutMs overrides it), however many members it has. A bulk path (bank
   * import, re-match, Ponto) therefore collects its members and calls this once.
   * A lock that is not free in time counts as a failure: logged, nothing written for
   * any of the members, filled by the next sync.
   */
  async syncAfterOperation(
    coopId: string,
    shareholderIds: string[],
    opts: { lockTimeoutMs?: number } = {},
  ): Promise<void> {
    const ids = [...new Set((shareholderIds ?? []).filter(Boolean))];
    if (ids.length === 0) return;
    const lockTimeoutMs = opts.lockTimeoutMs ?? LIVE_LOCK_TIMEOUT_MS;

    try {
      const coop = await this.prisma.coop.findUnique({
        where: { id: coopId },
        select: { registerInitialisedAt: true },
      });
      if (!coop?.registerInitialisedAt) {
        this.logger.debug(`Register sync skipped for coop ${coopId}: register not initialised`);
        return;
      }
    } catch (error) {
      const reason = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
      this.logger.error(`Register initialisation check failed for coop ${coopId}: ${reason}`);
      return;
    }

    try {
      await this.syncShareholders(coopId, ids, 'LIVE', { lockTimeoutMs });
    } catch (error) {
      const reason = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
      this.logger.error(
        `Register sync failed for coop ${coopId}, shareholders ${ids.join(', ')}: ${reason}`,
      );
    }
  }

  /** Recompute the hash chain of a coop; returns the first broken sequence number, or null. */
  async verifyChain(coopId: string): Promise<number | null> {
    let previousHash: string | null = null;
    let expectedSequence = 1;
    for (;;) {
      const rows = await this.prisma.registerEntry.findMany({
        where: { coopId, sequenceNumber: { gte: expectedSequence } },
        orderBy: { sequenceNumber: 'asc' },
        take: VERIFY_CHUNK,
      });
      if (rows.length === 0) return null;
      for (const row of rows) {
        if (
          row.sequenceNumber !== expectedSequence ||
          row.previousHash !== previousHash ||
          computeEntryHash(row.previousHash, row) !== row.entryHash
        ) {
          return row.sequenceNumber;
        }
        previousHash = row.entryHash;
        expectedSequence += 1;
      }
    }
  }

  /**
   * Compare register holdings today with the operational tables, per class and per
   * member. Read-only. A member is listed in mismatchedShareholderIds when shares or
   * paid-in capital of any class differ.
   */
  async reconcile(coopId: string): Promise<ReconciliationReport> {
    const [registrations, payments, shareClasses] = await Promise.all([
      this.prisma.registration.findMany({ where: { coopId }, select: REGISTRATION_SELECT }),
      this.prisma.payment.findMany({
        where: { coopId, registrationId: { not: null } },
        select: PAYMENT_SELECT,
      }),
      this.prisma.shareClass.findMany({
        where: { coopId },
        select: { id: true, code: true },
        orderBy: { code: 'asc' },
      }),
    ]);
    const expected = countOperationalHoldings({
      registrations,
      payments: payments.map((p) => ({ ...p, registrationId: p.registrationId! })),
    });
    const register = await this.holdings.getHoldingsAsOf(coopId, toRegisterDay(new Date()), {
      // A former member can keep paid-in capital (an overpayment) with zero shares.
      // The operational side counts it, so the register side must list the member too.
      includeFormerMembers: true,
    });

    type Pair = { expShares: number; expPaid: number; regShares: number; regPaid: number };
    const perMember = new Map<string, Map<string, Pair>>();
    const pair = (shareholderId: string, classId: string): Pair => {
      let byClass = perMember.get(shareholderId);
      if (!byClass) perMember.set(shareholderId, (byClass = new Map()));
      let p = byClass.get(classId);
      if (!p) byClass.set(classId, (p = { expShares: 0, expPaid: 0, regShares: 0, regPaid: 0 }));
      return p;
    };
    for (const h of expected) {
      const p = pair(h.shareholderId, h.shareClassId);
      p.expShares += h.shares;
      p.expPaid += h.paidInCents;
    }
    for (const m of register.members) {
      for (const c of m.classes) {
        const p = pair(m.shareholderId, c.shareClassId);
        p.regShares += c.shares;
        p.regPaid += toCents(c.paidInAmount);
      }
    }

    const classRows = new Map<string, ReconciliationClassRow>(
      shareClasses.map((c) => [
        c.id,
        {
          shareClassId: c.id,
          shareClassCode: c.code,
          expectedShares: 0,
          expectedPaidIn: 0,
          registerShares: 0,
          registerPaidIn: 0,
        },
      ]),
    );
    const mismatched: string[] = [];
    let expectedMembers = 0;
    for (const [shareholderId, byClass] of perMember) {
      let expTotal = 0;
      let differs = false;
      for (const [classId, p] of byClass) {
        expTotal += p.expShares;
        if (p.expShares !== p.regShares || p.expPaid !== p.regPaid) differs = true;
        const row = classRows.get(classId);
        if (row) {
          row.expectedShares += p.expShares;
          row.expectedPaidIn += p.expPaid;
          row.registerShares += p.regShares;
          row.registerPaidIn += p.regPaid;
        }
      }
      if (expTotal > 0) expectedMembers += 1;
      if (differs) mismatched.push(shareholderId);
    }

    const classes = [...classRows.values()].map((r) => ({
      ...r,
      expectedPaidIn: r.expectedPaidIn / 100,
      registerPaidIn: r.registerPaidIn / 100,
    }));
    const registerMembers = register.members.filter((m) => m.isMember).length;
    const ok =
      mismatched.length === 0 &&
      expectedMembers === registerMembers &&
      classes.every(
        (c) => c.expectedShares === c.registerShares && c.expectedPaidIn === c.registerPaidIn,
      );
    return {
      coopId,
      ok,
      expectedMembers,
      registerMembers,
      classes,
      mismatchedShareholderIds: mismatched.sort(),
    };
  }

  /**
   * One transaction, one coop lock. scope null: the whole coop. Otherwise each listed
   * member in turn; a later member sees what an earlier one appended.
   */
  private async sync(
    coopId: string,
    scope: string[] | null,
    origin: RegisterEntryOrigin,
    opts: RegisterSyncOptions,
  ): Promise<RegisterSyncResult> {
    const dryRun = Boolean(opts.dryRun);
    const maxCorrections = opts.maxCorrections ?? DEFAULT_MAX_CORRECTIONS;
    const lockTimeoutMs = opts.lockTimeoutMs === undefined ? null : Math.floor(opts.lockTimeoutMs);
    // 0 would switch the Postgres timeout off, which is the opposite of a short wait.
    if (lockTimeoutMs !== null && !(Number.isFinite(lockTimeoutMs) && lockTimeoutMs >= 1)) {
      throw new RangeError('lockTimeoutMs must be a number of at least 1');
    }

    return this.prisma.$transaction(
      async (tx) => {
        if (lockTimeoutMs !== null) {
          // Transaction-local: the pooled connection gets its own setting back at commit
          // or rollback. A lock that stays taken fails the next statement (SQLSTATE 55P03).
          await tx.$executeRaw`SELECT set_config('lock_timeout', ${`${lockTimeoutMs}ms`}, true)`;
        }
        // Serialise register writers per coop until commit; read only after the lock.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`register:${coopId}`}::text, 0))`;

        let last: ChainTip | null = await tx.registerEntry.findFirst({
          where: { coopId },
          orderBy: { sequenceNumber: 'desc' },
          select: { sequenceNumber: true, entryHash: true },
        });
        const result: RegisterSyncResult = {
          coopId,
          appended: 0,
          corrected: 0,
          lastSequenceNumber: last?.sequenceNumber ?? 0,
          dryRun,
        };
        for (const shareholderId of scope ?? [null]) {
          const step = await this.syncScope(tx, coopId, shareholderId, origin, last, {
            dryRun,
            maxCorrections,
          });
          result.appended += step.appended;
          result.corrected += step.corrected;
          last = step.last;
        }
        result.lastSequenceNumber = last?.sequenceNumber ?? 0;
        return result;
      },
      { timeout: SYNC_TIMEOUT_MS, maxWait: SYNC_MAX_WAIT_MS },
    );
  }

  /**
   * Plan and append the entries of one scope (a member, or the whole coop when
   * shareholderId is null) after the chain tip `last`. Runs inside the locked
   * transaction. Returns the counts and the new chain tip.
   */
  private async syncScope(
    tx: Tx,
    coopId: string,
    shareholderId: string | null,
    origin: RegisterEntryOrigin,
    last: ChainTip | null,
    opts: { dryRun: boolean; maxCorrections: number },
  ): Promise<{ appended: number; corrected: number; last: ChainTip | null }> {
    const nothing = { appended: 0, corrected: 0, last };
    if (shareholderId) {
      const inCoop = await tx.shareholder.findFirst({
        where: { id: shareholderId, coopId },
        select: { id: true },
      });
      if (!inCoop) return nothing;
    }

    const sources = await this.loadSources(tx, coopId, shareholderId);
    let desired = deriveRegisterEntries(sources, origin);
    if (shareholderId) {
      desired = desired.filter(
        (d) => d.shareholderId === shareholderId || d.counterpartyShareholderId === shareholderId,
      );
    }
    const existing = await this.loadExisting(
      tx,
      coopId,
      shareholderId,
      desired.map((d) => d.sourceId),
    );
    const plan = planRegisterSync(existing, desired, origin);
    assertCorrectionLimit(plan, opts.maxCorrections);
    const counts = { appended: plan.appended, corrected: plan.corrected };
    if (opts.dryRun || plan.entries.length === 0) return { ...counts, last };

    const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
    let previousHash = last?.entryHash ?? null;
    let sequenceNumber = last?.sequenceNumber ?? 0;
    const rows = plan.entries.map((p) => {
      sequenceNumber += 1;
      const entry: HashableEntry = {
        coopId,
        sequenceNumber,
        entryType: p.entryType,
        effectiveDate: p.effectiveDate,
        recordedAt: now,
        shareholderId: p.shareholderId,
        counterpartyShareholderId: p.counterpartyShareholderId,
        shareClassId: p.shareClassId,
        quantity: p.quantity,
        amount: centsToDecimal(p.amountCents),
        paidInAmount: centsToDecimal(p.paidInCents),
        pricePerShare: p.priceCents === null ? null : centsToDecimal(p.priceCents),
        lotId: p.lotId,
        counterpartyLotId: p.counterpartyLotId,
        groupId: p.groupId,
        transferReason: p.transferReason,
        correctsEntryId: p.correctsEntryId,
        note: p.note,
        actorType: p.actorType,
        actorUserId: p.actorUserId,
        origin: p.origin,
        sourceType: p.sourceType,
        sourceId: p.sourceId,
        sourceRevision: p.sourceRevision,
      };
      const entryHash = computeEntryHash(previousHash, entry);
      const row = { ...entry, previousHash, entryHash } as Prisma.RegisterEntryCreateManyInput;
      previousHash = entryHash;
      return row;
    });
    // One multi-row INSERT per chunk: the row trigger sees the rows inserted before
    // it in the same statement, so the chain check holds (covered by the DB spec).
    for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
      await tx.registerEntry.createMany({ data: rows.slice(i, i + INSERT_CHUNK) });
    }
    return { ...counts, last: { sequenceNumber, entryHash: previousHash! } };
  }

  /**
   * Coop: every ACTIVE/COMPLETED registration. Member: rows where the member is the
   * holder, the transferee or the transferor (this includes both rows of each
   * transfer). Plus the sold BUYs, for their price. Payments of those rows.
   */
  private async loadSources(
    tx: Tx,
    coopId: string,
    shareholderId: string | null,
  ): Promise<RegisterSources> {
    const status = { in: ['ACTIVE', 'COMPLETED'] as ('ACTIVE' | 'COMPLETED')[] };
    const registrations = await tx.registration.findMany({
      where: shareholderId
        ? {
            coopId,
            status,
            OR: [
              { shareholderId },
              { toShareholderId: shareholderId },
              { fromShareholderId: shareholderId },
            ],
          }
        : { coopId, status },
      select: REGISTRATION_SELECT,
    });
    const loaded = new Set(registrations.map((r) => r.id));
    const soldIds = [
      ...new Set(
        registrations.map((r) => r.sellsRegistrationId).filter((id): id is string => !!id),
      ),
    ].filter((id) => !loaded.has(id));
    if (soldIds.length > 0) {
      registrations.push(
        ...(await tx.registration.findMany({
          where: { coopId, id: { in: soldIds } },
          select: REGISTRATION_SELECT,
        })),
      );
    }

    const payments = await tx.payment.findMany({
      where: shareholderId
        ? { coopId, registrationId: { in: [...loaded] } }
        : { coopId, registrationId: { not: null } },
      select: PAYMENT_SELECT,
    });
    const transferIds = [
      ...new Set(registrations.map((r) => r.shareTransferId).filter((id): id is string => !!id)),
    ];
    const shareTransfers =
      transferIds.length > 0
        ? await tx.shareTransfer.findMany({
            where: { coopId, id: { in: transferIds } },
            select: { id: true, reason: true, processedByUserId: true },
          })
        : [];

    return {
      registrations,
      payments: payments.map((p) => ({ ...p, registrationId: p.registrationId! })),
      shareTransfers,
    };
  }

  /**
   * Coop: all entries. Member: entries where the member is a party, entries of the
   * in-scope source rows (so a source that moved to this member continues its
   * revision line), and all CORRECTION entries (to know what is reversed).
   */
  private async loadExisting(
    tx: Tx,
    coopId: string,
    shareholderId: string | null,
    sourceIds: string[],
  ): Promise<ExistingEntry[]> {
    const rows = await tx.registerEntry.findMany({
      where: shareholderId
        ? {
            coopId,
            OR: [
              { shareholderId },
              { counterpartyShareholderId: shareholderId },
              { entryType: 'CORRECTION' },
              { sourceId: { in: [...new Set(sourceIds)] } },
            ],
          }
        : { coopId },
      select: EXISTING_SELECT,
    });
    return rows.map(({ amount, paidInAmount, pricePerShare, ...rest }) => ({
      ...rest,
      amountCents: toCents(amount),
      paidInCents: toCents(paidInAmount),
      priceCents: pricePerShare === null ? null : toCents(pricePerShare),
    }));
  }
}
