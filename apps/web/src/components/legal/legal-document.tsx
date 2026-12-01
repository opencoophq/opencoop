import { parseLegalDocument, type LegalBlock } from '@opencoop/shared';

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

/** Renders a published legal text (markdown subset, see @opencoop/shared legal-document). */
export function LegalDocument({
  markdown,
  afterLastUpdated,
}: {
  markdown: string;
  afterLastUpdated?: React.ReactNode;
}) {
  const doc = parseLegalDocument(markdown);
  return (
    <div className="container mx-auto max-w-3xl px-4 py-16">
      <h1 className="text-3xl font-bold mb-2">{doc.title}</h1>
      <p className="text-muted-foreground mb-8">{doc.lastUpdated}</p>
      {afterLastUpdated}
      <div className="text-base">
        {doc.blocks.map((block, i) => (
          <Block key={i} block={block} />
        ))}
      </div>
    </div>
  );
}
