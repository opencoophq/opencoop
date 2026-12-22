'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { api } from '@/lib/api';
import { useAdmin } from '@/contexts/admin-context';
import { useLocale } from '@/contexts/locale-context';
import { usePermissions } from '@/contexts/permissions-context';
import { Link } from '@/i18n/routing';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { DatePicker } from '@/components/ui/date-picker';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatCurrency } from '@opencoop/shared';
import { Loader2 } from 'lucide-react';
import { chargeCardActions } from '@/lib/charge-card-admin-actions';
import { ChargeCardDeliveryAddress, deliveryAddressLines } from '@/lib/charge-card-contact';

type CardStatus = 'REQUESTED' | 'PAID' | 'ACTIVE' | 'BLOCKED' | 'CANCELLED';
type Filter = 'ALL' | CardStatus | 'TODO';
type AdminAction = 'block' | 'unblock' | 'mark-lost' | 'provider-sync-done' | 'cancel';

type PaymentMethod = 'CASH' | 'BANK_TRANSFER' | 'OTHER';

const PAYMENT_METHODS: PaymentMethod[] = ['CASH', 'BANK_TRANSFER', 'OTHER'];

/** Today in Europe/Brussels (YYYY-MM-DD), the day the API checks paidAt against. */
function brusselsToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Brussels',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

const FILTERS: Filter[] = ['ALL', 'REQUESTED', 'PAID', 'ACTIVE', 'BLOCKED', 'CANCELLED', 'TODO'];

interface AdminChargeCard {
  id: string;
  label: string | null;
  status: CardStatus;
  blockReason: 'NO_SHARES' | 'LOST' | 'ADMIN' | null;
  ogmCode: string;
  cardNumber: string | null;
  feeInclVat: number;
  isReplacement: boolean;
  providerSyncNeeded: boolean;
  shareholderId: string;
  shareholderName: string;
  shareholderEmail: string | null;
  shareholderNumber: number | null;
  /** Shipping contact; null when masked (no canViewPII or canManageChargeCards) or not stored. */
  shareholderPhone: string | null;
  deliveryAddress: ChargeCardDeliveryAddress | null;
  totalPaid: number;
  waitingWorkingDays: number | null;
  overdue: boolean;
}

function queryFor(filter: Filter): string {
  if (filter === 'ALL') return '';
  if (filter === 'TODO') return '?todo=true';
  return `?status=${filter}`;
}

export default function AdminChargeCardsPage() {
  const t = useTranslations('chargeCards');
  const { locale } = useLocale();
  const { selectedCoop } = useAdmin();
  const { hasPermission } = usePermissions();
  // canManageShareholders allows every card action and the link to the shareholder.
  // canManageChargeCards allows only handing cards out: mark paid and issue.
  const canManageAll = hasPermission('canManageShareholders');
  const canHandOut = canManageAll || hasPermission('canManageChargeCards');
  const [filter, setFilter] = useState<Filter>('ALL');
  const [cards, setCards] = useState<AdminChargeCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [issuing, setIssuing] = useState<AdminChargeCard | null>(null);
  const [cardNumber, setCardNumber] = useState('');
  const [busy, setBusy] = useState(false);
  const [markingPaid, setMarkingPaid] = useState<AdminChargeCard | null>(null);
  const [paidAt, setPaidAt] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [paymentNote, setPaymentNote] = useState('');

  const load = useCallback(async () => {
    if (!selectedCoop) return;
    setLoading(true);
    try {
      setCards(
        await api<AdminChargeCard[]>(
          `/admin/coops/${selectedCoop.id}/charge-cards${queryFor(filter)}`,
        ),
      );
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('actionError'));
    } finally {
      setLoading(false);
    }
  }, [selectedCoop, filter, t]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (card: AdminChargeCard, action: AdminAction) => {
    if (!selectedCoop || !canManageAll) return;
    // A cancel on a card that already holds a payment doesn't refund it:
    // the coop must do that by hand outside OpenCoop. Warn before letting
    // the admin cancel that one; every other action keeps the plain confirm.
    const confirmMessage =
      action === 'cancel' && card.totalPaid > 0 ? t('admin.cancelPaidConfirm') : t('admin.confirm');
    if (!window.confirm(confirmMessage)) return;
    setBusy(true);
    try {
      await api(`/admin/coops/${selectedCoop.id}/charge-cards/${card.id}/${action}`, {
        method: 'POST',
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('actionError'));
    } finally {
      setBusy(false);
    }
  };

  const submitIssue = async () => {
    if (!selectedCoop || !issuing || !canHandOut) return;
    setBusy(true);
    try {
      await api(`/admin/coops/${selectedCoop.id}/charge-cards/${issuing.id}/issue`, {
        method: 'POST',
        body: { cardNumber },
      });
      setIssuing(null);
      setCardNumber('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('actionError'));
    } finally {
      setBusy(false);
    }
  };

  const openMarkPaid = (card: AdminChargeCard) => {
    setMarkingPaid(card);
    setPaidAt(brusselsToday());
    setPaymentMethod('CASH');
    setPaymentNote('');
  };

  const submitMarkPaid = async () => {
    if (!selectedCoop || !markingPaid || !canHandOut || !paidAt) return;
    setBusy(true);
    try {
      const note = paymentNote.trim();
      await api(`/admin/coops/${selectedCoop.id}/charge-cards/${markingPaid.id}/mark-paid`, {
        method: 'POST',
        body: { paidAt, method: paymentMethod, ...(note ? { note } : {}) },
      });
      setMarkingPaid(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('actionError'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">{t('admin.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('admin.subtitle')}</p>
        </div>
        <div className="w-64 space-y-1">
          <Label>{t('admin.filterLabel')}</Label>
          <Select value={filter} onValueChange={(value) => setFilter(value as Filter)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FILTERS.map((f) => (
                <SelectItem key={f} value={f}>
                  {t(`admin.filter.${f}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
            </div>
          ) : cards.length === 0 ? (
            <p className="py-12 text-center text-muted-foreground">{t('admin.empty')}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('admin.shareholder')}</TableHead>
                  <TableHead>{t('admin.label')}</TableHead>
                  <TableHead>{t('admin.status')}</TableHead>
                  <TableHead>{t('admin.ogm')}</TableHead>
                  <TableHead className="text-right">{t('admin.fee')}</TableHead>
                  <TableHead className="text-right">{t('admin.paid')}</TableHead>
                  <TableHead>{t('admin.cardNumber')}</TableHead>
                  <TableHead>{t('admin.waiting')}</TableHead>
                  {canHandOut && <TableHead>{t('admin.actions')}</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {cards.map((card) => {
                  const shown = new Set(chargeCardActions(card, { canManageAll, canHandOut }));
                  const addressLines = deliveryAddressLines(
                    card.deliveryAddress,
                    t('admin.addressBox'),
                  );
                  return (
                    <TableRow
                      key={card.id}
                      className={card.overdue ? 'bg-red-50 dark:bg-red-950/30' : undefined}
                    >
                      <TableCell>
                        {canManageAll && card.shareholderId ? (
                          <Link
                            href={`/dashboard/admin/shareholders/${card.shareholderId}`}
                            className="font-medium text-primary hover:underline"
                          >
                            {card.shareholderName || '—'}
                          </Link>
                        ) : (
                          <span className="font-medium">{card.shareholderName || '—'}</span>
                        )}
                        {(card.shareholderNumber != null || card.shareholderEmail) && (
                          <div className="text-xs text-muted-foreground">
                            {card.shareholderNumber != null && (
                              <span>#{card.shareholderNumber}</span>
                            )}
                            {card.shareholderNumber != null && card.shareholderEmail && ' · '}
                            {card.shareholderEmail && <span>{card.shareholderEmail}</span>}
                          </div>
                        )}
                        {(card.shareholderPhone || addressLines.length > 0) && (
                          <div className="mt-1 text-xs text-muted-foreground">
                            {card.shareholderPhone && (
                              <div>
                                <a
                                  href={`tel:${card.shareholderPhone.replace(/\s+/g, '')}`}
                                  className="hover:underline"
                                >
                                  {card.shareholderPhone}
                                </a>
                              </div>
                            )}
                            {addressLines.map((line) => (
                              <div key={line}>{line}</div>
                            ))}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        {card.label || '—'}
                        {card.isReplacement && (
                          <Badge variant="outline" className="ml-2">
                            {t('replacement')}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          <Badge
                            variant={
                              card.status === 'BLOCKED'
                                ? 'destructive'
                                : card.status === 'ACTIVE'
                                  ? 'default'
                                  : 'secondary'
                            }
                          >
                            {t(`status.${card.status}`)}
                            {card.blockReason ? ` · ${t(`blockReason.${card.blockReason}`)}` : ''}
                          </Badge>
                          {card.providerSyncNeeded && (
                            <Badge variant="outline">{t('admin.todo')}</Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{card.ogmCode}</TableCell>
                      <TableCell className="text-right">
                        {formatCurrency(card.feeInclVat, locale)}
                      </TableCell>
                      <TableCell className="text-right">
                        {formatCurrency(card.totalPaid, locale)}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{card.cardNumber ?? '—'}</TableCell>
                      <TableCell>
                        {card.waitingWorkingDays === null ? (
                          '—'
                        ) : (
                          <span
                            className={
                              card.overdue
                                ? 'font-medium text-red-700 dark:text-red-400'
                                : undefined
                            }
                          >
                            {t('admin.workingDays', { days: card.waitingWorkingDays })}
                            {card.overdue ? ` · ${t('admin.overdue')}` : ''}
                          </span>
                        )}
                      </TableCell>
                      {canHandOut && (
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {shown.has('mark-paid') && (
                              <Button size="sm" disabled={busy} onClick={() => openMarkPaid(card)}>
                                {t('admin.markPaid')}
                              </Button>
                            )}
                            {shown.has('issue') && (
                              <Button
                                size="sm"
                                disabled={busy}
                                onClick={() => {
                                  setIssuing(card);
                                  setCardNumber('');
                                }}
                              >
                                {t('admin.issue')}
                              </Button>
                            )}
                            {shown.has('block') && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() => act(card, 'block')}
                              >
                                {t('admin.block')}
                              </Button>
                            )}
                            {shown.has('unblock') && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() => act(card, 'unblock')}
                              >
                                {t('admin.unblock')}
                              </Button>
                            )}
                            {shown.has('mark-lost') && (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => act(card, 'mark-lost')}
                              >
                                {t('admin.markLost')}
                              </Button>
                            )}
                            {shown.has('cancel') && (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => act(card, 'cancel')}
                              >
                                {t('admin.cancel')}
                              </Button>
                            )}
                            {shown.has('provider-sync-done') && (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={busy}
                                onClick={() => act(card, 'provider-sync-done')}
                              >
                                {t('admin.syncDone')}
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={canHandOut && issuing !== null}
        onOpenChange={(open) => !open && setIssuing(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('admin.issueTitle')}</DialogTitle>
            <DialogDescription>{t('admin.issueDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="charge-card-number">{t('admin.cardNumber')}</Label>
            <Input
              id="charge-card-number"
              maxLength={64}
              value={cardNumber}
              onChange={(e) => setCardNumber(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button onClick={submitIssue} disabled={busy || cardNumber.trim() === ''}>
              {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {t('admin.issueSubmit')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={canHandOut && markingPaid !== null}
        onOpenChange={(open) => !open && setMarkingPaid(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('admin.markPaidTitle')}</DialogTitle>
            <DialogDescription>{t('admin.markPaidDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>{t('admin.paidAt')}</Label>
              <DatePicker
                value={paidAt}
                onChange={(value) => setPaidAt(value ?? '')}
                maxDate={new Date(`${brusselsToday()}T00:00:00`)}
              />
            </div>
            <div className="space-y-2">
              <Label>{t('admin.paymentMethod')}</Label>
              <Select
                value={paymentMethod}
                onValueChange={(value) => setPaymentMethod(value as PaymentMethod)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAYMENT_METHODS.map((m) => (
                    <SelectItem key={m} value={m}>
                      {t(`admin.paymentMethods.${m}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="charge-card-payment-note">{t('admin.paymentNote')}</Label>
              <Textarea
                id="charge-card-payment-note"
                maxLength={500}
                value={paymentNote}
                onChange={(e) => setPaymentNote(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button onClick={submitMarkPaid} disabled={busy || !paidAt || paidAt > brusselsToday()}>
              {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {t('admin.markPaidSubmit')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
