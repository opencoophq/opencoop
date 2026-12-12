'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { api, apiFetch } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAdmin } from '@/contexts/admin-context';
import { useLocale } from '@/contexts/locale-context';
import { formatCurrency, formatDate } from '@opencoop/shared';
import { Calculator, Check, Download } from 'lucide-react';
import {
  Inspector,
  InspectorHead,
  InspectorSection,
  PageActions,
  useToast,
} from '@/components/app/shell-context';
import {
  KpiStrip,
  PageHead,
  SkeletonRows,
  StatusPill,
  Stepper,
  Who,
  initials,
  type Step,
} from '@/components/app/primitives';
import { rowProps, useRowKeys } from '@/components/app/use-row-keys';
import { PeriodSidebar, type SidebarPeriod } from '../_components/period-sidebar';

interface DividendPayout {
  id: string;
  shareholder: {
    id: string;
    firstName?: string;
    lastName?: string;
    companyName?: string;
    type: string;
  };
  shares: number;
  grossAmount: number;
  taxAmount: number;
  netAmount: number;
}

interface DividendPeriod {
  id: string;
  name: string;
  year: number;
  exDividendDate: string;
  paymentDate?: string;
  dividendRate: number;
  totalGross: number;
  totalTax: number;
  totalNet: number;
  status: 'DRAFT' | 'CALCULATED' | 'PAID';
  payouts: DividendPayout[];
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export default function DividendDetailPage() {
  const t = useTranslations();
  const params = useParams();
  const dividendId = params.id as string;
  const { selectedCoop } = useAdmin();
  const { locale } = useLocale();
  const toast = useToast();
  const [period, setPeriod] = useState<DividendPeriod | null>(null);
  const [periods, setPeriods] = useState<SidebarPeriod[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(-1);

  useEffect(() => {
    if (!selectedCoop || !dividendId) {
      setLoading(false);
      return;
    }

    const fetchPeriod = async () => {
      setLoading(true);
      try {
        const data = await api<DividendPeriod>(
          `/admin/coops/${selectedCoop.id}/dividends/${dividendId}`,
        );
        setPeriod(data);
      } catch {
        setError(t('common.error'));
      } finally {
        setLoading(false);
      }
    };

    fetchPeriod();
  }, [selectedCoop, dividendId, t]);

  // Period list for the sidebar. A failure only hides the list; the page keeps working.
  useEffect(() => {
    if (!selectedCoop) return;
    api<SidebarPeriod[] | { data: SidebarPeriod[] }>(`/admin/coops/${selectedCoop.id}/dividends`)
      .then((data) => setPeriods(Array.isArray(data) ? data : data.data || []))
      .catch(() => setPeriods([]));
  }, [selectedCoop, period?.status]);

  const handleCalculate = async () => {
    if (!selectedCoop || !period) return;

    try {
      const data = await api<DividendPeriod>(
        `/admin/coops/${selectedCoop.id}/dividends/${period.id}/calculate`,
        { method: 'POST' },
      );
      setPeriod(data);
      setSelected(-1);
      toast({ message: t('common.success'), tone: 'ok' });
    } catch {
      setError(t('common.error'));
    }
  };

  const handleMarkPaid = async () => {
    if (!selectedCoop || !period || !confirm(t('admin.dividendDetail.confirmMarkPaid'))) return;

    try {
      const data = await api<DividendPeriod>(
        `/admin/coops/${selectedCoop.id}/dividends/${period.id}/mark-paid`,
        { method: 'POST' },
      );
      setPeriod(data);
      toast({ message: t('common.success'), tone: 'ok' });
    } catch {
      setError(t('common.error'));
    }
  };

  const handleExport = async () => {
    if (!selectedCoop || !period) return;

    try {
      const response = await apiFetch(
        `/admin/coops/${selectedCoop.id}/dividends/${period.id}/export`,
      );
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dividends-${period.name}.csv`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch {
      setError(t('common.error'));
    }
  };

  const fmtCurrency = (amount: number) => formatCurrency(num(amount), locale);
  const fmtDate = (d?: string | null) => (d ? formatDate(d, locale) : '-');
  const pct = (rate: number, digits = 2) => `${(num(rate) * 100).toFixed(digits)}%`;

  const getShareholderName = (shareholder: DividendPayout['shareholder']) => {
    if (shareholder.type === 'COMPANY') {
      return shareholder.companyName || '-';
    }
    return `${shareholder.firstName || ''} ${shareholder.lastName || ''}`.trim() || '-';
  };

  const typeLabel = (type: string) => {
    try {
      return t(`shareholder.types.${type}`);
    } catch {
      return type;
    }
  };

  const payouts = useMemo(() => period?.payouts ?? [], [period]);
  const select = useCallback((i: number) => setSelected(i), []);
  useRowKeys(payouts, selected, select, !!period);
  const current = selected >= 0 ? payouts[selected] : undefined;

  if (loading) {
    return (
      <div>
        <PageHead title={t('admin.dividendDetail.title')} />
        <SkeletonRows rows={8} cols={5} />
      </div>
    );
  }

  if (!selectedCoop) {
    return (
      <div className="p-6">
        <p className="text-muted-foreground">{t('admin.selectCoop')}</p>
      </div>
    );
  }

  if (!period) {
    return (
      <div className="p-6">
        <Alert variant="destructive">
          <AlertDescription>{t('errors.notFound')}</AlertDescription>
        </Alert>
      </div>
    );
  }

  const status = period.status;
  const label = (s: DividendPeriod['status']) => t(`admin.dividends.${s.toLowerCase()}`);
  const steps: Step[] = [
    { label: label('DRAFT'), state: status === 'DRAFT' ? 'now' : 'done' },
    {
      label: label('CALCULATED'),
      state: status === 'DRAFT' ? 'todo' : status === 'CALCULATED' ? 'now' : 'done',
    },
    { label: label('PAID'), state: status === 'PAID' ? 'done' : 'todo' },
  ];

  const hasPayouts = payouts.length > 0;
  const taxPct = num(period.totalGross) > 0 ? num(period.totalTax) / num(period.totalGross) : 0;
  const rowTaxPct = (p: DividendPayout) =>
    num(p.grossAmount) > 0 ? `${Math.round((num(p.taxAmount) / num(p.grossAmount)) * 100)}%` : '-';
  const payoutTone = status === 'PAID' ? 'ok' : 'neutral';
  const payoutLabel = status === 'PAID' ? label('PAID') : t('appShell.dividends.payoutOpen');

  const primary = (short = false) =>
    status === 'DRAFT' ? (
      <Button onClick={handleCalculate}>
        <Calculator className="h-4 w-4" aria-hidden />
        {short ? t('appShell.dividends.calculateShort') : t('admin.dividends.calculate')}
      </Button>
    ) : status === 'CALCULATED' ? (
      <Button onClick={handleMarkPaid} aria-label={t('admin.dividends.markAsPaid')}>
        <Check className="h-4 w-4" aria-hidden />
        {short ? t('appShell.dividends.markPaidShort') : t('admin.dividends.markAsPaid')}
      </Button>
    ) : null;

  const secondary = (
    <>
      {status === 'CALCULATED' && (
        <Button variant="outline" onClick={handleCalculate}>
          <Calculator className="h-4 w-4" aria-hidden />
          {t('admin.dividends.recalculate')}
        </Button>
      )}
      {hasPayouts && (
        <Button variant="outline" onClick={handleExport}>
          <Download className="h-4 w-4" aria-hidden />
          {t('appShell.dividends.exportCsv')}
        </Button>
      )}
    </>
  );

  return (
    <div>
      <PageActions>
        {secondary}
        {primary()}
      </PageActions>
      <PeriodSidebar periods={periods} activeId={period.id} />

      <PageHead title={t('appShell.dividends.detailTitle', { name: period.name })}>
        <div className="hidden max-[640px]:block">{primary(true)}</div>
      </PageHead>

      {/* Phones have no top bar actions: secondary actions sit under the title */}
      <div className="mb-4 hidden flex-wrap gap-2 max-[640px]:flex">{secondary}</div>

      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Stepper
        steps={steps}
        meta={
          <>
            {t('admin.dividends.exDividendDate')} <b>{fmtDate(period.exDividendDate)}</b>
            {' · '}
            {t('admin.dividends.paymentDate')} <b>{fmtDate(period.paymentDate)}</b>
            {' · '}
            {t('appShell.dividends.dividendShort')} <b>{pct(period.dividendRate)}</b>
            {' · '}
            {t('appShell.dividends.rvShort')} <b>{pct(taxPct, 0)}</b>
          </>
        }
      />

      <KpiStrip
        items={[
          { label: t('admin.dividends.totalGross'), value: fmtCurrency(period.totalGross) },
          {
            label: t('appShell.dividends.rv'),
            value: fmtCurrency(period.totalTax),
            sub: t('appShell.dividends.rvWithheld', { rate: pct(taxPct, 0) }),
          },
          {
            label: t('admin.dividends.totalNet'),
            value: fmtCurrency(period.totalNet),
            sub: t('appShell.dividends.toPay'),
          },
          { label: t('appShell.dividends.payoutsKpi'), value: String(payouts.length) },
        ]}
      />

      <h2 className="mb-2 text-[15px] font-semibold">{t('admin.dividendDetail.payouts')}</h2>

      {!hasPayouts ? (
        <p className="py-6 text-sm text-[var(--oc-text-muted)]">
          {status === 'DRAFT' ? t('appShell.dividends.calculateHint') : t('common.noResults')}
        </p>
      ) : (
        <>
          {/* Phones: 64px list rows that open the bottom sheet */}
          <ul className="m-0 hidden list-none p-0 max-[640px]:block">
            {payouts.map((p, i) => (
              <li
                key={p.id}
                {...rowProps(i, i === selected, setSelected)}
                className="flex min-h-16 cursor-pointer items-center gap-3 border-b border-[var(--oc-border-subtle)] py-2 aria-selected:bg-[var(--oc-row-selected)]"
              >
                <span className="oc-av" aria-hidden>
                  {initials(getShareholderName(p.shareholder))}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-medium">
                    {getShareholderName(p.shareholder)}
                  </span>
                  <span className="block truncate text-[13px] text-[var(--oc-text-muted)]">
                    {t('appShell.dividends.grossShort')} {fmtCurrency(p.grossAmount)}
                    {', '}
                    {t('appShell.dividends.rvShort')} {fmtCurrency(p.taxAmount)}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1 tabular-nums">
                  <b className="text-[15px] font-semibold">{fmtCurrency(p.netAmount)}</b>
                  <StatusPill tone={payoutTone} small>
                    {payoutLabel}
                  </StatusPill>
                </span>
              </li>
            ))}
          </ul>

          <div className="max-[640px]:hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('admin.dividendDetail.shareholderName')}</TableHead>
                  <TableHead className="opt text-right">
                    {t('admin.dividendDetail.shares')}
                  </TableHead>
                  <TableHead className="text-right">
                    {t('admin.dividendDetail.grossAmount')}
                  </TableHead>
                  <TableHead className="opt3 text-right">
                    {t('admin.dividendDetail.taxAmount')}
                  </TableHead>
                  <TableHead className="text-right">
                    {t('admin.dividendDetail.netAmount')}
                  </TableHead>
                  <TableHead className="opt2">{t('admin.dividends.status')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payouts.map((p, i) => (
                  <TableRow key={p.id} {...rowProps(i, i === selected, setSelected)}>
                    <TableCell>
                      <Who
                        name={getShareholderName(p.shareholder)}
                        sub={typeLabel(p.shareholder.type)}
                      />
                    </TableCell>
                    <TableCell className="opt text-right">{num(p.shares)}</TableCell>
                    <TableCell className="text-right">{fmtCurrency(p.grossAmount)}</TableCell>
                    <TableCell className="opt3 text-right">{fmtCurrency(p.taxAmount)}</TableCell>
                    <TableCell className="text-right font-semibold">
                      {fmtCurrency(p.netAmount)}
                    </TableCell>
                    <TableCell className="opt2">
                      <StatusPill tone={payoutTone}>{payoutLabel}</StatusPill>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}

      <Inspector
        open={!!current}
        onClose={() => setSelected(-1)}
        placeholder={t('appShell.selectRow')}
      >
        {current && (
          <>
            <InspectorHead
              initials={initials(getShareholderName(current.shareholder))}
              title={getShareholderName(current.shareholder)}
              sub={t('appShell.dividends.payoutOf', { name: period.name })}
              onClose={() => setSelected(-1)}
            />
            <div className="oc-ins-status">
              <StatusPill tone={payoutTone}>{payoutLabel}</StatusPill>
            </div>

            <InspectorSection title={t('appShell.dividends.calculation')}>
              <div className="oc-calc">
                <div className="oc-cl">
                  <span>
                    {t('appShell.dividends.grossDividend')}
                    {num(current.shares) > 0 &&
                      ` (${t('appShell.dividends.sharesCount', { count: num(current.shares) })})`}
                  </span>
                  <b>{fmtCurrency(current.grossAmount)}</b>
                </div>
                <div className="oc-cl">
                  <span>{t('appShell.dividends.withholding', { rate: rowTaxPct(current) })}</span>
                  <b>{`- ${fmtCurrency(current.taxAmount)}`}</b>
                </div>
                <div className="oc-cl total">
                  <span>{t('appShell.dividends.netToPay')}</span>
                  <b>{fmtCurrency(current.netAmount)}</b>
                </div>
              </div>
            </InspectorSection>

            <InspectorSection title={t('appShell.dividends.payment')}>
              <dl className="oc-kv">
                <div>
                  <dt>{t('admin.dividends.status')}</dt>
                  <dd>{payoutLabel}</dd>
                </div>
                <div>
                  <dt>{t('admin.dividends.paymentDate')}</dt>
                  <dd>{fmtDate(period.paymentDate)}</dd>
                </div>
              </dl>
              <p className="oc-note">{t('appShell.dividends.rvNote')}</p>
            </InspectorSection>

            <div className="oc-ins-actions">
              <Button asChild variant="outline">
                <Link href={`/dashboard/admin/shareholders/${current.shareholder.id}`}>
                  {t('appShell.dividends.viewShareholder')}
                </Link>
              </Button>
            </div>
          </>
        )}
      </Inspector>
    </div>
  );
}
