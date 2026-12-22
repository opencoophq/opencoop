import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { toGraphAttachment } from './email-attachments';

describe('toGraphAttachment', () => {
  it('maps an inline attachment to an inline Graph fileAttachment', () => {
    const content = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    expect(
      toGraphAttachment({
        filename: 'epc-qr.png',
        content,
        contentType: 'image/png',
        cid: 'epc-qr@opencoop',
      }),
    ).toEqual({
      '@odata.type': '#microsoft.graph.fileAttachment',
      name: 'epc-qr.png',
      contentType: 'image/png',
      contentBytes: content.toString('base64'),
      isInline: true,
      contentId: 'epc-qr@opencoop',
    });
  });

  it('keeps the file attachment shape unchanged', () => {
    const dir = mkdtempSync(join(tmpdir(), 'graph-att-'));
    try {
      const filePath = join(dir, 'agenda.ics');
      writeFileSync(filePath, 'BEGIN:VCALENDAR');
      expect(toGraphAttachment({ filename: 'agenda.ics', path: filePath })).toEqual({
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: 'agenda.ics',
        contentBytes: Buffer.from('BEGIN:VCALENDAR').toString('base64'),
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
