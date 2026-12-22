// Writes apps/web/public/legal/opencoop-dpa-<locale>-<DPA_VERSION>.pdf from
// apps/web/src/content/legal/dpa.<locale>.md. Run: pnpm --filter @opencoop/pdf-templates generate:dpa-pdfs
// Imports @opencoop/shared by relative path because this package does not depend on it.
import React from 'react';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { Font, renderToBuffer } from '@react-pdf/renderer';
import { LegalDocumentPdf } from '../src/templates/legal-document';
import { parseLegalDocument } from '../../shared/src/legal-document';
import { DPA_VERSION, LEGAL_LOCALES, dpaPdfFilename } from '../../shared/src/legal';

const root = join(__dirname, '../../../apps/web');
const outDir = join(root, 'public/legal');

// No automatic hyphenation: the PDF must not add hyphens the approved text does not have.
// Set here, not in the template, so other PDFs rendered by the API keep their behaviour.
Font.registerHyphenationCallback((word) => [word]);

async function main() {
  mkdirSync(outDir, { recursive: true });
  for (const locale of LEGAL_LOCALES) {
    const md = readFileSync(join(root, `src/content/legal/dpa.${locale}.md`), 'utf8');
    const doc = parseLegalDocument(md);
    const buffer = await renderToBuffer(
      <LegalDocumentPdf {...doc} footer={`OpenCoop — ${doc.title} — ${DPA_VERSION}`} />,
    );
    const file = join(outDir, dpaPdfFilename(locale));
    writeFileSync(file, buffer);
    console.log(`${file} (${buffer.length} bytes)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
