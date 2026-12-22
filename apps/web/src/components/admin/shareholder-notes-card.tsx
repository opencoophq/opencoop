'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, Lock } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { useLocale } from '@/contexts/locale-context';
import { usePermissions } from '@/contexts/permissions-context';
import { api } from '@/lib/api';

export const NOTE_MAX_LENGTH = 4000;
const PAGE_SIZE = 50;

export interface ShareholderNote {
  id: string;
  shareholderId: string;
  body: string;
  authorLabel: string;
  isOwn: boolean;
  source: 'dashboard' | 'mcp';
  createdAt: string;
  updatedAt: string;
  edited: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

interface NotesPage {
  items: ShareholderNote[];
  nextCursor: string | null;
}

type LoadState = 'loading' | 'ready' | 'error' | 'hidden';
type ErrorKey = 'invalid' | 'forbidden' | 'notFound' | 'subscription' | 'generic';

/** Maps an `api()` failure to a message key: status first, then code (see docs/api/shareholder-notes.md). */
export function noteErrorKey(err: unknown): ErrorKey {
  const { status, code } = (err ?? {}) as { status?: number; code?: string };
  if (status === 400) return 'invalid';
  if (status === 403) return code === 'SUBSCRIPTION_REQUIRED' ? 'subscription' : 'forbidden';
  if (status === 404) return 'notFound';
  return 'generic';
}

function isSubmitShortcut(e: KeyboardEvent<HTMLTextAreaElement>): boolean {
  return e.key === 'Enter' && (e.ctrlKey || e.metaKey);
}

function Counter({ length }: { length: number }) {
  const t = useTranslations('shareholderNotes');
  const over = length > NOTE_MAX_LENGTH;
  return (
    <span
      aria-live="polite"
      className={`text-xs tabular-nums ${over ? 'font-semibold text-destructive' : 'text-muted-foreground'}`}
    >
      {t('counter', { count: length, max: NOTE_MAX_LENGTH })}
    </span>
  );
}

function ErrorLine({ id, message }: { id?: string; message: string }) {
  if (!message) return null;
  return (
    <p
      id={id}
      role="alert"
      className="rounded-md border border-destructive bg-destructive/10 px-3 py-2 text-sm"
    >
      {message}
    </p>
  );
}

interface NoteItemProps {
  note: ShareholderNote;
  basePath: string;
  onUpdated: (note: ShareholderNote) => void;
  onDeleted: (id: string) => void;
}

function NoteItem({ note, basePath, onUpdated, onDeleted }: NoteItemProps) {
  const t = useTranslations('shareholderNotes');
  const { locale } = useLocale();
  const [mode, setMode] = useState<'view' | 'edit' | 'confirmDelete'>('view');
  const [draft, setDraft] = useState(note.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const editRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (mode === 'edit') editRef.current?.focus();
  }, [mode]);

  const created = new Date(note.createdAt);
  const when = Number.isNaN(created.getTime())
    ? ''
    : created.toLocaleString(locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

  // The API trims before it checks the limit, so count the trimmed text.
  const length = draft.trim().length;
  const canSave = length > 0 && length <= NOTE_MAX_LENGTH && !busy;

  function startEdit() {
    setDraft(note.body);
    setError('');
    setMode('edit');
  }

  function cancel() {
    setError('');
    setMode('view');
  }

  async function save() {
    if (!canSave) return;
    setBusy(true);
    setError('');
    try {
      const updated = await api<ShareholderNote>(`${basePath}/${note.id}`, {
        method: 'PATCH',
        body: { body: draft },
      });
      onUpdated(updated);
      setMode('view');
    } catch (err) {
      setError(t(`errors.${noteErrorKey(err)}`));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError('');
    try {
      await api(`${basePath}/${note.id}`, { method: 'DELETE' });
      onDeleted(note.id);
    } catch (err) {
      setError(t(`errors.${noteErrorKey(err)}`));
      setBusy(false);
    }
  }

  return (
    <li className="relative border-b py-4 pl-8 before:absolute before:bottom-0 before:left-[11px] before:top-0 before:w-px before:bg-border last:border-b-0">
      <span
        aria-hidden="true"
        className="absolute left-[7px] top-6 h-[9px] w-[9px] rounded-full bg-primary ring-4 ring-card"
      />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <strong className="font-semibold">
          {note.authorLabel}
          {note.isOwn ? ` ${t('you')}` : ''}
        </strong>
        {when && (
          <time dateTime={note.createdAt} className="text-muted-foreground">
            {when}
          </time>
        )}
        {note.edited && (
          <span className="rounded-full border bg-muted px-2 text-xs text-muted-foreground">
            {t('edited')}
          </span>
        )}
        {note.source === 'mcp' && (
          <span className="rounded-full bg-primary/10 px-2 text-xs text-primary">
            {t('viaMcp')}
          </span>
        )}
      </div>

      {mode === 'edit' ? (
        <div className="mt-2 space-y-2">
          <Textarea
            ref={editRef}
            value={draft}
            aria-label={t('editLabel')}
            aria-invalid={length > NOTE_MAX_LENGTH}
            className="min-h-24"
            readOnly={busy}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (isSubmitShortcut(e)) {
                e.preventDefault();
                void save();
              }
            }}
          />
          <ErrorLine message={error} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Counter length={length} />
            <div className="flex gap-2">
              <Button variant="outline" className="min-h-10" onClick={cancel} disabled={busy}>
                {t('cancel')}
              </Button>
              <Button className="min-h-10" onClick={save} disabled={!canSave}>
                {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
                {t('save')}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <p className="mt-1.5 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{note.body}</p>
          {mode === 'confirmDelete' ? (
            <div
              role="alertdialog"
              aria-label={t('deleteConfirmTitle')}
              className="mt-3 space-y-3 rounded-md border border-destructive bg-destructive/10 p-3 text-sm"
            >
              <p>
                <strong className="font-semibold">{t('deleteConfirmTitle')}</strong>{' '}
                {t('deleteConfirmBody')}
              </p>
              <ErrorLine message={error} />
              <div className="flex flex-wrap gap-2">
                <Button variant="destructive" className="min-h-10" onClick={remove} disabled={busy}>
                  {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
                  {t('delete')}
                </Button>
                <Button variant="outline" className="min-h-10" onClick={cancel} disabled={busy}>
                  {t('cancel')}
                </Button>
              </div>
            </div>
          ) : (
            (note.canEdit || note.canDelete) && (
              <div className="mt-2 flex flex-wrap gap-1">
                {note.canEdit && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="min-h-10 text-muted-foreground"
                    onClick={startEdit}
                  >
                    {t('edit')}
                  </Button>
                )}
                {note.canDelete && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="min-h-10 text-muted-foreground hover:text-destructive"
                    onClick={() => {
                      setError('');
                      setMode('confirmDelete');
                    }}
                  >
                    {t('delete')}
                  </Button>
                )}
              </div>
            )
          )}
        </>
      )}
    </li>
  );
}

/**
 * Internal admin notes about one shareholder (docs/api/shareholder-notes.md). Only for admins
 * with canManageShareholders and canViewPII; hidden when the list answers 403.
 *
 * Usage: <ShareholderNotesCard key={shareholderId} coopId={coop.id} shareholderId={id} />
 */
export function ShareholderNotesCard({
  coopId,
  shareholderId,
}: {
  coopId: string;
  shareholderId: string;
}) {
  const t = useTranslations('shareholderNotes');
  const { permissions } = usePermissions();
  const allowed = !!permissions?.canManageShareholders && !!permissions?.canViewPII;
  const basePath = `/admin/coops/${coopId}/shareholders/${shareholderId}/notes`;

  const [state, setState] = useState<LoadState>('loading');
  const [items, setItems] = useState<ShareholderNote[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [addError, setAddError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    api<NotesPage>(`${basePath}?limit=${PAGE_SIZE}`)
      .then((page) => {
        if (cancelled) return;
        setItems(Array.isArray(page?.items) ? page.items : []);
        setNextCursor(page?.nextCursor ?? null);
        setState('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        setState((err as { status?: number })?.status === 403 ? 'hidden' : 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [allowed, basePath, attempt]);

  const loadMore = useCallback(async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    setMoreError(false);
    try {
      const page = await api<NotesPage>(
        `${basePath}?limit=${PAGE_SIZE}&cursor=${encodeURIComponent(nextCursor)}`,
      );
      const more = Array.isArray(page?.items) ? page.items : [];
      setItems((prev) => [...prev, ...more.filter((n) => !prev.some((p) => p.id === n.id))]);
      setNextCursor(page?.nextCursor ?? null);
    } catch {
      setMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }, [basePath, nextCursor]);

  function retry() {
    setState('loading');
    setAttempt((n) => n + 1);
  }

  // The API trims before it checks the limit, so count the trimmed text. Adding waits
  // for the first page: a late list response would otherwise replace the new note.
  const length = draft.trim().length;
  const canAdd = state === 'ready' && length > 0 && length <= NOTE_MAX_LENGTH && !saving;

  async function add() {
    if (!canAdd) return;
    setSaving(true);
    setAddError('');
    try {
      const created = await api<ShareholderNote>(basePath, {
        method: 'POST',
        body: { body: draft },
      });
      setItems((prev) => [created, ...prev]);
      setDraft('');
    } catch (err) {
      setAddError(t(`errors.${noteErrorKey(err)}`));
    } finally {
      setSaving(false);
    }
  }

  if (!allowed || state === 'hidden') return null;

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle>{t('title')}</CardTitle>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--oc-warning-border)] bg-[var(--oc-warning-bg)] px-2.5 py-0.5 text-xs font-medium text-[var(--oc-warning)]">
          <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
          {t('internalLabel')}
        </span>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="flex gap-2 text-sm text-muted-foreground">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('hint')}</span>
        </p>
        <div className="space-y-2">
          <ErrorLine message={addError} />
          <Textarea
            value={draft}
            aria-label={t('newNoteLabel')}
            aria-invalid={length > NOTE_MAX_LENGTH}
            placeholder={t('placeholder')}
            className="min-h-24"
            readOnly={saving}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (isSubmitShortcut(e)) {
                e.preventDefault();
                void add();
              }
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Counter length={length} />
            <Button className="min-h-10" onClick={add} disabled={!canAdd}>
              {saving && <Loader2 className="animate-spin" aria-hidden="true" />}
              {t('add')}
            </Button>
          </div>
        </div>

        {state === 'loading' && (
          <div className="space-y-3 border-t pt-4" aria-busy="true">
            <Skeleton className="h-3 w-2/5" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        )}

        {state === 'error' && (
          <div className="space-y-3 border-t pt-4 text-center">
            <ErrorLine message={t('loadError')} />
            <Button variant="outline" className="min-h-10" onClick={retry}>
              {t('retry')}
            </Button>
          </div>
        )}

        {state === 'ready' && items.length === 0 && !nextCursor && (
          <div className="border-t pt-6 text-center">
            <p className="font-medium">{t('emptyTitle')}</p>
            <p className="text-sm text-muted-foreground">{t('emptyBody')}</p>
          </div>
        )}

        {state === 'ready' && items.length > 0 && (
          <ol aria-label={t('title')} className="border-t">
            {items.map((note) => (
              <NoteItem
                key={note.id}
                note={note}
                basePath={basePath}
                onUpdated={(updated) =>
                  setItems((prev) => prev.map((n) => (n.id === updated.id ? updated : n)))
                }
                onDeleted={(id) => setItems((prev) => prev.filter((n) => n.id !== id))}
              />
            ))}
          </ol>
        )}
        {/* Shown even when every loaded note was deleted: older pages may still exist. */}
        {state === 'ready' && moreError && <ErrorLine message={t('loadError')} />}
        {state === 'ready' && nextCursor && (
          <div className="text-center">
            <Button
              variant="outline"
              className="min-h-10"
              onClick={loadMore}
              disabled={loadingMore}
            >
              {loadingMore && <Loader2 className="animate-spin" aria-hidden="true" />}
              {t('loadMore')}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
