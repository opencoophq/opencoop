import type { PrismaClient } from '@opencoop/database';
import type { RegisterSyncService } from './register-sync.service';

/** Flags of the backfill CLI (apps/api/src/scripts/register-backfill.ts). */
export interface RegisterBackfillArgs {
  coop?: string;
  dryRun: boolean;
  maxCorrections?: number;
}

export interface BackfillOutput {
  log: (line: string) => void;
  error: (line: string) => void;
}

/** Throws on an unknown flag or a bad value; the CLI turns that into exit code 2. */
export function parseBackfillArgs(argv: string[]): RegisterBackfillArgs {
  const args: RegisterBackfillArgs = { dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--coop' && argv[i + 1]) args.coop = argv[(i += 1)];
    else if (arg === '--max-corrections' && argv[i + 1]) {
      const n = Number(argv[(i += 1)]);
      if (!Number.isInteger(n) || n < 0) throw new Error('--max-corrections needs an integer >= 0');
      args.maxCorrections = n;
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return args;
}

/**
 * Backfill of the formal share register (docs/register/formal-register.md). Per coop:
 * verify the hash chain (a broken chain is reported and left alone), sync (origin
 * BACKFILL), verify again, reconcile with the operational tables. A coop that passes
 * all of that gets Coop.registerInitialisedAt, if it does not have it yet; from then on
 * live writes and the nightly job keep its register up to date. A dry run writes
 * nothing, the marker included. Prints ids and counts only.
 *
 * Returns the exit code: 0 when every coop is in order, 1 on an error, a broken chain
 * or a reconciliation mismatch.
 */
export async function runRegisterBackfill(
  prisma: PrismaClient,
  sync: RegisterSyncService,
  args: RegisterBackfillArgs,
  out: BackfillOutput = { log: console.log, error: console.error },
): Promise<0 | 1> {
  const coops = await prisma.coop.findMany({
    where: args.coop ? { slug: args.coop } : {},
    select: { id: true, slug: true },
    orderBy: { slug: 'asc' },
  });
  if (args.coop && coops.length === 0) {
    out.error(`No coop with slug ${args.coop}`);
    return 1;
  }
  out.log(
    `Register backfill${args.dryRun ? ' (dry run)' : ''}: ${coops.length} coop(s)` +
      (args.maxCorrections !== undefined ? `, max corrections ${args.maxCorrections}` : ''),
  );

  let failed = false;
  for (const coop of coops) {
    const label = `${coop.slug} (${coop.id})`;
    try {
      // Never append to a chain that is already broken.
      const brokenBefore = await sync.verifyChain(coop.id);
      if (brokenBefore !== null) {
        failed = true;
        out.log(`${label}: HASH CHAIN BROKEN at sequence ${brokenBefore}; nothing written`);
        continue;
      }
      const result = await sync.syncCoop(coop.id, 'BACKFILL', {
        dryRun: args.dryRun,
        maxCorrections: args.maxCorrections,
      });
      out.log(
        `${label}: ${args.dryRun ? 'would append' : 'appended'} ${result.appended}, ` +
          `${args.dryRun ? 'would correct' : 'corrected'} ${result.corrected}, ` +
          `last sequence ${result.lastSequenceNumber}`,
      );

      const broken = await sync.verifyChain(coop.id);
      if (broken !== null) {
        failed = true;
        out.log(`${label}: HASH CHAIN BROKEN at sequence ${broken}`);
      } else {
        out.log(`${label}: hash chain ok`);
      }

      if (args.dryRun) {
        out.log(`${label}: reconciliation skipped (dry run)`);
        continue;
      }
      const report = await sync.reconcile(coop.id);
      out.log(
        `${label}: reconciliation ${report.ok ? 'ok' : 'MISMATCH'}; members ` +
          `${report.expectedMembers} expected, ${report.registerMembers} in register`,
      );
      for (const c of report.classes) {
        const same = c.expectedShares === c.registerShares && c.expectedPaidIn === c.registerPaidIn;
        out.log(
          `  class ${c.shareClassCode}: shares ${c.expectedShares}/${c.registerShares}, ` +
            `paid-in ${c.expectedPaidIn.toFixed(2)}/${c.registerPaidIn.toFixed(2)}` +
            (same ? '' : '  <- differs'),
        );
      }
      if (report.mismatchedShareholderIds.length > 0) {
        out.log(`  mismatched shareholder ids: ${report.mismatchedShareholderIds.join(', ')}`);
      }
      if (!report.ok) failed = true;
      if (!report.ok || broken !== null) {
        out.log(`${label}: register not initialised; fix the problem above, then run again`);
        continue;
      }

      // Only while still unset: the first successful run is when the register started.
      const marked = await prisma.coop.updateMany({
        where: { id: coop.id, registerInitialisedAt: null },
        data: { registerInitialisedAt: new Date() },
      });
      out.log(`${label}: register ${marked.count === 1 ? 'initialised' : 'already initialised'}`);
    } catch (error) {
      failed = true;
      out.log(`${label}: ERROR ${(error as Error).message}`);
    }
  }
  out.log(failed ? 'Register backfill finished with problems' : 'Register backfill finished');
  return failed ? 1 : 0;
}
