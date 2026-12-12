import Link from 'next/link';
import { Logo } from '@/components/site/brand';
import { THEME_INIT_SCRIPT } from '@/lib/theme';
import '@/styles/oc-tokens.css';
import '@/styles/oc-site.css';

/**
 * Error page for requests outside the locale layout (root 404, global error boundary):
 * its own <html>, the saved or OS appearance before first paint, the approved logo.
 * No translations exist here, so the text is Dutch with English below it.
 */
export function StandaloneError({
  code,
  title,
  subtitle,
}: {
  code: string;
  title: string;
  subtitle: string;
}) {
  return (
    <html lang="nl" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body style={{ margin: 0 }}>
        <div className="oc-site oc-focus">
          <div className="oc-backdrop" aria-hidden />
          <header className="frame focus-bar">
            <Link className="brand" href="/" aria-label="OpenCoop">
              <Logo height={28} decorative />
            </Link>
          </header>
          <main id="main" className="focus-main" style={{ textAlign: 'center' }}>
            <p className="oc-eyebrow num">{code}</p>
            <h1 style={{ margin: '12px 0 0', fontSize: 31, lineHeight: 1.15, fontWeight: 700 }}>
              {title}
            </h1>
            <p style={{ margin: '12px 0 0', color: 'var(--oc-text-2)' }}>{subtitle}</p>
            <p style={{ margin: '32px 0 0' }}>
              <Link className="btn btn-primary" href="/">
                Naar de startpagina
              </Link>
            </p>
          </main>
        </div>
      </body>
    </html>
  );
}
