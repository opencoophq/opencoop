'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { api } from '@/lib/api';
import { useLocale } from '@/contexts/locale-context';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDate } from '@opencoop/shared';
import type {
  ResolutionVotesDto,
  VoteWeightReason,
  VotingRulesSnapshotDto,
  VotingWeightsPreviewDto,
} from '@opencoop/shared';
import { ChevronDown, ChevronRight } from 'lucide-react';

/** Number formatter in the user's locale, at most 2 decimals. Safe for null/NaN. */
export function useVoteNumber() {
  const { locale } = useLocale();
  return useCallback(
    (value: number | string | null | undefined) => {
      if (value === null || value === undefined || value === '') return '—';
      const n = Number(value);
      if (!Number.isFinite(n)) return '—';
      return n.toLocaleString(locale, { maximumFractionDigits: 2 });
    },
    [locale],
  );
}

function useRecordDay() {
  const { locale } = useLocale();
  return (day: string | null | undefined) =>
    day ? formatDate(`${day.slice(0, 10)}T12:00:00`, locale, { dateStyle: 'long' }) : '—';
}

export function ReasonBadges({ reasons }: { reasons: VoteWeightReason[] }) {
  const t = useTranslations('meetings.votingRules');
  if (!reasons || reasons.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {reasons.map((reason) => (
        <Badge
          key={reason}
          variant={reason === 'CAPPED' ? 'secondary' : 'outline'}
          title={t(`reasonHelp.${reason}`)}
        >
          {t(`reason.${reason}`)}
        </Badge>
      ))}
    </div>
  );
}

/** Rule summary line for one calculation (D, L, record day). */
export function RulesSummary({ rules }: { rules: VotingRulesSnapshotDto }) {
  const t = useTranslations('meetings.votingRules');
  const fmt = useVoteNumber();
  const fmtDay = useRecordDay();
  return (
    <dl className="grid grid-cols-2 md:grid-cols-5 gap-3 text-sm">
      <div>
        <dt className="text-muted-foreground">{t('recordDay')}</dt>
        <dd className="font-medium">{fmtDay(rules.recordDay)}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">{t('basisLabel')}</dt>
        <dd className="font-medium">{t(`basis.${rules.basis}`)}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">{t('capPercent')}</dt>
        <dd className="font-medium">
          {rules.capEnabled ? `${fmt(rules.capPercent)} %` : t('capOff')}
        </dd>
      </div>
      <div>
        <dt className="text-muted-foreground">{t('denominator')}</dt>
        <dd className="font-medium">{fmt(rules.denominator)}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">{t('limit')}</dt>
        <dd className="font-medium">{rules.limit != null ? fmt(rules.limit) : '—'}</dd>
      </div>
    </dl>
  );
}

export function VoteWeightsCard({ weights }: { weights: VotingWeightsPreviewDto }) {
  const t = useTranslations('meetings.votingRules');
  const fmt = useVoteNumber();
  if (!weights.active || !weights.rules) return null;
  const rows = weights.rows ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('weightsTitle')}</CardTitle>
        <p className="text-sm text-muted-foreground">{t('weightsHelp')}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <RulesSummary rules={weights.rules} />
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noRows')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">{t('columns.shareholder')}</th>
                  <th className="py-2 pr-3 font-medium">{t('columns.present')}</th>
                  <th className="py-2 pr-3 font-medium">{t('columns.heldBy')}</th>
                  <th className="py-2 pr-3 font-medium text-right">{t('columns.raw')}</th>
                  <th className="py-2 pr-3 font-medium text-right">{t('columns.eligible')}</th>
                  <th className="py-2 pr-3 font-medium text-right">{t('columns.capped')}</th>
                  <th className="py-2 font-medium">{t('columns.reasons')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.shareholderId} className="border-b last:border-0 align-top">
                    <td className="py-2 pr-3">
                      <div className="font-medium">{row.name}</div>
                      {row.memberNumber && (
                        <div className="text-xs text-muted-foreground">#{row.memberNumber}</div>
                      )}
                    </td>
                    <td className="py-2 pr-3">{row.present ? t('yes') : t('no')}</td>
                    <td className="py-2 pr-3">
                      {row.holderShareholderId !== row.shareholderId ? row.holderName : '—'}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{fmt(row.rawWeight)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{fmt(row.eligibleWeight)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums font-medium">
                      {fmt(row.cappedWeight)}
                    </td>
                    <td className="py-2">
                      <ReasonBadges reasons={row.reasons} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

interface ResolutionVotesListProps {
  coopId: string;
  meetingId: string;
  resolutionId: string;
  /** Changes whenever votes were recorded or the resolution closed; reloads an open list. */
  refreshKey: number;
}

export function ResolutionVotesList({
  coopId,
  meetingId,
  resolutionId,
  refreshKey,
}: ResolutionVotesListProps) {
  const t = useTranslations('meetings.votingRules');
  const tv = useTranslations('meetings.voting');
  const fmt = useVoteNumber();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ResolutionVotesDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    api<ResolutionVotesDto>(
      `/admin/coops/${coopId}/meetings/${meetingId}/resolutions/${resolutionId}/votes`,
    )
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setFailed(false);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, coopId, meetingId, resolutionId, refreshKey]);

  const votes = data?.votes ?? [];
  return (
    <div className="border-t pt-3">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="-ml-2"
      >
        {open ? (
          <ChevronDown className="h-4 w-4 mr-1" />
        ) : (
          <ChevronRight className="h-4 w-4 mr-1" />
        )}
        {t('votesAndWeights')}
      </Button>
      {open && (
        <div className="mt-2">
          {loading && !data ? (
            <p className="text-sm text-muted-foreground">…</p>
          ) : failed ? (
            <p className="text-sm text-destructive">{t('loadError')}</p>
          ) : votes.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noVotes')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">{t('columns.shareholder')}</th>
                    <th className="py-2 pr-3 font-medium">{t('columns.choice')}</th>
                    <th className="py-2 pr-3 font-medium text-right">{t('columns.raw')}</th>
                    <th className="py-2 pr-3 font-medium text-right">{t('columns.counted')}</th>
                    <th className="py-2 pr-3 font-medium text-right">{t('columns.capped')}</th>
                    <th className="py-2 font-medium">{t('columns.reasons')}</th>
                  </tr>
                </thead>
                <tbody>
                  {votes.map((v) => (
                    <tr key={v.voteId} className="border-b last:border-0 align-top">
                      <td className="py-2 pr-3">
                        <div className="font-medium">{v.name}</div>
                        {v.memberNumber && (
                          <div className="text-xs text-muted-foreground">#{v.memberNumber}</div>
                        )}
                        {v.castViaProxyId && (
                          <Badge variant="outline" className="mt-1">
                            {t('viaProxy')}
                          </Badge>
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        {tv(
                          v.choice === 'FOR'
                            ? 'for'
                            : v.choice === 'AGAINST'
                              ? 'against'
                              : 'abstain',
                        )}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{fmt(v.rawWeight)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{fmt(v.weight)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums font-medium">
                        {fmt(v.cappedWeight)}
                      </td>
                      <td className="py-2">
                        <ReasonBadges reasons={v.reasons} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
