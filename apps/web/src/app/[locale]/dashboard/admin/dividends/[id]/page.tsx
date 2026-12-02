'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { api, apiFetch } from '@/lib/api';
import { filenameFromContentDisposition } from '@/lib/share-register';
import { SepaSummary, sepaConflictMessageKey, sepaPain001Blocker } from '@/lib/dividend-sepa';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAdmin } from '@/contexts/admin-context';
import { usePermissions } from '@/contexts/permissions-context';
import { useLocale } from '@/contexts/locale-context';
import { formatCurrency, formatDate, formatDateTime } from '@opencoop/shared';
import { ChevronLeft, Calculator, Check, Download, AlertTriangle } from 'lucide-react';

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
  // Dividend cap (null when the period was calculated without a cap).
  paidInCapital?: number | string | null;
  uncappedGrossAmount?: number | string | null;
  capAmount?: number | string | null;
}

const toNumberOrNull = (value: number | string | null | undefined): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const todayIso = () => {
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
};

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
  capRate?: number | string | null;
  capRegisterSequenceNumber?: number | null;
  totalUncappedGross?: number | string | null;
  capBaseMismatchCount?: number | null;
  payouts: DividendPayout[];
}

export default function DividendDetailPage() {
  const t = useTranslations();
  const params = useParams();
  const dividendId = params.id as string;
  const { selectedCoop } = useAdmin();
  const { hasPermission } = usePermissions();
  // Both SEPA files contain member names (and the XML their IBANs): the API also requires canViewPII.
  const canDownloadSepaFiles = hasPermission('canViewPII');
  const { locale } = useLocale();
  const [period, setPeriod] = useState<DividendPeriod | null>(null);
  const [loading, setLoading] = useState(true);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sepa, setSepa] = useState<SepaSummary | null>(null);
  const [sepaLoadFailed, setSepaLoadFailed] = useState(false);
  const [executionDate, setExecutionDate] = useState('');
  const [sepaError, setSepaError] = useState<string | null>(null);
  const [sepaDownloading, setSepaDownloading] = useState<'pain001' | 'excluded' | null>(null);
  // Bumped after a pain.001 download so the summary (and its export history) reloads.
  const [sepaReload, setSepaReload] = useState(0);
  const [reexportConfirmed, setReexportConfirmed] = useState(false);

  const sepaVisible =
    !!selectedCoop?.dividendSepaExportEnabled &&
    (period?.status === 'CALCULATED' || period?.status === 'PAID');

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

  useEffect(() => {
    if (!selectedCoop || !period || !sepaVisible) {
      setSepa(null);
      return;
    }
    let cancelled = false;
    setSepaLoadFailed(false);
    api<SepaSummary>(`/admin/coops/${selectedCoop.id}/dividends/${period.id}/sepa`)
      .then((data) => {
        if (cancelled) return;
        setSepa(data);
        // Every new summary needs a fresh confirmation before another download.
        setReexportConfirmed(false);
        setExecutionDate((current) => current || data.executionDateDefault || todayIso());
      })
      .catch(() => {
        if (!cancelled) setSepaLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCoop, period, sepaVisible, sepaReload]);

  const handleCalculate = async () => {
    if (!selectedCoop || !period) return;

    try {
      const data = await api<DividendPeriod>(
        `/admin/coops/${selectedCoop.id}/dividends/${period.id}/calculate`,
        { method: 'POST' },
      );
      setPeriod(data);
      setSuccess(t('common.success'));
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
      setSuccess(t('common.success'));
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

  const downloadSepaFile = async (kind: 'pain001' | 'excluded') => {
    if (!selectedCoop || !period || !sepa) return;
    setSepaError(null);
    setSepaDownloading(kind);
    try {
      const base = `/admin/coops/${selectedCoop.id}/dividends/${period.id}/sepa`;
      const path =
        kind === 'pain001'
          ? `${base}/pain001?executionDate=${encodeURIComponent(executionDate)}`
          : `${base}/excluded.csv`;
      const response = await apiFetch(path);
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        filenameFromContentDisposition(response.headers.get('Content-Disposition')) ??
        (kind === 'pain001'
          ? `dividends-${period.id}-pain001.xml`
          : `dividends-${period.id}-excluded.csv`);
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      if (kind === 'pain001') setSepaReload((n) => n + 1);
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 400) {
        setSepaError(t('admin.dividendDetail.sepa.errorDate'));
      } else if (status === 409) {
        setSepaError(t(`admin.dividendDetail.sepa.${sepaConflictMessageKey(sepa.debtor)}`));
      } else {
        setSepaError(t('admin.dividendDetail.sepa.errorGeneric'));
      }
    } finally {
      setSepaDownloading(null);
    }
  };

  const pain001Blocker = sepa ? sepaPain001Blocker(sepa, reexportConfirmed) : null;
  const previousExports = sepa?.previousExports ?? [];
  const lastExport = previousExports[0];

  const capRate = toNumberOrNull(period?.capRate);
  const capActive = capRate !== null;
  const totalUncappedGross = toNumberOrNull(period?.totalUncappedGross);
  const capMismatchCount = period?.capBaseMismatchCount ?? 0;
  const capRatePercent = capRate !== null ? String(Number((capRate * 100).toFixed(2))) : '';

  const fmtCurrency = (amount: number) => formatCurrency(amount, locale);

  const getShareholderName = (shareholder: DividendPayout['shareholder']) => {
    if (shareholder.type === 'COMPANY') {
      return shareholder.companyName || '-';
    }
    return `${shareholder.firstName || ''} ${shareholder.lastName || ''}`.trim() || '-';
  };

  const getStatusBadgeVariant = (status: string) => {
    switch (status) {
      case 'PAID':
        return 'default';
      case 'CALCULATED':
        return 'secondary';
      case 'DRAFT':
        return 'outline';
      default:
        return 'default';
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="animate-pulse space-y-4">
          <div className="h-8 w-48 bg-muted rounded" />
          <div className="h-64 bg-muted rounded-lg" />
        </div>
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

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <Button asChild variant="ghost" size="sm">
            <Link href="/dashboard/admin/dividends">
              <ChevronLeft className="h-4 w-4 mr-1" />
              {t('common.back')}
            </Link>
          </Button>
          <div>
            <h1 className="text-2xl font-bold">{period.name}</h1>
            <p className="text-muted-foreground">
              {period.year} - {formatDate(period.exDividendDate, locale)}
            </p>
          </div>
        </div>
        <Badge variant={getStatusBadgeVariant(period.status)}>
          {t(`admin.dividends.${period.status.toLowerCase()}`)}
        </Badge>
      </div>

      {success && (
        <Alert>
          <AlertDescription>{success}</AlertDescription>
        </Alert>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {capActive && (
        <Alert>
          <AlertDescription>
            {period.capRegisterSequenceNumber != null
              ? t('admin.dividendDetail.capApplied', {
                  rate: capRatePercent,
                  sequence: period.capRegisterSequenceNumber,
                })
              : t('admin.dividendDetail.capAppliedNoEntry', { rate: capRatePercent })}
          </AlertDescription>
        </Alert>
      )}

      {capActive && capMismatchCount > 0 && (
        <Alert variant="destructive">
          <AlertDescription className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
            <span>{t('admin.dividendDetail.capMismatch', { count: capMismatchCount })}</span>
          </AlertDescription>
        </Alert>
      )}

      {/* Summary Card */}
      <Card>
        <CardHeader>
          <CardTitle>{t('admin.dividendDetail.summary')}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
            <div>
              <p className="text-sm text-muted-foreground">{t('admin.dividends.dividendRate')}</p>
              <p className="text-2xl font-bold tabular-nums">{(period.dividendRate * 100).toFixed(2)}%</p>
            </div>
            {capActive && totalUncappedGross !== null && (
              <div>
                <p className="text-sm text-muted-foreground">
                  {t('admin.dividendDetail.grossBeforeCap')}
                </p>
                <p className="text-2xl font-bold">{fmtCurrency(totalUncappedGross)}</p>
              </div>
            )}
            <div>
              <p className="text-sm text-muted-foreground">{t('admin.dividends.totalGross')}</p>
              <p className="text-2xl font-bold tabular-nums">{fmtCurrency(period.totalGross)}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">{t('admin.dividends.totalTax')}</p>
              <p className="text-2xl font-bold tabular-nums">{fmtCurrency(period.totalTax)}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">{t('admin.dividends.totalNet')}</p>
              <p className="text-2xl font-bold tabular-nums">{fmtCurrency(period.totalNet)}</p>
            </div>
          </div>

          <div className="flex gap-3 mt-6">
            {period.status === 'DRAFT' && (
              <Button onClick={handleCalculate}>
                <Calculator className="h-4 w-4 mr-2" />
                {t('admin.dividends.calculate')}
              </Button>
            )}
            {period.status === 'CALCULATED' && (
              <>
                <Button variant="outline" onClick={handleCalculate}>
                  <Calculator className="h-4 w-4 mr-2" />
                  {t('admin.dividends.recalculate')}
                </Button>
                <Button onClick={handleMarkPaid}>
                  <Check className="h-4 w-4 mr-2" />
                  {t('admin.dividends.markAsPaid')}
                </Button>
              </>
            )}
            {period.payouts && period.payouts.length > 0 && (
              <Button variant="outline" onClick={handleExport}>
                <Download className="h-4 w-4 mr-2" />
                {t('admin.dividendDetail.exportPayouts')}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Payouts Table */}
      <Card>
        <CardHeader>
          <CardTitle>{t('admin.dividendDetail.payouts')}</CardTitle>
        </CardHeader>
        <CardContent>
          {!period.payouts || period.payouts.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              {period.status === 'DRAFT' ? t('admin.dividends.calculate') : t('common.noResults')}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('admin.dividendDetail.shareholderName')}</TableHead>
                  <TableHead className="text-right">{t('admin.dividendDetail.shares')}</TableHead>
                  {capActive && (
                    <>
                      <TableHead className="text-right">
                        {t('admin.dividendDetail.paidInCapital')}
                      </TableHead>
                      <TableHead className="text-right">
                        {t('admin.dividendDetail.grossBeforeCap')}
                      </TableHead>
                      <TableHead className="text-right">
                        {t('admin.dividendDetail.capAmount')}
                      </TableHead>
                    </>
                  )}
                  <TableHead className="text-right">
                    {capActive
                      ? t('admin.dividendDetail.grossCapped')
                      : t('admin.dividendDetail.grossAmount')}
                  </TableHead>
                  <TableHead className="text-right">
                    {t('admin.dividendDetail.taxAmount')}
                  </TableHead>
                  <TableHead className="text-right">
                    {t('admin.dividendDetail.netAmount')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {period.payouts.map((payout) => {
                  const uncapped = toNumberOrNull(payout.uncappedGrossAmount);
                  const capped = uncapped !== null && uncapped > Number(payout.grossAmount);
                  const paidIn = toNumberOrNull(payout.paidInCapital);
                  const capValue = toNumberOrNull(payout.capAmount);
                  return (
                    <TableRow
                      key={payout.id}
                      className={capped ? 'bg-amber-50 dark:bg-amber-950/30' : undefined}
                    >
                      <TableCell className="font-medium">
                        <Link
                          href={`/dashboard/admin/shareholders/${payout.shareholder.id}`}
                          className="hover:underline"
                        >
                          {getShareholderName(payout.shareholder)}
                        </Link>
                      </TableCell>
                      <TableCell className="text-right">{payout.shares}</TableCell>
                      {capActive && (
                        <>
                          <TableCell className="text-right">
                            {paidIn !== null ? fmtCurrency(paidIn) : '-'}
                          </TableCell>
                          <TableCell className="text-right">
                            {uncapped !== null ? fmtCurrency(uncapped) : '-'}
                          </TableCell>
                          <TableCell className="text-right">
                            {capValue !== null ? fmtCurrency(capValue) : '-'}
                          </TableCell>
                        </>
                      )}
                      <TableCell className="text-right">
                        {fmtCurrency(payout.grossAmount)}
                      </TableCell>
                      <TableCell className="text-right">{fmtCurrency(payout.taxAmount)}</TableCell>
                      <TableCell className="text-right font-medium">
                        {fmtCurrency(payout.netAmount)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
              {capActive && (
                <TableFooter>
                  <TableRow>
                    <TableCell colSpan={3} className="font-medium">
                      {t('admin.dividends.totalGross')}
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      {totalUncappedGross !== null ? fmtCurrency(totalUncappedGross) : '-'}
                    </TableCell>
                    <TableCell />
                    <TableCell className="text-right font-medium">
                      {fmtCurrency(period.totalGross)}
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      {fmtCurrency(period.totalTax)}
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      {fmtCurrency(period.totalNet)}
                    </TableCell>
                  </TableRow>
                </TableFooter>
              )}
            </Table>
          )}
        </CardContent>
      </Card>

      {sepaVisible && (
        <Card>
          <CardHeader>
            <CardTitle>{t('admin.dividendDetail.sepa.title')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {sepaLoadFailed && (
              <Alert variant="destructive">
                <AlertDescription>{t('admin.dividendDetail.sepa.loadError')}</AlertDescription>
              </Alert>
            )}
            {sepa && (
              <>
                <p className="text-sm">
                  <span className="text-muted-foreground">
                    {t('admin.dividendDetail.sepa.debtor')}:{' '}
                  </span>
                  <span className="font-medium">{sepa.debtor.name}</span>
                </p>
                {!sepa.debtor.ibanValid && (
                  <Alert variant="destructive">
                    <AlertDescription className="flex flex-wrap items-center gap-x-2">
                      <span>{t('admin.dividendDetail.sepa.debtorIbanInvalid')}</span>
                      <Link href="/dashboard/admin/settings" className="underline">
                        {t('admin.dividendDetail.sepa.openSettings')}
                      </Link>
                    </AlertDescription>
                  </Alert>
                )}
                {sepa.debtor.bicValid === false && (
                  <Alert variant="destructive">
                    <AlertDescription className="flex flex-wrap items-center gap-x-2">
                      <span>{t('admin.dividendDetail.sepa.debtorBicInvalid')}</span>
                      <Link href="/dashboard/admin/settings" className="underline">
                        {t('admin.dividendDetail.sepa.openSettings')}
                      </Link>
                    </AlertDescription>
                  </Alert>
                )}
                {lastExport && (
                  <Alert variant="destructive">
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription className="space-y-3">
                      <p>
                        {t('admin.dividendDetail.sepa.previousExportsWarning', {
                          count: previousExports.length,
                          date: formatDateTime(lastExport.exportedAt, locale),
                          payments: lastExport.transactionCount,
                          total: fmtCurrency(Number(lastExport.total) || 0),
                        })}
                      </p>
                      <ul className="list-disc pl-5 text-sm">
                        {previousExports.map((row) => (
                          <li key={`${row.exportedAt}-${row.msgId}`}>
                            {t('admin.dividendDetail.sepa.previousExportRow', {
                              date: formatDateTime(row.exportedAt, locale),
                              payments: row.transactionCount,
                              total: fmtCurrency(Number(row.total) || 0),
                              executionDate: formatDate(row.executionDate, locale, {
                                timeZone: 'UTC',
                              }),
                            })}
                          </li>
                        ))}
                      </ul>
                      <div className="flex items-start gap-2">
                        <Checkbox
                          id="sepa-confirm-reexport"
                          checked={reexportConfirmed}
                          onCheckedChange={(checked) => setReexportConfirmed(!!checked)}
                        />
                        <Label htmlFor="sepa-confirm-reexport" className="leading-snug">
                          {t('admin.dividendDetail.sepa.confirmReexport')}
                        </Label>
                      </div>
                    </AlertDescription>
                  </Alert>
                )}
                <p className="text-sm font-medium">
                  {t('admin.dividendDetail.sepa.summary', {
                    count: sepa.includedCount,
                    total: fmtCurrency(Number(sepa.includedTotal) || 0),
                  })}
                </p>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <div className="space-y-1">
                    <Label htmlFor="sepa-execution-date">
                      {t('admin.dividendDetail.sepa.executionDate')}
                    </Label>
                    <Input
                      id="sepa-execution-date"
                      type="date"
                      min={todayIso()}
                      value={executionDate}
                      onChange={(e) => setExecutionDate(e.target.value)}
                    />
                  </div>
                  <Button
                    onClick={() => downloadSepaFile('pain001')}
                    disabled={
                      !canDownloadSepaFiles ||
                      sepaDownloading !== null ||
                      !executionDate ||
                      pain001Blocker !== null
                    }
                  >
                    <Download className="h-4 w-4 mr-2" />
                    {t('admin.dividendDetail.sepa.download')}
                  </Button>
                </div>

                {!canDownloadSepaFiles && (
                  <p className="text-sm text-muted-foreground">
                    {t('admin.dividendDetail.sepa.needsPii')}
                  </p>
                )}

                {sepaError && (
                  <Alert variant="destructive">
                    <AlertDescription>{sepaError}</AlertDescription>
                  </Alert>
                )}

                {sepa.excludedCount > 0 && (
                  <div className="space-y-3">
                    <h3 className="text-sm font-semibold">
                      {t('admin.dividendDetail.sepa.excludedTitle')} ({sepa.excludedCount})
                    </h3>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('admin.dividendDetail.sepa.memberNumber')}</TableHead>
                          <TableHead>{t('admin.dividendDetail.sepa.member')}</TableHead>
                          <TableHead>{t('admin.dividendDetail.sepa.reason')}</TableHead>
                          <TableHead className="text-right">
                            {t('admin.dividendDetail.sepa.netAmount')}
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {sepa.excluded.map((row) => (
                          <TableRow key={row.shareholderId}>
                            <TableCell>{row.memberNumber ?? '-'}</TableCell>
                            <TableCell className="font-medium">
                              <Link
                                href={`/dashboard/admin/shareholders/${row.shareholderId}`}
                                className="hover:underline"
                              >
                                {row.name || '-'}
                              </Link>
                            </TableCell>
                            <TableCell>
                              {t(`admin.dividendDetail.sepa.reasons.${row.reason}`)}
                            </TableCell>
                            <TableCell className="text-right">
                              {fmtCurrency(Number(row.netAmount) || 0)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    <Button
                      variant="outline"
                      onClick={() => downloadSepaFile('excluded')}
                      disabled={!canDownloadSepaFiles || sepaDownloading !== null}
                    >
                      <Download className="h-4 w-4 mr-2" />
                      {t('admin.dividendDetail.sepa.downloadExcluded')}
                    </Button>
                  </div>
                )}

                <p className="text-sm text-muted-foreground">
                  {t('admin.dividendDetail.sepa.note')}
                </p>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
