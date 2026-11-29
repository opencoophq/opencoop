import 'reflect-metadata';
import { PrismaClient } from '@opencoop/database';
import { PrismaService } from '../prisma/prisma.service';
import { HoldingsAsOfService } from '../modules/register/holdings-as-of.service';
import { RegisterSyncService } from '../modules/register/register-sync.service';

/**
 * One-off backfill of the formal share register (docs/register/formal-register.md).
 *
 *   node dist/scripts/register-backfill.js [--coop <slug>] [--dry-run] [--max-corrections <n>]
 *   pnpm --filter @opencoop/api register:backfill -- [same flags]
 *
 * Per coop: verify the hash chain (a broken chain is reported and left alone), sync
 * (origin BACKFILL), verify again, reconcile with the operational tables. Prints ids and counts only. Exit code 1 on any error, broken
 * chain or reconciliation mismatch; 2 on bad arguments. Uses DATABASE_URL. Starts no
 * HTTP server, queue or cron.
 */

interface Args {
  coop?: string;
  dryRun: boolean;
  maxCorrections?: number;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { dryRun: false };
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

async function main(): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    console.error('Usage: register-backfill [--coop <slug>] [--dry-run] [--max-corrections <n>]');
    return 2;
  }

  const prisma = new PrismaClient();
  const db = prisma as unknown as PrismaService;
  const sync = new RegisterSyncService(db, new HoldingsAsOfService(db));
  let failed = false;
  try {
    const coops = await prisma.coop.findMany({
      where: args.coop ? { slug: args.coop } : {},
      select: { id: true, slug: true },
      orderBy: { slug: 'asc' },
    });
    if (args.coop && coops.length === 0) {
      console.error(`No coop with slug ${args.coop}`);
      return 1;
    }
    console.log(
      `Register backfill${args.dryRun ? ' (dry run)' : ''}: ${coops.length} coop(s)` +
        (args.maxCorrections !== undefined ? `, max corrections ${args.maxCorrections}` : ''),
    );

    for (const coop of coops) {
      const label = `${coop.slug} (${coop.id})`;
      try {
        // Never append to a chain that is already broken.
        const brokenBefore = await sync.verifyChain(coop.id);
        if (brokenBefore !== null) {
          failed = true;
          console.log(`${label}: HASH CHAIN BROKEN at sequence ${brokenBefore}; nothing written`);
          continue;
        }
        const result = await sync.syncCoop(coop.id, 'BACKFILL', {
          dryRun: args.dryRun,
          maxCorrections: args.maxCorrections,
        });
        console.log(
          `${label}: ${args.dryRun ? 'would append' : 'appended'} ${result.appended}, ` +
            `${args.dryRun ? 'would correct' : 'corrected'} ${result.corrected}, ` +
            `last sequence ${result.lastSequenceNumber}`,
        );

        const broken = await sync.verifyChain(coop.id);
        if (broken !== null) {
          failed = true;
          console.log(`${label}: HASH CHAIN BROKEN at sequence ${broken}`);
        } else {
          console.log(`${label}: hash chain ok`);
        }

        if (args.dryRun) {
          console.log(`${label}: reconciliation skipped (dry run)`);
          continue;
        }
        const report = await sync.reconcile(coop.id);
        console.log(
          `${label}: reconciliation ${report.ok ? 'ok' : 'MISMATCH'}; members ` +
            `${report.expectedMembers} expected, ${report.registerMembers} in register`,
        );
        for (const c of report.classes) {
          const same =
            c.expectedShares === c.registerShares && c.expectedPaidIn === c.registerPaidIn;
          console.log(
            `  class ${c.shareClassCode}: shares ${c.expectedShares}/${c.registerShares}, ` +
              `paid-in ${c.expectedPaidIn.toFixed(2)}/${c.registerPaidIn.toFixed(2)}` +
              (same ? '' : '  <- differs'),
          );
        }
        if (report.mismatchedShareholderIds.length > 0) {
          console.log(
            `  mismatched shareholder ids: ${report.mismatchedShareholderIds.join(', ')}`,
          );
        }
        if (!report.ok) failed = true;
      } catch (error) {
        failed = true;
        console.log(`${label}: ERROR ${(error as Error).message}`);
      }
    }
  } finally {
    await prisma.$disconnect();
  }
  console.log(failed ? 'Register backfill finished with problems' : 'Register backfill finished');
  return failed ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(`Register backfill failed: ${(error as Error).message}`);
    process.exit(1);
  },
);
