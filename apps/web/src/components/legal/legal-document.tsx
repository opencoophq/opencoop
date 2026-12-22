import { parseLegalDocument, type LegalBlock } from '@opencoop/shared';
import { SiteShell } from '@/components/site/site-shell';

function Block({ block }: { block: LegalBlock }) {
  const spacing = block.tight ? 'mt-1' : 'mt-4';
  switch (block.type) {
    case 'heading':
      return <h2 className="mt-10 mb-2 text-xl font-semibold">{block.text}</h2>;
    case 'paragraph':
      return <p className={`${spacing} leading-relaxed`}>{block.text}</p>;
    case 'bullets':
      return (
        <ul className={`${spacing} list-disc space-y-1 pl-6 leading-relaxed`}>
          {block.items.map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ul>
      );
    case 'table':
      return (
        <div className={`${spacing} overflow-x-auto`}>
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                {block.header.map((cell, i) => (
                  <th key={i} className="border border-border bg-muted px-3 py-2 font-semibold">
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c} className="border border-border px-3 py-2 align-top">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

/** Renders a published legal text (markdown subset, see @opencoop/shared legal-document) in the site shell. */
export function LegalDocument({
  markdown,
  afterLastUpdated,
}: {
  markdown: string;
  afterLastUpdated?: React.ReactNode;
}) {
  const doc = parseLegalDocument(markdown);
  return (
    <SiteShell backdrop>
      <article className="oc-legal mx-auto max-w-3xl px-5 pb-20 pt-16 sm:px-6 md:pt-24">
        <h1 className="mb-2 text-[31px]/[1.15] font-bold md:text-[40px]/[1.12]">{doc.title}</h1>
        <p className="mb-8 text-muted-foreground">{doc.lastUpdated}</p>
        {afterLastUpdated}
        <div className="text-base">
          {doc.blocks.map((block, i) => (
            <Block key={i} block={block} />
          ))}
        </div>
      </article>
    </SiteShell>
  );
}
