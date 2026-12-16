import { Injectable } from '@nestjs/common';
import { Tool } from '@rekog/mcp-nest';
import { z } from 'zod';
import {
  NOTE_BODY_MAX,
  NOTES_PAGE_MAX,
  NoteActor,
  ShareholderNotesService,
  ShareholderNoteView,
} from '../../shareholder-notes/shareholder-notes.service';
import { McpToolContext, McpToolkit } from '../mcp-toolkit';

export const listShareholderNotesParameters = z
  .object({
    shareholderId: z.string().describe('The shareholder ID'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(NOTES_PAGE_MAX)
      .optional()
      .describe(`Notes per page, newest first (default 50, max ${NOTES_PAGE_MAX})`),
    cursor: z.string().max(64).optional().describe('nextCursor from the previous page'),
  })
  .strict();

export const addShareholderNoteParameters = z
  .object({
    shareholderId: z.string().describe('The shareholder ID'),
    body: z
      .string()
      .describe(
        `Plain text, 1 to ${NOTE_BODY_MAX} characters after trimming. Write factually: the shareholder may request a copy of every note (right of access).`,
      ),
  })
  .strict();

type ListShareholderNotesParams = z.infer<typeof listShareholderNotesParameters>;
type AddShareholderNoteParams = z.infer<typeof addShareholderNoteParameters>;

/** What an MCP client sees of a note: no per-caller UI flags. */
export type McpShareholderNote = Omit<ShareholderNoteView, 'isOwn' | 'canEdit' | 'canDelete'>;

function toMcpNote(view: ShareholderNoteView): McpShareholderNote {
  return {
    id: view.id,
    shareholderId: view.shareholderId,
    body: view.body,
    authorLabel: view.authorLabel,
    source: view.source,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
    edited: view.edited,
  };
}

/** MCP never edits or deletes, so the per-note rights do not matter here. */
function mcpActor(ctx: McpToolContext): NoteActor {
  return { userId: ctx.userId, isSystemAdmin: false, canManageAdmins: false };
}

/**
 * Internal shareholder notes over MCP. Both tools need a READ_WRITE key: a READ_ONLY key
 * never sees notes. The key owner needs canManageShareholders and canViewPII, like the
 * REST endpoints. Edit and delete stay in the dashboard for now.
 */
@Injectable()
export class McpShareholderNoteTools {
  constructor(
    private readonly notes: ShareholderNotesService,
    private readonly toolkit: McpToolkit,
  ) {}

  // Mirrors GET admin/coops/:coopId/shareholders/:shareholderId/notes
  @Tool({
    name: 'list_shareholder_notes',
    description:
      'List the internal notes coop admins keep about one shareholder, newest first. Internal: never shown to the shareholder. Needs a READ_WRITE API key; a READ_ONLY key gets no notes. Returns { items, nextCursor }.',
    parameters: listShareholderNotesParameters,
  })
  async listShareholderNotes(params: ListShareholderNotesParams) {
    return this.toolkit.run(
      { permission: ['canManageShareholders', 'canViewPII'], requireWriteKey: true },
      params,
      async (ctx) => {
        const page = await this.notes.list(ctx.coopId, params.shareholderId, mcpActor(ctx), {
          limit: params.limit,
          cursor: params.cursor,
        });
        return { items: page.items.map(toMcpNote), nextCursor: page.nextCursor };
      },
    );
  }

  // Mirrors POST admin/coops/:coopId/shareholders/:shareholderId/notes
  @Tool({
    name: 'add_shareholder_note',
    description:
      "Add an internal note about one shareholder (plain text, max 4000 characters). Internal: never shown to the shareholder, but part of their right of access, so write factually. The author is shown as this API key's name, with source 'mcp'. Needs a READ_WRITE API key.",
    parameters: addShareholderNoteParameters,
  })
  async addShareholderNote(params: AddShareholderNoteParams) {
    return this.toolkit.run(
      { permission: ['canManageShareholders', 'canViewPII'], write: true },
      params,
      async (ctx) => {
        const authorLabel = await this.notes.labelForApiKey(ctx.apiKeyId);
        const note = await this.notes.create(
          ctx.coopId,
          params.shareholderId,
          mcpActor(ctx),
          params.body,
          { source: 'mcp', authorLabel },
          { ipAddress: ctx.audit.ip, userAgent: ctx.audit.userAgent },
        );
        return toMcpNote(note);
      },
    );
  }
}
