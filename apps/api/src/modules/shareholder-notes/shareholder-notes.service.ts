import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ShareholderNote, ShareholderNoteSource } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';
import { withCoopTransaction } from '../../common/rls/coop-context';
import { AuditService } from '../audit/audit.service';

export const NOTE_BODY_MAX = 4000;
export const NOTES_PAGE_DEFAULT = 50;
export const NOTES_PAGE_MAX = 100;
export const NOTE_AUDIT_ENTITY = 'ShareholderNote';
export const ERASED = '[erased]';

export const NOTE_BODY_INVALID = 'NOTE_BODY_INVALID';
export const NOTE_FORBIDDEN = 'NOTE_FORBIDDEN';
export const NOTE_NOT_FOUND = 'NOTE_NOT_FOUND';
export const SHAREHOLDER_NOT_FOUND = 'SHAREHOLDER_NOT_FOUND';

/** Who is acting. Permissions come from the JWT (REST) or are read live (MCP). */
export interface NoteActor {
  userId: string;
  isSystemAdmin: boolean;
  /** The "hoofdbeheerder" right: may edit and delete every note of the coop. */
  canManageAdmins: boolean;
}

export interface NoteAuditContext {
  ipAddress?: string;
  userAgent?: string;
}

/** What leaves the API. An allowlist: authorUserId, coopId and deletedAt never do. */
export interface ShareholderNoteView {
  id: string;
  shareholderId: string;
  body: string;
  authorLabel: string;
  isOwn: boolean;
  source: ShareholderNoteSource;
  createdAt: string;
  updatedAt: string;
  edited: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export interface ShareholderNotePage {
  items: ShareholderNoteView[];
  nextCursor: string | null;
}

export function mayModifyNote(
  note: Pick<ShareholderNote, 'authorUserId'>,
  actor: NoteActor,
): boolean {
  if (actor.isSystemAdmin || actor.canManageAdmins) return true;
  return note.authorUserId !== null && note.authorUserId === actor.userId;
}

export function toNoteView(note: ShareholderNote, actor: NoteActor): ShareholderNoteView {
  const may = mayModifyNote(note, actor);
  return {
    id: note.id,
    shareholderId: note.shareholderId,
    body: note.body,
    authorLabel: note.authorLabel,
    isOwn: note.authorUserId !== null && note.authorUserId === actor.userId,
    source: note.source,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
    edited: note.updatedAt.getTime() > note.createdAt.getTime(),
    canEdit: may,
    canDelete: may,
  };
}

/** Trimmed body, or a 400 with NOTE_BODY_INVALID. */
export function normaliseNoteBody(body: unknown): string {
  const text = typeof body === 'string' ? body.trim() : '';
  if (text.length === 0 || text.length > NOTE_BODY_MAX) {
    throw new BadRequestException({
      statusCode: 400,
      code: NOTE_BODY_INVALID,
      message: `Note body must be 1 to ${NOTE_BODY_MAX} characters of text`,
    });
  }
  return text;
}

function assertMayModify(note: Pick<ShareholderNote, 'authorUserId'>, actor: NoteActor): void {
  if (!mayModifyNote(note, actor)) {
    throw new ForbiddenException({
      statusCode: 403,
      code: NOTE_FORBIDDEN,
      message: 'Only the author or an admin who manages admins may change this note',
    });
  }
}

const noteNotFound = () =>
  new NotFoundException({ statusCode: 404, code: NOTE_NOT_FOUND, message: 'Note not found' });

/**
 * Internal notes about one shareholder. Every query runs in a transaction bound to the
 * coop (forced RLS on shareholder_notes) and also filters on coopId (defence in depth).
 */
@Injectable()
export class ShareholderNotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Author label of a dashboard note: the admin's name, else their login email. */
  async labelForUser(userId: string): Promise<string> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, email: true },
    });
    return user?.name?.trim() || user?.email || 'Onbekende beheerder';
  }

  /** Author label of an MCP note: the API key's name. */
  async labelForApiKey(apiKeyId: string): Promise<string> {
    const key = await this.prisma.apiKey.findUnique({
      where: { id: apiKeyId },
      select: { name: true },
    });
    return key?.name?.trim() || 'API-sleutel';
  }

  async list(
    coopId: string,
    shareholderId: string,
    actor: NoteActor,
    params: { limit?: number; cursor?: string } = {},
  ): Promise<ShareholderNotePage> {
    const limit = Math.min(Math.max(Number(params.limit) || NOTES_PAGE_DEFAULT, 1), NOTES_PAGE_MAX);
    return withCoopTransaction(this.prisma, coopId, async (tx) => {
      await this.assertShareholder(tx, coopId, shareholderId);
      const where: Prisma.ShareholderNoteWhereInput = { coopId, shareholderId, deletedAt: null };
      if (params.cursor) {
        const from = await tx.shareholderNote.findFirst({
          where: { id: params.cursor, coopId, shareholderId },
          select: { id: true, createdAt: true },
        });
        if (!from) {
          throw new BadRequestException('Unknown cursor');
        }
        where.OR = [
          { createdAt: { lt: from.createdAt } },
          { createdAt: from.createdAt, id: { lt: from.id } },
        ];
      }
      const rows = await tx.shareholderNote.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
      });
      const page = rows.slice(0, limit);
      return {
        items: page.map((note) => toNoteView(note, actor)),
        nextCursor: rows.length > limit ? page[page.length - 1].id : null,
      };
    });
  }

  async create(
    coopId: string,
    shareholderId: string,
    actor: NoteActor,
    body: unknown,
    origin: { source: ShareholderNoteSource; authorLabel: string },
    auditContext: NoteAuditContext = {},
  ): Promise<ShareholderNoteView> {
    const text = normaliseNoteBody(body);
    return withCoopTransaction(this.prisma, coopId, async (tx) => {
      await this.assertShareholder(tx, coopId, shareholderId);
      const now = new Date();
      const note = await tx.shareholderNote.create({
        data: {
          coopId,
          shareholderId,
          authorUserId: actor.userId,
          authorLabel: origin.authorLabel.slice(0, 200),
          source: origin.source,
          body: text,
          createdAt: now,
          updatedAt: now,
        },
      });
      await this.audit.log(
        {
          coopId,
          entity: NOTE_AUDIT_ENTITY,
          entityId: note.id,
          action: 'CREATE',
          changes: [
            { field: 'shareholderId', oldValue: null, newValue: shareholderId },
            { field: 'source', oldValue: null, newValue: origin.source },
            { field: 'body', oldValue: null, newValue: text },
          ],
          actorId: actor.userId,
          ...auditContext,
        },
        tx,
      );
      return toNoteView(note, actor);
    });
  }

  async update(
    coopId: string,
    shareholderId: string,
    noteId: string,
    actor: NoteActor,
    body: unknown,
    auditContext: NoteAuditContext = {},
  ): Promise<ShareholderNoteView> {
    const text = normaliseNoteBody(body);
    return withCoopTransaction(this.prisma, coopId, async (tx) => {
      const note = await this.findLiveNote(tx, coopId, shareholderId, noteId);
      assertMayModify(note, actor);
      if (note.body === text) return toNoteView(note, actor);
      const updated = await tx.shareholderNote.update({
        where: { id: note.id },
        data: { body: text, updatedAt: new Date() },
      });
      await this.audit.log(
        {
          coopId,
          entity: NOTE_AUDIT_ENTITY,
          entityId: note.id,
          action: 'UPDATE',
          changes: [{ field: 'body', oldValue: note.body, newValue: text }],
          actorId: actor.userId,
          ...auditContext,
        },
        tx,
      );
      return toNoteView(updated, actor);
    });
  }

  async remove(
    coopId: string,
    shareholderId: string,
    noteId: string,
    actor: NoteActor,
    auditContext: NoteAuditContext = {},
  ): Promise<void> {
    await withCoopTransaction(this.prisma, coopId, async (tx) => {
      const note = await this.findLiveNote(tx, coopId, shareholderId, noteId);
      assertMayModify(note, actor);
      const deletedAt = new Date();
      await tx.shareholderNote.update({ where: { id: note.id }, data: { deletedAt } });
      await this.audit.log(
        {
          coopId,
          entity: NOTE_AUDIT_ENTITY,
          entityId: note.id,
          action: 'DELETE',
          changes: [{ field: 'deletedAt', oldValue: null, newValue: deletedAt.toISOString() }],
          actorId: actor.userId,
          ...auditContext,
        },
        tx,
      );
    });
  }

  /**
   * Erasure request (AVG art. 17) for one shareholder: hard-deletes every note, soft
   * deleted ones included, and blanks the note text kept in audit_logs. Notes are not
   * part of the share register, so no retention duty keeps them. Operator job only,
   * run from the shareholder erasure procedure (docs/register/extract-retention.md).
   */
  async eraseForShareholder(
    coopId: string,
    shareholderId: string,
    opts: { dryRun?: boolean } = {},
  ): Promise<{ notes: number; auditRows: number }> {
    return withCoopTransaction(this.prisma, coopId, async (tx) => {
      // Serialise with note writes. Locking the shareholder row blocks new notes (their
      // foreign key check needs a key-share lock on it) until this transaction ends.
      // DELETE ... RETURNING waits for edits and deletes in flight (they lock the note
      // row), and the audit rows are read after it, so an edit that committed in
      // between is blanked too.
      await tx.$queryRaw`
        SELECT id FROM "shareholders" WHERE id = ${shareholderId} AND "coopId" = ${coopId}
        FOR UPDATE`;
      const ids = opts.dryRun
        ? (
            await tx.shareholderNote.findMany({
              where: { coopId, shareholderId },
              select: { id: true },
            })
          ).map((n) => n.id)
        : (
            await tx.$queryRaw<{ id: string }[]>`
              DELETE FROM "shareholder_notes"
              WHERE "coopId" = ${coopId} AND "shareholderId" = ${shareholderId}
              RETURNING id`
          ).map((n) => n.id);
      const auditRows = ids.length
        ? await tx.auditLog.findMany({
            where: { coopId, entity: NOTE_AUDIT_ENTITY, entityId: { in: ids } },
            select: { id: true, changes: true },
          })
        : [];
      if (!opts.dryRun) {
        for (const row of auditRows) {
          await tx.auditLog.update({
            where: { id: row.id },
            data: { changes: eraseBodyChanges(row.changes) },
          });
        }
      }
      return { notes: ids.length, auditRows: auditRows.length };
    });
  }

  private async assertShareholder(
    tx: Prisma.TransactionClient,
    coopId: string,
    shareholderId: string,
  ): Promise<void> {
    const found = await tx.shareholder.findFirst({
      where: { id: shareholderId, coopId },
      select: { id: true },
    });
    if (!found) {
      throw new NotFoundException({
        statusCode: 404,
        code: SHAREHOLDER_NOT_FOUND,
        message: 'Shareholder not found',
      });
    }
  }

  private async findLiveNote(
    tx: Prisma.TransactionClient,
    coopId: string,
    shareholderId: string,
    noteId: string,
  ): Promise<ShareholderNote> {
    // No separate shareholder check: a note of another shareholder or coop is simply
    // not found, so the answer never confirms that an id exists elsewhere.
    // Row lock first: concurrent edits and deletes of one note run one after the other,
    // so the audit row always records the text that was really replaced, and an edit
    // never lands on a note deleted a moment earlier (the WHERE is re-checked after the
    // wait).
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "shareholder_notes"
      WHERE id = ${noteId} AND "coopId" = ${coopId} AND "shareholderId" = ${shareholderId}
        AND "deletedAt" IS NULL
      FOR UPDATE`;
    if (locked.length === 0) throw noteNotFound();
    const note = await tx.shareholderNote.findFirst({
      where: { id: noteId, coopId, shareholderId, deletedAt: null },
    });
    if (!note) throw noteNotFound();
    return note;
  }
}

/** Replaces the text of every `body` change; keeps the rest of the audit row. */
export function eraseBodyChanges(changes: Prisma.JsonValue): Prisma.InputJsonValue {
  if (!Array.isArray(changes)) return [];
  return changes.map((change) => {
    if (change && typeof change === 'object' && !Array.isArray(change) && change.field === 'body') {
      return {
        field: 'body',
        oldValue: change.oldValue === null ? null : ERASED,
        newValue: change.newValue === null ? null : ERASED,
      };
    }
    return change;
  }) as Prisma.InputJsonValue;
}
