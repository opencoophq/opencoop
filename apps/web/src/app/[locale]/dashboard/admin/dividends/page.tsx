'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link } from '@/i18n/routing';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAdmin } from '@/contexts/admin-context';
import { useLocale } from '@/contexts/locale-context';
import { DatePicker } from '@/components/ui/date-picker';
import { formatCurrency, formatDate } from '@opencoop/shared';
import {
  applyColumnFiltersAndSort,
  toggleColumnSort,
  type ColumnSortState,
} from '@/lib/table-utils';
import { Plus, Eye, Calculator, Check, ArrowUpDown, ArrowUp, ArrowDown, Coins } from 'lucide-react';
import { PageActions, useToast } from '@/components/app/shell-context';
import {
  EmptyState,
  PageHead,
  SkeletonRows,
  StatusPill,
  statusTone,
} from '@/components/app/primitives';
import { PeriodSidebar } from './_components/period-sidebar';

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
  createdAt: string;
}

type DividendColumn =
  | 'name'
  | 'year'
  | 'exDividendDate'
  | 'dividendRate'
  | 'totalGross'
  | 'totalNet'
  | 'status';

// Parse a number string that may use comma as decimal separator (NL/BE locale)
const parseLocaleNumber = (val: unknown): number => {
  if (typeof val === 'number') return val;
  if (typeof val === 'string') return Number(val.replace(',', '.'));
  return Number(val);
};

const dividendPeriodSchema = z.object({
  name: z.string().min(1),
  year: z.coerce.number().min(2000).max(2100),
  exDividendDate: z.string().min(1),
  paymentDate: z.string().optional(),
  dividendRate: z.preprocess(parseLocaleNumber, z.number().min(0).max(100)),
});

type DividendPeriodForm = z.infer<typeof dividendPeriodSchema>;

export default function DividendsListPage() {
  const t = useTranslations();
  const { selectedCoop } = useAdmin();
  const { locale } = useLocale();
  const [periods, setPeriods] = useState<DividendPeriod[]>([]);
  const [loading, setLoading] = useState(true);
  const toast = useToast();
  const [filter, setFilter] = useState('');
  const [columnFilters, setColumnFilters] = useState<Partial<Record<DividendColumn, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [columnSort, setColumnSort] = useState<ColumnSortState<DividendColumn>>({
    column: null,
    direction: 'asc',
  });

  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const form = useForm<z.input<typeof dividendPeriodSchema>, unknown, DividendPeriodForm>({
    resolver: zodResolver(dividendPeriodSchema),
    defaultValues: {
      name: '',
      year: new Date().getFullYear(),
      exDividendDate: '',
      paymentDate: '',
      dividendRate: 0,
    },
  });

  const fetchPeriods = useCallback(async () => {
    if (!selectedCoop) return;

    setLoading(true);
    try {
      const data = await api<DividendPeriod[] | { data: DividendPeriod[] }>(
        `/admin/coops/${selectedCoop.id}/dividends`,
      );
      setPeriods(Array.isArray(data) ? data : data.data || []);
    } catch {
      setError(t('common.loadError'));
    } finally {
      setLoading(false);
    }
  }, [selectedCoop, t]);

  useEffect(() => {
    fetchPeriods();
  }, [fetchPeriods]);

  const yearValue = form.watch('year');
  // The year input holds a string once edited; coerce it before doing date math.
  const formYear = Number(yearValue) || new Date().getFullYear();

  // Default exDividendDate to Dec 31 of selected year
  useEffect(() => {
    const year = Number(yearValue);
    if (year >= 2000 && year <= 2100) {
      form.setValue('exDividendDate', `${year}-12-31`);
    }
  }, [yearValue, form]);

  const openCreateDialog = () => {
    const year = new Date().getFullYear();
    form.reset({
      name: '',
      year,
      exDividendDate: `${year}-12-31`,
      paymentDate: '',
      dividendRate: 0,
    });
    setDialogOpen(true);
  };

  const onSubmit = async (data: DividendPeriodForm) => {
    if (!selectedCoop) return;

    setSaving(true);
    setError(null);

    try {
      await api(`/admin/coops/${selectedCoop.id}/dividends`, {
        method: 'POST',
        body: { ...data, paymentDate: data.paymentDate || undefined },
      });
      toast({ message: t('common.success'), tone: 'ok' });
      setDialogOpen(false);
      fetchPeriods();
    } catch {
      setError(t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const handleCalculate = async (period: DividendPeriod) => {
    if (!selectedCoop) return;

    try {
      await api(`/admin/coops/${selectedCoop.id}/dividends/${period.id}/calculate`, {
        method: 'POST',
      });
      toast({ message: t('common.success'), tone: 'ok' });
      fetchPeriods();
    } catch {
      setError(t('common.error'));
    }
  };

  const handleMarkPaid = async (period: DividendPeriod) => {
    if (!selectedCoop || !confirm(t('admin.dividendDetail.confirmMarkPaid'))) return;

    try {
      await api(`/admin/coops/${selectedCoop.id}/dividends/${period.id}/mark-paid`, {
        method: 'POST',
      });
      toast({ message: t('common.success'), tone: 'ok' });
      fetchPeriods();
    } catch {
      setError(t('common.error'));
    }
  };

  const fmtCurrency = (amount: number) => formatCurrency(amount, locale);

  const statusLabel = (status: DividendPeriod['status']) =>
    t(`admin.dividends.${status.toLowerCase()}`);
  const ratePct = (rate: number) => `${((Number(rate) || 0) * 100).toFixed(2)}%`;
  const money = (amount: number) => (amount > 0 ? fmtCurrency(amount) : '-');

  const visiblePeriods = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const filtered = q
      ? periods.filter((p) =>
          [p.name, String(p.year), statusLabel(p.status)].some((v) => v.toLowerCase().includes(q)),
        )
      : periods;
    return applyColumnFiltersAndSort(
      filtered,
      {
        name: { accessor: (period) => period.name },
        year: { accessor: (period) => period.year },
        exDividendDate: { accessor: (period) => period.exDividendDate },
        dividendRate: { accessor: (period) => period.dividendRate },
        totalGross: { accessor: (period) => period.totalGross },
        totalNet: { accessor: (period) => period.totalNet },
        status: { accessor: (period) => period.status },
      },
      columnFilters,
      columnSort,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periods, filter, columnFilters, columnSort, t]);

  const sortIcon = (column: DividendColumn) => {
    if (columnSort.column !== column)
      return <ArrowUpDown className="ml-1 h-3.5 w-3.5" aria-hidden />;
    return columnSort.direction === 'asc' ? (
      <ArrowUp className="ml-1 h-3.5 w-3.5" aria-hidden />
    ) : (
      <ArrowDown className="ml-1 h-3.5 w-3.5" aria-hidden />
    );
  };

  const sortHead = (column: DividendColumn, label: string, right = false) => (
    <button
      type="button"
      className={`inline-flex items-center uppercase ${right ? 'ml-auto flex' : ''}`}
      onClick={() => setColumnSort((prev) => toggleColumnSort(prev, column))}
    >
      {label}
      {sortIcon(column)}
    </button>
  );

  const addButton = (short = false) => (
    <Button onClick={openCreateDialog} aria-label={t('admin.dividends.addPeriod')}>
      <Plus className="h-4 w-4" aria-hidden />
      {short ? t('appShell.dividends.addShort') : t('admin.dividends.addPeriod')}
    </Button>
  );

  if (loading) {
    return (
      <div>
        <PageHead title={t('admin.dividends.title')} />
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

  return (
    <div>
      <PageActions>{addButton()}</PageActions>
      <PeriodSidebar periods={periods} onAdd={openCreateDialog} />

      <PageHead title={t('admin.dividends.title')}>
        <div className="hidden max-[640px]:block">{addButton(true)}</div>
      </PageHead>

      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {periods.length === 0 ? (
        <EmptyState
          icon={<Coins className="h-5 w-5" />}
          title={t('appShell.dividends.emptyTitle')}
          action={<div className="mt-4">{addButton()}</div>}
        >
          {t('appShell.dividends.emptyBody')}
        </EmptyState>
      ) : (
        <>
          <div className="mb-4 max-w-sm">
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t('appShell.dividends.filterPlaceholder')}
              aria-label={t('common.filter')}
              type="search"
            />
          </div>

          {/* Phones: 64px list rows instead of the table */}
          <ul className="m-0 hidden list-none p-0 max-[640px]:block">
            {visiblePeriods.map((period) => (
              <li key={period.id} className="border-b border-[var(--oc-border-subtle)]">
                <Link
                  href={`/dashboard/admin/dividends/${period.id}`}
                  className="flex min-h-16 items-center justify-between gap-3 py-2 text-[var(--oc-text)] no-underline"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-base font-medium">{period.name}</span>
                    <span className="block truncate text-[13px] text-[var(--oc-text-muted)]">
                      {formatDate(period.exDividendDate, locale)} · {ratePct(period.dividendRate)}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1 tabular-nums">
                    <b className="text-[15px] font-semibold">{money(period.totalNet)}</b>
                    <StatusPill tone={statusTone(period.status)} small>
                      {statusLabel(period.status)}
                    </StatusPill>
                  </span>
                </Link>
              </li>
            ))}
          </ul>

          <div className="max-[640px]:hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{sortHead('name', t('admin.dividends.periodName'))}</TableHead>
                  <TableHead className="opt">
                    {sortHead('year', t('admin.dividends.year'))}
                  </TableHead>
                  <TableHead className="opt2">
                    {sortHead('exDividendDate', t('admin.dividends.exDividendDate'))}
                  </TableHead>
                  <TableHead className="opt2 text-right">
                    {sortHead('dividendRate', t('admin.dividends.dividendRate'), true)}
                  </TableHead>
                  <TableHead className="opt3 text-right">
                    {sortHead('totalGross', t('admin.dividends.totalGross'), true)}
                  </TableHead>
                  <TableHead className="text-right">
                    {sortHead('totalNet', t('admin.dividends.totalNet'), true)}
                  </TableHead>
                  <TableHead>{sortHead('status', t('admin.dividends.status'))}</TableHead>
                  <TableHead className="text-right">
                    <span className="sr-only">{t('common.actions')}</span>
                  </TableHead>
                </TableRow>
                <TableRow>
                  <TableHead>
                    <Input
                      value={columnFilters.name || ''}
                      onChange={(e) =>
                        setColumnFilters((prev) => ({ ...prev, name: e.target.value }))
                      }
                      placeholder={t('common.filter')}
                      aria-label={t('common.filter')}
                      className="h-8"
                    />
                  </TableHead>
                  <TableHead className="opt">
                    <Input
                      value={columnFilters.year || ''}
                      onChange={(e) =>
                        setColumnFilters((prev) => ({ ...prev, year: e.target.value }))
                      }
                      placeholder={t('common.filter')}
                      aria-label={t('common.filter')}
                      className="h-8"
                    />
                  </TableHead>
                  <TableHead className="opt2">
                    <Input
                      value={columnFilters.exDividendDate || ''}
                      onChange={(e) =>
                        setColumnFilters((prev) => ({ ...prev, exDividendDate: e.target.value }))
                      }
                      placeholder={t('common.filter')}
                      aria-label={t('common.filter')}
                      className="h-8"
                    />
                  </TableHead>
                  <TableHead className="opt2">
                    <Input
                      value={columnFilters.dividendRate || ''}
                      onChange={(e) =>
                        setColumnFilters((prev) => ({ ...prev, dividendRate: e.target.value }))
                      }
                      placeholder={t('common.filter')}
                      aria-label={t('common.filter')}
                      className="h-8"
                    />
                  </TableHead>
                  <TableHead className="opt3">
                    <Input
                      value={columnFilters.totalGross || ''}
                      onChange={(e) =>
                        setColumnFilters((prev) => ({ ...prev, totalGross: e.target.value }))
                      }
                      placeholder={t('common.filter')}
                      aria-label={t('common.filter')}
                      className="h-8"
                    />
                  </TableHead>
                  <TableHead>
                    <Input
                      value={columnFilters.totalNet || ''}
                      onChange={(e) =>
                        setColumnFilters((prev) => ({ ...prev, totalNet: e.target.value }))
                      }
                      placeholder={t('common.filter')}
                      aria-label={t('common.filter')}
                      className="h-8"
                    />
                  </TableHead>
                  <TableHead>
                    <Input
                      value={columnFilters.status || ''}
                      onChange={(e) =>
                        setColumnFilters((prev) => ({ ...prev, status: e.target.value }))
                      }
                      placeholder={t('common.filter')}
                      aria-label={t('common.filter')}
                      className="h-8"
                    />
                  </TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {visiblePeriods.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-6 text-center text-muted-foreground">
                      {t('common.noResults')}
                    </TableCell>
                  </TableRow>
                ) : (
                  visiblePeriods.map((period) => (
                    <TableRow key={period.id}>
                      <TableCell className="font-medium">
                        <Link
                          href={`/dashboard/admin/dividends/${period.id}`}
                          className="text-[var(--oc-text)] no-underline hover:underline"
                        >
                          {period.name}
                        </Link>
                      </TableCell>
                      <TableCell className="opt">{period.year}</TableCell>
                      <TableCell className="opt2">
                        {formatDate(period.exDividendDate, locale)}
                      </TableCell>
                      <TableCell className="opt2 text-right">
                        {ratePct(period.dividendRate)}
                      </TableCell>
                      <TableCell className="opt3 text-right">{money(period.totalGross)}</TableCell>
                      <TableCell className="text-right font-semibold">
                        {money(period.totalNet)}
                      </TableCell>
                      <TableCell>
                        <StatusPill tone={statusTone(period.status)}>
                          {statusLabel(period.status)}
                        </StatusPill>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            asChild
                            variant="ghost"
                            size="sm"
                            aria-label={t('admin.dividends.viewDetails')}
                            title={t('admin.dividends.viewDetails')}
                          >
                            <Link href={`/dashboard/admin/dividends/${period.id}`}>
                              <Eye className="h-4 w-4" />
                            </Link>
                          </Button>
                          {period.status === 'DRAFT' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleCalculate(period)}
                              aria-label={t('admin.dividends.calculate')}
                              title={t('admin.dividends.calculate')}
                            >
                              <Calculator className="h-4 w-4" />
                            </Button>
                          )}
                          {period.status === 'CALCULATED' && (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleCalculate(period)}
                                aria-label={t('admin.dividends.recalculate')}
                                title={t('admin.dividends.recalculate')}
                              >
                                <Calculator className="h-4 w-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleMarkPaid(period)}
                                aria-label={t('admin.dividends.markAsPaid')}
                                title={t('admin.dividends.markAsPaid')}
                              >
                                <Check className="h-4 w-4 text-success" />
                              </Button>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </>
      )}

      {/* Create Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('admin.dividends.addPeriod')}</DialogTitle>
          </DialogHeader>

          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div className="space-y-2">
              <Label>{t('admin.dividends.periodName')}</Label>
              <Input {...form.register('name')} placeholder="e.g. Q4 2024" />
              {form.formState.errors.name && (
                <p className="text-sm text-destructive">{form.formState.errors.name.message}</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>{t('admin.dividends.year')}</Label>
                <Input type="number" {...form.register('year')} />
              </div>
              <div className="space-y-2">
                <Label>{t('admin.dividends.dividendRate')} (%)</Label>
                <Input type="text" inputMode="decimal" {...form.register('dividendRate')} />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>{t('admin.dividends.exDividendDate')}</Label>
                <Controller
                  name="exDividendDate"
                  control={form.control}
                  render={({ field }) => (
                    <DatePicker
                      value={field.value}
                      onChange={field.onChange}
                      placeholder={t('common.selectDate')}
                      defaultMonth={new Date(formYear, 11)}
                    />
                  )}
                />
                {form.formState.errors.exDividendDate && (
                  <p className="text-sm text-destructive">
                    {form.formState.errors.exDividendDate.message}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label>{t('admin.dividends.paymentDate')}</Label>
                <Controller
                  name="paymentDate"
                  control={form.control}
                  render={({ field }) => (
                    <DatePicker
                      value={field.value}
                      onChange={field.onChange}
                      placeholder={t('common.selectDate')}
                      defaultMonth={new Date(formYear + 1, 0)}
                    />
                  )}
                />
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? t('common.loading') : t('common.create')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
