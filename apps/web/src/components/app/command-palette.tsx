'use client';

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Search, CornerDownLeft } from 'lucide-react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { api } from '@/lib/api';
import type { NavSection } from './nav-model';

export interface PaletteCommand {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

interface Entry {
  key: string;
  group: string;
  label: string;
  hint?: ReactNode;
  run: () => void;
}

interface ShareholderHit {
  id: string;
  type: string;
  firstName?: string | null;
  lastName?: string | null;
  companyName?: string | null;
  memberNumber?: number | null;
  email?: string | null;
}

function shareholderName(s: ShareholderHit) {
  return s.type === 'COMPANY'
    ? s.companyName || ''
    : [s.firstName, s.lastName].filter(Boolean).join(' ');
}

/**
 * Cmd+K palette (DESIGN.md 4.12): Ga naar (every page the user may open), Aandeelhouder
 * (name search through the existing shareholder list API, only with that permission) and
 * Opdracht (theme, shortcuts, log out). Arrows, Enter, Esc.
 */
export function CommandPalette({
  open,
  onClose,
  sections,
  onNavigate,
  commands,
  shareholderSearchCoopId,
}: {
  open: boolean;
  onClose: () => void;
  sections: NavSection[];
  onNavigate: (href: string) => void;
  commands: PaletteCommand[];
  shareholderSearchCoopId?: string | null;
}) {
  const t = useTranslations();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [hits, setHits] = useState<ShareholderHit[]>([]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    setHits([]);
  }, [open]);

  // Shareholder search, debounced; a failure only hides the group.
  useEffect(() => {
    if (!open || !shareholderSearchCoopId || query.trim().length < 2) {
      setHits([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ page: '1', pageSize: '6', search: query.trim() });
      api<{ items: ShareholderHit[] }>(
        `/admin/coops/${shareholderSearchCoopId}/shareholders?${params}`,
      )
        .then((r) => !cancelled && setHits(r.items ?? []))
        .catch(() => !cancelled && setHits([]));
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, shareholderSearchCoopId]);

  const entries = useMemo<Entry[]>(() => {
    const q = query.trim().toLowerCase();
    const match = (s: string) => !q || s.toLowerCase().includes(q);
    const goTo: Entry[] = [];
    const seen = new Set<string>();
    for (const s of sections) {
      for (const item of s.items) {
        if (seen.has(item.href)) continue;
        seen.add(item.href);
        const label = t(item.labelKey);
        const section = t(s.labelKey);
        if (match(label) || match(section)) {
          goTo.push({
            key: 'nav:' + item.href,
            group: t('appShell.palette.goTo'),
            label,
            hint: section !== label ? section : undefined,
            run: () => onNavigate(item.href),
          });
        }
      }
    }
    const people: Entry[] = hits.map((h) => ({
      key: 'sh:' + h.id,
      group: t('appShell.palette.shareholders'),
      label: shareholderName(h) || h.email || '',
      hint: h.memberNumber ? '#' + h.memberNumber : undefined,
      run: () => onNavigate(`/dashboard/admin/shareholders/${h.id}`),
    }));
    const cmds: Entry[] = commands
      .filter((c) => match(c.label))
      .map((c) => ({
        key: 'cmd:' + c.id,
        group: t('appShell.palette.commands'),
        label: c.label,
        hint: c.hint,
        run: c.run,
      }));
    return [...goTo, ...people, ...cmds];
  }, [query, sections, hits, commands, t, onNavigate]);

  useEffect(() => {
    if (active >= entries.length) setActive(Math.max(0, entries.length - 1));
  }, [entries.length, active]);

  // Arrow keys can move the active option out of the scrolled list: bring it back into view.
  useEffect(() => {
    if (!open) return;
    document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active, listId]);

  const choose = (e: Entry | undefined) => {
    if (!e) return;
    onClose();
    e.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (entries.length ? (i + 1) % entries.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (entries.length ? (i - 1 + entries.length) % entries.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(entries[active]);
    }
  };

  let lastGroup = '';
  // Radix Dialog gives the focus trap, Esc, outside click and focus return.
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="oc-palette-wrap">
          <DialogPrimitive.Content
            className="oc-palette"
            aria-describedby={undefined}
            data-testid="command-palette"
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              inputRef.current?.focus();
            }}
          >
            <DialogPrimitive.Title className="sr-only">
              {t('appShell.palette.label')}
            </DialogPrimitive.Title>
            <div className="oc-pal-input">
              <Search className="h-[18px] w-[18px]" aria-hidden />
              <input
                ref={inputRef}
                type="text"
                role="combobox"
                aria-expanded="true"
                aria-controls={listId}
                aria-activedescendant={entries[active] ? `${listId}-${active}` : undefined}
                aria-label={t('appShell.palette.label')}
                autoComplete="off"
                spellCheck={false}
                placeholder={t('appShell.palette.placeholder')}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                onKeyDown={onKeyDown}
              />
              <kbd className="oc-kbd">Esc</kbd>
            </div>
            {/* ARIA combobox pattern: a native <select> cannot hold grouped rich rows. */}
            {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
            <div className="oc-pal-list" id={listId} role="listbox">
              {entries.length === 0 && (
                <p className="oc-pal-empty">
                  {t('appShell.palette.empty', { query: query.trim() })}
                </p>
              )}
              {entries.map((e, i) => {
                const head = e.group !== lastGroup ? e.group : null;
                lastGroup = e.group;
                return (
                  <div key={e.key} role="presentation">
                    {head && (
                      <div className="oc-pal-group" role="presentation">
                        {head}
                      </div>
                    )}
                    <button
                      type="button"
                      id={`${listId}-${i}`}
                      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                      role="option"
                      tabIndex={-1}
                      aria-selected={i === active}
                      className="oc-pal-item"
                      onMouseMove={() => setActive(i)}
                      onClick={() => choose(e)}
                    >
                      <span>{e.label}</span>
                      {e.hint && <small>{e.hint}</small>}
                      {i === active && (
                        <CornerDownLeft className="h-4 w-4 opacity-70" aria-hidden />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="oc-pal-foot" aria-hidden>
              <span>
                <kbd className="oc-kbd">↑</kbd>
                <kbd className="oc-kbd">↓</kbd> {t('appShell.palette.choose')}
              </span>
              <span>
                <kbd className="oc-kbd">↵</kbd> {t('appShell.palette.open')}
              </span>
              <span>
                <kbd className="oc-kbd">Esc</kbd> {t('appShell.palette.close')}
              </span>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
