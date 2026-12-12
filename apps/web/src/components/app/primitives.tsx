import type { ReactNode } from 'react';
import { Check } from 'lucide-react';

/**
 * Building blocks of the app redesign (DESIGN.md 4.3, 4.6, 4.11, 9). They only render
 * markup with oc-app.css classes; data, copy and actions stay with the page.
 */

export type PillTone = 'ok' | 'warn' | 'neutral' | 'danger';

/** Status pill. Map tone from the status enum (statusTone), never from the label text. */
export function StatusPill({
  tone,
  children,
  small = false,
}: {
  tone: PillTone;
  children: ReactNode;
  small?: boolean;
}) {
  return (
    <span className={`oc-pill ${tone}${small ? ' sm' : ''}`} data-tone={tone}>
      {children}
    </span>
  );
}

const TONES: Record<string, PillTone> = {
  // Shareholder
  ACTIVE: 'ok',
  PENDING: 'warn',
  INACTIVE: 'neutral',
  // Registrations, transactions, payments
  COMPLETED: 'ok',
  PAID: 'ok',
  APPROVED: 'ok',
  PENDING_PAYMENT: 'warn',
  AWAITING_PAYMENT: 'warn',
  PROCESSING: 'warn',
  PARTIALLY_PAID: 'warn',
  CANCELLED: 'neutral',
  REJECTED: 'danger',
  FAILED: 'danger',
  REFUNDED: 'neutral',
  // Dividend periods
  DRAFT: 'neutral',
  CALCULATED: 'warn',
  // Bank match status
  AUTO_MATCHED: 'ok',
  MANUAL_MATCHED: 'ok',
  MATCHED: 'ok',
  UNMATCHED: 'warn',
  IGNORED: 'neutral',
  // Meetings
  SCHEDULED: 'warn',
  CONVOKED: 'warn',
  HELD: 'ok',
  CLOSED: 'neutral',
};

export function statusTone(status: string | null | undefined): PillTone {
  return (status && TONES[status]) || 'neutral';
}

export function initials(name: string | null | undefined) {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0][0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : (parts[0][1] ?? '');
  return (first + last).toUpperCase();
}

/** First table cell: initials avatar, name and one muted sub line. */
export function Who({
  name,
  sub,
  mono = false,
}: {
  name: ReactNode;
  sub?: ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="oc-who">
      <span className="oc-av" aria-hidden>
        {typeof name === 'string' ? initials(name) : '?'}
      </span>
      <div className="min-w-0">
        <b>{name}</b>
        {sub && <small className={mono ? 'oc-mono' : undefined}>{sub}</small>}
      </div>
    </div>
  );
}

export interface Kpi {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
}

/** KPI strip: one row between hairlines, not cards. `loading` shows 60% skeleton bars. */
export function KpiStrip({ items, loading = false }: { items: Kpi[]; loading?: boolean }) {
  return (
    <dl className="oc-kpis" data-count={items.length}>
      {items.map((k, i) => (
        <div key={i}>
          <dt>{k.label}</dt>
          <dd>{loading ? <span className="oc-skel" aria-hidden /> : k.value}</dd>
          {k.sub && !loading && <small>{k.sub}</small>}
        </div>
      ))}
    </dl>
  );
}

/** Page title row: H1 (20px, 24px on phones) with optional description and actions. */
export function PageHead({
  title,
  description,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="oc-page-head">
      <div className="min-w-0">
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {children && <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export interface Step {
  label: ReactNode;
  state: 'done' | 'now' | 'todo';
}

/** Dividend stepper: Concept, Berekend, Uitbetaald, with key dates on the right. */
export function Stepper({ steps, meta }: { steps: Step[]; meta?: ReactNode }) {
  return (
    <div className="oc-steps">
      <ol className="contents">
        {steps.map((s, i) => (
          <li key={i} className="contents">
            {i > 0 && <span className="sep" aria-hidden />}
            <span
              className={`oc-step ${s.state === 'todo' ? '' : s.state}`}
              aria-current={s.state === 'now' ? 'step' : undefined}
            >
              {s.state === 'done' && <Check className="h-4 w-4" aria-hidden />}
              {s.label}
            </span>
          </li>
        ))}
      </ol>
      {meta && <span className="oc-steps-meta">{meta}</span>}
    </div>
  );
}

/** Empty state: outlined icon tile, title, one sentence, one next action. Left aligned. */
export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="oc-empty">
      <div className="oc-empty-mark" aria-hidden>
        {icon}
      </div>
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

/** Skeleton rows for a loading table (8 by default). Never a bare spinner. */
export function SkeletonRows({ rows = 8, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <div className="grid gap-0" aria-busy="true">
      {Array.from({ length: rows }, (_, r) => (
        <div
          key={r}
          className="flex items-center gap-4 border-b border-[var(--oc-border-subtle)] py-3"
        >
          <span className="oc-skel h-[30px] w-[30px] rounded-full" />
          {Array.from({ length: cols }, (_, c) => (
            <span key={c} className="oc-skel h-3" style={{ width: c === 0 ? '28%' : '12%' }} />
          ))}
        </div>
      ))}
    </div>
  );
}
