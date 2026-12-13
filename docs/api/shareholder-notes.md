# Shareholder notes (internal) — API contract

Status: draft contract for v1 (backend first, UI follows Noa's design).

Internal notes are free text that coop admins keep about one shareholder. A shareholder
never sees them: they are not in the member portal, member exports, emails, PDFs,
certificates or the public/external API. They are part of the admin-side access
(inzage/DSAR) export of that shareholder.

## Who may do what

| Action                 | Who                                                                                                                                                              |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| List notes, add a note | Coop admin with `canManageShareholders` **and** `canViewPII` (the same people who can open the unmasked shareholder page). `SYSTEM_ADMIN` passes, as everywhere. |
| Edit a note            | Its author, or an admin with `canManageAdmins` (the "hoofdbeheerder"; the default `Admin` role has it).                                                          |
| Delete a note (soft)   | Same as edit.                                                                                                                                                    |

Every rule is checked on the server. The `canEdit` / `canDelete` flags on each note tell
the UI which buttons to show; they are computed for the caller and are not a grant.

Writes (POST, PATCH, DELETE) are refused with `403 SUBSCRIPTION_REQUIRED` when the coop's
subscription is read-only, like every other admin write.

## Endpoints

Base path: `/admin/coops/:coopId/shareholders/:shareholderId/notes`
(web: `api('/admin/coops/${coopId}/shareholders/${shareholderId}/notes')`).

### `GET …/notes`

Query: `limit` (1–100, default 50), `cursor` (the `nextCursor` of the previous page).
Order: newest first (`createdAt` desc). Deleted notes are never returned.

```json
{
  "items": [Note, …],
  "nextCursor": "ckz…" // null on the last page
}
```

### `POST …/notes`

```json
{ "body": "Coöperant belde over de uitkering. Geen actie nodig." }
```

`201` with the created `Note`.

### `PATCH …/notes/:noteId`

```json
{ "body": "Nieuwe tekst" }
```

`200` with the updated `Note`. The previous text is kept in `audit_logs`. Sending the same
text again returns the note unchanged (no audit entry, `edited` does not flip).

### `DELETE …/notes/:noteId`

`204`, no body. Soft delete: the row keeps `deletedAt`; the note disappears from every
list. There is no undelete in v1.

## `Note`

```ts
interface ShareholderNote {
  id: string;
  shareholderId: string;
  body: string; // plain text, max 4000 characters; render escaped, keep line breaks
  authorLabel: string; // name of the admin at write time, or the API key's name for MCP
  isOwn: boolean; // the caller wrote it (UI: "(u)")
  source: 'dashboard' | 'mcp'; // UI: tag "via MCP/bot" when 'mcp'
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601; equals createdAt until the first edit
  edited: boolean; // updatedAt > createdAt (UI: "bewerkt")
  canEdit: boolean;
  canDelete: boolean;
}
```

The serializer is an allowlist: only these fields leave the API. `authorUserId`, `coopId`
and `deletedAt` never do.

## Body rules

- A string, trimmed of leading and trailing whitespace before it is stored.
- 1 to 4000 characters after trimming (JavaScript `string.length`, the same count as the
  textarea counter). The database also refuses an empty or longer body.
- Plain text. No HTML or Markdown is interpreted; the UI renders it as text with
  `white-space: pre-wrap`.
- Unknown fields in the request body are refused (`400`).

## Errors

All errors use the usual Nest shape `{ statusCode, message, code? }`. The UI maps on
status first, then `code`.

| Status        | `code`                         | When                                                                                  | UI text (Noa's spec)                                 |
| ------------- | ------------------------------ | ------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| 400           | `NOTE_BODY_INVALID`            | Body missing, not a string, empty after trimming, or over 4000 characters             | "Uw notitie is leeg of langer dan 4000 tekens."      |
| 400           | —                              | Unknown field, bad `limit`/`cursor`                                                   | same as above                                        |
| 403           | `NOTE_FORBIDDEN`               | Edit/delete of someone else's note without `canManageAdmins`                          | "U mag deze notitie niet wijzigen."                  |
| 403           | — (`Insufficient permissions`) | Caller lacks `canManageShareholders` or `canViewPII`, or is not an admin of this coop | "U mag deze notitie niet wijzigen."                  |
| 403           | `SUBSCRIPTION_REQUIRED`        | Write on a read-only subscription                                                     | existing banner text                                 |
| 404           | `SHAREHOLDER_NOT_FOUND`        | Shareholder does not exist in this coop (also for an id from another coop)            | "Deze notitie bestaat niet meer. Ververs de pagina." |
| 404           | `NOTE_NOT_FOUND`               | Note does not exist, is deleted, or belongs to another shareholder or coop            | "Deze notitie bestaat niet meer. Ververs de pagina." |
| network / 5xx | —                              | —                                                                                     | "Opslaan is niet gelukt. Probeer het opnieuw."       |

An id from another coop always gives `404`, never `403`, so the API does not confirm that
it exists.

Concurrent edits: last write wins in v1. Every earlier text is in `audit_logs`.

## MCP tools

Both need a coop API key with scope `READ_WRITE`, and the key owner needs
`canManageShareholders` and `canViewPII` at call time. A `READ_ONLY` key gets
`This API key is read-only` from both tools, including the list.

| Tool                     | Input                                               | Output                                                                                                    |
| ------------------------ | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `list_shareholder_notes` | `shareholderId`, optional `limit` (1–100), `cursor` | `{ items: [{ id, shareholderId, body, authorLabel, source, createdAt, updatedAt, edited }], nextCursor }` |
| `add_shareholder_note`   | `shareholderId`, `body` (same rules as REST)        | the created note (same fields)                                                                            |

A note added through MCP has `source: 'mcp'` and `authorLabel` = the API key's name. Its
`authorUserId` is the key's owner, so that person may edit or delete it in the dashboard.
`add_shareholder_note` also needs a subscription that is not read-only. Edit and delete
over MCP come later. `update_shareholder` has no notes field.

## Audit

`audit_logs` rows with `entity = 'ShareholderNote'`, `entityId = <note id>`:

| Action   | `changes`                                                                                                      |
| -------- | -------------------------------------------------------------------------------------------------------------- |
| `CREATE` | `[{ field: 'body', oldValue: null, newValue: <text> }, { field: 'shareholderId', … }, { field: 'source', … }]` |
| `UPDATE` | `[{ field: 'body', oldValue: <old text>, newValue: <new text> }]`                                              |
| `DELETE` | `[{ field: 'deletedAt', oldValue: null, newValue: <ISO> }]`                                                    |

The text stays in the row (history, access requests), but the audit readers never show
it: the admin audit log, MCP `list_audit_logs` and the system admin view replace every
`body` value of a `ShareholderNote` row with `[internal note]`. Their permissions are
wider than the notes' own (a `READ_ONLY` key can call `list_audit_logs`). The erasure
job replaces the stored text with `[erased]`.

## Privacy (AVG / GDPR)

- UI hint above the input: "Schrijf feitelijk en zakelijk. Notities vallen onder het
  inzagerecht van de coöperant."
- Right of access: notes are personal data of the shareholder. OpenCoop has no
  admin-side access (DSAR) export yet; until it exists, an admin answers an access
  request from the list endpoint (or `list_shareholder_notes`). When that export is
  built, it must include the notes. Member exports must not.
- Never member-facing: member responses of shareholder data (`GET /auth/me`, the profile
  update) pass the allowlist in `apps/api/src/modules/shareholders/member-shareholder.serializer.ts`.
  Emails, PDFs, certificates, register extracts, reports and `/external` never read the
  table. Tests fail when note text shows up in `/auth/me`, the profile update, or the
  admin shareholder list and detail.
- Erasure: OpenCoop has no in-app erasure flow. The operator procedure
  (`docs/register/extract-retention.md`) runs `register-extracts-retention
--pseudonymise-shareholder`; that step now also hard-deletes every note of the member
  (soft-deleted ones too) and replaces their text in `audit_logs` with `[erased]`. Notes
  are not part of the share register, so the register's retention duty does not apply
  to them.
- Isolation: the table has forced row level security (ADR 0001), a composite foreign
  key `(coopId, shareholderId)` to `shareholders`, and every query filters on `coopId`.

## Out of scope for v1

Pinning, search, notes on registrations or sell requests, edit/delete over MCP,
undelete, attachments.
