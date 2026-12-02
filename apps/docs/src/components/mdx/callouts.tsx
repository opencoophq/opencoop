import { Callout } from 'fumadocs-ui/components/callout';
import { AlertOctagon, AlertTriangle, Info, Lightbulb } from 'lucide-react';
import type { ReactNode } from 'react';

export type CalloutKind = 'note' | 'tip' | 'important' | 'warning';

const TITLES: Record<string, Record<CalloutKind, string>> = {
  en: { note: 'Note', tip: 'Tip', important: 'Important', warning: 'Warning' },
  nl: { note: 'Opmerking', tip: 'Tip', important: 'Belangrijk', warning: 'Waarschuwing' },
  fr: { note: 'Remarque', tip: 'Conseil', important: 'Important', warning: 'Avertissement' },
  de: { note: 'Hinweis', tip: 'Tipp', important: 'Wichtig', warning: 'Warnung' },
};

const TYPES: Record<CalloutKind, 'info' | 'warn' | 'error'> = {
  note: 'info',
  tip: 'info',
  important: 'warn',
  warning: 'error',
};

const ICONS: Record<CalloutKind, ReactNode> = {
  note: <Info aria-hidden className="oc-callout-icon" />,
  tip: <Lightbulb aria-hidden className="oc-callout-icon" />,
  important: <AlertTriangle aria-hidden className="oc-callout-icon" />,
  warning: <AlertOctagon aria-hidden className="oc-callout-icon" />,
};

interface CalloutProps {
  title?: ReactNode;
  children: ReactNode;
}

/**
 * Note, Tip, Important and Warning for MDX pages. The default title follows
 * the page language, so the MDX source only carries the body text.
 */
export function createCallouts(lang: string) {
  const titles = TITLES[lang] ?? TITLES.en;

  const make = (kind: CalloutKind) => {
    function KindCallout({ title, children }: CalloutProps) {
      return (
        <Callout
          type={TYPES[kind]}
          icon={ICONS[kind]}
          title={title ?? titles[kind]}
          className={`oc-callout oc-callout-${kind}`}
          role="note"
        >
          {children}
        </Callout>
      );
    }
    KindCallout.displayName = `Callout(${kind})`;
    return KindCallout;
  };

  return {
    Note: make('note'),
    Tip: make('tip'),
    Important: make('important'),
    Warning: make('warning'),
  };
}
