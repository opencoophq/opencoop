import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { recordSlug, retireSlug } from './slug-history';

type Row = { id: string; coopId: string | null; slug: string; retiredAt: Date | null };

/** In-memory coop_slugs with the real unique rule on slug. */
function fakeDb(initial: Row[] = []) {
  const rows = initial.map((r) => ({ ...r }));
  let n = 0;
  const coopSlug = {
    findUnique: jest.fn(async ({ where }: { where: { slug: string } }) => {
      const row = rows.find((r) => r.slug === where.slug);
      return row ? { ...row } : null;
    }),
    create: jest.fn(async ({ data }: { data: Omit<Row, 'id' | 'retiredAt'> & Partial<Row> }) => {
      if (rows.some((r) => r.slug === data.slug)) {
        throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
          meta: { target: ['slug'] },
        });
      }
      const row: Row = { id: `s${++n}`, retiredAt: null, ...data };
      rows.push(row);
      return { ...row };
    }),
    update: jest.fn(async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
      const row = rows.find((r) => r.id === where.id)!;
      Object.assign(row, data);
      return { ...row };
    }),
  };
  return { db: { coopSlug } as any, rows, coopSlug };
}

const NOW = new Date('2026-12-02T12:00:00Z');

describe('recordSlug', () => {
  it('records a new slug as current', async () => {
    const { db, rows } = fakeDb();
    await recordSlug(db, 'coop-1', 'bronsgroen');
    expect(rows).toEqual([{ id: 's1', coopId: 'coop-1', slug: 'bronsgroen', retiredAt: null }]);
  });

  it('is idempotent for the same coop', async () => {
    const { db, rows, coopSlug } = fakeDb([
      { id: 'a', coopId: 'coop-1', slug: 'bronsgroen', retiredAt: null },
    ]);
    await recordSlug(db, 'coop-1', 'bronsgroen');
    expect(rows).toHaveLength(1);
    expect(coopSlug.create).not.toHaveBeenCalled();
    expect(coopSlug.update).not.toHaveBeenCalled();
  });

  it("refuses another coop's current slug", async () => {
    const { db } = fakeDb([{ id: 'a', coopId: 'coop-2', slug: 'bronsgroen', retiredAt: null }]);
    await expect(recordSlug(db, 'coop-1', 'bronsgroen')).rejects.toBeInstanceOf(ConflictException);
  });

  it("refuses another coop's retired slug", async () => {
    const { db } = fakeDb([{ id: 'a', coopId: 'coop-2', slug: 'oud', retiredAt: NOW }]);
    await expect(recordSlug(db, 'coop-1', 'oud')).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses the slug of a deleted coop', async () => {
    const { db } = fakeDb([{ id: 'a', coopId: null, slug: 'weg', retiredAt: null }]);
    await expect(recordSlug(db, 'coop-1', 'weg')).rejects.toBeInstanceOf(ConflictException);
  });

  it('lets a coop take back its own retired slug', async () => {
    const { db, rows } = fakeDb([{ id: 'a', coopId: 'coop-1', slug: 'oud', retiredAt: NOW }]);
    await recordSlug(db, 'coop-1', 'oud');
    expect(rows[0].retiredAt).toBeNull();
  });

  it('turns a lost insert race into a conflict', async () => {
    const { db, coopSlug } = fakeDb();
    coopSlug.findUnique.mockResolvedValueOnce(null);
    await db.coopSlug.create({ data: { coopId: 'coop-2', slug: 'race' } });
    await expect(recordSlug(db, 'coop-1', 'race')).rejects.toBeInstanceOf(ConflictException);
  });

  it('rethrows other database errors', async () => {
    const { db, coopSlug } = fakeDb();
    coopSlug.create.mockRejectedValueOnce(new Error('connection lost'));
    await expect(recordSlug(db, 'coop-1', 'x')).rejects.toThrow('connection lost');
  });
});

describe('retireSlug', () => {
  it('keeps the old slug as retired and records the new one', async () => {
    const { db, rows } = fakeDb([{ id: 'a', coopId: 'coop-1', slug: 'oud', retiredAt: null }]);
    await retireSlug(db, 'coop-1', 'oud', 'nieuw', NOW);
    expect(rows).toEqual([
      { id: 'a', coopId: 'coop-1', slug: 'oud', retiredAt: NOW },
      { id: 's1', coopId: 'coop-1', slug: 'nieuw', retiredAt: null },
    ]);
  });

  it('writes the old slug when the coop has no history row yet', async () => {
    const { db, rows } = fakeDb();
    await retireSlug(db, 'coop-1', 'oud', 'nieuw', NOW);
    expect(rows).toEqual([
      { id: 's1', coopId: 'coop-1', slug: 'oud', retiredAt: NOW },
      { id: 's2', coopId: 'coop-1', slug: 'nieuw', retiredAt: null },
    ]);
  });

  it('keeps the first retiredAt of an already retired slug', async () => {
    const earlier = new Date('2026-01-01T00:00:00Z');
    const { db, rows } = fakeDb([{ id: 'a', coopId: 'coop-1', slug: 'oud', retiredAt: earlier }]);
    await retireSlug(db, 'coop-1', 'oud', 'nieuw', NOW);
    expect(rows[0].retiredAt).toEqual(earlier);
  });

  it('refuses a new slug that another coop holds or held', async () => {
    const { db } = fakeDb([
      { id: 'a', coopId: 'coop-1', slug: 'oud', retiredAt: null },
      { id: 'b', coopId: 'coop-2', slug: 'bezet', retiredAt: NOW },
    ]);
    await expect(retireSlug(db, 'coop-1', 'oud', 'bezet', NOW)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it("refuses to retire another coop's slug", async () => {
    const { db } = fakeDb([{ id: 'a', coopId: 'coop-2', slug: 'oud', retiredAt: null }]);
    await expect(retireSlug(db, 'coop-1', 'oud', 'nieuw', NOW)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('treats a rename to the same slug as a no-op record', async () => {
    const { db, rows } = fakeDb([{ id: 'a', coopId: 'coop-1', slug: 'zelfde', retiredAt: null }]);
    await retireSlug(db, 'coop-1', 'zelfde', 'zelfde', NOW);
    expect(rows).toEqual([{ id: 'a', coopId: 'coop-1', slug: 'zelfde', retiredAt: null }]);
  });
});
