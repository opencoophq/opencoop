import * as fs from 'fs';

/** A file on disk, read at send time. Safe to put in a queued job (plain JSON). */
export interface FileEmailAttachment {
  filename: string;
  path: string;
}

/**
 * An image embedded in the HTML body via `<img src="cid:...">`. Holds a Buffer,
 * so it must never go into queued job data — build it in the processor at send time.
 */
export interface InlineEmailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
  cid: string;
}

export type EmailAttachment = FileEmailAttachment | InlineEmailAttachment;

export function isInlineAttachment(att: EmailAttachment): att is InlineEmailAttachment {
  return 'cid' in att;
}

/** Maps one attachment to a Microsoft Graph `fileAttachment` for `sendMail`. */
export function toGraphAttachment(att: EmailAttachment): Record<string, unknown> {
  if (isInlineAttachment(att)) {
    return {
      '@odata.type': '#microsoft.graph.fileAttachment',
      name: att.filename,
      contentType: att.contentType,
      contentBytes: att.content.toString('base64'),
      isInline: true,
      contentId: att.cid,
    };
  }
  return {
    '@odata.type': '#microsoft.graph.fileAttachment',
    name: att.filename,
    contentBytes: fs.readFileSync(att.path).toString('base64'),
  };
}
