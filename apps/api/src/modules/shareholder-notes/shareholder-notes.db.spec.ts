jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

import { Prisma, PrismaClient } from '@opencoop/database';
import {
  cleanupTestCoops,
  createTestCoop,
  createTestPrisma,
  createTestShareholder,
  describeDb,
} from '../../test-utils/test-db';
import { CoopContextError, setCoop } from '../../common/rls/coop-context';
import { AuditService } from '../audit/audit.service';
import { ShareholdersService } from '../shareholders/shareholders.service';
import {
  ERASED,
  NOTE_AUDIT_ENTITY,
  NoteActor,
  ShareholderNotesService,
} from './shareholder-notes.service';

// Test data only: fictitious people and example.test addresses.
const PROBE_ROLE = 'oc_rls_probe';

describeDb('ShareholderNotesService (database)', () => {
  let prisma: PrismaClient;
  let notes: ShareholderNotesService;
  let shareholders: ShareholdersService;
  const userIds: string[] = [];
  const coopIds: string[] = [];

  let coopA: string;
  let coopB: string;
  let holderA: string;
  let holderA2: string;
  let holderB: string;
  let author: NoteActor;
  let colleague: NoteActor;
  let owner: NoteActor;
  let adminB: NoteActor;

  async function createUser(name: string) {
    const user = await prisma.user.create({
      data: {
        email: `dbtest-notes-${Date.now()}-${userIds.length}@example.test`,
        name,
        role: 'COOP_ADMIN',
      },
    });
    userIds.push(user.id);
    return user.id;
  }

  const add = (coopId: string, shareholderId: string, actor: NoteActor, body: string) =>
    notes.create(coopId, shareholderId, actor, body, {
      source: 'dashboard',
      authorLabel: 'Testbeheerder',
    });

  const errorCode = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (err) {
      const res = (err as { getResponse?: () => unknown }).getResponse?.();
      return {
        status: (err as { getStatus?: () => number }).getStatus?.(),
        code: (res as { code?: string })?.code,
      };
    }
    throw new Error('expected an error');
  };

  /** Runs `fn` as a role that neither is superuser nor bypasses RLS, like opencoop_app. */
  function asProbe<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ${PROBE_ROLE}`);
      return fn(tx);
    });
  }

  beforeAll(async () => {
    prisma = createTestPrisma();
    await cleanupTestCoops(prisma);
    const audit = new AuditService(prisma as any);
    notes = new ShareholderNotesService(prisma as any, audit);
    shareholders = new ShareholdersService(prisma as any, audit, {
      add: jest.fn(async () => undefined),
    } as any);

    coopA = (await createTestCoop(prisma)).id;
    coopB = (await createTestCoop(prisma)).id;
    coopIds.push(coopA, coopB);
    holderA = (await createTestShareholder(prisma, coopA)).id;
    holderA2 = (await createTestShareholder(prisma, coopA)).id;
    holderB = (await createTestShareholder(prisma, coopB)).id;

    author = {
      userId: await createUser('Sofie Test'),
      isSystemAdmin: false,
      canManageAdmins: false,
    };
    colleague = {
      userId: await createUser('Pieter Voorbeeld'),
      isSystemAdmin: false,
      canManageAdmins: false,
    };
    owner = {
      userId: await createUser('Hoofd Beheerder'),
      isSystemAdmin: false,
      canManageAdmins: true,
    };
    adminB = {
      userId: await createUser('Beheerder B'),
      isSystemAdmin: false,
      canManageAdmins: true,
    };

    await prisma.$executeRawUnsafe(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${PROBE_ROLE}') THEN
        CREATE ROLE ${PROBE_ROLE} NOLOGIN NOSUPERUSER NOBYPASSRLS;
      END IF; END $$`);
    await prisma.$executeRawUnsafe(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON "shareholder_notes" TO ${PROBE_ROLE}`,
    );
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { coopId: { in: coopIds } } });
    await cleanupTestCoops(prisma);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  describe('create and list', () => {
    it('returns exactly the allowlisted fields, with flags for the caller', async () => {
      const note = await add(coopA, holderA, author, '  Belde over de uitkering.\nGeen actie.  ');

      expect(Object.keys(note).sort()).toEqual(
        [
          'authorLabel',
          'body',
          'canDelete',
          'canEdit',
          'createdAt',
          'edited',
          'id',
          'isOwn',
          'shareholderId',
          'source',
          'updatedAt',
        ].sort(),
      );
      expect(note).toMatchObject({
        body: 'Belde over de uitkering.\nGeen actie.',
        authorLabel: 'Testbeheerder',
        isOwn: true,
        source: 'dashboard',
        edited: false,
        canEdit: true,
        canDelete: true,
      });
      const row = await prisma.shareholderNote.findUniqueOrThrow({ where: { id: note.id } });
      expect(row).toMatchObject({ coopId: coopA, authorUserId: author.userId, deletedAt: null });

      const asColleague = await notes.list(coopA, holderA, colleague);
      expect(asColleague.items.find((n) => n.id === note.id)).toMatchObject({
        isOwn: false,
        canEdit: false,
        canDelete: false,
      });
      const asOwner = await notes.list(coopA, holderA, owner);
      expect(asOwner.items.find((n) => n.id === note.id)).toMatchObject({
        canEdit: true,
        canDelete: true,
      });
    });

    it('writes a CREATE audit row with the text', async () => {
      const note = await add(coopA, holderA, author, 'Auditregel test');
      const rows = await prisma.auditLog.findMany({
        where: { entity: NOTE_AUDIT_ENTITY, entityId: note.id },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ action: 'CREATE', coopId: coopA, actorId: author.userId });
      expect(rows[0].changes).toContainEqual({
        field: 'body',
        oldValue: null,
        newValue: 'Auditregel test',
      });
    });

    it('refuses an empty, blank or too long body with NOTE_BODY_INVALID', async () => {
      for (const body of ['', '   \n ', 'x'.repeat(4001), 42 as unknown as string]) {
        expect(await errorCode(add(coopA, holderA, author, body))).toEqual({
          status: 400,
          code: 'NOTE_BODY_INVALID',
        });
      }
      const max = await add(coopA, holderA, author, ` ${'y'.repeat(4000)} `);
      expect(max.body).toHaveLength(4000);
    });

    it('stores markup as plain text, unchanged', async () => {
      const note = await add(coopA, holderA, author, '<script>alert(1)</script> & "x"');
      expect(note.body).toBe('<script>alert(1)</script> & "x"');
    });

    it('pages newest first with a cursor', async () => {
      const ids: string[] = [];
      for (const text of ['een', 'twee', 'drie']) {
        ids.push((await add(coopA, holderA2, author, text)).id);
      }
      const first = await notes.list(coopA, holderA2, author, { limit: 2 });
      expect(first.items.map((n) => n.body)).toEqual(['drie', 'twee']);
      expect(first.nextCursor).toBe(ids[1]);
      const second = await notes.list(coopA, holderA2, author, {
        limit: 2,
        cursor: first.nextCursor!,
      });
      expect(second.items.map((n) => n.body)).toEqual(['een']);
      expect(second.nextCursor).toBeNull();
      expect(
        await errorCode(notes.list(coopA, holderA2, author, { cursor: 'no-such-note' })),
      ).toEqual({ status: 400, code: undefined });
    });
  });

  describe('edit and delete rights', () => {
    it('lets the author edit, keeps the old text in audit_logs and marks it edited', async () => {
      const note = await add(coopA, holderA, author, 'Eerste versie');
      const edited = await notes.update(coopA, holderA, note.id, author, 'Tweede versie');

      expect(edited).toMatchObject({ body: 'Tweede versie', edited: true });
      const update = await prisma.auditLog.findFirstOrThrow({
        where: { entity: NOTE_AUDIT_ENTITY, entityId: note.id, action: 'UPDATE' },
      });
      expect(update.changes).toEqual([
        { field: 'body', oldValue: 'Eerste versie', newValue: 'Tweede versie' },
      ]);
    });

    it('does not write an audit row when the text does not change', async () => {
      const note = await add(coopA, holderA, author, 'Zelfde tekst');
      const same = await notes.update(coopA, holderA, note.id, author, '  Zelfde tekst ');
      expect(same.edited).toBe(false);
      expect(
        await prisma.auditLog.count({
          where: { entity: NOTE_AUDIT_ENTITY, entityId: note.id, action: 'UPDATE' },
        }),
      ).toBe(0);
    });

    it('keeps the text in the audit row but never shows it through the audit readers', async () => {
      const note = await add(coopA, holderA, author, 'Alleen voor notities');
      await notes.update(coopA, holderA, note.id, author, 'Alleen voor notities, v2');
      const audit = new AuditService(prisma as any);
      const page = await audit.findByCoop(coopA, { entity: NOTE_AUDIT_ENTITY, entityId: note.id });
      expect(page.items).toHaveLength(2);
      expect(JSON.stringify(page.items)).not.toContain('Alleen voor notities');
      const stored = await prisma.auditLog.findMany({
        where: { entity: NOTE_AUDIT_ENTITY, entityId: note.id },
      });
      expect(JSON.stringify(stored.map((r) => r.changes))).toContain('Alleen voor notities, v2');
    });

    it("refuses another admin's edit and delete with NOTE_FORBIDDEN", async () => {
      const note = await add(coopA, holderA, author, 'Van de auteur');
      expect(
        await errorCode(notes.update(coopA, holderA, note.id, colleague, 'Gewijzigd')),
      ).toEqual({ status: 403, code: 'NOTE_FORBIDDEN' });
      expect(await errorCode(notes.remove(coopA, holderA, note.id, colleague))).toEqual({
        status: 403,
        code: 'NOTE_FORBIDDEN',
      });
      const row = await prisma.shareholderNote.findUniqueOrThrow({ where: { id: note.id } });
      expect(row).toMatchObject({ body: 'Van de auteur', deletedAt: null });
    });

    it('lets an admin with canManageAdmins, and a system admin, edit and delete any note', async () => {
      const note = await add(coopA, holderA, author, 'Voor de hoofdbeheerder');
      await expect(
        notes.update(coopA, holderA, note.id, owner, 'Aangepast'),
      ).resolves.toMatchObject({ body: 'Aangepast' });
      const system: NoteActor = {
        userId: colleague.userId,
        isSystemAdmin: true,
        canManageAdmins: false,
      };
      await expect(notes.remove(coopA, holderA, note.id, system)).resolves.toBeUndefined();
    });

    it('after the author account is gone, keeps the label and leaves edit rights to the hoofdbeheerder', async () => {
      const goneId = await createUser('Vertrokken Beheerder');
      const gone: NoteActor = { userId: goneId, isSystemAdmin: false, canManageAdmins: false };
      const note = await add(coopA, holderA, gone, 'Van een vertrokken beheerder');
      await prisma.user.delete({ where: { id: goneId } });

      const row = await prisma.shareholderNote.findUniqueOrThrow({ where: { id: note.id } });
      expect(row.authorUserId).toBeNull();
      expect(row.authorLabel).toBe('Testbeheerder');
      const listed = (await notes.list(coopA, holderA, colleague)).items.find(
        (n) => n.id === note.id,
      );
      expect(listed).toMatchObject({ canEdit: false, isOwn: false });
    });
  });

  describe('concurrent writes', () => {
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

    /** Resolves once another session of this database waits on a lock (max 10 s). */
    async function waitForLockWait() {
      for (let i = 0; i < 200; i += 1) {
        const [row] = await prisma.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        if (row.n > 0) return;
        await pause(50);
      }
      throw new Error('the competing transaction never waited on the lock');
    }

    /** Holds a row lock on the note while `during` runs, then commits `change`. */
    async function whileLocked(
      noteId: string,
      during: () => Promise<unknown>,
      change: (tx: Prisma.TransactionClient) => Promise<unknown>,
    ) {
      let waiting!: Promise<unknown>;
      await prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "shareholder_notes" WHERE id = ${noteId} FOR UPDATE`;
          waiting = during().then(
            (value) => ({ value }),
            (error) => ({ error }),
          );
          await waitForLockWait();
          await change(tx);
        },
        { timeout: 10_000 },
      );
      return waiting as Promise<{ value?: unknown; error?: unknown }>;
    }

    it('an edit waits for a concurrent edit and audits the text it really replaced', async () => {
      const note = await add(coopA, holderA, author, 'Versie A');
      const result = await whileLocked(
        note.id,
        () => notes.update(coopA, holderA, note.id, author, 'Versie C'),
        (tx) =>
          tx.shareholderNote.update({
            where: { id: note.id },
            data: { body: 'Versie B', updatedAt: new Date() },
          }),
      );
      expect(result.error).toBeUndefined();
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { entity: NOTE_AUDIT_ENTITY, entityId: note.id, action: 'UPDATE' },
      });
      expect(audit.changes).toEqual([
        { field: 'body', oldValue: 'Versie B', newValue: 'Versie C' },
      ]);
    });

    it('an edit that waited for a concurrent delete answers 404 and writes nothing', async () => {
      const note = await add(coopA, holderA, author, 'Wordt zo verwijderd');
      const result = await whileLocked(
        note.id,
        () => notes.update(coopA, holderA, note.id, author, 'Te laat'),
        (tx) =>
          tx.shareholderNote.update({ where: { id: note.id }, data: { deletedAt: new Date() } }),
      );
      expect((result.error as { getStatus(): number }).getStatus()).toBe(404);
      const row = await prisma.shareholderNote.findUniqueOrThrow({ where: { id: note.id } });
      expect(row.body).toBe('Wordt zo verwijderd');
      expect(
        await prisma.auditLog.count({
          where: { entity: NOTE_AUDIT_ENTITY, entityId: note.id, action: 'UPDATE' },
        }),
      ).toBe(0);
    });

    it('erasure waits for an edit in flight and blanks the text that edit wrote', async () => {
      const coop = (await createTestCoop(prisma)).id;
      coopIds.push(coop);
      const target = (await createTestShareholder(prisma, coop)).id;
      const note = await add(coop, target, author, 'Voor het wissen');
      const result = await whileLocked(
        note.id,
        () => notes.eraseForShareholder(coop, target),
        async (tx) => {
          await tx.shareholderNote.update({
            where: { id: note.id },
            data: { body: 'Tijdens het wissen', updatedAt: new Date() },
          });
          await tx.auditLog.create({
            data: {
              coopId: coop,
              entity: NOTE_AUDIT_ENTITY,
              entityId: note.id,
              action: 'UPDATE',
              changes: [
                { field: 'body', oldValue: 'Voor het wissen', newValue: 'Tijdens het wissen' },
              ],
            },
          });
        },
      );
      expect(result.value).toEqual({ notes: 1, auditRows: 2 });
      const audit = await prisma.auditLog.findMany({
        where: { entity: NOTE_AUDIT_ENTITY, entityId: note.id },
      });
      expect(JSON.stringify(audit.map((a) => a.changes))).not.toMatch(/wissen/);
    });
  });

  describe('soft delete', () => {
    it('hides the note, keeps the row, audits it, and refuses later changes with 404', async () => {
      const note = await add(coopA, holderA, author, 'Wordt verwijderd');
      await notes.remove(coopA, holderA, note.id, author);

      const row = await prisma.shareholderNote.findUniqueOrThrow({ where: { id: note.id } });
      expect(row.deletedAt).toBeInstanceOf(Date);
      expect(row.body).toBe('Wordt verwijderd');
      const listed = await notes.list(coopA, holderA, owner, { limit: 100 });
      expect(listed.items.map((n) => n.id)).not.toContain(note.id);
      expect(
        await prisma.auditLog.count({
          where: { entity: NOTE_AUDIT_ENTITY, entityId: note.id, action: 'DELETE' },
        }),
      ).toBe(1);

      expect(await errorCode(notes.update(coopA, holderA, note.id, author, 'Nieuw'))).toEqual({
        status: 404,
        code: 'NOTE_NOT_FOUND',
      });
      expect(await errorCode(notes.remove(coopA, holderA, note.id, author))).toEqual({
        status: 404,
        code: 'NOTE_NOT_FOUND',
      });
    });
  });

  describe('cross-tenant', () => {
    let noteB: string;

    beforeAll(async () => {
      noteB = (await add(coopB, holderB, adminB, 'Notitie van coop B')).id;
    });

    it("refuses to read or add on another coop's shareholder with 404", async () => {
      expect(await errorCode(notes.list(coopA, holderB, owner))).toEqual({
        status: 404,
        code: 'SHAREHOLDER_NOT_FOUND',
      });
      expect(await errorCode(add(coopA, holderB, owner, 'Indringer'))).toEqual({
        status: 404,
        code: 'SHAREHOLDER_NOT_FOUND',
      });
      expect(await prisma.shareholderNote.count({ where: { body: 'Indringer' } })).toBe(0);
    });

    it("refuses to edit or delete another coop's note with 404 and leaves it unchanged", async () => {
      for (const holder of [holderA, holderB]) {
        expect(await errorCode(notes.update(coopA, holder, noteB, owner, 'Overschreven'))).toEqual({
          status: 404,
          code: 'NOTE_NOT_FOUND',
        });
        expect(await errorCode(notes.remove(coopA, holder, noteB, owner))).toEqual({
          status: 404,
          code: 'NOTE_NOT_FOUND',
        });
      }
      const row = await prisma.shareholderNote.findUniqueOrThrow({ where: { id: noteB } });
      expect(row).toMatchObject({ body: 'Notitie van coop B', deletedAt: null });
    });

    it("never lists another coop's notes", async () => {
      const page = await notes.list(coopA, holderA, owner, { limit: 100 });
      expect(page.items.map((n) => n.id)).not.toContain(noteB);
    });

    it('the composite foreign key refuses a note whose shareholder is in another coop', async () => {
      await expect(
        prisma.shareholderNote.create({
          data: {
            coopId: coopA,
            shareholderId: holderB,
            authorLabel: 'x',
            source: 'dashboard',
            body: 'Verkeerde coop',
          },
        }),
      ).rejects.toThrow(/Foreign key constraint/);
    });

    it('the database refuses a blank or too long body', async () => {
      for (const body of ['  ', 'z'.repeat(4001)]) {
        await expect(
          prisma.shareholderNote.create({
            data: { coopId: coopA, shareholderId: holderA, authorLabel: 'x', source: 'mcp', body },
          }),
        ).rejects.toThrow(/shareholder_notes_body_length/);
      }
    });
  });

  describe('forced row level security (as a non-superuser, non-BYPASSRLS role)', () => {
    let noteA: string;
    let noteB: string;

    beforeAll(async () => {
      noteA = (await add(coopA, holderA, author, 'RLS A')).id;
      noteB = (await add(coopB, holderB, adminB, 'RLS B')).id;
    });

    it('has RLS enabled and forced, with only the reviewed policies', async () => {
      const [table] = await prisma.$queryRaw<{ enabled: boolean; forced: boolean }[]>`
        SELECT relrowsecurity AS enabled, relforcerowsecurity AS forced
        FROM pg_class WHERE oid = '"shareholder_notes"'::regclass`;
      expect(table).toEqual({ enabled: true, forced: true });
      const policies = await prisma.$queryRaw<{ policyname: string }[]>`
        SELECT policyname FROM pg_policies WHERE tablename = 'shareholder_notes'
        ORDER BY policyname`;
      const names = policies.map((p) => p.policyname);
      expect(names).toContain('coop_isolation');
      expect(names.filter((n) => n !== 'owner_maintenance')).toEqual(['coop_isolation']);
    });

    it('reads nothing without a coop context', async () => {
      const rows = await asProbe((tx) =>
        tx.shareholderNote.findMany({ where: { id: { in: [noteA, noteB] } } }),
      );
      expect(rows).toEqual([]);
    });

    it("reads only the bound coop's notes", async () => {
      const rows = await asProbe(async (tx) => {
        await setCoop(tx, coopA);
        return tx.shareholderNote.findMany({ where: { id: { in: [noteA, noteB] } } });
      });
      expect(rows.map((r) => r.id)).toEqual([noteA]);
    });

    it('cannot insert a note for another coop', async () => {
      await expect(
        asProbe(async (tx) => {
          await setCoop(tx, coopA);
          await tx.shareholderNote.create({
            data: {
              coopId: coopB,
              shareholderId: holderB,
              authorLabel: 'x',
              source: 'dashboard',
              body: 'Via RLS naar B',
            },
          });
        }),
      ).rejects.toThrow(/row-level security/);
    });

    it("cannot update or delete another coop's note", async () => {
      const counts = await asProbe(async (tx) => {
        await setCoop(tx, coopA);
        const updated = await tx.shareholderNote.updateMany({
          where: { id: noteB },
          data: { body: 'Overschreven via RLS' },
        });
        const deleted = await tx.shareholderNote.deleteMany({ where: { id: noteB } });
        return { updated: updated.count, deleted: deleted.count };
      });
      expect(counts).toEqual({ updated: 0, deleted: 0 });
      const row = await prisma.shareholderNote.findUniqueOrThrow({ where: { id: noteB } });
      expect(row.body).toBe('RLS B');
    });

    it('does not carry the context past the transaction', async () => {
      await asProbe((tx) => setCoop(tx, coopA));
      const rows = await asProbe((tx) => tx.shareholderNote.findMany({ where: { id: noteA } }));
      expect(rows).toEqual([]);
    });

    it('refuses a second, different coop in one transaction', async () => {
      await expect(
        asProbe(async (tx) => {
          await setCoop(tx, coopA);
          await setCoop(tx, coopA);
          await setCoop(tx, coopB);
        }),
      ).rejects.toBeInstanceOf(CoopContextError);
    });
  });

  describe('admin shareholder responses never carry notes', () => {
    it('findById and findAll do not include note text', async () => {
      await add(coopA, holderA, author, 'GEHEIM-NOTITIE-MARKER');
      const detail = JSON.stringify(await shareholders.findById(holderA, coopA));
      const list = JSON.stringify(await shareholders.findAll(coopA, {}));
      for (const json of [detail, list]) {
        expect(json).not.toContain('GEHEIM-NOTITIE-MARKER');
        expect(json).not.toContain('"notes"');
      }
    });
  });

  describe('erasure request', () => {
    it('hard-deletes every note of the shareholder and blanks the text in audit_logs', async () => {
      const coop = (await createTestCoop(prisma)).id;
      coopIds.push(coop);
      const target = (await createTestShareholder(prisma, coop)).id;
      const other = (await createTestShareholder(prisma, coop)).id;
      const kept = await add(coop, target, author, 'Te wissen een');
      await notes.update(coop, target, kept.id, author, 'Te wissen een, bewerkt');
      const removed = await add(coop, target, author, 'Te wissen twee');
      await notes.remove(coop, target, removed.id, author);
      const unrelated = await add(coop, other, author, 'Blijft staan');

      const dry = await notes.eraseForShareholder(coop, target, { dryRun: true });
      expect(dry).toEqual({ notes: 2, auditRows: 4 });
      expect(await prisma.shareholderNote.count({ where: { shareholderId: target } })).toBe(2);

      expect(await notes.eraseForShareholder(coop, target)).toEqual({ notes: 2, auditRows: 4 });
      expect(await prisma.shareholderNote.count({ where: { shareholderId: target } })).toBe(0);
      const audit = await prisma.auditLog.findMany({
        where: { entity: NOTE_AUDIT_ENTITY, entityId: { in: [kept.id, removed.id] } },
      });
      expect(audit).toHaveLength(4);
      const text = JSON.stringify(audit.map((a) => a.changes));
      expect(text).not.toContain('Te wissen');
      expect(text).toContain(ERASED);

      expect(
        await prisma.shareholderNote.findUnique({ where: { id: unrelated.id } }),
      ).toMatchObject({ body: 'Blijft staan' });
    });
  });
});
