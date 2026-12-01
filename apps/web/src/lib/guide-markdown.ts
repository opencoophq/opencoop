/**
 * Markdown subset for guides: "## " and "### " headings, "- " bullet lists,
 * paragraphs separated by a blank line, and inline [text](href) and **bold**.
 * Parsed to plain data so the page renders React elements, never raw HTML.
 */
export type Inline =
  | { type: 'text'; text: string }
  | { type: 'strong'; text: string }
  | { type: 'link'; text: string; href: string };

export type GuideBlock =
  | { type: 'h2' | 'h3'; text: string }
  | { type: 'paragraph'; content: Inline[] }
  | { type: 'list'; items: Inline[][] };

const INLINE = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g;

/** Only site-relative paths, https links and mailto: are kept as links. */
function safeHref(href: string): string | null {
  return /^(\/(?!\/)|https:\/\/|mailto:)/.test(href) ? href : null;
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0;
    if (index > last) out.push({ type: 'text', text: text.slice(last, index) });
    if (match[3] !== undefined) {
      out.push({ type: 'strong', text: match[3] });
    } else {
      const href = safeHref(match[2]);
      out.push(href ? { type: 'link', text: match[1], href } : { type: 'text', text: match[1] });
    }
    last = index + match[0].length;
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) });
  return out;
}

export function parseGuideMarkdown(markdown: string): GuideBlock[] {
  const blocks: GuideBlock[] = [];
  for (const chunk of markdown.replace(/\r\n/g, '\n').split(/\n{2,}/)) {
    const lines = chunk
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;
    const first = lines[0];
    if (first.startsWith('### ')) blocks.push({ type: 'h3', text: first.slice(4) });
    else if (first.startsWith('## ')) blocks.push({ type: 'h2', text: first.slice(3) });
    else if (lines.every((line) => line.startsWith('- '))) {
      blocks.push({ type: 'list', items: lines.map((line) => parseInline(line.slice(2))) });
    } else {
      blocks.push({ type: 'paragraph', content: parseInline(lines.join(' ')) });
    }
  }
  return blocks;
}
