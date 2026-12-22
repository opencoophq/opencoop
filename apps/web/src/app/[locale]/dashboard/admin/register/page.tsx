'use client';

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useLocale as useIntlLocale, useTranslations } from 'next-intl';
import { useLocale } from '@/contexts/locale-context';
import { Link } from '@/i18n/routing';
import { useAdmin } from '@/contexts/admin-context';
import { api, apiFetch } from '@/lib/api';
import { formatCurrency } from '@opencoop/shared';
import {
  EXTRACT_LANGUAGES,
  actorTypeKey,
  entryTypeKey,
  extractLanguageFor,
  filenameFromContentDisposition,
  formatRegisterDay,
  isRegisterUninitialised,
  isValidFingerprint,
  otherParty,
  registerErrorKey,
  safeNumber,
  todayBrussels,
  toDay,
  type ExtractLanguage,
  paidInShown,
} from '@/lib/share-register';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { DatePicker } from '@/components/ui/date-picker';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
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
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Loader2,
  TriangleAlert,
} from 'lucide-react';

interface ClassHolding {
  shareClassId: string;
  shareClassCode: string;
  shareClassName: string;
  hasVotingRights: boolean;
  shares: number;
  subscribedAmount: number;
  paidInAmount: number;
  unpaidAmount?: number;
}

interface MemberHolding {
  shareholderId: string;
  isMember: boolean;
  memberSince: string | null;
  deceasedAt: string | null;
  classes: ClassHolding[];
  totalShares: number;
  totalSubscribedAmount: number;
  totalPaidInAmount: number;
  memberNumber: number | string | null;
  name: string | null;
  type: string | null;
}

interface HoldingsAsOf {
  coopId: string;
  asOf: string;
  knownAt: string;
  lastSequenceNumber: number;
  registerInitialised: boolean;
  members: MemberHolding[];
  classTotals: ClassHolding[];
}

interface PartyRef {
  memberNumber: number | string | null;
  name: string | null;
  type: string | null;
}

interface RegisterEntry {
  id: string;
  sequenceNumber: number;
  entryType: string;
  effectiveDate: string;
  quantity: number;
  amount: number;
  paidInAmount: number;
  transferReason: string | null;
  correctsEntryId: string | null;
  reversed: boolean;
  actorType: string;
  shareClassCode: string | null;
  shareholderId: string;
  counterpartyShareholderId: string | null;
  shareholder: PartyRef | null;
  counterparty: PartyRef | null;
}

interface ExtractVerification {
  found: boolean;
  extract?: {
    id: string;
    scope: string;
    asOf: string;
    language: string;
    createdAt: string;
    lastSequenceNumber: number;
    shareholderId: string | null;
    /** Set once a member's data in the stored extract were pseudonymised. */
    pseudonymisedAt?: string | null;
    /** False: the fingerprint matched the extract as issued, before pseudonymisation. */
    contentReproducible?: boolean;
  };
}

interface Reconciliation {
  ok: boolean;
  expectedMembers: number;
  registerMembers: number;
  classes: Array<{
    shareClassId: string;
    shareClassCode: string;
    expectedShares: number;
    expectedPaidIn: number;
    registerShares: number;
    registerPaidIn: number;
  }>;
  mismatchedShareholderIds: string[];
}

type EntriesState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; entries: RegisterEntry[] };

const TRANSFER_REASONS = ['INHERITANCE', 'SALE', 'GIFT', 'OTHER'] as const;

function statusOf(err: unknown): number | undefined {
  return (err as { status?: number } | null)?.status;
}

export default function AdminRegisterPage() {
  const t = useTranslations('register');
  const intlLocale = useIntlLocale();
  const { locale } = useLocale();
  const { selectedCoop } = useAdmin();

  const [asOf, setAsOf] = useState(todayBrussels());
  const [includeFormer, setIncludeFormer] = useState(false);
  const [language, setLanguage] = useState<ExtractLanguage>(extractLanguageFor(intlLocale));
  const [holdings, setHoldings] = useState<HoldingsAsOf | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [entriesById, setEntriesById] = useState<Record<string, EntriesState>>({});
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [lastExtract, setLastExtract] = useState<{ hash: string; label: string } | null>(null);
  const [reconciliation, setReconciliation] = useState<Reconciliation | null>(null);
  const [reconciliationFailed, setReconciliationFailed] = useState(false);
  const [hashInput, setHashInput] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verification, setVerification] = useState<ExtractVerification | null>(null);
  const [verifyError, setVerifyError] = useState(false);

  const coopId = selectedCoop?.id;
  const base = coopId ? `/admin/coops/${coopId}/register` : null;
  const money = (value: unknown) => formatCurrency(safeNumber(value), locale);
  const day = (value: string | null | undefined) => formatRegisterDay(value, locale);

  // Each load gets a number. A response that comes back after a newer load started
  // (the date or toggle changed quickly) is dropped, and so are its member entries.
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    if (!base) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    setErrorKey(null);
    setExpanded(null);
    setEntriesById({});
    try {
      const params = new URLSearchParams({ asOf, includeFormerMembers: String(includeFormer) });
      const data = await api<HoldingsAsOf>(`${base}?${params.toString()}`);
      if (seq !== loadSeq.current) return;
      setHoldings(data ?? null);
    } catch (err) {
      if (seq !== loadSeq.current) return;
      setHoldings(null);
      setErrorKey(registerErrorKey(statusOf(err), 'load'));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [base, asOf, includeFormer]);

  useEffect(() => {
    load();
  }, [load]);

  const loadReconciliation = useCallback(async () => {
    if (!base) return;
    setReconciliationFailed(false);
    try {
      setReconciliation(await api<Reconciliation>(`${base}/reconciliation`));
    } catch {
      setReconciliation(null);
      setReconciliationFailed(true);
    }
  }, [base]);

  useEffect(() => {
    if (errorKey === 'notEnabled') return;
    loadReconciliation();
  }, [loadReconciliation, errorKey]);

  const loadEntries = async (shareholderId: string) => {
    if (!base) return;
    const seq = loadSeq.current;
    setEntriesById((prev) => ({ ...prev, [shareholderId]: { status: 'loading' } }));
    try {
      const params = new URLSearchParams({ shareholderId, asOf });
      const data = await api<RegisterEntry[]>(`${base}/entries?${params.toString()}`);
      if (seq !== loadSeq.current) return;
      const entries = (Array.isArray(data) ? data : [])
        .slice()
        .sort((a, b) => safeNumber(a.sequenceNumber) - safeNumber(b.sequenceNumber));
      setEntriesById((prev) => ({ ...prev, [shareholderId]: { status: 'ready', entries } }));
    } catch {
      if (seq !== loadSeq.current) return;
      setEntriesById((prev) => ({ ...prev, [shareholderId]: { status: 'error' } }));
    }
  };

  const toggleMember = (shareholderId: string) => {
    if (expanded === shareholderId) {
      setExpanded(null);
      return;
    }
    setExpanded(shareholderId);
    if (entriesById[shareholderId]?.status !== 'ready') {
      void loadEntries(shareholderId);
    }
  };

  const downloadExtract = async (shareholderId: string | null, label: string) => {
    if (!base) return;
    const key = shareholderId ?? 'full';
    setDownloading(key);
    setDownloadError(null);
    setLastExtract(null);
    try {
      const params = new URLSearchParams({ asOf, locale: language });
      if (shareholderId) params.set('shareholderId', shareholderId);
      const response = await apiFetch(`${base}/extract?${params.toString()}`);
      const hash = response.headers.get('X-Register-Extract-Hash');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download =
        filenameFromContentDisposition(response.headers.get('Content-Disposition')) ??
        (shareholderId
          ? `share-register-extract-${asOf}-${shareholderId}.pdf`
          : `share-register-${asOf}.pdf`);
      link.click();
      URL.revokeObjectURL(url);
      if (hash) setLastExtract({ hash, label });
    } catch (err) {
      setDownloadError(registerErrorKey(statusOf(err), 'extract'));
    } finally {
      setDownloading(null);
    }
  };

  const verify = async () => {
    if (!base || !isValidFingerprint(hashInput)) return;
    setVerifying(true);
    setVerifyError(false);
    setVerification(null);
    try {
      const params = new URLSearchParams({ hash: hashInput.trim().toLowerCase() });
      setVerification(
        await api<ExtractVerification>(`${base}/extracts/verify?${params.toString()}`),
      );
    } catch {
      setVerifyError(true);
    } finally {
      setVerifying(false);
    }
  };

  const typeLabel = (type: string | null | undefined) => {
    const key = entryTypeKey(type);
    return key ? t(`entryTypes.${key}`) : type || '—';
  };
  const actorLabel = (type: string | null | undefined) => {
    const key = actorTypeKey(type);
    return key ? t(`actors.${key}`) : '—';
  };
  const reasonLabel = (reason: string | null | undefined) => {
    const known = TRANSFER_REASONS.find((r) => r === reason);
    return known ? t(`transferReasons.${known}`) : reason || '—';
  };
  const partyLabel = (party: PartyRef | null | undefined) => {
    if (!party) return '—';
    const number = party.memberNumber != null ? `#${party.memberNumber} ` : '';
    return `${number}${party.name || ''}`.trim() || '—';
  };

  if (!selectedCoop) return null;

  const uninitialised = !loading && !errorKey && isRegisterUninitialised(holdings);

  if (errorKey === 'notEnabled') {
    return (
      <div className="space-y-6">
        <h1 className="text-3xl font-bold">{t('title')}</h1>
        <Alert>
          <AlertDescription>
            {t('errors.notEnabled')}{' '}
            <Link href="/dashboard/admin/settings" className="font-medium underline">
              {t('errors.goToSettings')}
            </Link>
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const members = holdings?.members ?? [];
  const classTotals = holdings?.classTotals ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-end gap-4 pt-6">
          <div className="space-y-1">
            <Label>{t('referenceDate')}</Label>
            <DatePicker
              value={asOf}
              onChange={(value) => value && setAsOf(value)}
              className="w-[180px]"
            />
          </div>
          <div className="flex items-center gap-2 pb-2">
            <Checkbox
              id="register-include-former"
              checked={includeFormer}
              onCheckedChange={(c) => setIncludeFormer(!!c)}
            />
            <Label htmlFor="register-include-former">{t('includeFormer')}</Label>
          </div>
          <div className="space-y-1">
            <Label htmlFor="register-language">{t('extractLanguage')}</Label>
            <Select value={language} onValueChange={(v) => setLanguage(v as ExtractLanguage)}>
              <SelectTrigger id="register-language" className="w-[160px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EXTRACT_LANGUAGES.map((l) => (
                  <SelectItem key={l} value={l}>
                    {t(`languages.${l}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            variant="outline"
            onClick={() => downloadExtract(null, t('fullRegister'))}
            disabled={downloading !== null || loading}
          >
            {downloading === 'full' ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Download className="mr-2 h-4 w-4" />
            )}
            {t('downloadFull')}
          </Button>
        </CardContent>
      </Card>

      {uninitialised && (
        <Alert>
          <AlertDescription className="flex items-start gap-2">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('notInitialised')}</span>
          </AlertDescription>
        </Alert>
      )}
      {downloadError && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{t(`errors.${downloadError}`)}</AlertDescription>
        </Alert>
      )}
      {lastExtract && (
        <Alert>
          <AlertDescription>
            {t('fingerprintCreated', { label: lastExtract.label })}{' '}
            <code className="break-all font-mono text-xs">{lastExtract.hash}</code>
          </AlertDescription>
        </Alert>
      )}

      {loading ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : errorKey ? (
        <ErrorState message={t(`errors.${errorKey}`)} onRetry={load} />
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>{t('summary.title')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <dl className="grid gap-4 sm:grid-cols-3">
                <div>
                  <dt className="text-sm text-muted-foreground">{t('summary.asOf')}</dt>
                  <dd className="text-lg font-semibold">{day(holdings?.asOf ?? toDay(asOf))}</dd>
                </div>
                <div>
                  <dt className="text-sm text-muted-foreground">{t('summary.lastSequence')}</dt>
                  <dd className="text-lg font-semibold">
                    {safeNumber(holdings?.lastSequenceNumber)}
                  </dd>
                </div>
                <div>
                  <dt className="text-sm text-muted-foreground">{t('summary.members')}</dt>
                  <dd className="text-lg font-semibold">
                    {members.filter((m) => m.isMember).length}
                  </dd>
                </div>
              </dl>
              {classTotals.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('summary.empty')}</p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('classTotals.code')}</TableHead>
                        <TableHead>{t('classTotals.name')}</TableHead>
                        <TableHead>{t('classTotals.voting')}</TableHead>
                        <TableHead className="text-right">{t('classTotals.shares')}</TableHead>
                        <TableHead className="text-right">{t('classTotals.subscribed')}</TableHead>
                        <TableHead className="text-right">{t('classTotals.paidIn')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {classTotals.map((c) => (
                        <TableRow key={c.shareClassId}>
                          <TableCell className="font-medium">{c.shareClassCode || '—'}</TableCell>
                          <TableCell>{c.shareClassName || '—'}</TableCell>
                          <TableCell>{c.hasVotingRights ? t('yes') : t('no')}</TableCell>
                          <TableCell className="text-right">{safeNumber(c.shares)}</TableCell>
                          <TableCell className="text-right">{money(c.subscribedAmount)}</TableCell>
                          <TableCell className="text-right">{money(c.paidInAmount)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('members.title')}</CardTitle>
            </CardHeader>
            <CardContent>
              {members.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('members.empty')}</p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-8" />
                        <TableHead>{t('members.number')}</TableHead>
                        <TableHead>{t('members.name')}</TableHead>
                        <TableHead>{t('members.shares')}</TableHead>
                        <TableHead className="text-right">{t('members.subscribed')}</TableHead>
                        <TableHead className="text-right">{t('members.paidIn')}</TableHead>
                        <TableHead className="text-right">{t('members.unpaid')}</TableHead>
                        <TableHead>{t('members.since')}</TableHead>
                        <TableHead className="text-right">{t('members.extract')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {members.map((m) => {
                        const isOpen = expanded === m.shareholderId;
                        const unpaid = Math.max(
                          0,
                          safeNumber(m.totalSubscribedAmount) - safeNumber(m.totalPaidInAmount),
                        );
                        const label =
                          `${m.memberNumber != null ? `#${m.memberNumber} ` : ''}${m.name || ''}`.trim();
                        return (
                          <Fragment key={m.shareholderId}>
                            <TableRow className={m.isMember ? undefined : 'text-muted-foreground'}>
                              <TableCell>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8"
                                  aria-expanded={isOpen}
                                  aria-label={t(isOpen ? 'members.collapse' : 'members.expand', {
                                    name: label || '—',
                                  })}
                                  onClick={() => toggleMember(m.shareholderId)}
                                >
                                  {isOpen ? (
                                    <ChevronDown className="h-4 w-4" />
                                  ) : (
                                    <ChevronRight className="h-4 w-4" />
                                  )}
                                </Button>
                              </TableCell>
                              <TableCell>{m.memberNumber ?? '—'}</TableCell>
                              <TableCell>
                                <span className="font-medium">{m.name || '—'}</span>
                                {m.deceasedAt && (
                                  <Badge variant="secondary" className="ml-2">
                                    {t('members.deceased', { date: day(m.deceasedAt) })}
                                  </Badge>
                                )}
                                {!m.isMember && (
                                  <Badge variant="outline" className="ml-2">
                                    {t('members.former')}
                                  </Badge>
                                )}
                              </TableCell>
                              <TableCell>
                                {(m.classes ?? []).length === 0
                                  ? '—'
                                  : m.classes.map((c) => (
                                      <div key={c.shareClassId} className="whitespace-nowrap">
                                        {c.shareClassCode || '—'}: {safeNumber(c.shares)}
                                      </div>
                                    ))}
                              </TableCell>
                              <TableCell className="text-right">
                                {money(m.totalSubscribedAmount)}
                              </TableCell>
                              <TableCell className="text-right">
                                {money(m.totalPaidInAmount)}
                              </TableCell>
                              <TableCell className="text-right">{money(unpaid)}</TableCell>
                              <TableCell>{day(m.memberSince)}</TableCell>
                              <TableCell className="text-right">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={downloading !== null}
                                  onClick={() => downloadExtract(m.shareholderId, label || '—')}
                                >
                                  {downloading === m.shareholderId ? (
                                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                  ) : (
                                    <Download className="mr-2 h-4 w-4" />
                                  )}
                                  {t('downloadExtract')}
                                </Button>
                              </TableCell>
                            </TableRow>
                            {isOpen && (
                              <TableRow>
                                <TableCell colSpan={9} className="bg-muted/30">
                                  <EntriesTimeline
                                    state={entriesById[m.shareholderId]}
                                    memberId={m.shareholderId}
                                    onRetry={() => loadEntries(m.shareholderId)}
                                    typeLabel={typeLabel}
                                    actorLabel={actorLabel}
                                    reasonLabel={reasonLabel}
                                    partyLabel={partyLabel}
                                    day={day}
                                    money={money}
                                    t={t}
                                  />
                                </TableCell>
                              </TableRow>
                            )}
                          </Fragment>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t('verify.title')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">{t('verify.description')}</p>
            <div className="flex gap-2">
              <Input
                value={hashInput}
                onChange={(e) => setHashInput(e.target.value)}
                placeholder={t('verify.placeholder')}
                aria-label={t('verify.title')}
                className="font-mono text-xs"
              />
              <Button onClick={verify} disabled={verifying || !isValidFingerprint(hashInput)}>
                {verifying && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t('verify.button')}
              </Button>
            </div>
            {hashInput.trim() !== '' && !isValidFingerprint(hashInput) && (
              <p className="text-xs text-muted-foreground">{t('verify.invalid')}</p>
            )}
            {verifyError && (
              <Alert variant="destructive" role="alert">
                <AlertDescription>{t('verify.error')}</AlertDescription>
              </Alert>
            )}
            {verification && !verification.found && (
              <Alert variant="destructive">
                <AlertDescription>{t('verify.notFound')}</AlertDescription>
              </Alert>
            )}
            {verification?.found && verification.extract && (
              <Alert>
                <AlertDescription className="space-y-1">
                  <p className="font-medium">{t('verify.found')}</p>
                  <p>
                    {t('verify.scope')}:{' '}
                    {verification.extract.shareholderId
                      ? t('verify.scopeMember')
                      : t('verify.scopeFull')}
                  </p>
                  <p>
                    {t('verify.asOf')}: {day(verification.extract.asOf)}
                  </p>
                  <p>
                    {t('verify.language')}:{' '}
                    {EXTRACT_LANGUAGES.find((l) => l === verification.extract?.language)
                      ? t(`languages.${verification.extract.language as ExtractLanguage}`)
                      : verification.extract.language || '—'}
                  </p>
                  <p>
                    {t('verify.createdAt')}:{' '}
                    {verification.extract.createdAt
                      ? new Date(verification.extract.createdAt).toLocaleString(locale)
                      : '—'}
                  </p>
                  <p>
                    {t('summary.lastSequence')}:{' '}
                    {safeNumber(verification.extract.lastSequenceNumber)}
                  </p>
                  {verification.extract.pseudonymisedAt && (
                    <p>
                      {t('verify.pseudonymisedAt')}:{' '}
                      {new Date(verification.extract.pseudonymisedAt).toLocaleString(locale)}
                    </p>
                  )}
                  {verification.extract.contentReproducible === false && (
                    <p>{t('verify.pseudonymisedNote')}</p>
                  )}
                </AlertDescription>
              </Alert>
            )}
          </CardContent>
        </Card>

        {/* Before the backfill the notice above says enough; a reconciliation would only list gaps. */}
        {!uninitialised && (
          <Card>
            <CardHeader>
              <CardTitle>{t('reconciliation.title')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {reconciliationFailed ? (
                <ErrorState message={t('reconciliation.error')} onRetry={loadReconciliation} />
              ) : !reconciliation ? (
                <Skeleton className="h-16 w-full" />
              ) : reconciliation.ok ? (
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-5 w-5 text-green-600" aria-hidden="true" />
                  <Badge variant="secondary">{t('reconciliation.ok')}</Badge>
                  <span className="text-sm text-muted-foreground">
                    {t('reconciliation.okDetail', {
                      count: safeNumber(reconciliation.registerMembers),
                    })}
                  </span>
                </div>
              ) : (
                <div className="space-y-3">
                  <Alert variant="destructive" role="alert">
                    <AlertDescription className="flex items-start gap-2">
                      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>
                        {t('reconciliation.mismatch', {
                          expected: safeNumber(reconciliation.expectedMembers),
                          register: safeNumber(reconciliation.registerMembers),
                          count: (reconciliation.mismatchedShareholderIds ?? []).length,
                        })}
                      </span>
                    </AlertDescription>
                  </Alert>
                  {(reconciliation.classes ?? []).length > 0 && (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>{t('classTotals.code')}</TableHead>
                            <TableHead className="text-right">
                              {t('reconciliation.expectedShares')}
                            </TableHead>
                            <TableHead className="text-right">
                              {t('reconciliation.registerShares')}
                            </TableHead>
                            <TableHead className="text-right">
                              {t('reconciliation.expectedPaidIn')}
                            </TableHead>
                            <TableHead className="text-right">
                              {t('reconciliation.registerPaidIn')}
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {reconciliation.classes.map((c) => {
                            const differs =
                              safeNumber(c.expectedShares) !== safeNumber(c.registerShares) ||
                              safeNumber(c.expectedPaidIn) !== safeNumber(c.registerPaidIn);
                            return (
                              <TableRow
                                key={c.shareClassId}
                                className={differs ? 'text-red-700 dark:text-red-300' : undefined}
                              >
                                <TableCell className="font-medium">
                                  {c.shareClassCode || '—'}
                                </TableCell>
                                <TableCell className="text-right">
                                  {safeNumber(c.expectedShares)}
                                </TableCell>
                                <TableCell className="text-right">
                                  {safeNumber(c.registerShares)}
                                </TableCell>
                                <TableCell className="text-right">
                                  {money(c.expectedPaidIn)}
                                </TableCell>
                                <TableCell className="text-right">
                                  {money(c.registerPaidIn)}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

function EntriesTimeline({
  state,
  memberId,
  onRetry,
  typeLabel,
  actorLabel,
  reasonLabel,
  partyLabel,
  day,
  money,
  t,
}: {
  state: EntriesState | undefined;
  memberId: string;
  onRetry: () => void;
  typeLabel: (type: string | null | undefined) => string;
  actorLabel: (type: string | null | undefined) => string;
  reasonLabel: (reason: string | null | undefined) => string;
  partyLabel: (party: PartyRef | null | undefined) => string;
  day: (value: string | null | undefined) => string;
  money: (value: unknown) => string;
  t: ReturnType<typeof useTranslations>;
}) {
  if (!state || state.status === 'loading') {
    return (
      <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> {t('entries.loading')}
      </div>
    );
  }
  if (state.status === 'error') {
    return <ErrorState message={t('entries.error')} onRetry={onRetry} />;
  }
  if (state.entries.length === 0) {
    return <p className="py-2 text-sm text-muted-foreground">{t('entries.empty')}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <p className="mb-2 text-sm font-medium">{t('entries.title')}</p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('entries.sequence')}</TableHead>
            <TableHead>{t('entries.day')}</TableHead>
            <TableHead>{t('entries.type')}</TableHead>
            <TableHead>{t('entries.class')}</TableHead>
            <TableHead className="text-right">{t('entries.quantity')}</TableHead>
            <TableHead className="text-right">{t('entries.amount')}</TableHead>
            <TableHead className="text-right">{t('entries.paidIn')}</TableHead>
            <TableHead>{t('entries.counterparty')}</TableHead>
            <TableHead>{t('entries.reason')}</TableHead>
            <TableHead>{t('entries.author')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {state.entries.map((e) => (
            <TableRow
              key={e.id}
              className={e.reversed ? 'text-muted-foreground line-through' : undefined}
            >
              <TableCell>{safeNumber(e.sequenceNumber)}</TableCell>
              <TableCell>{day(e.effectiveDate)}</TableCell>
              <TableCell>
                {typeLabel(e.entryType)}
                {e.reversed && (
                  <Badge variant="outline" className="ml-2 no-underline">
                    {t('entries.reversed')}
                  </Badge>
                )}
                {e.correctsEntryId && (
                  <Badge variant="outline" className="ml-2">
                    {t('entries.corrects')}
                  </Badge>
                )}
              </TableCell>
              <TableCell>{e.shareClassCode || '—'}</TableCell>
              <TableCell className="text-right">{safeNumber(e.quantity)}</TableCell>
              <TableCell className="text-right">{money(e.amount)}</TableCell>
              <TableCell className="text-right">{money(paidInShown(e))}</TableCell>
              <TableCell>{partyLabel(otherParty(e, memberId))}</TableCell>
              <TableCell>{e.transferReason ? reasonLabel(e.transferReason) : '—'}</TableCell>
              <TableCell>{actorLabel(e.actorType)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
