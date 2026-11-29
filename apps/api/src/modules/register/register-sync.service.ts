import { Injectable, NotImplementedException } from '@nestjs/common';
import type { RegisterEntryOrigin } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';
import type {
  ReconciliationReport,
  RegisterSyncOptions,
  RegisterSyncResult,
} from './register.types';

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
 */
@Injectable()
export class RegisterSyncService {
  constructor(private readonly prisma: PrismaService) {}

  /** Sync the entries of one member (both sides of a transfer when called for each party). */
  async syncShareholder(
    coopId: string,
    shareholderId: string,
    origin: RegisterEntryOrigin = 'LIVE',
    opts: RegisterSyncOptions = {},
  ): Promise<RegisterSyncResult> {
    void [coopId, shareholderId, origin, opts, this.prisma];
    throw new NotImplementedException();
  }

  /** Sync a whole coop. Backfill uses origin BACKFILL; new entries get chronological numbers. */
  async syncCoop(
    coopId: string,
    origin: RegisterEntryOrigin,
    opts: RegisterSyncOptions = {},
  ): Promise<RegisterSyncResult> {
    void [coopId, origin, opts];
    throw new NotImplementedException();
  }

  /**
   * Best-effort live hook for services: syncs each member after an operation has
   * committed. Never throws; failures are logged (ids only) and the nightly
   * catch-up fills the gap.
   */
  async syncAfterOperation(coopId: string, shareholderIds: string[]): Promise<void> {
    void [coopId, shareholderIds];
    throw new NotImplementedException();
  }

  /** Recompute the hash chain of a coop; returns the first broken sequence number, or null. */
  async verifyChain(coopId: string): Promise<number | null> {
    void [coopId];
    throw new NotImplementedException();
  }

  /** Compare register holdings with the operational tables today, per class. Read-only. */
  async reconcile(coopId: string): Promise<ReconciliationReport> {
    void [coopId];
    throw new NotImplementedException();
  }
}
