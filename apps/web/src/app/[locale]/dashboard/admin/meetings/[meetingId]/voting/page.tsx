'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { api, apiFetch } from '@/lib/api';
import {
  buildVoteSubmission,
  initialBallot,
  isRowChanged,
  rebaseBallot,
  resetRow,
  type Ballot,
} from '@/lib/vote-ballot';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAdmin } from '@/contexts/admin-context';
import { ArrowLeft, Download } from 'lucide-react';
import {
  ResolutionVotesList,
  RulesSummary,
  VoteWeightsCard,
  useVoteNumber,
} from '../../_components/voting-rules';
import type {
  AgendaItemDto,
  MajorityType,
  MeetingDto,
  ResolutionBallotStateDto,
  VoteChoice,
  VotingWeightsPreviewDto,
} from '@opencoop/shared';

interface MeetingDetail extends MeetingDto {
  agendaItems?: AgendaItemDto[];
}

interface ProxyPerson {
  firstName?: string | null;
  lastName?: string | null;
  companyName?: string | null;
}

interface MeetingProxy {
  id: string;
  grantorShareholderId: string;
  delegateShareholderId: string;
  revokedAt?: string | null;
  grantor?: ProxyPerson | null;
  delegate?: ProxyPerson | null;
}

interface AttendanceRow {
  id: string;
  shareholderId: string;
  checkedInAt?: string | null;
  shareholder: {
    id: string;
    firstName?: string | null;
    lastName?: string | null;
    companyName?: string | null;
    memberNumber?: string | null;
  };
}

function majorityKey(m: MajorityType): 'simple' | 'twoThirds' | 'threeQuarters' {
  switch (m) {
    case 'SIMPLE':
      return 'simple';
    case 'TWO_THIRDS':
      return 'twoThirds';
    case 'THREE_QUARTERS':
      return 'threeQuarters';
  }
}

export default function VotingPage() {
  const t = useTranslations();
  const params = useParams();
  const meetingId = (params?.meetingId as string) || '';
  const { selectedCoop } = useAdmin();

  const [meeting, setMeeting] = useState<MeetingDetail | null>(null);
  const [attendance, setAttendance] = useState<AttendanceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const fmtVotes = useVoteNumber();
  const [weights, setWeights] = useState<VotingWeightsPreviewDto | null>(null);
  const [votesRefresh, setVotesRefresh] = useState(0);
  const [proxies, setProxies] = useState<MeetingProxy[]>([]);
  const [closingId, setClosingId] = useState<string | null>(null);

  const [dialogResolutionId, setDialogResolutionId] = useState<string | null>(null);
  const [ballot, setBallot] = useState<Ballot>({});
  const [initialState, setInitialState] = useState<Ballot>({});
  const [votedIds, setVotedIds] = useState<Set<string>>(new Set());
  const [ballotStatus, setBallotStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [ballotQuantity, setBallotQuantity] = useState<number | ''>('');
  const [downloadingBallots, setDownloadingBallots] = useState(false);

  const downloadBallots = async () => {
    if (!selectedCoop || !meetingId) return;
    setDownloadingBallots(true);
    try {
      const response = await apiFetch(
        `/admin/coops/${selectedCoop.id}/meetings/${meetingId}/ballots${ballotQuantity ? `?quantity=${ballotQuantity}` : ''}`,
      );
      const blob = await response.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = 'stembiljetten.pdf';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      alert((err as Error).message || 'Download mislukt');
    } finally {
      setDownloadingBallots(false);
    }
  };

  const fetchAll = useCallback(async () => {
    if (!selectedCoop || !meetingId) return;
    setLoading(true);
    try {
      const [m, a] = await Promise.all([
        api<MeetingDetail>(`/admin/coops/${selectedCoop.id}/meetings/${meetingId}`),
        api<AttendanceRow[]>(`/admin/coops/${selectedCoop.id}/meetings/${meetingId}/attendance`),
      ]);
      setMeeting(m);
      setAttendance(a);
      setError(null);
      // Statutory voting rules: optional. A failure (e.g. 404) means nothing extra is shown.
      let preview: VotingWeightsPreviewDto | null = null;
      try {
        preview = await api<VotingWeightsPreviewDto>(
          `/admin/coops/${selectedCoop.id}/meetings/${meetingId}/voting-weights`,
        );
      } catch {
        preview = null;
      }
      setWeights(preview);
      // Proxy grantors can only vote through their delegate when the rules are active.
      let proxyList: MeetingProxy[] = [];
      if (preview?.active) {
        try {
          const list = await api<MeetingProxy[]>(
            `/admin/coops/${selectedCoop.id}/meetings/${meetingId}/proxies`,
          );
          proxyList = Array.isArray(list) ? list : [];
        } catch {
          proxyList = [];
        }
      }
      setProxies(proxyList);
      setVotesRefresh((n) => n + 1);
    } catch {
      setError(t('meetings.detail.loadError'));
    } finally {
      setLoading(false);
    }
  }, [selectedCoop, meetingId, t]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const resolutions = useMemo(() => {
    const items = (meeting?.agendaItems ?? []).slice().sort((a, b) => a.order - b.order);
    return items.filter((i) => i.type !== 'INFORMATIONAL' && i.resolution);
  }, [meeting]);

  const rulesActive = !!weights?.active;

  const checkedIn = useMemo(() => attendance.filter((a) => !!a.checkedInAt), [attendance]);

  const shName = (sh: AttendanceRow['shareholder']) => {
    if (sh.companyName) return sh.companyName;
    return `${sh.firstName ?? ''} ${sh.lastName ?? ''}`.trim() || '—';
  };

  const personName = (p?: ProxyPerson | null) => {
    if (!p) return '—';
    if (p.companyName) return p.companyName;
    return `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() || '—';
  };

  // Grantors who vote through a checked-in delegate (only when the rules are active).
  const proxyGrantors = useMemo(() => {
    if (!rulesActive) return [];
    const present = new Set(checkedIn.map((a) => a.shareholderId));
    const seen = new Set<string>();
    return proxies.filter((p) => {
      if (p.revokedAt || !present.has(p.delegateShareholderId)) return false;
      if (present.has(p.grantorShareholderId) || seen.has(p.grantorShareholderId)) return false;
      seen.add(p.grantorShareholderId);
      return true;
    });
  }, [rulesActive, proxies, checkedIn]);

  const voteRows = useMemo(
    () => [
      ...checkedIn.map((a) => ({
        id: a.shareholderId,
        name: shName(a.shareholder),
        memberNumber: a.shareholder.memberNumber,
        viaProxyOf: null as string | null,
      })),
      ...proxyGrantors.map((p) => ({
        id: p.grantorShareholderId,
        name: personName(p.grantor),
        memberNumber: null,
        viaProxyOf: personName(p.delegate),
      })),
    ],
    // shName and personName are pure helpers
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [checkedIn, proxyGrantors],
  );
  const rowIds = useMemo(() => voteRows.map((r) => r.id), [voteRows]);

  const ballotStateUrl = (resolutionId: string) =>
    `/admin/coops/${selectedCoop?.id}/meetings/${meetingId}/resolutions/${resolutionId}/ballot-state`;

  // The resolution whose dialog is open; a late answer for another one is dropped.
  const openResolutionRef = useRef<string | null>(null);

  const openVoteDialog = async (resolutionId: string) => {
    openResolutionRef.current = resolutionId;
    setDialogResolutionId(resolutionId);
    setBallot({});
    setInitialState({});
    setVotedIds(new Set());
    setDialogError(null);
    setBallotStatus('loading');
    try {
      const state = await api<ResolutionBallotStateDto>(ballotStateUrl(resolutionId));
      if (openResolutionRef.current !== resolutionId) return;
      const initial = initialBallot(rowIds, state?.ownVotes);
      setInitialState(initial);
      setBallot(initial);
      setVotedIds(new Set(state?.votedShareholderIds ?? []));
      setBallotStatus('ready');
    } catch {
      if (openResolutionRef.current !== resolutionId) return;
      // Never fall back to a default ballot: saving stays blocked.
      setBallotStatus('error');
    }
  };

  const closeVoteDialog = () => {
    openResolutionRef.current = null;
    setDialogResolutionId(null);
    setDialogError(null);
  };

  const submission = useMemo(() => {
    const proxyByGrantor = new Map(proxyGrantors.map((p) => [p.grantorShareholderId, p.id]));
    return buildVoteSubmission(rowIds, ballot, initialState, votedIds, proxyByGrantor);
  }, [rowIds, ballot, initialState, votedIds, proxyGrantors]);

  const submitVotes = async () => {
    if (!selectedCoop || !meeting || !dialogResolutionId) return;
    if (ballotStatus !== 'ready' || submission.length === 0) return;
    setSubmitting(true);
    setDialogError(null);
    try {
      await api(
        `/admin/coops/${selectedCoop.id}/meetings/${meeting.id}/resolutions/${dialogResolutionId}/votes`,
        { method: 'POST', body: { votes: submission } },
      );
      closeVoteDialog();
      fetchAll();
    } catch (err) {
      if ((err as { status?: number })?.status === 409) {
        setDialogError(t('meetings.voting.voteConflict'));
        try {
          const state = await api<ResolutionBallotStateDto>(ballotStateUrl(dialogResolutionId));
          if (openResolutionRef.current !== dialogResolutionId) return;
          const initial = initialBallot(rowIds, state?.ownVotes);
          const voted = new Set(state?.votedShareholderIds ?? []);
          setBallot(rebaseBallot(ballot, initialState, initial, votedIds, voted));
          setInitialState(initial);
          setVotedIds(voted);
        } catch {
          if (openResolutionRef.current !== dialogResolutionId) return;
          // The refresh failed: block saving rather than reuse stale markers.
          setBallotStatus('error');
        }
      } else {
        setDialogError(t('meetings.voting.saveError'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const closeResolution = async (resolutionId: string) => {
    if (!selectedCoop || !meeting) return;
    if (!confirm(t('meetings.voting.closeConfirm'))) return;
    setClosingId(resolutionId);
    try {
      await api(
        `/admin/coops/${selectedCoop.id}/meetings/${meeting.id}/resolutions/${resolutionId}/close`,
        { method: 'POST' },
      );
      fetchAll();
    } catch {
      setError(t('meetings.voting.closeError'));
    } finally {
      setClosingId(null);
    }
  };

  if (!selectedCoop) {
    return (
      <div className="p-6">
        <p className="text-muted-foreground">{t('admin.selectCoop')}</p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="animate-pulse h-8 w-64 bg-muted rounded" />
        <div className="animate-pulse h-40 bg-muted rounded-lg" />
      </div>
    );
  }

  if (!meeting) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{error || t('meetings.detail.notFound')}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Button asChild variant="ghost" size="sm">
          <Link href={`/dashboard/admin/meetings/${meeting.id}`}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            {t('meetings.detail.backToList')}
          </Link>
        </Button>
      </div>

      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-bold">{t('meetings.voting.heading')}</h1>
          <p className="text-sm text-muted-foreground">{meeting.title}</p>
        </div>
        <div className="flex items-center gap-3">
          <Input
            type="number"
            min={3}
            step={3}
            value={ballotQuantity}
            onChange={(e) => setBallotQuantity(e.target.value === '' ? '' : Number(e.target.value))}
            placeholder={t('meetings.voting.ballotQuantityPlaceholder')}
            className="w-36"
          />
          <Button onClick={downloadBallots} disabled={downloadingBallots} variant="outline">
            <Download className="h-4 w-4 mr-2" />
            {downloadingBallots ? t('common.loading') : t('meetings.voting.downloadBallots')}
          </Button>
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {rulesActive && weights && <VoteWeightsCard weights={weights} />}

      {resolutions.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            {t('meetings.voting.noResolutions')}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {resolutions.map((item) => {
            const r = item.resolution!;
            const isClosed = !!r.closedAt;
            const mKey = majorityKey(r.majorityType);
            return (
              <Card key={item.id}>
                <CardHeader>
                  <div className="flex items-start justify-between flex-wrap gap-2">
                    <div>
                      <CardTitle className="text-base">
                        {item.order}. {item.title}
                      </CardTitle>
                      <div className="flex gap-2 mt-2">
                        <Badge variant="outline">
                          {t(
                            `meetings.voting.majority.${mKey}` as 'meetings.voting.majority.simple',
                          )}
                        </Badge>
                        {isClosed ? (
                          <Badge variant={r.passed ? 'default' : 'destructive'}>
                            {r.passed
                              ? t('meetings.voting.outcome.passed')
                              : t('meetings.voting.outcome.rejected')}
                          </Badge>
                        ) : (
                          <Badge variant="secondary">
                            {t('meetings.voting.outcome.notClosed')}
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <blockquote className="border-l-2 pl-4 italic text-sm text-muted-foreground whitespace-pre-wrap">
                    {r.proposedText}
                  </blockquote>

                  {r.cappedVotesFor != null ? (
                    <div className="space-y-2">
                      <div className="flex gap-4 text-sm flex-wrap items-center">
                        <span>
                          <strong>{fmtVotes(r.cappedVotesFor)}</strong> {t('meetings.voting.for')}
                        </span>
                        <span>
                          <strong>{fmtVotes(r.cappedVotesAgainst)}</strong>{' '}
                          {t('meetings.voting.against')}
                        </span>
                        <span>
                          <strong>{fmtVotes(r.cappedVotesAbstain)}</strong>{' '}
                          {t('meetings.voting.abstain')}
                        </span>
                        <Badge variant={isClosed ? 'default' : 'secondary'}>
                          {isClosed
                            ? t('meetings.votingRules.final')
                            : t('meetings.votingRules.provisional')}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {t('meetings.votingRules.beforeCap', {
                          for: fmtVotes(r.votesFor),
                          against: fmtVotes(r.votesAgainst),
                          abstain: fmtVotes(r.votesAbstain),
                        })}
                      </p>
                      {r.votingRules && <RulesSummary rules={r.votingRules} />}
                    </div>
                  ) : (
                    <div className="flex gap-4 text-sm">
                      <span>
                        <strong>{r.votesFor}</strong> {t('meetings.voting.for')}
                      </span>
                      <span>
                        <strong>{r.votesAgainst}</strong> {t('meetings.voting.against')}
                      </span>
                      <span>
                        <strong>{r.votesAbstain}</strong> {t('meetings.voting.abstain')}
                      </span>
                    </div>
                  )}

                  {!isClosed && (
                    <div className="flex gap-2 flex-wrap">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => openVoteDialog(r.id)}
                        disabled={checkedIn.length === 0}
                      >
                        {t('meetings.voting.enterVotes')}
                      </Button>
                      <Button
                        variant="default"
                        size="sm"
                        onClick={() => closeResolution(r.id)}
                        disabled={closingId === r.id}
                      >
                        {closingId === r.id
                          ? t('common.loading')
                          : t('meetings.voting.closeResolution')}
                      </Button>
                    </div>
                  )}

                  {(rulesActive || r.cappedVotesFor != null) && (
                    <ResolutionVotesList
                      coopId={selectedCoop.id}
                      meetingId={meeting.id}
                      resolutionId={r.id}
                      refreshKey={votesRefresh}
                    />
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Bulk vote entry dialog */}
      <Dialog
        open={dialogResolutionId !== null}
        onOpenChange={(open) => !open && closeVoteDialog()}
      >
        <DialogContent className="max-w-2xl max-h-[80vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>{t('meetings.voting.enterVotes')}</DialogTitle>
          </DialogHeader>

          {ballotStatus === 'loading' && (
            <p className="text-sm text-muted-foreground">{t('common.loading')}</p>
          )}
          {ballotStatus === 'error' && (
            <Alert variant="destructive">
              <AlertDescription>{t('meetings.voting.ballotStateError')}</AlertDescription>
            </Alert>
          )}
          {dialogError && (
            <Alert variant="destructive">
              <AlertDescription>{dialogError}</AlertDescription>
            </Alert>
          )}

          <div className="flex-1 overflow-y-auto">
            {checkedIn.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                {t('meetings.voting.noCheckedIn')}
              </p>
            ) : (
              <table className="w-full text-sm tabular-nums">
                <thead className="sticky top-0 bg-popover">
                  <tr className="border-b">
                    <th className="text-left py-2">{t('meetings.voting.columns.shareholder')}</th>
                    <th className="text-center py-2 w-20">{t('meetings.voting.for')}</th>
                    <th className="text-center py-2 w-20">{t('meetings.voting.against')}</th>
                    <th className="text-center py-2 w-20">{t('meetings.voting.abstain')}</th>
                  </tr>
                </thead>
                <tbody>
                  {voteRows.map((a) => (
                    <tr key={a.id} className="border-b last:border-0">
                      <td className="py-2">
                        <div className="font-medium">{a.name}</div>
                        {a.memberNumber && (
                          <div className="text-xs text-muted-foreground">#{a.memberNumber}</div>
                        )}
                        {a.viaProxyOf && (
                          <div className="text-xs text-muted-foreground">
                            {t('meetings.votingRules.viaProxyOf', { name: a.viaProxyOf })}
                          </div>
                        )}
                        {ballotStatus === 'ready' && initialState[a.id] !== undefined && (
                          <div className="text-xs text-muted-foreground">
                            {t('meetings.voting.ownEarlierVote')}
                          </div>
                        )}
                        {ballotStatus === 'ready' &&
                          votedIds.has(a.id) &&
                          initialState[a.id] === undefined && (
                            <div className="text-xs text-muted-foreground">
                              {t('meetings.voting.alreadyVoted')}
                            </div>
                          )}
                        {isRowChanged(a.id, ballot, initialState) && (
                          <button
                            type="button"
                            className="text-xs underline text-muted-foreground hover:text-foreground"
                            onClick={() => setBallot((prev) => resetRow(prev, a.id, initialState))}
                          >
                            {t('meetings.voting.clearChoice')}
                          </button>
                        )}
                      </td>
                      {(['FOR', 'AGAINST', 'ABSTAIN'] as VoteChoice[]).map((choice) => (
                        <td key={choice} className="text-center py-2">
                          <input
                            type="radio"
                            name={`vote-${a.id}`}
                            checked={ballot[a.id] === choice}
                            disabled={ballotStatus !== 'ready'}
                            onChange={() =>
                              setBallot((prev) => ({
                                ...prev,
                                [a.id]: choice,
                              }))
                            }
                            className="h-4 w-4"
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <DialogFooter>
            {ballotStatus === 'ready' && submission.length === 0 && (
              <p className="text-xs text-muted-foreground sm:mr-auto self-center">
                {t('meetings.voting.nothingToSave')}
              </p>
            )}
            <Button variant="outline" onClick={closeVoteDialog}>
              {t('meetings.voting.cancel')}
            </Button>
            <Button
              onClick={submitVotes}
              disabled={
                submitting ||
                checkedIn.length === 0 ||
                ballotStatus !== 'ready' ||
                submission.length === 0
              }
            >
              {submitting ? t('common.loading') : t('meetings.voting.submitVotes')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
