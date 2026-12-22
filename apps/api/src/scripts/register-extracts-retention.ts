import 'reflect-metadata';
import { PrismaClient } from '@opencoop/database';
import { PrismaService } from '../prisma/prisma.service';
import { RegisterExtractRetentionService } from '../modules/register/register-extract-retention.service';
import { AuditService } from '../modules/audit/audit.service';
import { ShareholderNotesService } from '../modules/shareholder-notes/shareholder-notes.service';

/**
 * Operator job for register_extracts (docs/register/extract-retention.md). Never run at
 * deploy, boot or from the scheduler.
 *
 *   node dist/scripts/register-extracts-retention.js --purge-expired [--coop <slug>] [--dry-run]
 *   node dist/scripts/register-extracts-retention.js --pseudonymise-shareholder <id> --coop <slug> [--dry-run]
 *   pnpm --filter @opencoop/api register:extracts -- [same flags]
 *
 * --purge-expired deletes extracts created more than 10 years ago (all coops, or one).
 * --pseudonymise-shareholder replaces one member's personal data in that coop's
 * extracts, for an erasure request. The same step erases the member's internal notes
 * (shareholder_notes rows, and their text in audit_logs): notes are not part of the
 * register, so no retention duty keeps them. Prints ids, slugs and counts only. Exit code 1 on
 * an error, 2 on bad arguments. Uses DATABASE_URL. Starts no HTTP server, queue or cron.
 */

export type Args =
  | { mode: 'purge'; coop?: string; dryRun: boolean }
  | { mode: 'pseudonymise'; coop: string; shareholderId: string; dryRun: boolean };

const USAGE =
  'Usage: register-extracts-retention (--purge-expired [--coop <slug>] | ' +
  '--pseudonymise-shareholder <id> --coop <slug>) [--dry-run]';

export function parseArgs(argv: string[]): Args {
  let coop: string | undefined;
  let shareholderId: string | undefined;
  let purge = false;
  let dryRun = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = argv[i + 1];
    if (arg === '--') continue;
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--purge-expired') purge = true;
    else if (arg === '--coop' && value && !value.startsWith('--')) coop = argv[(i += 1)];
    else if (arg === '--pseudonymise-shareholder' && value && !value.startsWith('--')) {
      shareholderId = argv[(i += 1)];
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  if (purge === (shareholderId !== undefined)) {
    throw new Error('Give exactly one of --purge-expired or --pseudonymise-shareholder <id>');
  }
  if (purge) return { mode: 'purge', ...(coop ? { coop } : {}), dryRun };
  if (!coop) throw new Error('--pseudonymise-shareholder needs --coop <slug>');
  return { mode: 'pseudonymise', coop, shareholderId: shareholderId as string, dryRun };
}

async function main(): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    console.error(USAGE);
    return 2;
  }

  const prisma = new PrismaClient();
  const retention = new RegisterExtractRetentionService(prisma as unknown as PrismaService);
  const notes = new ShareholderNotesService(
    prisma as unknown as PrismaService,
    new AuditService(prisma as unknown as PrismaService),
  );
  const dry = args.dryRun ? ' (dry run)' : '';
  try {
    let coopId: string | undefined;
    if (args.coop) {
      const coop = await prisma.coop.findUnique({
        where: { slug: args.coop },
        select: { id: true },
      });
      if (!coop) {
        console.error(`No coop with slug ${args.coop}`);
        return 1;
      }
      coopId = coop.id;
    }

    if (args.mode === 'purge') {
      const result = await retention.purgeExpired({ coopId, now: new Date(), dryRun: args.dryRun });
      console.log(
        `Register extract purge${dry}: ${result.total} extract(s) created before ` +
          `${result.cutoff.toISOString()} ${args.dryRun ? 'would be deleted' : 'deleted'}`,
      );
      for (const c of result.byCoop) console.log(`  coop ${c.coopId}: ${c.count}`);
      return 0;
    }

    const result = await retention.pseudonymiseShareholder({
      coopId: coopId as string,
      shareholderId: args.shareholderId,
      dryRun: args.dryRun,
    });
    console.log(
      `Register extract pseudonymisation${dry} for shareholder ${result.shareholderId} in ` +
        `${args.coop} (${result.coopId}): ${result.changedExtractIds.length} of ` +
        `${result.scanned} extract(s) ${args.dryRun ? 'would change' : 'changed'}; ` +
        `${result.memberBlocks} member block(s), ${result.counterparties} counterparty name(s)`,
    );
    for (const id of result.changedExtractIds) console.log(`  extract ${id}`);

    const erased = await notes.eraseForShareholder(coopId as string, args.shareholderId, {
      dryRun: args.dryRun,
    });
    console.log(
      `Internal notes${dry} for shareholder ${args.shareholderId}: ${erased.notes} note(s) ` +
        `${args.dryRun ? 'would be deleted' : 'deleted'}, ${erased.auditRows} audit row(s) ` +
        `${args.dryRun ? 'would be blanked' : 'blanked'}`,
    );
    return 0;
  } catch (error) {
    console.error(`Register extract retention failed: ${(error as Error).message}`);
    return 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(`Register extract retention failed: ${(error as Error).message}`);
      process.exit(1);
    },
  );
}
