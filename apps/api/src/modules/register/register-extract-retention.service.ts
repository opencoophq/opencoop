import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma, RegisterExtract } from '@opencoop/database';
import type { RegisterExtractContent } from '@opencoop/pdf-templates';
import { PrismaService } from '../../prisma/prisma.service';
import { canonicalJson, registerExtractHash } from './register-extract';
import { partiesBySequence, pseudonymiseExtractContent } from './register-extract-pseudonymise';

/** A register_extracts row is kept this many years after createdAt. */
export const EXTRACT_RETENTION_YEARS = 10;

const PAGE_SIZE = 50;

export interface PurgeResult {
  /** Rows created before this instant are expired. */
  cutoff: Date;
  dryRun: boolean;
  /** Rows deleted (dry run: rows that would be deleted). */
  total: number;
  byCoop: { coopId: string; count: number }[];
}

export interface PseudonymiseShareholderResult {
  coopId: string;
  shareholderId: string;
  dryRun: boolean;
  /** Extracts read: every FULL extract and the MEMBER extracts that can name the member. */
  scanned: number;
  /** Extracts replaced (dry run: that would be replaced). */
  changedExtractIds: string[];
  /** Member blocks of the member replaced, over all changed extracts. */
  memberBlocks: number;
  /** Transfer lines where the member was the counterparty, over all changed extracts. */
  counterparties: number;
}

/** The instant `years` calendar years before `now` (UTC). */
export function retentionCutoff(now: Date, years = EXTRACT_RETENTION_YEARS): Date {
  const cutoff = new Date(now.getTime());
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - years);
  return cutoff;
}

/**
 * Retention and pseudonymisation of register_extracts (docs/register/extract-retention.md).
 * Operator jobs only: run from the register-extracts-retention CLI, never at deploy,
 * boot or from the scheduler. Every query is scoped by coopId when one is given. Logs
 * carry ids and counts only.
 */
@Injectable()
export class RegisterExtractRetentionService {
  private readonly logger = new Logger(RegisterExtractRetentionService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Deletes extracts created more than 10 years before `now`. */
  async purgeExpired(opts: { coopId?: string; now: Date; dryRun: boolean }): Promise<PurgeResult> {
    const cutoff = retentionCutoff(opts.now);
    const where: Prisma.RegisterExtractWhereInput = {
      createdAt: { lt: cutoff },
      ...(opts.coopId ? { coopId: opts.coopId } : {}),
    };
    const byCoop = await this.prisma.$transaction(async (tx) => {
      const groups = await tx.registerExtract.groupBy({
        by: ['coopId'],
        where,
        _count: { _all: true },
        orderBy: { coopId: 'asc' },
      });
      if (!opts.dryRun) await tx.registerExtract.deleteMany({ where });
      return groups.map((g) => ({ coopId: g.coopId, count: g._count._all }));
    });
    const total = byCoop.reduce((sum, c) => sum + c.count, 0);
    this.logger.log(
      `Register extract purge${opts.dryRun ? ' (dry run)' : ''}: ${total} row(s) created ` +
        `before ${cutoff.toISOString()}${opts.coopId ? ` in coop ${opts.coopId}` : ''}`,
    );
    return { cutoff, dryRun: opts.dryRun, total, byCoop };
  }

  /**
   * Pseudonymises one member's personal data in this coop's extracts: their own
   * MEMBER extracts, every FULL extract that lists them, and the MEMBER extracts of
   * members they transferred shares with. A changed row is replaced in one
   * transaction (DELETE + INSERT, same id and createdAt), because UPDATE is rejected.
   * The first pseudonymisation of a row keeps the printed fingerprint in
   * originalContentHash and its moment in pseudonymisedAt; later ones keep both.
   * Idempotent: content that is already pseudonymised is left alone.
   */
  async pseudonymiseShareholder(opts: {
    coopId: string;
    shareholderId: string;
    dryRun: boolean;
    now?: Date;
  }): Promise<PseudonymiseShareholderResult> {
    const { coopId, shareholderId, dryRun } = opts;
    const now = opts.now ?? new Date();
    const exists = await this.prisma.shareholder.findFirst({
      where: { id: shareholderId, coopId },
      select: { id: true },
    });
    if (!exists) throw new NotFoundException('Shareholder not found in this coop');

    const entries = await this.prisma.registerEntry.findMany({
      where: { coopId },
      select: {
        id: true,
        sequenceNumber: true,
        entryType: true,
        shareholderId: true,
        counterpartyShareholderId: true,
        correctsEntryId: true,
      },
    });
    const parties = partiesBySequence(entries);
    // Members whose own extract can name this member as a transfer counterparty.
    const related = new Set<string>([shareholderId]);
    for (const p of parties.values()) {
      if (p.from === shareholderId && p.to) related.add(p.to);
      if (p.to === shareholderId && p.from) related.add(p.from);
    }

    const result: PseudonymiseShareholderResult = {
      coopId,
      shareholderId,
      dryRun,
      scanned: 0,
      changedExtractIds: [],
      memberBlocks: 0,
      counterparties: 0,
    };
    let lastId = '';
    for (;;) {
      const rows = await this.prisma.registerExtract.findMany({
        where: {
          coopId,
          id: { gt: lastId },
          OR: [{ scope: 'FULL' }, { shareholderId: { in: [...related] } }],
        },
        orderBy: { id: 'asc' },
        take: PAGE_SIZE,
      });
      if (rows.length === 0) break;
      lastId = rows[rows.length - 1].id;

      for (const row of rows) {
        result.scanned += 1;
        const stored = row.content as unknown as RegisterExtractContent;
        let out: ReturnType<typeof pseudonymiseExtractContent>;
        try {
          out = pseudonymiseExtractContent(stored, {
            targetShareholderId: shareholderId,
            extractShareholderId: row.shareholderId,
            parties,
          });
        } catch (error) {
          throw new Error(`Register extract ${row.id}: ${(error as Error).message}`);
        }
        // Compare the content itself, not a recomputed hash of the stored JSON.
        if (canonicalJson(out.content) === canonicalJson(stored)) continue;

        result.changedExtractIds.push(row.id);
        result.memberBlocks += out.memberBlocks;
        result.counterparties += out.counterparties;
        if (!dryRun) await this.replace(row, out.content, now);
      }
    }

    this.logger.log(
      `Register extract pseudonymisation${dryRun ? ' (dry run)' : ''} for shareholder ` +
        `${shareholderId} in coop ${coopId}: ${result.changedExtractIds.length} of ` +
        `${result.scanned} extract(s) ${dryRun ? 'would change' : 'changed'}` +
        (result.changedExtractIds.length ? ` (${result.changedExtractIds.join(', ')})` : ''),
    );
    return result;
  }

  private async replace(
    row: RegisterExtract,
    content: RegisterExtractContent,
    now: Date,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // The contentHash guard catches a concurrent replace or purge of the same row.
      const { count } = await tx.registerExtract.deleteMany({
        where: { id: row.id, coopId: row.coopId, contentHash: row.contentHash },
      });
      if (count !== 1) {
        throw new ConflictException(
          `Register extract ${row.id} changed during pseudonymisation; run the job again`,
        );
      }
      await tx.registerExtract.create({
        data: {
          id: row.id,
          coopId: row.coopId,
          scope: row.scope,
          shareholderId: row.shareholderId,
          asOf: row.asOf,
          language: row.language,
          content: content as unknown as Prisma.InputJsonValue,
          contentHash: registerExtractHash(content),
          lastSequenceNumber: row.lastSequenceNumber,
          generatedByUserId: row.generatedByUserId,
          createdAt: row.createdAt,
          pseudonymisedAt: row.pseudonymisedAt ?? now,
          originalContentHash: row.originalContentHash ?? row.contentHash,
        },
      });
    });
  }
}
