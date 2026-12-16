import { Prisma, PrismaClient } from '@opencoop/database';

/**
 * Transaction-local coop context for tables under forced row level security
 * (ADR 0001, section 2.2). The policy `coop_isolation` compares "coopId" with
 * `app.coop_id`; without it a non-exempt role reads nothing and cannot write.
 *
 * This is the minimal form of the ADR's `setCoop` / context library: only tables that
 * already have forced RLS (today: shareholder_notes) need it. When the ADR's
 * AsyncLocalStorage context lands, callers keep working: setCoop accepts the same coop
 * twice and refuses a second, different one.
 */
export class CoopContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CoopContextError';
  }
}

type RawClient = Pick<Prisma.TransactionClient, '$queryRaw'>;

/** Binds `app.coop_id` for the rest of the current transaction. Never session level. */
export async function setCoop(tx: RawClient, coopId: string): Promise<void> {
  if (typeof coopId !== 'string' || coopId.trim() === '') {
    throw new CoopContextError('A coop context needs a non-empty coop id');
  }
  const [row] = await tx.$queryRaw<{ current: string | null }[]>`
    SELECT nullif(current_setting('app.coop_id', true), '') AS current`;
  if (row?.current && row.current !== coopId) {
    throw new CoopContextError('This transaction is already bound to another coop');
  }
  await tx.$queryRaw`SELECT set_config('app.coop_id', ${coopId}, true)`;
}

/** Runs `fn` in one interactive transaction bound to `coopId`. */
export function withCoopTransaction<T>(
  prisma: Pick<PrismaClient, '$transaction'>,
  coopId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await setCoop(tx, coopId);
    return fn(tx);
  });
}
