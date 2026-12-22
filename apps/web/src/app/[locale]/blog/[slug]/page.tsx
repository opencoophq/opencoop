import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Link, routing } from '@/i18n/routing';
import { SiteShell } from '@/components/site/site-shell';
import { NewsletterSignup } from '@/components/marketing/newsletter-signup';
import { GUIDES, findGuide, type Guide } from '@/content/guides';
import { parseGuideMarkdown, type Inline } from '@/lib/guide-markdown';
import { DEFAULT_LOCALE, NOINDEX, OG_IMAGE, SITE_NAME, SITE_URL, localeUrl } from '@/lib/seo';

/** Unknown slugs are a 404; there is no on-demand rendering of guides. */
export const dynamicParams = false;

export function generateStaticParams() {
  return GUIDES.flatMap((guide) =>
    guide.variants.map((variant) => ({ locale: variant.locale, slug: variant.slug })),
  );
}

type Params = Promise<{ locale: string; slug: string }>;

/** hreflang only for the languages this guide exists in (slugs may differ per language). */
function guideAlternates(guide: Guide, locale: string, slug: string): Metadata['alternates'] {
  const languages: Record<string, string> = {};
  for (const v of guide.variants) languages[v.locale] = localeUrl(v.locale, `/blog/${v.slug}`);
  const xDefault = guide.variants.find((v) => v.locale === DEFAULT_LOCALE) ?? guide.variants[0];
  languages['x-default'] = localeUrl(xDefault.locale, `/blog/${xDefault.slug}`);
  return { canonical: localeUrl(locale, `/blog/${slug}`), languages };
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { locale, slug } = await params;
  const found = findGuide(locale, slug);
  if (!found) return {};
  const { guide, variant } = found;
  const url = localeUrl(locale, `/blog/${slug}`);
  return {
    title: variant.title,
    description: variant.description,
    alternates: guideAlternates(guide, locale, slug),
    robots: guide.published ? { index: true, follow: true } : NOINDEX,
    openGraph: {
      type: 'article',
      title: `${variant.title} | ${SITE_NAME}`,
      description: variant.description,
      url,
      publishedTime: guide.publishedAt,
      modifiedTime: guide.updatedAt,
      images: [OG_IMAGE],
    },
  };
}

function InlineText({ content }: { content: Inline[] }) {
  return (
    <>
      {content.map((part, i) => {
        if (part.type === 'strong') return <strong key={i}>{part.text}</strong>;
        if (part.type === 'link') {
          return (
            <a key={i} href={part.href} className="underline underline-offset-4">
              {part.text}
            </a>
          );
        }
        return <span key={i}>{part.text}</span>;
      })}
    </>
  );
}

export default async function GuidePage({ params }: { params: Params }) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const found = findGuide(locale, slug);
  if (!found) notFound();
  const { guide, variant } = found;
  const t = await getTranslations({ locale, namespace: 'guides' });
  const url = localeUrl(locale, `/blog/${slug}`);

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: variant.title,
      description: variant.description,
      inLanguage: locale,
      datePublished: guide.publishedAt,
      dateModified: guide.updatedAt,
      mainEntityOfPage: url,
      url,
      author: { '@type': 'Organization', name: SITE_NAME, url: SITE_URL },
      publisher: { '@type': 'Organization', name: SITE_NAME, url: SITE_URL },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: t('home'), item: localeUrl(locale, '') },
        { '@type': 'ListItem', position: 2, name: t('title'), item: localeUrl(locale, '/blog') },
        { '@type': 'ListItem', position: 3, name: variant.title, item: url },
      ],
    },
  ];

  const updated = new Date(`${guide.updatedAt}T12:00:00Z`).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  // Each language links to its own slug of this guide, or to the guide list when the guide
  // does not exist in that language.
  const localePaths = Object.fromEntries(
    routing.locales.map((loc) => {
      const v = guide.variants.find((variant) => variant.locale === loc);
      return [loc, v ? `/blog/${v.slug}` : '/blog'];
    }),
  );

  return (
    <SiteShell showNewsletter={false} localePaths={localePaths}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />
      <div className="pt-16 pb-20 md:pt-24">
        <article className="max-w-[65ch] mx-auto px-4 sm:px-6">
          <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
            <Link
              href="/blog"
              className="inline-flex min-h-11 items-center underline underline-offset-4"
            >
              {t('back')}
            </Link>
          </nav>
          <h1 className="mt-4 text-3xl md:text-4xl font-bold tracking-tight leading-tight text-balance hyphens-auto">
            {variant.title}
          </h1>
          <p className="mt-3 text-sm text-muted-foreground">{t('updated', { date: updated })}</p>

          <div className="mt-8 text-lg leading-normal space-y-5">
            {parseGuideMarkdown(variant.body).map((block, i) => {
              switch (block.type) {
                case 'h2':
                  return (
                    <h2 key={i} className="pt-6 text-2xl font-semibold leading-tight">
                      {block.text}
                    </h2>
                  );
                case 'h3':
                  return (
                    <h3 key={i} className="pt-4 text-xl font-semibold leading-snug">
                      {block.text}
                    </h3>
                  );
                case 'list':
                  return (
                    <ul key={i} className="list-disc pl-6 space-y-2">
                      {block.items.map((item, j) => (
                        <li key={j}>
                          <InlineText content={item} />
                        </li>
                      ))}
                    </ul>
                  );
                default:
                  return (
                    <p key={i}>
                      <InlineText content={block.content} />
                    </p>
                  );
              }
            })}
          </div>
          <NewsletterSignup source="website-gids" className="mt-16 border-t pt-10" />
        </article>
      </div>
    </SiteShell>
  );
}
