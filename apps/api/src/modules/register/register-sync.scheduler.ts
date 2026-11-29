import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import * as Sentry from '@sentry/nestjs';
import { PrismaService } from '../../prisma/prisma.service';
import { RegisterSyncService } from './register-sync.service';

/** Mismatching member ids logged per coop; the rest is counted only. */
const MAX_LOGGED_IDS = 20;

/**
 * Nightly catch-up: syncs every coop's register (origin BACKFILL), so anything a live
 * write missed is filled in, then reconciles it with the operational tables. Logs ids
 * and counts only.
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
    const coops = await this.prisma.coop.findMany({ select: { id: true }, orderBy: { id: 'asc' } });
    for (const { id } of coops) {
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
