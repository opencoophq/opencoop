'use client';

import { useEffect, useLayoutEffect, useState, useCallback, useRef } from 'react';
import { suggestMatch, type MatchTarget, type Suggestion } from '@/lib/bank-suggestion';
import { flushPendingWrite, registerPendingWrite } from '@/lib/pending-writes';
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
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { api, captureFreshSessionToken } from '@/lib/api';
import { isPlanLimitError } from '@/lib/plan-limit';
import { isSilentChargeCardsLoadFailure } from '@/lib/charge-cards-validation';
import { formatCurrency } from '@opencoop/shared';
import {
  Upload,
  Link2,
  RefreshCw,
  EyeOff,
  RotateCcw,
  Landmark,
  AlertCircle,
  Search,
} from 'lucide-react';
import {
  PageActions,
  Inspector,
  InspectorHead,
  InspectorSection,
  useToast,
} from '@/components/app/shell-context';
import {
  StatusPill,
  statusTone,
  Who,
  PageHead,
  EmptyState,
  SkeletonRows,
  initials,
} from '@/components/app/primitives';
import { useRowKeys, rowProps } from '@/components/app/use-row-keys';
import { CoopScoped } from '@/components/app/coop-scoped';

const BANK_PRESETS = [
  { id: 'belfius', name: 'Belfius' },
  { id: 'kbc', name: 'KBC' },
  { id: 'bnp', name: 'BNP Paribas Fortis' },
  { id: 'ing', name: 'ING' },
  { id: 'generic', name: 'Generic CSV' },
] as const;

/** Grace window (ms) in which a one-click match can still be taken back (DESIGN.md 4.10). */
const UNDO_WINDOW_MS = 6000;
// A confirmed match is sent within the undo window; its token must outlive that with room.
const SESSION_MIN_VALIDITY_MS = 60_000;

interface MatchedShareholder {
  firstName?: string | null;
  lastName?: string | null;
  companyName?: string | null;
}

interface MatchedRegistration {
  shareholder?: MatchedShareholder;
}

interface MatchedChargeCard {
  label: string | null;
  shareholder?: MatchedShareholder;
}

interface MatchedPayment {
  registration?: MatchedRegistration | null;
  chargeCard?: MatchedChargeCard | null;
}

interface BankTx {
  id: string;
  date: string;
  amount: number;
  counterparty: string | null;
  ogmCode: string | null;
  referenceText: string | null;
  pontoTransactionId?: string | null;
  matchStatus: string;
  matchedPayment?: MatchedPayment | null;
}

interface Registration {
  id: string;
  ogmCode: string | null;
  totalAmount: number;
  status: string;
  type: string;
  shareholder: {
    firstName: string | null;
    lastName: string | null;
    companyName: string | null;
  };
}

interface UnlinkedPayment {
  id: string;
  amount: number;
  bankDate: string;
  registration: {
    ogmCode: string | null;
    totalAmount: number;
    status: string;
    shareholder: MatchedShareholder & { companyName?: string | null };
  };
}

interface MatchableChargeCard {
  id: string;
  label: string | null;
  ogmCode: string;
  feeInclVat: number;
  totalPaid: number;
  shareholderName: string;
}

// The registrations list answers with `items`; `data` is read as a fallback for older builds.
type RegistrationList = { items?: Registration[]; data?: Registration[] };
const openRegistrations = (res: RegistrationList) =>
  (res.items ?? res.data ?? []).filter((registration) =>
    ['PENDING', 'PENDING_PAYMENT', 'ACTIVE'].includes(registration.status),
  );

const nameOf = (shareholder: MatchedShareholder | null | undefined) =>
  shareholder
    ? shareholder.companyName ||
      `${shareholder.firstName || ''} ${shareholder.lastName || ''}`.trim()
    : '';

// Every piece of state on this page belongs to one coop: a coop switch starts it afresh.
export default function BankImportPage() {
  return (
    <CoopScoped>
      <BankImport />
    </CoopScoped>
  );
}

function BankImport() {
  const t = useTranslations();
  const { selectedCoop } = useAdmin();
  const { locale } = useLocale();
  const showToast = useToast();
  const [transactions, setTransactions] = useState<BankTx[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState('belfius');
  const [matchDialogOpen, setMatchDialogOpen] = useState(false);
  const [matchingTx, setMatchingTx] = useState<BankTx | null>(null);
  const [registrations, setRegistrations] = useState<Registration[]>([]);
  const [matchCards, setMatchCards] = useState<MatchableChargeCard[]>([]);
  const [matchCardsError, setMatchCardsError] = useState('');
  const [unlinkedPayments, setUnlinkedPayments] = useState<UnlinkedPayment[]>([]);
  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [loadingPayments, setLoadingPayments] = useState(false);
  const [loadingRegistrations, setLoadingRegistrations] = useState(false);
  const [matching, setMatching] = useState(false);
  const [rematching, setRematching] = useState(false);
  const [statusFilter, setStatusFilter] = useState('UNMATCHED');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [isPhone, setIsPhone] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Candidates for suggestions (see Suggestion). Failures leave these empty.
  const [candidatePayments, setCandidatePayments] = useState<UnlinkedPayment[]>([]);
  const [candidateRegistrations, setCandidateRegistrations] = useState<Registration[]>([]);
  // One-click confirm (4.10): tx id -> matched name while the match is optimistic.
  const [optimistic, setOptimistic] = useState<Record<string, string>>({});
  const [flashId, setFlashId] = useState<string | null>(null);
  // tx id -> pending one-click match (see confirmSuggestion).
  const pending = useRef(new Map<string, { timer: number; key: string; drop: () => void }>());
  // tx ids whose confirmation is waiting for a session check (see confirmSuggestion).
  const confirming = useRef(new Set<string>());
  // The coop the page shows now. Async results for another coop are dropped.
  const coopIdRef = useRef<string | null>(selectedCoop?.id ?? null);
  const currentCoopId = selectedCoop?.id ?? null;
  // Layout effect: updated in the same commit as the coop switch, before any later response.
  useLayoutEffect(() => {
    coopIdRef.current = currentCoopId;
  }, [currentCoopId]);
  // False once this instance unmounts (a coop switch remounts the page, see CoopScoped).
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const isCurrent = (coopId: string) => mounted.current && coopIdRef.current === coopId;
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const sync = () => setIsPhone(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!flashId) return;
    const timer = window.setTimeout(() => setFlashId(null), 900);
    return () => window.clearTimeout(timer);
  }, [flashId]);

  const loadCandidates = useCallback(async () => {
    if (!selectedCoop) return;
    const coopId = selectedCoop.id;
    const [payments, regs] = await Promise.all([
      api<UnlinkedPayment[]>(`/admin/coops/${coopId}/payments/unlinked`).catch(() => []),
      api<RegistrationList>(`/admin/coops/${coopId}/registrations?pageSize=100`)
        .then((res) => openRegistrations(res))
        .catch(() => [] as Registration[]),
    ]);
    if (coopIdRef.current !== coopId) return;
    setCandidatePayments(Array.isArray(payments) ? payments : []);
    setCandidateRegistrations(regs);
  }, [selectedCoop]);

  const loadData = useCallback(
    async (silent = false) => {
      if (!selectedCoop) return;
      const coopId = selectedCoop.id;
      if (!silent) setLoading(true);
      try {
        const data = await api<BankTx[]>(`/admin/coops/${coopId}/bank-transactions`);
        if (coopIdRef.current !== coopId) return;
        setTransactions(data);
        if (data.some((tx) => tx.matchStatus === 'UNMATCHED' && Number(tx.amount) > 0)) {
          void loadCandidates();
        }
      } catch {
        if (coopIdRef.current === coopId) setError(t('common.loadError'));
      } finally {
        if (coopIdRef.current === coopId) setLoading(false);
      }
    },
    [selectedCoop, t, loadCandidates],
  );

  const loadUnlinkedPayments = useCallback(async () => {
    if (!selectedCoop || !matchDialogOpen || !matchingTx) return;
    const coopId = selectedCoop.id;
    setLoadingPayments(true);
    try {
      const query = new URLSearchParams({ amount: paymentAmount });
      if (paymentSearch.trim()) query.set('search', paymentSearch.trim());
      const data = await api<UnlinkedPayment[]>(
        `/admin/coops/${coopId}/payments/unlinked?${query.toString()}`,
      );
      if (coopIdRef.current === coopId) setUnlinkedPayments(data);
    } catch {
      if (coopIdRef.current === coopId) setUnlinkedPayments([]);
    } finally {
      if (coopIdRef.current === coopId) setLoadingPayments(false);
    }
  }, [matchDialogOpen, matchingTx, paymentAmount, paymentSearch, selectedCoop]);

  useEffect(() => {
    loadUnlinkedPayments();
  }, [loadUnlinkedPayments]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Leaving the page or switching coop inside the grace window must not drop a match the
  // admin confirmed: send it at once. Reload, tab close and logout are covered by
  // lib/pending-writes (pagehide, and the logout and account-switch handlers).
  const coopKey = selectedCoop?.id;
  useEffect(() => {
    const map = pending.current;
    return () => {
      for (const { key } of [...map.values()]) flushPendingWrite(key);
      map.clear();
    };
  }, [coopKey]);

  const errorText = (err: unknown) =>
    isPlanLimitError(err)
      ? ''
      : err instanceof Error
        ? err.message
        : t('admin.bankImport.uploadError');

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedCoop) return;
    const coopId = selectedCoop.id;
    setUploading(true);
    setError('');
    setSuccessMessage('');
    const formData = new FormData();
    formData.append('file', file);
    try {
      const result = await api<{
        rowCount: number;
        matchedCount: number;
        unmatchedCount: number;
        skippedCount: number;
      }>(`/admin/coops/${coopId}/bank-import?preset=${selectedPreset}`, {
        method: 'POST',
        body: formData,
      });
      if (!isCurrent(coopId)) return;
      setError('');
      setSuccessMessage(
        t('admin.bankImport.uploadSuccess', {
          total: result.rowCount,
          matched: result.matchedCount,
          unmatched: result.unmatchedCount,
          skipped: result.skippedCount,
        }),
      );
      loadData(true);
    } catch (err) {
      if (!isCurrent(coopId)) return;
      const message = errorText(err);
      setError(message ? `${message} ${t('appShell.bank.uploadHint')}` : '');
      setSuccessMessage('');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const openMatchDialog = async (tx: BankTx) => {
    setMatchingTx(tx);
    setMatchDialogOpen(true);
    setPaymentAmount(Number(tx.amount).toFixed(2));
    setPaymentSearch('');
    setUnlinkedPayments([]);
    setLoadingRegistrations(true);
    try {
      const data = await api<RegistrationList>(
        `/admin/coops/${selectedCoop!.id}/registrations?pageSize=100`,
      );
      setRegistrations(openRegistrations(data));
    } catch {
      setRegistrations([]);
    } finally {
      setLoadingRegistrations(false);
    }
    setMatchCardsError('');
    // The feature can be on without the admin having canManageShareholders
    // (403) — that's an ordinary "no cards for you" case, same as a coop
    // without any cards yet. Same nav-reachability rule as the sidebar: a
    // coop that switched the feature off while a card is still waiting on
    // payment must still be matchable here.
    if (selectedCoop?.chargeCardsEnabled || selectedCoop?.hasChargeCards) {
      try {
        setMatchCards(
          await api<MatchableChargeCard[]>(
            `/admin/coops/${selectedCoop.id}/charge-cards?status=REQUESTED`,
          ),
        );
      } catch (err) {
        const status =
          err instanceof Error ? (err as Error & { status?: number }).status : undefined;
        setMatchCards([]);
        if (!isSilentChargeCardsLoadFailure(status)) {
          setMatchCardsError(t('chargeCards.match.loadError'));
        }
      }
    } else {
      setMatchCards([]);
    }
  };

  const handleMatch = async (target: MatchTarget) => {
    if (!matchingTx || !selectedCoop) return;
    setMatching(true);
    try {
      await api(`/admin/coops/${selectedCoop.id}/bank-transactions/${matchingTx.id}/match`, {
        method: 'POST',
        body: target,
      });
      setError('');
      setMatchDialogOpen(false);
      setFlashId(matchingTx.id);
      setMatchingTx(null);
      loadData(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setMatching(false);
    }
  };

  const handleRematch = async () => {
    if (!selectedCoop) return;
    const coopId = selectedCoop.id;
    setRematching(true);
    setError('');
    try {
      const result = await api<{
        checked: number;
        linkedExisting: number;
        createdPayments: number;
        stillUnmatched: number;
        ignoredOutgoing: number;
      }>(`/admin/coops/${coopId}/bank-transactions/rematch`, { method: 'POST' });
      if (!isCurrent(coopId)) return;
      setSuccessMessage(
        t('admin.bankImport.rematchSuccess', {
          checked: result.checked,
          linkedExisting: result.linkedExisting,
          createdPayments: result.createdPayments,
          stillUnmatched: result.stillUnmatched,
          ignoredOutgoing: result.ignoredOutgoing,
        }),
      );
      await loadData(true);
    } catch (err) {
      if (!isCurrent(coopId)) return;
      setError(errorText(err));
      setSuccessMessage('');
    } finally {
      setRematching(false);
    }
  };

  const handleIgnore = async (ids: string[]) => {
    if (!selectedCoop || ids.length === 0) return;
    const coopId = selectedCoop.id;
    try {
      const result = await api<{ ignored: number; skipped: number }>(
        `/admin/coops/${coopId}/bank-transactions/ignore`,
        { method: 'POST', body: { ids } },
      );
      if (!isCurrent(coopId)) return;
      setSuccessMessage(
        t('admin.bankImport.ignoreSuccess', { ignored: result.ignored, skipped: result.skipped }),
      );
      setSelectedIds([]);
      await loadData(true);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const handleUnignore = async (id: string) => {
    if (!selectedCoop) return;
    try {
      await api(`/admin/coops/${selectedCoop.id}/bank-transactions/unignore`, {
        method: 'POST',
        body: { ids: [id] },
      });
      await loadData(true);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const suggestionFor = (tx: BankTx): Suggestion | null =>
    suggestMatch(tx, candidatePayments, candidateRegistrations);

  /**
   * One-click confirm (DESIGN.md 4.10). The row switches to matched at once and flashes. The
   * API has no way to take a match back (only IGNORED lines can be restored), so the match
   * call waits for the 6 second grace window; Ongedaan maken inside it drops the call.
   * The waiting call is a pending write (lib/pending-writes): leaving the page, switching
   * coop, reloading, closing the tab, logging out or switching account inside the window
   * sends it at once (keepalive, so it outlives the page). On an API error the row rolls
   * back and an error toast appears.
   */
  const confirmSuggestion = async (tx: BankTx, suggestion: Suggestion) => {
    if (!selectedCoop || pending.current.has(tx.id) || confirming.current.has(tx.id)) return;
    const coopId = selectedCoop.id;
    // The match belongs to the account that confirmed it, also when it is sent during a logout
    // or account switch: it is sent with that session's token and leaves other sessions alone.
    // That token must still be valid when the match goes out, so an expiring one is refreshed
    // first; without a valid session there is no optimistic "matched".
    confirming.current.add(tx.id);
    const session = await captureFreshSessionToken(SESSION_MIN_VALIDITY_MS).finally(() =>
      confirming.current.delete(tx.id),
    );
    const key = `bank-match:${coopId}:${tx.id}`;
    if (!mounted.current) {
      // The page went away (coop switch, navigation) while the session was checked. The admin
      // did confirm, so the match still goes out for its own coop, pinned, without any UI.
      if (session) {
        registerPendingWrite(key, () =>
          api(`/admin/coops/${coopId}/bank-transactions/${tx.id}/match`, {
            method: 'POST',
            body: suggestion.target,
            keepalive: true,
            pinnedAccessToken: session.token(),
          }),
        );
        flushPendingWrite(key);
      }
      return;
    }
    if (!session) {
      showToast({ message: t('appShell.bank.matchFailed'), tone: 'error' });
      return;
    }
    if (!isCurrent(coopId) || pending.current.has(tx.id)) return;
    const name = suggestion.name || t('appShell.bank.unknownCounterparty');
    setOptimistic((current) => ({ ...current, [tx.id]: name }));
    setFlashId(tx.id);

    const clear = () =>
      setOptimistic((current) => {
        const rest = { ...current };
        delete rest[tx.id];
        return rest;
      });
    const send = () => {
      const entry = pending.current.get(tx.id);
      if (entry?.key === key) {
        window.clearTimeout(entry.timer);
        pending.current.delete(tx.id);
      }
      return api(`/admin/coops/${coopId}/bank-transactions/${tx.id}/match`, {
        method: 'POST',
        body: suggestion.target,
        keepalive: true,
        pinnedAccessToken: session.token(),
      })
        .then(async () => {
          if (isCurrent(coopId) && session.isActive()) await loadData(true);
          clear();
        })
        .catch((err) => {
          clear();
          const message = errorText(err);
          showToast({ message: message || t('appShell.bank.matchFailed'), tone: 'error' });
        });
    };
    const drop = registerPendingWrite(key, send);
    const timer = window.setTimeout(() => flushPendingWrite(key), UNDO_WINDOW_MS);
    pending.current.set(tx.id, { timer, key, drop });

    showToast(
      {
        message: t('appShell.bank.matchedTo', { name }),
        tone: 'ok',
        action: {
          label: t('appShell.bank.undo'),
          onClick: () => {
            const entry = pending.current.get(tx.id);
            if (!entry || entry.key !== key) return;
            window.clearTimeout(entry.timer);
            entry.drop();
            pending.current.delete(tx.id);
            clear();
          },
        },
      },
      UNDO_WINDOW_MS,
    );
  };

  const effectiveStatus = (tx: BankTx) => (optimistic[tx.id] ? 'MANUAL_MATCHED' : tx.matchStatus);

  // Rows confirmed inside the grace window stay in the list they were in, so the flash shows.
  const visibleTransactions = transactions.filter((tx) => {
    if (statusFilter === 'ALL') return true;
    if (statusFilter === 'MATCHED')
      return ['AUTO_MATCHED', 'MANUAL_MATCHED'].includes(tx.matchStatus);
    return tx.matchStatus === statusFilter;
  });

  const counts = {
    ALL: transactions.length,
    UNMATCHED: transactions.filter((tx) => tx.matchStatus === 'UNMATCHED').length,
    MATCHED: transactions.filter((tx) =>
      ['AUTO_MATCHED', 'MANUAL_MATCHED'].includes(tx.matchStatus),
    ).length,
    IGNORED: transactions.filter((tx) => tx.matchStatus === 'IGNORED').length,
  };

  const selectedIndex = visibleTransactions.findIndex((tx) => tx.id === selectedId);
  const selectedTx = selectedIndex >= 0 ? visibleTransactions[selectedIndex] : null;
  const openRow = (index: number) => setSelectedId(visibleTransactions[index]?.id ?? null);
  useRowKeys(visibleTransactions, selectedIndex, openRow, !isPhone);

  const getShareholderName = (shareholder: MatchedShareholder & { companyName?: string | null }) =>
    nameOf(shareholder);

  const fmtAmount = (value: number | string) => {
    const n = Number(value);
    return Number.isFinite(n) ? formatCurrency(n, locale) : '-';
  };
  const fmtDate = (value: string) => {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? '-' : d.toLocaleDateString(locale);
  };
  const statusLabel = (status: string) =>
    status === 'UNMATCHED'
      ? t('admin.bankImport.statusUnmatched')
      : status === 'IGNORED'
        ? t('admin.bankImport.statusIgnored')
        : status === 'AUTO_MATCHED'
          ? t('appShell.bank.statusAuto')
          : t('appShell.bank.statusManual');
  const matchedNameOf = (tx: BankTx) => {
    if (optimistic[tx.id]) return optimistic[tx.id];
    const shareholder =
      tx.matchedPayment?.registration?.shareholder ?? tx.matchedPayment?.chargeCard?.shareholder;
    return nameOf(shareholder) || null;
  };
  const counterpartyOf = (tx: BankTx) => tx.counterparty || t('appShell.bank.unknownCounterparty');
  const subLine = (tx: BankTx) => tx.ogmCode || tx.referenceText || undefined;

  if (!selectedCoop) return <p className="text-muted-foreground">{t('admin.selectCoop')}</p>;

  const uploadButton = (
    <Button disabled={uploading} onClick={() => fileInput.current?.click()}>
      <Upload className="h-4 w-4" />
      {uploading ? t('common.loading') : t('admin.bankImport.upload')}
    </Button>
  );
  const rematchButton = (
    <Button
      variant="outline"
      onClick={handleRematch}
      disabled={rematching}
      title={t('admin.bankImport.rematch')}
    >
      <RefreshCw className="h-4 w-4" />
      {rematching ? t('common.loading') : t('appShell.bank.rematchShort')}
    </Button>
  );

  // The CSV format the next upload is read as. Shown before the first upload too, so a coop
  // that banks with KBC or ING can import without the Belfius default.
  const bankSelect = (
    <Select value={selectedPreset} onValueChange={setSelectedPreset}>
      <SelectTrigger className="w-[190px]" aria-label={t('admin.bankImport.selectBank')}>
        <SelectValue placeholder={t('admin.bankImport.selectBank')} />
      </SelectTrigger>
      <SelectContent>
        {BANK_PRESETS.map((preset) => (
          <SelectItem key={preset.id} value={preset.id}>
            {preset.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  const rowActions = (tx: BankTx) => {
    const status = effectiveStatus(tx);
    if (status === 'UNMATCHED') {
      const suggestion = suggestionFor(tx);
      return (
        <div className="flex items-center justify-end gap-1">
          {Number(tx.amount) > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                suggestion ? void confirmSuggestion(tx, suggestion) : openMatchDialog(tx)
              }
            >
              <Link2 className="h-4 w-4" />
              {t('admin.bankImport.match')}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            title={t('admin.bankImport.notSharePayment')}
            onClick={() => handleIgnore([tx.id])}
          >
            <EyeOff className="h-4 w-4" />
            {t('admin.bankImport.ignore')}
          </Button>
        </div>
      );
    }
    if (status === 'IGNORED') {
      return (
        <div className="flex justify-end">
          <Button variant="ghost" size="sm" onClick={() => handleUnignore(tx.id)}>
            <RotateCcw className="h-4 w-4" />
            {t('admin.bankImport.restore')}
          </Button>
        </div>
      );
    }
    return null;
  };

  const renderInspector = (tx: BankTx) => {
    const status = effectiveStatus(tx);
    const suggestion = suggestionFor(tx);
    const matchedName = matchedNameOf(tx);
    const cardLabel = tx.matchedPayment?.chargeCard
      ? tx.matchedPayment.chargeCard.label || t('chargeCards.untitled')
      : null;
    const incoming = Number(tx.amount) > 0;
    const amountDiffers =
      !!suggestion && Math.abs(suggestion.expectedAmount - Number(tx.amount)) >= 0.005;
    return (
      <>
        <InspectorHead
          initials={initials(tx.counterparty)}
          title={counterpartyOf(tx)}
          sub={fmtDate(tx.date)}
          onClose={() => setSelectedId(null)}
        />
        <div className="oc-ins-status">
          <StatusPill tone={statusTone(status)}>{statusLabel(status)}</StatusPill>
        </div>
        <InspectorSection title={t('appShell.bank.bankLine')}>
          <dl className="oc-kv">
            <div>
              <dt>{t('common.amount')}</dt>
              <dd className="tabular-nums">{fmtAmount(tx.amount)}</dd>
            </div>
            <div>
              <dt>{t('common.date')}</dt>
              <dd>{fmtDate(tx.date)}</dd>
            </div>
            <div>
              <dt>{t('admin.bankImport.counterparty')}</dt>
              <dd>{counterpartyOf(tx)}</dd>
            </div>
            {tx.referenceText && (
              <div>
                <dt>{t('admin.bankImport.reference')}</dt>
                <dd className="oc-mono">{tx.referenceText}</dd>
              </div>
            )}
            {tx.ogmCode && (
              <div>
                <dt>{t('payments.ogmCode')}</dt>
                <dd className="oc-mono">{tx.ogmCode}</dd>
              </div>
            )}
            <div>
              <dt>{t('appShell.bank.source')}</dt>
              <dd>
                {tx.pontoTransactionId
                  ? t('appShell.bank.sourcePonto')
                  : t('appShell.bank.sourceCsv')}
              </dd>
            </div>
          </dl>
        </InspectorSection>
        <InspectorSection
          title={
            matchedName || status !== 'UNMATCHED'
              ? t('appShell.bank.link')
              : suggestion
                ? t('appShell.bank.suggested')
                : t('appShell.bank.link')
          }
        >
          {matchedName ? (
            <dl className="oc-kv">
              <div>
                <dt>{t('admin.bankImport.matchedTo')}</dt>
                <dd>
                  {matchedName}
                  {cardLabel && <span className="text-[var(--oc-text-muted)]"> · {cardLabel}</span>}
                </dd>
              </div>
            </dl>
          ) : status === 'UNMATCHED' && suggestion ? (
            <dl className="oc-kv">
              <div>
                <dt>{t('appShell.bank.shareholder')}</dt>
                <dd>{suggestion.name || '-'}</dd>
              </div>
              {suggestion.ogmCode && (
                <div>
                  <dt>{t('appShell.bank.expectedOgm')}</dt>
                  <dd className="oc-mono">{suggestion.ogmCode}</dd>
                </div>
              )}
              <div>
                <dt>{t('appShell.bank.reason')}</dt>
                <dd>
                  {t('appShell.bank.reasonOgm')}
                  {amountDiffers && (
                    <>
                      {' '}
                      {t('appShell.bank.reasonAmount', {
                        expected: fmtAmount(suggestion.expectedAmount),
                      })}
                    </>
                  )}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="m-0 text-[14px] text-[var(--oc-text-muted)]">
              {status === 'IGNORED' ? t('appShell.bank.ignoredNote') : t('appShell.bank.noLink')}
            </p>
          )}
          {status === 'UNMATCHED' && !suggestion && (
            <div className="oc-callout warn" role="note">
              {!incoming
                ? t('appShell.bank.outgoingNote')
                : tx.ogmCode
                  ? t('appShell.bank.unknownOgm')
                  : t('appShell.bank.noOgm')}
            </div>
          )}
        </InspectorSection>
        <div className="oc-ins-actions">
          {status === 'UNMATCHED' && suggestion && (
            <Button variant="outline" onClick={() => void confirmSuggestion(tx, suggestion)}>
              <Link2 className="h-4 w-4" />
              {t('appShell.bank.confirm')}
            </Button>
          )}
          {status === 'UNMATCHED' && incoming && (
            <Button variant="outline" onClick={() => openMatchDialog(tx)}>
              <Search className="h-4 w-4" />
              {t('appShell.bank.findOther')}
            </Button>
          )}
          {status === 'UNMATCHED' && (
            <Button variant="ghost" onClick={() => handleIgnore([tx.id])}>
              <EyeOff className="h-4 w-4" />
              {t('admin.bankImport.ignore')}
            </Button>
          )}
          {status === 'IGNORED' && (
            <Button variant="outline" onClick={() => handleUnignore(tx.id)}>
              <RotateCcw className="h-4 w-4" />
              {t('admin.bankImport.restore')}
            </Button>
          )}
        </div>
      </>
    );
  };

  const unmatchedVisible = visibleTransactions.filter((tx) => tx.matchStatus === 'UNMATCHED');

  return (
    <div>
      <PageActions>
        {rematchButton}
        {uploadButton}
      </PageActions>

      <PageHead title={t('admin.bankImport.title')}>
        <div className="oc-only-mobile">{uploadButton}</div>
      </PageHead>

      <Input
        ref={fileInput}
        type="file"
        accept=".csv"
        onChange={handleUpload}
        className="hidden"
        id="csv-upload"
        aria-label={t('admin.bankImport.upload')}
      />

      {error && (
        <div className="oc-error-banner" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </div>
      )}
      {successMessage && (
        <output className="oc-callout !mt-0 mb-3.5 block bg-[var(--oc-success-bg)] text-[var(--oc-success)]">
          {successMessage}
        </output>
      )}

      {loading ? (
        <SkeletonRows rows={8} cols={4} />
      ) : transactions.length === 0 ? (
        <EmptyState
          icon={<Landmark className="h-5 w-5" />}
          title={t('appShell.bank.emptyTitle')}
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              {bankSelect}
              {uploadButton}
            </div>
          }
        >
          {t('appShell.bank.emptyText')}
        </EmptyState>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <Tabs
              value={statusFilter}
              onValueChange={setStatusFilter}
              className="min-w-0 max-w-full"
            >
              <TabsList>
                {(
                  [
                    ['ALL', t('admin.bankImport.statusAll')],
                    ['UNMATCHED', t('admin.bankImport.statusUnmatched')],
                    ['MATCHED', t('admin.bankImport.statusMatched')],
                    ['IGNORED', t('admin.bankImport.statusIgnored')],
                  ] as const
                ).map(([value, label]) => (
                  <TabsTrigger key={value} value={value}>
                    {label}
                    <span className="ml-1.5 tabular-nums text-[var(--oc-text-muted)]">
                      {counts[value]}
                    </span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <div className="flex flex-wrap items-center gap-2">
              {selectedIds.length > 0 && (
                <Button variant="outline" size="sm" onClick={() => handleIgnore(selectedIds)}>
                  <EyeOff className="h-4 w-4" />
                  {t('admin.bankImport.ignoreSelected', { count: selectedIds.length })}
                </Button>
              )}
              <div className="oc-only-mobile">{rematchButton}</div>
              {bankSelect}
            </div>
          </div>

          {visibleTransactions.length === 0 ? (
            <p className="py-10 text-[var(--oc-text-muted)]">{t('common.noResults')}</p>
          ) : isPhone ? (
            <ul
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role, jsx-a11y/prefer-tag-over-role
              role="listbox"
              aria-label={t('admin.bankImport.title')}
              className="m-0 list-none p-0"
            >
              {visibleTransactions.map((tx, i) => {
                const status = effectiveStatus(tx);
                return (
                  // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-to-interactive-role, jsx-a11y/prefer-tag-over-role, jsx-a11y/role-has-required-aria-props
                  <li
                    key={tx.id}
                    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role, jsx-a11y/prefer-tag-over-role, jsx-a11y/role-has-required-aria-props
                    role="option"
                    {...rowProps(i, tx.id === selectedId, openRow)}
                    className="flex min-h-[64px] items-center gap-3 border-b border-[var(--oc-border-subtle)] py-2"
                  >
                    <span className="oc-av !h-9 !w-9" aria-hidden>
                      {initials(tx.counterparty)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-base font-medium">{counterpartyOf(tx)}</div>
                      <div className="oc-mono truncate text-[13px] text-[var(--oc-text-muted)]">
                        {subLine(tx) ?? fmtDate(tx.date)}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className="text-[15px] font-semibold tabular-nums">
                        {fmtAmount(tx.amount)}
                      </span>
                      <StatusPill tone={statusTone(status)} small>
                        {statusLabel(status)}
                      </StatusPill>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    {unmatchedVisible.length > 0 && (
                      <input
                        type="checkbox"
                        aria-label={t('appShell.bank.selectAll')}
                        checked={unmatchedVisible.every((tx) => selectedIds.includes(tx.id))}
                        onChange={(event) =>
                          setSelectedIds(
                            event.target.checked ? unmatchedVisible.map((tx) => tx.id) : [],
                          )
                        }
                      />
                    )}
                  </TableHead>
                  <TableHead>{t('admin.bankImport.counterparty')}</TableHead>
                  <TableHead className="opt">{t('common.date')}</TableHead>
                  <TableHead className="text-right">{t('common.amount')}</TableHead>
                  <TableHead>{t('common.status')}</TableHead>
                  <TableHead className="opt2">{t('admin.bankImport.matchedTo')}</TableHead>
                  <TableHead className="opt3">
                    <span className="sr-only">{t('common.actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleTransactions.map((tx, i) => {
                  const status = effectiveStatus(tx);
                  const matchedName = matchedNameOf(tx);
                  return (
                    <TableRow
                      key={tx.id}
                      {...rowProps(i, tx.id === selectedId, openRow)}
                      className={tx.id === flashId ? 'oc-flash' : undefined}
                    >
                      <TableCell>
                        {tx.matchStatus === 'UNMATCHED' && (
                          <input
                            type="checkbox"
                            aria-label={t('appShell.bank.selectRow')}
                            checked={selectedIds.includes(tx.id)}
                            onChange={(event) =>
                              setSelectedIds((current) =>
                                event.target.checked
                                  ? [...current, tx.id]
                                  : current.filter((id) => id !== tx.id),
                              )
                            }
                          />
                        )}
                      </TableCell>
                      <TableCell>
                        <Who name={counterpartyOf(tx)} sub={subLine(tx)} mono />
                      </TableCell>
                      <TableCell className="opt whitespace-nowrap">{fmtDate(tx.date)}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">
                        {fmtAmount(tx.amount)}
                      </TableCell>
                      <TableCell>
                        <StatusPill tone={statusTone(status)}>{statusLabel(status)}</StatusPill>
                      </TableCell>
                      <TableCell className="opt2">
                        {matchedName ?? <span className="text-[var(--oc-text-muted)]">-</span>}
                        {!optimistic[tx.id] && tx.matchedPayment?.chargeCard && matchedName && (
                          <span className="text-xs text-[var(--oc-text-muted)]">
                            {' '}
                            · {tx.matchedPayment.chargeCard.label || t('chargeCards.untitled')}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="opt3">{rowActions(tx)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </>
      )}

      <Inspector
        open={!!selectedTx}
        onClose={() => setSelectedId(null)}
        placeholder={t('appShell.bank.pickRow')}
      >
        {selectedTx && renderInspector(selectedTx)}
      </Inspector>

      <Dialog open={matchDialogOpen} onOpenChange={setMatchDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('admin.bankImport.matchTransaction')}</DialogTitle>
          </DialogHeader>
          {matchingTx && (
            <div className="space-y-4">
              <div className="rounded-md bg-muted p-3 text-sm space-y-1">
                <p>
                  <span className="font-medium">{t('common.amount')}:</span>{' '}
                  {formatCurrency(Number(matchingTx.amount), locale)}
                </p>
                <p>
                  <span className="font-medium">{t('common.date')}:</span>{' '}
                  {new Date(matchingTx.date).toLocaleDateString(locale)}
                </p>
                {matchingTx.counterparty && (
                  <p>
                    <span className="font-medium">{t('admin.bankImport.counterparty')}:</span>{' '}
                    {matchingTx.counterparty}
                  </p>
                )}
                {matchingTx.referenceText && (
                  <p>
                    <span className="font-medium">{t('admin.bankImport.reference')}:</span>{' '}
                    {matchingTx.referenceText}
                  </p>
                )}
              </div>

              <div>
                <h4 className="text-sm font-medium mb-2">
                  {t('admin.bankImport.existingPayment')}
                </h4>
                <Input
                  value={paymentSearch}
                  onChange={(event) => setPaymentSearch(event.target.value)}
                  placeholder={t('admin.bankImport.searchShareholder')}
                  className="mb-2"
                />
                {loadingPayments ? (
                  <div className="flex justify-center py-4">
                    <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" />
                  </div>
                ) : unlinkedPayments.length === 0 ? (
                  <p className="text-muted-foreground text-sm py-2">
                    {t('admin.bankImport.noExistingPayments')}
                  </p>
                ) : (
                  <div className="max-h-48 overflow-y-auto space-y-1">
                    {unlinkedPayments.map((payment) => (
                      <button
                        key={payment.id}
                        className="w-full flex items-center justify-between rounded-md border p-3 text-sm hover:bg-accent transition-colors disabled:opacity-50"
                        onClick={() => handleMatch({ paymentId: payment.id })}
                        disabled={matching}
                      >
                        <div className="text-left">
                          <p className="font-medium">
                            {getShareholderName(payment.registration.shareholder)}
                          </p>
                          {payment.registration.ogmCode && (
                            <p className="text-muted-foreground font-mono text-xs">
                              {payment.registration.ogmCode}
                            </p>
                          )}
                        </div>
                        <div className="text-right">
                          <p className="tabular-nums">
                            {formatCurrency(Number(payment.amount), locale)}
                          </p>
                          <p className="text-muted-foreground text-xs">
                            {new Date(payment.bankDate).toLocaleDateString(locale)}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h4 className="text-sm font-medium mb-2">
                  {t('admin.bankImport.openRegistration')}
                </h4>
                {loadingRegistrations ? (
                  <div className="flex justify-center py-4">
                    <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" />
                  </div>
                ) : registrations.length === 0 ? (
                  <p className="text-muted-foreground text-sm py-4">
                    {t('admin.bankImport.noRegistrations')}
                  </p>
                ) : (
                  <div className="max-h-60 overflow-y-auto space-y-1">
                    {registrations.map((reg) => {
                      const name =
                        reg.shareholder.companyName ||
                        `${reg.shareholder.firstName || ''} ${reg.shareholder.lastName || ''}`.trim();
                      return (
                        <button
                          key={reg.id}
                          className="w-full flex items-center justify-between rounded-md border p-3 text-sm hover:bg-accent transition-colors disabled:opacity-50"
                          onClick={() => handleMatch({ registrationId: reg.id })}
                          disabled={matching}
                        >
                          <div className="text-left">
                            <p className="font-medium">{name}</p>
                            {reg.ogmCode && (
                              <p className="text-muted-foreground font-mono text-xs">
                                {reg.ogmCode}
                              </p>
                            )}
                          </div>
                          <div className="text-right">
                            <p className="tabular-nums">
                              {formatCurrency(Number(reg.totalAmount), locale)}
                            </p>
                            <p className="text-muted-foreground text-xs">{reg.type}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {matchCardsError && (
                <Alert variant="destructive">
                  <AlertDescription>{matchCardsError}</AlertDescription>
                </Alert>
              )}

              {matchCards.length > 0 && (
                <div>
                  <h4 className="text-sm font-medium mb-2">{t('chargeCards.match.heading')}</h4>
                  <div className="max-h-60 overflow-y-auto space-y-1">
                    {matchCards.map((card) => (
                      <button
                        key={card.id}
                        className="w-full flex items-center justify-between rounded-md border p-3 text-sm hover:bg-accent transition-colors disabled:opacity-50"
                        onClick={() => handleMatch({ chargeCardId: card.id })}
                        disabled={matching}
                      >
                        <div className="text-left">
                          <p className="font-medium">{card.shareholderName}</p>
                          <p className="text-muted-foreground text-xs">
                            {t('chargeCards.match.card')}
                            {card.label ? ` · ${card.label}` : ''}
                          </p>
                          <p className="text-muted-foreground font-mono text-xs">{card.ogmCode}</p>
                        </div>
                        <div className="text-right">
                          <p className="tabular-nums">{formatCurrency(card.feeInclVat, locale)}</p>
                          {card.totalPaid > 0 && (
                            <p className="text-muted-foreground text-xs tabular-nums">
                              {t('chargeCards.admin.paid')}:{' '}
                              {formatCurrency(card.totalPaid, locale)}
                            </p>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
