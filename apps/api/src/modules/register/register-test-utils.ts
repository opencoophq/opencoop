import { createHash } from 'crypto';
import type { Prisma, PrismaClient, RegisterEntry } from '@opencoop/database';

/** Test-only fields the helper fills in; callers may still set the optional ones. */
type ChainFields = 'coopId' | 'sequenceNumber' | 'previousHash' | 'entryHash';
type Defaulted = 'recordedAt' | 'actorType' | 'origin' | 'sourceType';

export type ChainedEntryInput = Omit<
  Prisma.RegisterEntryUncheckedCreateInput,
  ChainFields | Defaulted
> &
  Partial<Pick<Prisma.RegisterEntryUncheckedCreateInput, Defaulted>>;

const FIRST_RECORDED_AT = new Date('2020-01-01T00:00:00.000Z');

/**
 * Test helper: append entries to a coop's register so the insert trigger accepts them.
 * It reads the coop's last entry, then sets sequenceNumber = previous + 1, previousHash =
 * previous entryHash, and entryHash = sha256 of the entry as JSON (deterministic, not
 * the production canonical form). recordedAt defaults to one second after the previous
 * entry (2020-01-01 for the first); an explicit recordedAt must not be earlier than the
 * previous one. Defaults: actorType SYSTEM, origin LIVE, sourceType MANUAL.
 * Not for production code: real writers go through RegisterSyncService.
 */
export async function insertChainedEntries(
  prisma: PrismaClient,
  coopId: string,
  entries: ChainedEntryInput[],
): Promise<RegisterEntry[]> {
  const last = await prisma.registerEntry.findFirst({
    where: { coopId },
    orderBy: { sequenceNumber: 'desc' },
    select: { sequenceNumber: true, entryHash: true, recordedAt: true },
  });
  let sequenceNumber = last?.sequenceNumber ?? 0;
  let previousHash: string | null = last?.entryHash ?? null;
  let previousRecordedAt: Date | null = last?.recordedAt ?? null;

  const created: RegisterEntry[] = [];
  for (const input of entries) {
    sequenceNumber += 1;
    const recordedAt =
      input.recordedAt ??
      (previousRecordedAt ? new Date(previousRecordedAt.getTime() + 1000) : FIRST_RECORDED_AT);
    const data = {
      actorType: 'SYSTEM' as const,
      origin: 'LIVE' as const,
      sourceType: 'MANUAL' as const,
      ...input,
      coopId,
      sequenceNumber,
      previousHash,
      recordedAt,
    };
    const entryHash = createHash('sha256').update(JSON.stringify(data)).digest('hex');
    const entry = await prisma.registerEntry.create({ data: { ...data, entryHash } });
    created.push(entry);
    previousHash = entry.entryHash;
    previousRecordedAt = entry.recordedAt;
  }
  return created;
}
