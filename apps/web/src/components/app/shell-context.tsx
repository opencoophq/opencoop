'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { CheckCircle2, AlertCircle, X } from 'lucide-react';

/**
 * Slots a dashboard page fills inside the app shell (DESIGN.md 4.4, 4.9, 4.10): top bar
 * actions, extra sidebar content and the right inspector. Pages render <PageActions>,
 * <SidebarSlot> or <Inspector>; the shell decides where they go per breakpoint (column,
 * slide-over or bottom sheet). Outside the shell (tests, other layouts) they render nothing.
 */

interface Toast {
  id: number;
  message: string;
  tone: 'ok' | 'error';
  action?: { label: string; onClick: () => void };
}

interface ShellState {
  actionsEl: HTMLElement | null;
  sidebarEl: HTMLElement | null;
  inspectorEl: HTMLElement | null;
  setInspector: (mounted: boolean, open: boolean) => void;
  showToast: (toast: Omit<Toast, 'id'>, ms?: number) => void;
}

const ShellContext = createContext<ShellState | null>(null);

export function useShellSlots() {
  return useContext(ShellContext);
}

export function ShellProvider({
  actionsEl,
  sidebarEl,
  inspectorEl,
  onInspectorChange,
  children,
}: {
  actionsEl: HTMLElement | null;
  sidebarEl: HTMLElement | null;
  inspectorEl: HTMLElement | null;
  onInspectorChange: (mounted: boolean, open: boolean) => void;
  children: ReactNode;
}) {
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const showToast = useCallback((next: Omit<Toast, 'id'>, ms = 6000) => {
    clearTimeout(timer.current);
    setToast({ ...next, id: Date.now() });
    timer.current = window.setTimeout(() => setToast(null), ms);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  const value = useMemo(
    () => ({ actionsEl, sidebarEl, inspectorEl, setInspector: onInspectorChange, showToast }),
    [actionsEl, sidebarEl, inspectorEl, onInspectorChange, showToast],
  );
  return (
    <ShellContext.Provider value={value}>
      {children}
      {toast && <ToastView toast={toast} onClose={() => setToast(null)} />}
    </ShellContext.Provider>
  );
}

function ToastView({ toast, onClose }: { toast: Toast; onClose: () => void }) {
  const t = useTranslations('appShell');
  const Icon = toast.tone === 'error' ? AlertCircle : CheckCircle2;
  return (
    <output className={'oc-toast' + (toast.tone === 'error' ? ' error' : '')} aria-live="polite">
      <Icon className="h-[18px] w-[18px]" aria-hidden />
      <span>{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          className="oc-icon-btn !w-auto px-3 font-semibold text-[var(--oc-accent)]"
          onClick={() => {
            toast.action?.onClick();
            onClose();
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button type="button" className="oc-icon-btn" onClick={onClose} aria-label={t('close')}>
        <X className="h-4 w-4" aria-hidden />
      </button>
    </output>
  );
}

/** Toast with an optional action (Ongedaan maken). A no-op outside the shell. */
export function useToast() {
  const ctx = useContext(ShellContext);
  return ctx?.showToast ?? (() => {});
}

/**
 * Top bar actions for this page: secondary buttons, then exactly one primary at the far
 * right. On phones the top bar has no room, so the page keeps showing `mobile` (usually the
 * primary next to the title) in its own flow.
 */
export function PageActions({ children }: { children: ReactNode }) {
  const ctx = useContext(ShellContext);
  if (!ctx?.actionsEl) return null;
  return createPortal(children, ctx.actionsEl);
}

/** Extra sidebar content (period list, saved filters) under the section's pages. */
export function SidebarSlot({ children }: { children: ReactNode }) {
  const ctx = useContext(ShellContext);
  if (!ctx?.sidebarEl) return null;
  return createPortal(children, ctx.sidebarEl);
}

/**
 * The right detail inspector. 320px column from 1280px, a slide-over below that and a bottom
 * sheet on phones; `open` is whether a row is selected. With nothing selected the desktop
 * column shows `placeholder`.
 */
export function Inspector({
  open,
  onClose,
  placeholder,
  children,
}: {
  open: boolean;
  onClose: () => void;
  placeholder?: ReactNode;
  children: ReactNode;
}) {
  const ctx = useContext(ShellContext);
  const setInspector = ctx?.setInspector;
  useEffect(() => {
    setInspector?.(true, open);
  }, [setInspector, open]);
  useEffect(() => () => setInspector?.(false, false), [setInspector]);

  // Esc closes the slide-over or sheet.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role="dialog"]')) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!ctx?.inspectorEl) return null;
  return createPortal(
    open ? (
      <div className="oc-insp-body">{children}</div>
    ) : (
      <div className="oc-ins-empty">{placeholder}</div>
    ),
    ctx.inspectorEl,
  );
}

/** Inspector header: avatar, title, sub line, close button (slide-over and sheet only). */
export function InspectorHead({
  initials,
  title,
  sub,
  onClose,
}: {
  initials?: string;
  title: ReactNode;
  sub?: ReactNode;
  onClose: () => void;
}) {
  const t = useTranslations('appShell');
  return (
    <div className="oc-ins-head">
      {initials && (
        <span className="oc-av lg" aria-hidden>
          {initials}
        </span>
      )}
      <div className="oc-ins-title">
        <h3>{title}</h3>
        {sub && <small>{sub}</small>}
      </div>
      <button
        type="button"
        className="oc-icon-btn oc-ins-close"
        onClick={onClose}
        aria-label={t('closeDetails')}
      >
        <X className="h-[18px] w-[18px]" aria-hidden />
      </button>
    </div>
  );
}

export function InspectorSection({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="oc-ins-sect">
      <h4>{title}</h4>
      {children}
    </section>
  );
}
