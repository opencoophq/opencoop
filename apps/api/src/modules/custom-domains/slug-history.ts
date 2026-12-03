/**
 * Slug history (epic #316, CD-3). A slug is never released.
 *
 * Every slug a coop has had has a row in coop_slugs; the current one has
 * retiredAt null. The unique index on coop_slugs.slug stops any other coop
 * from claiming a slug, current or retired. A coop can take back one of its
 * own retired slugs.
 *
 * Call these with the transaction client that creates or renames the coop, so
 * the coop row and its history commit together.
 */

import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export type SlugHistoryClient = Pick<Prisma.TransactionClient, 'coopSlug'>;

const SLUG_TAKEN = 'Slug already in use';

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

/**
 * Records `slug` as the coop's current slug. Idempotent for the same coop.
 * Throws ConflictException when the slug belongs, or belonged, to another coop.
 */
export async function recordSlug(db: SlugHistoryClient, coopId: string, slug: string) {
  const existing = await db.coopSlug.findUnique({ where: { slug } });
  if (existing) {
    if (existing.coopId !== coopId) throw new ConflictException(SLUG_TAKEN);
    if (existing.retiredAt === null) return existing;
    return db.coopSlug.update({ where: { id: existing.id }, data: { retiredAt: null } });
  }
  try {
    return await db.coopSlug.create({ data: { coopId, slug } });
  } catch (err) {
    // Another transaction claimed the slug between the read and the insert.
    if (isUniqueViolation(err)) throw new ConflictException(SLUG_TAKEN);
    throw err;
  }
}

/**
 * Records a rename: `oldSlug` stays the coop's as a retired alias, `newSlug`
 * becomes current. Call it in the same transaction as the coops.slug update.
 *
 * Nothing renames a coop yet. The caller that does must call
 * `HostResolverService.invalidateCoop(coopId)` after the transaction commits
 * (catch and log it; the rename stays committed). That covers the old slug's
 * hosts too, because the old slug stays in coop_slugs (#347).
 */
export async function retireSlug(
  db: SlugHistoryClient,
  coopId: string,
  oldSlug: string,
  newSlug: string,
  now: Date = new Date(),
) {
  if (oldSlug === newSlug) return recordSlug(db, coopId, newSlug);

  const old = await db.coopSlug.findUnique({ where: { slug: oldSlug } });
  if (old && old.coopId !== coopId) throw new ConflictException(SLUG_TAKEN);
  if (old) {
    if (old.retiredAt === null) {
      await db.coopSlug.update({ where: { id: old.id }, data: { retiredAt: now } });
    }
  } else {
    // A coop created before history was written: keep its old slug anyway.
    await db.coopSlug.create({ data: { coopId, slug: oldSlug, retiredAt: now } });
  }
  return recordSlug(db, coopId, newSlug);
}
