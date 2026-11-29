import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import * as Sentry from '@sentry/nestjs';
import { PrismaService } from '../../prisma/prisma.service';
import { RegisterSyncService } from './register-sync.service';

/** Ids listed per log line (mismatching members, skipped coops); the rest is counted only. */
const MAX_LOGGED_IDS = 20;

/**
 * Nightly catch-up: syncs the register of every initialised coop (origin BACKFILL),
 * so anything a live write missed is filled in, then reconciles it with the
 * operational tables. A coop without entries is skipped: its register starts only
 * with the explicit backfill. Logs ids and counts only.
 */
@Injectable()
export class RegisterSyncScheduler {
  private readonly logger = new Logger(RegisterSyncScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registerSync: RegisterSyncService,
  ) {}

  // After the shareholder-status reconcile (02:30).
  @Cron('45 2 * * *', { timeZone: 'Europe/Brussels' })
  async nightlyTick(): Promise<void> {
    const coops = await this.prisma.coop.findMany({
      select: { id: true, registerEntries: { select: { id: true }, take: 1 } },
      orderBy: { id: 'asc' },
    });
    const skipped = coops.filter((c) => c.registerEntries.length === 0).map((c) => c.id);
    if (skipped.length > 0) {
      this.logger.log(
        `Register catch-up skipped ${skipped.length} coop(s) without entries (not backfilled): ` +
          skipped.slice(0, MAX_LOGGED_IDS).join(', '),
      );
    }
    for (const { id, registerEntries } of coops) {
      if (registerEntries.length === 0) continue;
      try {
        const result = await this.registerSync.syncCoop(id, 'BACKFILL');
        if (result.appended > 0 || result.corrected > 0) {
          this.logger.log(
            `Register catch-up for coop ${id}: ${result.appended} appended, ${result.corrected} corrected`,
          );
        }
        const report = await this.registerSync.reconcile(id);
        if (!report.ok) {
          const ids = report.mismatchedShareholderIds;
          this.logger.warn(
            `Register reconciliation mismatch for coop ${id}: members ${report.expectedMembers} ` +
              `expected vs ${report.registerMembers} in register; ${ids.length} members differ` +
              (ids.length > 0 ? `: ${ids.slice(0, MAX_LOGGED_IDS).join(', ')}` : ''),
          );
        }
      } catch (error) {
        Sentry.captureException(error);
        this.logger.error(`Register catch-up failed for coop ${id}: ${(error as Error).message}`);
      }
    }
  }
}
