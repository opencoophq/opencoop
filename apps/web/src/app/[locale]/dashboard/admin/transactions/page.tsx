'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useAdmin } from '@/contexts/admin-context';
import { useLocale } from '@/contexts/locale-context';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import {
  applyColumnFiltersAndSort,
  toggleColumnSort,
  type ColumnSortState,
} from '@/lib/table-utils';
import { formatCurrency, formatIban } from '@opencoop/shared';
import { EpcQrCode } from '@/components/epc-qr-code';
import { Textarea } from '@/components/ui/textarea';
import { DatePicker } from '@/components/ui/date-picker';
import {
  Check,
  X,
  QrCode,
  CreditCard,
  Link2,
  Ban,
  Copy,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  PlusCircle,
  ArrowLeftRight,
} from 'lucide-react';
import {
  EmptyState,
  PageHead,
  SkeletonRows,
  StatusPill,
  Who,
  initials,
  statusTone,
} from '@/components/app/primitives';
import { Inspector, InspectorHead, InspectorSection } from '@/components/app/shell-context';
import { rowProps, useRowKeys } from '@/components/app/use-row-keys';
import { Link } from '@/i18n/routing';

interface TransactionRow {
  id: string;
  type: string;
  status: string;
  quantity: number;
  pricePerShare: number;
  totalAmount: number;
  createdAt: string;
  ogmCode?: string;
  isSavings?: boolean;
  shareholder: {
    id: string;
    firstName?: string;
    lastName?: string;
    companyName?: string;
    type: string;
  };
  shareClass?: {
    name: string;
  };
  // Precomputed server-side (lean list payload). `lastPaymentDate` = bankDate of
  // the most recent payment (max bankDate); `totalPaid` = sum of payment amounts.
  // The full payments array is no longer returned by the list endpoint.
  lastPaymentDate?: string | null;
  totalPaid?: number;
}

interface PaymentDetails {
  direction: 'incoming' | 'outgoing';
  // The API leaves the member's IBAN out of a refund for an admin without canViewPII.
  bankDetailsHidden?: boolean;
  beneficiaryName: string;
  iban: string;
  bic: string;
  amount: number;
  ogmCode: string;
  quantity?: number;
}

interface UnmatchedTransaction {
  id: string;
  date: string;
  amount: number;
  counterparty: string | null;
  ogmCode: string | null;
  referenceText: string | null;
}

type TransactionColumn =
  | 'shareholder'
  | 'type'
  | 'quantity'
  | 'amount'
  | 'registrationDate'
  | 'paymentDate'
  | 'status';

export default function AdminTransactionsPage() {
  const t = useTranslations();
  const { selectedCoop } = useAdmin();
  const { locale } = useLocale();
  const [transactions, setTransactions] = useState<TransactionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [view, setView] = useState<'registrations' | 'unmatched'>('registrations');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [columnFilters, setColumnFilters] = useState<Partial<Record<TransactionColumn, string>>>(
    {},
  );
  const [columnSort, setColumnSort] = useState<ColumnSortState<TransactionColumn>>({
    column: null,
    direction: 'asc',
  });
  const pageSize = 25;

  // Payment details dialog
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentDetails, setPaymentDetails] = useState<PaymentDetails | null>(null);
  const [paymentTxId, setPaymentTxId] = useState('');
  const [paymentTxStatus, setPaymentTxStatus] = useState('');
  const [paymentBankDate, setPaymentBankDate] = useState('');
  const [completing, setCompleting] = useState(false);
  const [copiedOgm, setCopiedOgm] = useState(false);

  // Inline payment date editing
  const [editingDateId, setEditingDateId] = useState<string | null>(null);

  // Reject dialog state
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectTxId, setRejectTxId] = useState('');
  const [rejectReason, setRejectReason] = useState('');

  // Cancel dialog state
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelTxId, setCancelTxId] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  // Unmatched payments state
  const [unmatchedTxs, setUnmatchedTxs] = useState<UnmatchedTransaction[]>([]);
  const [unmatchedLoading, setUnmatchedLoading] = useState(false);

  // Match dialog state
  const [matchOpen, setMatchOpen] = useState(false);
  const [matchBankTxId, setMatchBankTxId] = useState('');
  const [matchRegistrations, setMatchRegistrations] = useState<TransactionRow[]>([]);
  const [matchSearch, setMatchSearch] = useState('');
  const [matchLoading, setMatchLoading] = useState(false);
  const [matching, setMatching] = useState(false);

  // Add payment dialog state
  const [addPaymentOpen, setAddPaymentOpen] = useState(false);
  const [addPaymentTxId, setAddPaymentTxId] = useState('');
  const [addPaymentAmount, setAddPaymentAmount] = useState('');
  const [addPaymentDate, setAddPaymentDate] = useState('');
  const [addingPayment, setAddingPayment] = useState(false);

  const loadData = useCallback(async () => {
    if (!selectedCoop) return;
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ page: '1', pageSize: '10000' });
    if (statusFilter !== 'all') params.set('status', statusFilter);
    try {
      const result = await api<{ items: TransactionRow[] }>(
        `/admin/coops/${selectedCoop.id}/registrations?${params}`,
      );
      setTransactions(result.items || []);
    } catch {
      setError(t('common.loadError'));
    } finally {
      setLoading(false);
    }
  }, [selectedCoop, statusFilter, t]);

  const loadUnmatched = useCallback(async () => {
    if (!selectedCoop) return;
    setUnmatchedLoading(true);
    try {
      const result = await api<UnmatchedTransaction[]>(
        `/admin/coops/${selectedCoop.id}/bank-transactions/unmatched`,
      );
      setUnmatchedTxs(result || []);
    } catch {
      setError(t('common.loadError'));
    } finally {
      setUnmatchedLoading(false);
    }
  }, [selectedCoop, t]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleApprove = async (id: string) => {
    if (!selectedCoop) return;
    try {
      await api(`/admin/coops/${selectedCoop.id}/registrations/${id}/approve`, { method: 'PUT' });
      loadData();
    } catch {
      setError(t('common.actionError'));
    }
  };

  const openRejectDialog = (id: string) => {
    setRejectTxId(id);
    setRejectReason('');
    setRejectOpen(true);
  };

  const handleReject = async () => {
    if (!selectedCoop || !rejectTxId || !rejectReason.trim()) return;
    try {
      await api(`/admin/coops/${selectedCoop.id}/registrations/${rejectTxId}/reject`, {
        method: 'PUT',
        body: { reason: rejectReason.trim() },
      });
      setRejectOpen(false);
      loadData();
    } catch {
      setError(t('common.actionError'));
    }
  };

  const openCancelDialog = (id: string) => {
    setCancelTxId(id);
    setCancelReason('');
    setCancelOpen(true);
  };

  const handleCancel = async () => {
    if (!selectedCoop || !cancelTxId) return;
    try {
      await api(`/admin/coops/${selectedCoop.id}/registrations/${cancelTxId}/cancel`, {
        method: 'PUT',
        body: { reason: cancelReason.trim() || undefined },
      });
      setCancelOpen(false);
      loadData();
    } catch {
      setError(t('common.actionError'));
    }
  };

  const showPaymentDetails = async (txId: string, txStatus: string) => {
    if (!selectedCoop) return;
    try {
      const details = await api<PaymentDetails>(
        `/admin/coops/${selectedCoop.id}/registrations/${txId}/payment-details`,
      );
      setPaymentDetails(details);
      setPaymentTxId(txId);
      setPaymentTxStatus(txStatus);
      setPaymentBankDate(new Date().toISOString().split('T')[0]);
      setPaymentOpen(true);
    } catch {
      setError(t('common.actionError'));
    }
  };

  const handleComplete = async () => {
    if (!selectedCoop || !paymentTxId) return;
    setCompleting(true);
    try {
      await api(`/admin/coops/${selectedCoop.id}/registrations/${paymentTxId}/complete`, {
        method: 'PUT',
        body: { bankDate: paymentBankDate || undefined },
      });
      setPaymentOpen(false);
      loadData();
    } catch {
      setError(t('common.actionError'));
    } finally {
      setCompleting(false);
    }
  };

  // lastPaymentDate is precomputed server-side (lean list payload).
  const getPaymentDate = (tx: TransactionRow): string | null => tx.lastPaymentDate ?? null;

  const handleInlineDateSave = async (regId: string, newDate: string) => {
    if (!selectedCoop || !newDate) return;
    try {
      await api(`/admin/coops/${selectedCoop.id}/registrations/${regId}/payment-date`, {
        method: 'PATCH',
        body: { bankDate: newDate },
      });
      setEditingDateId(null);
      loadData();
    } catch {
      setError(t('common.actionError'));
    }
  };

  const openMatchDialog = async (bankTxId: string) => {
    if (!selectedCoop) return;
    setMatchBankTxId(bankTxId);
    setMatchSearch('');
    setMatchOpen(true);
    setMatchLoading(true);
    try {
      // Load registrations that can be matched (PENDING_PAYMENT or ACTIVE)
      const [pending, active] = await Promise.all([
        api<{ items: TransactionRow[] }>(
          `/admin/coops/${selectedCoop.id}/registrations?status=PENDING_PAYMENT&type=BUY&pageSize=10000`,
        ),
        api<{ items: TransactionRow[] }>(
          `/admin/coops/${selectedCoop.id}/registrations?status=ACTIVE&type=BUY&pageSize=10000`,
        ),
      ]);
      setMatchRegistrations([...(pending.items || []), ...(active.items || [])]);
    } catch {
      setError(t('common.loadError'));
    } finally {
      setMatchLoading(false);
    }
  };

  const handleMatch = async (registrationId: string) => {
    if (!selectedCoop || !matchBankTxId) return;
    setMatching(true);
    try {
      await api(`/admin/coops/${selectedCoop.id}/bank-transactions/${matchBankTxId}/match`, {
        method: 'POST',
        body: { registrationId },
      });
      setMatchOpen(false);
      setSuccessMessage(t('admin.transactions.matched'));
      // Refresh unmatched list
      loadUnmatched();
    } catch {
      setError(t('common.actionError'));
    } finally {
      setMatching(false);
    }
  };

  const getName = (sh: TransactionRow['shareholder']) =>
    sh.type === 'COMPANY'
      ? sh.companyName || ''
      : `${sh.firstName || ''} ${sh.lastName || ''}`.trim();

  const canShowPayment = (tx: TransactionRow) => {
    if (tx.type === 'BUY' && ['PENDING', 'PENDING_PAYMENT'].includes(tx.status)) return true;
    if (tx.type === 'SELL' && tx.status === 'PENDING_PAYMENT') return true;
    return false;
  };

  // totalPaid is precomputed server-side (lean list payload).
  const getTotalPaid = (tx: TransactionRow): number => tx.totalPaid ?? 0;

  const canAddPayment = (tx: TransactionRow) =>
    tx.type === 'BUY' && ['PENDING_PAYMENT', 'ACTIVE'].includes(tx.status);

  const openAddPaymentDialog = (tx: TransactionRow) => {
    setAddPaymentTxId(tx.id);
    setAddPaymentAmount('');
    setAddPaymentDate(new Date().toISOString().split('T')[0]);
    setAddPaymentOpen(true);
  };

  const handleAddPayment = async () => {
    if (!selectedCoop || !addPaymentTxId || !addPaymentAmount || !addPaymentDate) return;
    const amount = parseFloat(addPaymentAmount);
    if (isNaN(amount) || amount <= 0) return;
    setAddingPayment(true);
    try {
      await api(`/admin/coops/${selectedCoop.id}/registrations/${addPaymentTxId}/payments`, {
        method: 'POST',
        body: { amount, bankDate: addPaymentDate },
      });
      setAddPaymentOpen(false);
      setSuccessMessage(t('admin.transactions.paymentAdded'));
      loadData();
    } catch {
      setError(t('common.actionError'));
    } finally {
      setAddingPayment(false);
    }
  };

  const filteredMatchRegistrations = matchRegistrations.filter((reg) => {
    if (!matchSearch) return true;
    const search = matchSearch.toLowerCase();
    const name = getName(reg.shareholder).toLowerCase();
    const ogm = reg.ogmCode?.toLowerCase() || '';
    return name.includes(search) || ogm.includes(search);
  });

  const visibleTransactions = useMemo(
    () =>
      applyColumnFiltersAndSort(
        transactions,
        {
          shareholder: { accessor: (tx) => getName(tx.shareholder) },
          type: { accessor: (tx) => tx.type },
          quantity: { accessor: (tx) => tx.quantity },
          amount: { accessor: (tx) => tx.totalAmount },
          registrationDate: { accessor: (tx) => tx.createdAt },
          paymentDate: { accessor: (tx) => getPaymentDate(tx) || '' },
          status: { accessor: (tx) => tx.status },
        },
        columnFilters,
        columnSort,
      ),
    [transactions, columnFilters, columnSort],
  );

  const totalPages = Math.max(1, Math.ceil(visibleTransactions.length / pageSize));
  const pagedTransactions = useMemo(
    () => visibleTransactions.slice((page - 1) * pageSize, page * pageSize),
    [visibleTransactions, page, pageSize],
  );

  useEffect(() => {
    setPage(1);
  }, [statusFilter, columnFilters, columnSort]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const selectedIndex = pagedTransactions.findIndex((tx) => tx.id === selectedId);
  const selectedTx = selectedIndex >= 0 ? pagedTransactions[selectedIndex] : null;
  const openRow = useCallback(
    (index: number) => setSelectedId(pagedTransactions[index]?.id ?? null),
    [pagedTransactions],
  );
  useRowKeys(pagedTransactions, selectedIndex, openRow, view === 'registrations');

  const STATUS_TABS = ['all', 'PENDING', 'PENDING_PAYMENT', 'ACTIVE', 'COMPLETED', 'CANCELLED'];
  const statusTabLabel = (v: string) =>
    v === 'all'
      ? t('common.all')
      : t(`transactions.statuses.${v}` as 'transactions.statuses.PENDING');
  const typeLabel = (type: string) => t(`transactions.types.${type}` as 'transactions.types.BUY');
  const statusLabel = (status: string) =>
    t(`transactions.statuses.${status}` as 'transactions.statuses.PENDING');

  const renderSortIcon = (column: TransactionColumn) => {
    if (columnSort.column !== column) return <ArrowUpDown className="h-4 w-4 ml-1" />;
    return columnSort.direction === 'asc' ? (
      <ArrowUp className="h-4 w-4 ml-1" />
    ) : (
      <ArrowDown className="h-4 w-4 ml-1" />
    );
  };

  if (!selectedCoop) return <p className="text-muted-foreground">{t('admin.selectCoop')}</p>;

  const dash = '-';
  const fmtDate = (d: string | null | undefined) =>
    d && !Number.isNaN(new Date(d).getTime()) ? new Date(d).toLocaleDateString(locale) : dash;
  const money = (n: number | null | undefined) =>
    formatCurrency(Number.isFinite(Number(n)) ? Number(n) : 0, locale);
  const tabValue = view === 'unmatched' ? 'unmatched' : statusFilter;

  return (
    <div>
      <PageHead title={t('transactions.title')} />
      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {successMessage && (
        <Alert className="mb-4">
          <AlertDescription>{successMessage}</AlertDescription>
        </Alert>
      )}

      <div className="mb-3 flex items-end justify-between gap-3">
        <Tabs
          className="min-w-0"
          value={tabValue}
          onValueChange={(v) => {
            if (v === 'unmatched') {
              setView('unmatched');
              setSelectedId(null);
              loadUnmatched();
            } else {
              setView('registrations');
              setStatusFilter(v);
            }
          }}
        >
          <TabsList aria-label={t('admin.transactions.filterByStatus')}>
            {STATUS_TABS.map((v) => (
              <TabsTrigger key={v} value={v}>
                {statusTabLabel(v)}
              </TabsTrigger>
            ))}
            <TabsTrigger value="unmatched">{t('admin.transactions.unmatchedPayments')}</TabsTrigger>
          </TabsList>
        </Tabs>
        {view === 'registrations' && !loading && transactions.length > 0 && (
          <span className="oc-num shrink-0 pb-2.5 text-[12.5px] text-muted-foreground max-[640px]:hidden">
            {visibleTransactions.length} {t('common.of')} {transactions.length}
          </span>
        )}
      </div>

      {/* ==================== REGISTRATIONS ==================== */}
      {view === 'registrations' &&
        (loading ? (
          <SkeletonRows rows={8} cols={5} />
        ) : transactions.length === 0 ? (
          <EmptyState icon={<ArrowLeftRight className="h-5 w-5" />} title={t('common.noResults')} />
        ) : (
          <>
            {/* Phone: 64px list rows that open the bottom sheet */}
            <ul className="oc-only-mobile m-0 list-none flex-col p-0">
              {pagedTransactions.map((tx, i) => (
                <li
                  key={tx.id}
                  {...rowProps(i, tx.id === selectedId, openRow)}
                  className="flex min-h-[64px] cursor-pointer items-center gap-3 border-b border-[var(--oc-border-subtle)] py-2 aria-selected:bg-[var(--oc-row-selected)]"
                >
                  <span className="oc-av" aria-hidden>
                    {initials(getName(tx.shareholder))}
                  </span>
                  <div className="min-w-0 flex-1">
                    <b className="block truncate text-base font-medium">
                      {getName(tx.shareholder)}
                    </b>
                    <small className="block truncate text-[13px] text-muted-foreground">
                      {typeLabel(tx.type)} · {tx.quantity} · {fmtDate(tx.createdAt)}
                    </small>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="oc-num text-[15px] font-semibold">
                      {money(tx.totalAmount)}
                    </span>
                    <StatusPill tone={statusTone(tx.status)} small>
                      {statusLabel(tx.status)}
                    </StatusPill>
                  </div>
                </li>
              ))}
              {visibleTransactions.length === 0 && (
                <li className="py-6 text-center text-muted-foreground">{t('common.noResults')}</li>
              )}
            </ul>

            <div className="max-[640px]:hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setColumnSort((prev) => toggleColumnSort(prev, 'shareholder'))
                        }
                      >
                        {t('admin.shareholders.shareholder')}
                        {renderSortIcon('shareholder')}
                      </Button>
                    </TableHead>
                    <TableHead className="opt">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'type'))}
                      >
                        {t('transactions.typeLabel')}
                        {renderSortIcon('type')}
                      </Button>
                    </TableHead>
                    <TableHead className="text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="ml-auto"
                        onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'quantity'))}
                      >
                        {t('shares.quantity')}
                        {renderSortIcon('quantity')}
                      </Button>
                    </TableHead>
                    <TableHead className="text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="ml-auto"
                        onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'amount'))}
                      >
                        {t('common.amount')}
                        {renderSortIcon('amount')}
                      </Button>
                    </TableHead>
                    <TableHead>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'status'))}
                      >
                        {t('common.status')}
                        {renderSortIcon('status')}
                      </Button>
                    </TableHead>
                    <TableHead>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setColumnSort((prev) => toggleColumnSort(prev, 'registrationDate'))
                        }
                      >
                        {t('transactions.registrationDate')}
                        {renderSortIcon('registrationDate')}
                      </Button>
                    </TableHead>
                    <TableHead>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setColumnSort((prev) => toggleColumnSort(prev, 'paymentDate'))
                        }
                      >
                        {t('payments.paymentDate')}
                        {renderSortIcon('paymentDate')}
                      </Button>
                    </TableHead>
                  </TableRow>
                  <TableRow>
                    <TableHead>
                      <Input
                        value={columnFilters.shareholder || ''}
                        onChange={(e) =>
                          setColumnFilters((prev) => ({ ...prev, shareholder: e.target.value }))
                        }
                        placeholder={t('common.filter')}
                        className="h-8"
                      />
                    </TableHead>
                    <TableHead className="opt">
                      <Input
                        value={columnFilters.type || ''}
                        onChange={(e) =>
                          setColumnFilters((prev) => ({ ...prev, type: e.target.value }))
                        }
                        placeholder={t('common.filter')}
                        className="h-8"
                      />
                    </TableHead>
                    <TableHead>
                      <Input
                        value={columnFilters.quantity || ''}
                        onChange={(e) =>
                          setColumnFilters((prev) => ({ ...prev, quantity: e.target.value }))
                        }
                        placeholder={t('common.filter')}
                        className="h-8"
                      />
                    </TableHead>
                    <TableHead>
                      <Input
                        value={columnFilters.amount || ''}
                        onChange={(e) =>
                          setColumnFilters((prev) => ({ ...prev, amount: e.target.value }))
                        }
                        placeholder={t('common.filter')}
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
                        className="h-8"
                      />
                    </TableHead>
                    <TableHead>
                      <Input
                        value={columnFilters.registrationDate || ''}
                        onChange={(e) =>
                          setColumnFilters((prev) => ({
                            ...prev,
                            registrationDate: e.target.value,
                          }))
                        }
                        placeholder={t('common.filter')}
                        className="h-8"
                      />
                    </TableHead>
                    <TableHead>
                      <Input
                        value={columnFilters.paymentDate || ''}
                        onChange={(e) =>
                          setColumnFilters((prev) => ({ ...prev, paymentDate: e.target.value }))
                        }
                        placeholder={t('common.filter')}
                        className="h-8"
                      />
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pagedTransactions.map((tx, i) => {
                    const payDate = getPaymentDate(tx);
                    return (
                      <TableRow key={tx.id} {...rowProps(i, tx.id === selectedId, openRow)}>
                        <TableCell>
                          <Who name={getName(tx.shareholder) || dash} sub={tx.shareClass?.name} />
                        </TableCell>
                        <TableCell className="opt">{typeLabel(tx.type)}</TableCell>
                        <TableCell className="text-right tabular-nums">{tx.quantity}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex flex-col items-end gap-0.5">
                            <span className="tabular-nums">{money(tx.totalAmount)}</span>
                            {tx.isSavings && tx.type === 'BUY' && tx.status !== 'COMPLETED' && (
                              <span className="text-xs text-muted-foreground">
                                {t('admin.transactions.savingsProgress', {
                                  paid: money(getTotalPaid(tx)),
                                  total: money(tx.totalAmount),
                                })}
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <StatusPill tone={statusTone(tx.status)}>
                            {statusLabel(tx.status)}
                          </StatusPill>
                        </TableCell>
                        <TableCell>{fmtDate(tx.createdAt)}</TableCell>
                        <TableCell>
                          {tx.status === 'COMPLETED' && editingDateId === tx.id ? (
                            <Input
                              type="date"
                              className="w-36 h-8"
                              defaultValue={
                                payDate ? new Date(payDate).toISOString().split('T')[0] : ''
                              }
                              autoFocus
                              onBlur={(e) => {
                                if (e.target.value) handleInlineDateSave(tx.id, e.target.value);
                                else setEditingDateId(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                                if (e.key === 'Escape') setEditingDateId(null);
                              }}
                            />
                          ) : (
                            <span
                              className={
                                tx.status === 'COMPLETED' ? 'cursor-pointer hover:underline' : ''
                              }
                              onClick={() => tx.status === 'COMPLETED' && setEditingDateId(tx.id)}
                            >
                              {fmtDate(payDate)}
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            {visibleTransactions.length === 0 && (
              <p className="text-muted-foreground text-center py-8 max-[640px]:hidden">
                {t('common.noResults')}
              </p>
            )}

            {totalPages > 1 && (
              <div className="mt-4 flex items-center justify-between">
                <p className="text-sm text-muted-foreground">
                  {t('common.showing')} {(page - 1) * pageSize + 1}-
                  {Math.min(page * pageSize, visibleTransactions.length)} {t('common.of')}{' '}
                  {visibleTransactions.length}
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page === 1}
                    onClick={() => setPage(page - 1)}
                    aria-label={t('appShell.pages.previousPage')}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() => setPage(page + 1)}
                    aria-label={t('appShell.pages.nextPage')}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </>
        ))}

      {/* ==================== UNMATCHED PAYMENTS ==================== */}
      {view === 'unmatched' &&
        (unmatchedLoading ? (
          <SkeletonRows rows={6} cols={4} />
        ) : unmatchedTxs.length === 0 ? (
          <EmptyState
            icon={<Link2 className="h-5 w-5" />}
            title={t('admin.transactions.noUnmatchedPayments')}
          />
        ) : (
          <>
            <ul className="oc-only-mobile m-0 list-none flex-col p-0">
              {unmatchedTxs.map((utx) => (
                <li
                  key={utx.id}
                  className="flex min-h-[64px] items-center gap-3 border-b border-[var(--oc-border-subtle)] py-2"
                >
                  <div className="min-w-0 flex-1">
                    <b className="block truncate text-base font-medium">
                      {utx.counterparty || dash}
                    </b>
                    <small className="oc-mono block truncate text-[13px] text-muted-foreground">
                      {utx.ogmCode || utx.referenceText || dash}
                    </small>
                    <small className="block text-[13px] text-muted-foreground">
                      {fmtDate(utx.date)}
                    </small>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="oc-num text-[15px] font-semibold">{money(utx.amount)}</span>
                    <Button variant="outline" size="sm" onClick={() => openMatchDialog(utx.id)}>
                      <Link2 className="h-4 w-4" aria-hidden />
                      {t('admin.transactions.matchToRegistration')}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
            <div className="max-[640px]:hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('common.date')}</TableHead>
                    <TableHead className="text-right">{t('common.amount')}</TableHead>
                    <TableHead>{t('admin.transactions.counterparty')}</TableHead>
                    <TableHead>{t('admin.transactions.reference')}</TableHead>
                    <TableHead>{t('common.actions')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {unmatchedTxs.map((utx) => (
                    <TableRow key={utx.id}>
                      <TableCell>{fmtDate(utx.date)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(utx.amount)}</TableCell>
                      <TableCell>{utx.counterparty || dash}</TableCell>
                      <TableCell>
                        <span className="oc-mono text-xs">
                          {utx.ogmCode || utx.referenceText || dash}
                        </span>
                      </TableCell>
                      <TableCell>
                        <Button variant="ghost" size="sm" onClick={() => openMatchDialog(utx.id)}>
                          <Link2 className="h-4 w-4" aria-hidden />
                          {t('admin.transactions.matchToRegistration')}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        ))}

      {/* Payment Details Dialog */}
      <Dialog open={paymentOpen} onOpenChange={setPaymentOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {paymentDetails?.direction === 'outgoing'
                ? t('admin.transactions.payRefund')
                : t('admin.transactions.paymentInfo')}
            </DialogTitle>
            <DialogDescription>
              {paymentDetails?.direction === 'outgoing'
                ? t('admin.transactions.scanToPayRefund')
                : t('admin.transactions.scanToPay')}
            </DialogDescription>
          </DialogHeader>
          {paymentDetails && (
            <div className="space-y-4">
              {paymentDetails.iban ? (
                <div className="flex justify-center">
                  <EpcQrCode
                    bic={paymentDetails.bic}
                    beneficiaryName={paymentDetails.beneficiaryName}
                    iban={paymentDetails.iban}
                    amount={paymentDetails.amount}
                    reference={paymentDetails.ogmCode}
                    unstructured={
                      paymentDetails.direction === 'outgoing'
                        ? t('payments.shareRefund', { quantity: paymentDetails.quantity ?? '' })
                        : t('payments.sharePurchase', { quantity: paymentDetails.quantity ?? '' })
                    }
                    label={
                      paymentDetails.direction === 'outgoing'
                        ? t('payments.shareRefund', { quantity: paymentDetails.quantity ?? '' })
                        : t('payments.sharePurchase', { quantity: paymentDetails.quantity ?? '' })
                    }
                  />
                </div>
              ) : (
                <Alert variant="destructive">
                  <AlertDescription>
                    {paymentDetails.bankDetailsHidden
                      ? t('admin.transactions.bankDetailsHidden')
                      : t('admin.transactions.missingBankDetails')}
                  </AlertDescription>
                </Alert>
              )}
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{t('payments.beneficiary')}</span>
                  <span className="font-medium">{paymentDetails.beneficiaryName}</span>
                </div>
                {paymentDetails.iban && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t('payments.iban')}</span>
                    <span className="font-mono text-xs">{formatIban(paymentDetails.iban)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{t('common.amount')}</span>
                  <span className="font-medium tabular-nums">
                    {formatCurrency(paymentDetails.amount, locale)}
                  </span>
                </div>
                {paymentDetails.ogmCode && (
                  <div className="flex justify-between items-center">
                    <span className="text-muted-foreground">{t('payments.ogmCode')}</span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-xs">{paymentDetails.ogmCode}</span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(paymentDetails.ogmCode!);
                          setCopiedOgm(true);
                          setTimeout(() => setCopiedOgm(false), 2000);
                        }}
                        className="text-muted-foreground hover:text-foreground transition-colors"
                        aria-label="Copy reference"
                      >
                        {copiedOgm ? (
                          <Check className="h-3.5 w-3.5 text-success" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
              {paymentTxStatus === 'PENDING_PAYMENT' && (
                <div className="space-y-2">
                  <label className="text-sm font-medium">{t('payments.paymentDate')}</label>
                  <DatePicker
                    value={paymentBankDate}
                    onChange={(val) => setPaymentBankDate(val || '')}
                  />
                </div>
              )}
              <DialogFooter>
                {paymentTxStatus === 'PENDING_PAYMENT' && (
                  <Button onClick={handleComplete} disabled={completing}>
                    {completing ? t('common.loading') : t('admin.transactions.markComplete')}
                  </Button>
                )}
                <Button variant="outline" onClick={() => setPaymentOpen(false)}>
                  {paymentTxStatus === 'PENDING_PAYMENT' ? t('common.cancel') : t('common.close')}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Reject Transaction Dialog */}
      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('transactions.rejectReason')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <Textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder={t('transactions.rejectReason')}
              rows={3}
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => setRejectOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button variant="destructive" onClick={handleReject} disabled={!rejectReason.trim()}>
                {t('transactions.reject')}
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* Cancel Transaction Dialog */}
      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('admin.transactions.cancelTransaction')}</DialogTitle>
            <DialogDescription>
              {t('admin.transactions.cancelTransactionDescription')}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder={t('admin.transactions.cancelReasonPlaceholder')}
              rows={3}
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => setCancelOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button variant="destructive" onClick={handleCancel}>
                {t('admin.transactions.confirmCancel')}
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* Match Bank Transaction Dialog */}
      <Dialog open={matchOpen} onOpenChange={setMatchOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('admin.transactions.matchToRegistration')}</DialogTitle>
            <DialogDescription>{t('admin.transactions.selectRegistration')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Input
              placeholder={t('common.search')}
              value={matchSearch}
              onChange={(e) => setMatchSearch(e.target.value)}
            />
            {matchLoading ? (
              <div className="flex justify-center py-4">
                <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" />
              </div>
            ) : filteredMatchRegistrations.length === 0 ? (
              <p className="text-muted-foreground text-center py-4">{t('common.noResults')}</p>
            ) : (
              <div className="max-h-[300px] overflow-y-auto space-y-2">
                {filteredMatchRegistrations.map((reg) => (
                  <button
                    key={reg.id}
                    onClick={() => handleMatch(reg.id)}
                    disabled={matching}
                    className="w-full text-left p-3 rounded-md border hover:bg-accent transition-colors disabled:opacity-50"
                  >
                    <div className="flex justify-between items-start">
                      <div>
                        <p className="font-medium text-sm">{getName(reg.shareholder)}</p>
                        <p className="text-xs text-muted-foreground">
                          {reg.shareClass?.name && `${reg.shareClass.name} - `}
                          {reg.quantity} {t('shares.quantity').toLowerCase()}
                        </p>
                        {reg.ogmCode && (
                          <p className="text-xs font-mono text-muted-foreground mt-0.5">
                            {reg.ogmCode}
                          </p>
                        )}
                      </div>
                      <div className="text-right">
                        <p className="font-medium text-sm tabular-nums">
                          {formatCurrency(Number(reg.totalAmount), locale)}
                        </p>
                        <StatusPill tone={statusTone(reg.status)} small>
                          {statusLabel(reg.status)}
                        </StatusPill>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Add Payment Dialog */}
      <Dialog open={addPaymentOpen} onOpenChange={setAddPaymentOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('admin.transactions.addPayment')}</DialogTitle>
            <DialogDescription>{t('admin.transactions.addPaymentDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1">
              <label className="text-sm font-medium">{t('admin.transactions.paymentAmount')}</label>
              <Input
                type="number"
                step="0.01"
                min="0.01"
                placeholder={t('admin.transactions.paymentAmountPlaceholder')}
                value={addPaymentAmount}
                onChange={(e) => setAddPaymentAmount(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium">{t('payments.paymentDate')}</label>
              <Input
                type="date"
                value={addPaymentDate}
                onChange={(e) => setAddPaymentDate(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddPaymentOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              onClick={handleAddPayment}
              disabled={addingPayment || !addPaymentAmount || !addPaymentDate}
            >
              {t('admin.transactions.confirmAddPayment')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Inspector
        open={view === 'registrations' && !!selectedTx}
        onClose={() => setSelectedId(null)}
        placeholder={t('appShell.selectRow')}
      >
        {selectedTx && (
          <>
            <InspectorHead
              initials={initials(getName(selectedTx.shareholder))}
              title={getName(selectedTx.shareholder) || dash}
              sub={`${typeLabel(selectedTx.type)} · ${fmtDate(selectedTx.createdAt)}`}
              onClose={() => setSelectedId(null)}
            />
            <div className="oc-ins-status">
              <StatusPill tone={statusTone(selectedTx.status)}>
                {statusLabel(selectedTx.status)}
              </StatusPill>
            </div>
            <InspectorSection title={t('appShell.pages.transaction')}>
              <dl className="oc-kv">
                <div>
                  <dt>{t('transactions.typeLabel')}</dt>
                  <dd>{typeLabel(selectedTx.type)}</dd>
                </div>
                {selectedTx.shareClass?.name && (
                  <div>
                    <dt>{t('appShell.pages.shareClass')}</dt>
                    <dd>{selectedTx.shareClass.name}</dd>
                  </div>
                )}
                <div>
                  <dt>{t('shares.quantity')}</dt>
                  <dd className="oc-num">{selectedTx.quantity}</dd>
                </div>
                <div>
                  <dt>{t('appShell.pages.pricePerShare')}</dt>
                  <dd className="oc-num">{money(selectedTx.pricePerShare)}</dd>
                </div>
                <div>
                  <dt>{t('common.amount')}</dt>
                  <dd className="oc-num">{money(selectedTx.totalAmount)}</dd>
                </div>
                {selectedTx.isSavings && selectedTx.type === 'BUY' && (
                  <div>
                    <dt>{t('appShell.pages.paid')}</dt>
                    <dd className="oc-num">{money(getTotalPaid(selectedTx))}</dd>
                  </div>
                )}
                {selectedTx.ogmCode && (
                  <div>
                    <dt>{t('admin.transactions.reference')}</dt>
                    <dd className="oc-mono">{selectedTx.ogmCode}</dd>
                  </div>
                )}
                <div>
                  <dt>{t('transactions.registrationDate')}</dt>
                  <dd>{fmtDate(selectedTx.createdAt)}</dd>
                </div>
                <div>
                  <dt>{t('payments.paymentDate')}</dt>
                  <dd>{fmtDate(getPaymentDate(selectedTx))}</dd>
                </div>
              </dl>
            </InspectorSection>
            <div className="oc-ins-actions">
              {selectedTx.status === 'PENDING' && (
                <Button variant="outline" onClick={() => handleApprove(selectedTx.id)}>
                  <Check className="h-4 w-4" aria-hidden />
                  {t('transactions.approve')}
                </Button>
              )}
              {canShowPayment(selectedTx) && (
                <Button
                  variant="outline"
                  onClick={() => showPaymentDetails(selectedTx.id, selectedTx.status)}
                >
                  {selectedTx.type === 'SELL' ? (
                    <CreditCard className="h-4 w-4" aria-hidden />
                  ) : (
                    <QrCode className="h-4 w-4" aria-hidden />
                  )}
                  {selectedTx.type === 'SELL'
                    ? t('admin.transactions.payRefund')
                    : t('admin.transactions.paymentInfo')}
                </Button>
              )}
              {canAddPayment(selectedTx) && (
                <Button variant="outline" onClick={() => openAddPaymentDialog(selectedTx)}>
                  <PlusCircle className="h-4 w-4" aria-hidden />
                  {t('admin.transactions.addPayment')}
                </Button>
              )}
              <Button variant="ghost" asChild>
                <Link href={`/dashboard/admin/shareholders/${selectedTx.shareholder.id}`}>
                  {t('admin.shareholders.viewDetails')}
                </Link>
              </Button>
              {selectedTx.status === 'PENDING' && (
                <Button variant="ghost" onClick={() => openRejectDialog(selectedTx.id)}>
                  <X className="h-4 w-4" aria-hidden />
                  {t('transactions.reject')}
                </Button>
              )}
              {['PENDING', 'PENDING_PAYMENT'].includes(selectedTx.status) && (
                <Button variant="ghost" onClick={() => openCancelDialog(selectedTx.id)}>
                  <Ban className="h-4 w-4" aria-hidden />
                  {t('admin.transactions.cancelTransaction')}
                </Button>
              )}
            </div>
          </>
        )}
      </Inspector>
    </div>
  );
}
