import { parseGuideMarkdown, parseInline } from './guide-markdown';
import { GUIDES, findGuide, publishedGuides } from '../content/guides';

describe('parseGuideMarkdown', () => {
  it('parses headings, paragraphs and lists', () => {
    const blocks = parseGuideMarkdown(
      'Intro line\ncontinues.\n\n## Steps\n\n- One\n- Two\n\n### Detail',
    );
    expect(blocks).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'Intro line continues.' }] },
      { type: 'h2', text: 'Steps' },
      {
        type: 'list',
        items: [[{ type: 'text', text: 'One' }], [{ type: 'text', text: 'Two' }]],
      },
      { type: 'h3', text: 'Detail' },
    ]);
  });

  it('keeps safe links and bold text', () => {
    expect(parseInline('See the [demo](/nl/demo) and **this**.')).toEqual([
      { type: 'text', text: 'See the ' },
      { type: 'link', text: 'demo', href: '/nl/demo' },
      { type: 'text', text: ' and ' },
      { type: 'strong', text: 'this' },
      { type: 'text', text: '.' },
    ]);
  });

  it('drops unsafe link targets to plain text', () => {
    expect(parseInline('[x](javascript:alert(1))')[0]).toEqual({ type: 'text', text: 'x' });
    expect(parseInline('[x](//evil.example)')[0]).toEqual({ type: 'text', text: 'x' });
  });
});

describe('guides registry', () => {
  it('has unique slugs per locale', () => {
    const keys = GUIDES.flatMap((g) => g.variants.map((v) => `${v.locale}/${v.slug}`));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('keeps the test guide unpublished and out of the hub', () => {
    expect(findGuide('nl', 'testgids')?.guide.published).toBe(false);
    expect(publishedGuides('nl').map((g) => g.variant.slug)).not.toContain('testgids');
  });

  it('uses no em or en dashes in guide titles and descriptions', () => {
    for (const v of GUIDES.flatMap((g) => g.variants)) {
      expect(`${v.title} ${v.description}`).not.toMatch(/[–—]/);
    }
  });
});
