// Parser for the published legal texts (apps/web/src/content/legal/*.md).
//
// The texts use a tiny markdown subset, with no inline markup (no bold, links or code):
//   line 1   `# <title>`
//   line 2   the "last updated" line
//   body     blocks separated by blank lines
// A block is one of:
//   heading    one line that starts with `<n>. ` (e.g. `12. Toepasselijk recht & Bevoegde rechtbank`)
//   bullets    consecutive lines that start with `- `
//   table      consecutive lines that start with `|` (header row, separator row, body rows)
//   paragraph  any other line. Each source line is its own paragraph, so adjacent lines
//              (an address, the `1.1 ...` clauses) are never merged.
// `tight` is true when no blank line separated a block from the one before it, so the
// round trip `serialize(parse(md))` returns the source exactly (apart from the final newline).

export type LegalBlock =
  | { type: 'heading'; text: string; tight?: boolean }
  | { type: 'paragraph'; text: string; tight?: boolean }
  | { type: 'bullets'; items: string[]; tight?: boolean }
  | { type: 'table'; header: string[]; rows: string[][]; tight?: boolean };

export interface LegalDocument {
  title: string;
  lastUpdated: string;
  blocks: LegalBlock[];
}

const HEADING_RE = /^\d+\. \S/;
const SEPARATOR_RE = /^\|(\s*:?-+:?\s*\|)+$/;

function splitRow(line: string): string[] {
  return line
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

export function parseLegalDocument(md: string): LegalDocument {
  const lines = md.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n');
  const first = lines[0] ?? '';
  if (!first.startsWith('# ')) {
    throw new Error('Legal document must start with "# <title>"');
  }
  const title = first.slice(2);
  const lastUpdated = lines[1] ?? '';
  const blocks: LegalBlock[] = [];

  let blankBefore = true;
  let i = 2;
  while (i < lines.length) {
    const line = lines[i];
    if (line === '') {
      blankBefore = true;
      i++;
      continue;
    }
    const tight = blankBefore ? undefined : true;
    const mark = tight ? { tight } : {};
    if (line.startsWith('- ')) {
      const items: string[] = [];
      while (i < lines.length && lines[i].startsWith('- ')) items.push(lines[i++].slice(2));
      blocks.push({ type: 'bullets', items, ...mark });
    } else if (line.startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith('|')) {
        if (!SEPARATOR_RE.test(lines[i])) rows.push(splitRow(lines[i]));
        i++;
      }
      const [header, ...body] = rows;
      blocks.push({ type: 'table', header, rows: body, ...mark });
    } else {
      const lonely =
        (i + 1 >= lines.length || lines[i + 1] === '') && (blankBefore || i === 2);
      blocks.push({
        type: lonely && HEADING_RE.test(line) ? 'heading' : 'paragraph',
        text: line,
        ...mark,
      });
      i++;
    }
    blankBefore = false;
  }
  return { title, lastUpdated, blocks };
}

export function serializeLegalDocument(doc: LegalDocument): string {
  let out = `# ${doc.title}\n${doc.lastUpdated}`;
  for (const block of doc.blocks) {
    out += block.tight ? '\n' : '\n\n';
    if (block.type === 'heading' || block.type === 'paragraph') {
      out += block.text;
    } else if (block.type === 'bullets') {
      out += block.items.map((item) => `- ${item}`).join('\n');
    } else {
      const row = (cells: string[]) => `| ${cells.join(' | ')} |`;
      out += [
        row(block.header),
        `|${block.header.map(() => '---').join('|')}|`,
        ...block.rows.map(row),
      ].join('\n');
    }
  }
  return out + '\n';
}
