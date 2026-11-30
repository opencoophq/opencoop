import 'reflect-metadata';
import { PrismaClient } from '@opencoop/database';
import { PrismaService } from '../prisma/prisma.service';
import { HoldingsAsOfService } from '../modules/register/holdings-as-of.service';
import {
  parseBackfillArgs,
  RegisterBackfillArgs,
  runRegisterBackfill,
} from '../modules/register/register-backfill';
import { RegisterSyncService } from '../modules/register/register-sync.service';

/**
 * Backfill of the formal share register (docs/register/formal-register.md).
 *
 *   node dist/scripts/register-backfill.js [--coop <slug>] [--dry-run] [--max-corrections <n>]
 *   pnpm --filter @opencoop/api register:backfill -- [same flags]
 *
 * Per coop: verify the hash chain, sync (origin BACKFILL), verify again, reconcile, and
 * set Coop.registerInitialisedAt once all of that passes (see runRegisterBackfill).
 * Exit code 1 on any error, broken chain or reconciliation mismatch; 2 on bad arguments.
 * Uses DATABASE_URL. Starts no HTTP server, queue or cron.
 */
async function main(): Promise<number> {
  let args: RegisterBackfillArgs;
  try {
    args = parseBackfillArgs(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    console.error('Usage: register-backfill [--coop <slug>] [--dry-run] [--max-corrections <n>]');
    return 2;
  }

  const prisma = new PrismaClient();
  const db = prisma as unknown as PrismaService;
  const sync = new RegisterSyncService(db, new HoldingsAsOfService(db));
  try {
    return await runRegisterBackfill(prisma, sync, args);
  } finally {
    await prisma.$disconnect();
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(`Register backfill failed: ${(error as Error).message}`);
    process.exit(1);
  },
);
