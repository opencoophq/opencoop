'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useAdmin } from '@/contexts/admin-context';
import { useLocale } from '@/contexts/locale-context';
import { Card, CardContent } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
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
} from 'lucide-react';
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
  const [page, setPage] = useState(1);
  const [columnFilters, setColumnFilters] = useState<Partial<Record<TransactionColumn, string>>>({});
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

  const renderSortIcon = (column: TransactionColumn) => {
    if (columnSort.column !== column) return <ArrowUpDown className="h-4 w-4 ml-1" />;
    return columnSort.direction === 'asc' ? (
      <ArrowUp className="h-4 w-4 ml-1" />
    ) : (
      <ArrowDown className="h-4 w-4 ml-1" />
    );
  };

  if (!selectedCoop) return <p className="text-muted-foreground">{t('admin.selectCoop')}</p>;

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">{t('transactions.title')}</h1>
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

      <Tabs defaultValue="registrations" onValueChange={(v) => {
        if (v === 'unmatched') loadUnmatched();
      }}>
        <TabsList className="mb-4">
          <TabsTrigger value="registrations">
            {t('admin.transactions.allTransactions')}
          </TabsTrigger>
          <TabsTrigger value="unmatched">
            {t('admin.transactions.unmatchedPayments')}
          </TabsTrigger>
        </TabsList>

        {/* ==================== REGISTRATIONS TAB ==================== */}
        <TabsContent value="registrations">
          <Card>
            <CardContent className="pt-6">
              <div className="mb-4">
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="w-[180px]">
                    <SelectValue placeholder={t('common.status')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t('common.all')}</SelectItem>
                    <SelectItem value="PENDING">{t('transactions.statuses.PENDING')}</SelectItem>
                    <SelectItem value="PENDING_PAYMENT">
                      {t('transactions.statuses.PENDING_PAYMENT')}
                    </SelectItem>
                    <SelectItem value="ACTIVE">{t('transactions.statuses.ACTIVE')}</SelectItem>
                    <SelectItem value="COMPLETED">
                      {t('transactions.statuses.COMPLETED')}
                    </SelectItem>
                    <SelectItem value="CANCELLED">
                      {t('transactions.statuses.CANCELLED')}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {loading ? (
                <div className="flex justify-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
                </div>
              ) : transactions.length === 0 ? (
                <p className="text-muted-foreground text-center py-8">{t('common.noResults')}</p>
              ) : (
                <>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>
                          <Button variant="ghost" size="sm" onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'shareholder'))}>
                            {t('admin.shareholders.shareholder')}
                            {renderSortIcon('shareholder')}
                          </Button>
                        </TableHead>
                        <TableHead>
                          <Button variant="ghost" size="sm" onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'type'))}>
                            {t('transactions.typeLabel')}
                            {renderSortIcon('type')}
                          </Button>
                        </TableHead>
                        <TableHead className="text-right">
                          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'quantity'))}>
                            {t('shares.quantity')}
                            {renderSortIcon('quantity')}
                          </Button>
                        </TableHead>
                        <TableHead className="text-right">
                          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'amount'))}>
                            {t('common.amount')}
                            {renderSortIcon('amount')}
                          </Button>
                        </TableHead>
                        <TableHead>
                          <Button variant="ghost" size="sm" onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'registrationDate'))}>
                            {t('transactions.registrationDate')}
                            {renderSortIcon('registrationDate')}
                          </Button>
                        </TableHead>
                        <TableHead>
                          <Button variant="ghost" size="sm" onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'paymentDate'))}>
                            {t('payments.paymentDate')}
                            {renderSortIcon('paymentDate')}
                          </Button>
                        </TableHead>
                        <TableHead>
                          <Button variant="ghost" size="sm" onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'status'))}>
                            {t('common.status')}
                            {renderSortIcon('status')}
                          </Button>
                        </TableHead>
                        <TableHead>{t('common.actions')}</TableHead>
                      </TableRow>
                      <TableRow>
                        <TableHead>
                          <Input
                            value={columnFilters.shareholder || ''}
                            onChange={(e) => setColumnFilters((prev) => ({ ...prev, shareholder: e.target.value }))}
                            placeholder={t('common.filter')}
                            className="h-8"
                          />
                        </TableHead>
                        <TableHead>
                          <Input
                            value={columnFilters.type || ''}
                            onChange={(e) => setColumnFilters((prev) => ({ ...prev, type: e.target.value }))}
                            placeholder={t('common.filter')}
                            className="h-8"
                          />
                        </TableHead>
                        <TableHead>
                          <Input
                            value={columnFilters.quantity || ''}
                            onChange={(e) => setColumnFilters((prev) => ({ ...prev, quantity: e.target.value }))}
                            placeholder={t('common.filter')}
                            className="h-8"
                          />
                        </TableHead>
                        <TableHead>
                          <Input
                            value={columnFilters.amount || ''}
                            onChange={(e) => setColumnFilters((prev) => ({ ...prev, amount: e.target.value }))}
                            placeholder={t('common.filter')}
                            className="h-8"
                          />
                        </TableHead>
                        <TableHead>
                          <Input
                            value={columnFilters.registrationDate || ''}
                            onChange={(e) => setColumnFilters((prev) => ({ ...prev, registrationDate: e.target.value }))}
                            placeholder={t('common.filter')}
                            className="h-8"
                          />
                        </TableHead>
                        <TableHead>
                          <Input
                            value={columnFilters.paymentDate || ''}
                            onChange={(e) => setColumnFilters((prev) => ({ ...prev, paymentDate: e.target.value }))}
                            placeholder={t('common.filter')}
                            className="h-8"
                          />
                        </TableHead>
                        <TableHead>
                          <Input
                            value={columnFilters.status || ''}
                            onChange={(e) => setColumnFilters((prev) => ({ ...prev, status: e.target.value }))}
                            placeholder={t('common.filter')}
                            className="h-8"
                          />
                        </TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pagedTransactions.map((tx) => {
                        const payDate = getPaymentDate(tx);
                        return (
                        <TableRow key={tx.id}>
                          <TableCell className="font-medium">
                            <Link
                              href={`/dashboard/admin/shareholders/${tx.shareholder.id}`}
                              className="hover:underline"
                            >
                              {getName(tx.shareholder)}
                            </Link>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline">{t(`transactions.types.${tx.type}`)}</Badge>
                          </TableCell>
                          <TableCell className="text-right">{tx.quantity}</TableCell>
                          <TableCell className="text-right">
                            <div className="flex flex-col items-end gap-0.5">
                              <span className="tabular-nums">{formatCurrency(Number(tx.totalAmount), locale)}</span>
                              {tx.isSavings && tx.type === 'BUY' && tx.status !== 'COMPLETED' && (
                                <span className="text-xs text-muted-foreground">
                                  {t('admin.transactions.savingsProgress', {
                                    paid: formatCurrency(getTotalPaid(tx), locale),
                                    total: formatCurrency(Number(tx.totalAmount), locale),
                                  })}
                                </span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            {new Date(tx.createdAt).toLocaleDateString(locale)}
                          </TableCell>
                          <TableCell>
                            {tx.status === 'COMPLETED' && editingDateId === tx.id ? (
                              <Input
                                type="date"
                                className="w-36 h-8"
                                defaultValue={payDate ? new Date(payDate).toISOString().split('T')[0] : ''}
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
                                className={tx.status === 'COMPLETED' ? 'cursor-pointer hover:underline' : ''}
                                onClick={() => tx.status === 'COMPLETED' && setEditingDateId(tx.id)}
                              >
                                {payDate ? new Date(payDate).toLocaleDateString(locale) : '-'}
                              </span>
                            )}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={
                                tx.status === 'COMPLETED' || tx.status === 'ACTIVE'
                                  ? 'default'
                                  : tx.status === 'PENDING'
                                    ? 'secondary'
                                    : tx.status === 'CANCELLED'
                                      ? 'destructive'
                                      : 'outline'
                              }
                            >
                              {t(`transactions.statuses.${tx.status}`)}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <div className="flex gap-1">
                              {tx.status === 'PENDING' && (
                                <>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => handleApprove(tx.id)}
                                  >
                                    <Check className="h-4 w-4 text-green-600" />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => openRejectDialog(tx.id)}
                                  >
                                    <X className="h-4 w-4 text-red-600" />
                                  </Button>
                                </>
                              )}
                              {['PENDING', 'PENDING_PAYMENT'].includes(tx.status) && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => openCancelDialog(tx.id)}
                                  title={t('admin.transactions.cancelTransaction')}
                                >
                                  <Ban className="h-4 w-4 text-orange-600" />
                                </Button>
                              )}
                              {canShowPayment(tx) && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => showPaymentDetails(tx.id, tx.status)}
                                  title={
                                    tx.type === 'SELL'
                                      ? t('admin.transactions.payRefund')
                                      : t('admin.transactions.paymentInfo')
                                  }
                                >
                                  {tx.type === 'SELL' ? (
                                    <CreditCard className="h-4 w-4 text-blue-600" />
                                  ) : (
                                    <QrCode className="h-4 w-4 text-blue-600" />
                                  )}
                                </Button>
                              )}
                              {canAddPayment(tx) && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => openAddPaymentDialog(tx)}
                                  title={t('admin.transactions.addPayment')}
                                >
                                  <PlusCircle className="h-4 w-4 text-green-600" />
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>

                  {visibleTransactions.length === 0 && (
                    <p className="text-muted-foreground text-center py-8">{t('common.noResults')}</p>
                  )}

                  {totalPages > 1 && (
                    <div className="flex items-center justify-between mt-4">
                      <p className="text-sm text-muted-foreground">
                        {t('common.showing')} {(page - 1) * pageSize + 1}-
                        {Math.min(page * pageSize, visibleTransactions.length)} {t('common.of')} {visibleTransactions.length}
                      </p>
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={page === 1}
                          onClick={() => setPage(page - 1)}
                        >
                          <ChevronLeft className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={page >= totalPages}
                          onClick={() => setPage(page + 1)}
                        >
                          <ChevronRight className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ==================== UNMATCHED PAYMENTS TAB ==================== */}
        <TabsContent value="unmatched">
          <Card>
            <CardContent className="pt-6">
              {unmatchedLoading ? (
                <div className="flex justify-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
                </div>
              ) : unmatchedTxs.length === 0 ? (
                <p className="text-muted-foreground text-center py-8">
                  {t('admin.transactions.noUnmatchedPayments')}
                </p>
              ) : (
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
                        <TableCell>
                          {new Date(utx.date).toLocaleDateString(locale)}
                        </TableCell>
                        <TableCell className="text-right">
                          {formatCurrency(Number(utx.amount), locale)}
                        </TableCell>
                        <TableCell>{utx.counterparty || '-'}</TableCell>
                        <TableCell>
                          <span className="font-mono text-xs">
                            {utx.ogmCode || utx.referenceText || '-'}
                          </span>
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openMatchDialog(utx.id)}
                            title={t('admin.transactions.matchToRegistration')}
                          >
                            <Link2 className="h-4 w-4 text-blue-600" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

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
                    unstructured={paymentDetails.direction === 'outgoing' ? t('payments.shareRefund', { quantity: paymentDetails.quantity ?? '' }) : t('payments.sharePurchase', { quantity: paymentDetails.quantity ?? '' })}
                    label={paymentDetails.direction === 'outgoing' ? t('payments.shareRefund', { quantity: paymentDetails.quantity ?? '' }) : t('payments.sharePurchase', { quantity: paymentDetails.quantity ?? '' })}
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
                        {copiedOgm ? <Check className="h-3.5 w-3.5 text-green-500" /> : <Copy className="h-3.5 w-3.5" />}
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
              <Button
                variant="destructive"
                onClick={handleReject}
                disabled={!rejectReason.trim()}
              >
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
            <DialogDescription>{t('admin.transactions.cancelTransactionDescription')}</DialogDescription>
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
            <DialogDescription>
              {t('admin.transactions.selectRegistration')}
            </DialogDescription>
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
                        <Badge variant="outline" className="text-xs">
                          {t(`transactions.statuses.${reg.status}`)}
                        </Badge>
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

    </div>
  );
}
