'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useAdmin } from '@/contexts/admin-context';
import { usePermissions } from '@/contexts/permissions-context';
import { useLocale } from '@/contexts/locale-context';
import { Link } from '@/i18n/routing';
import { KpiStrip, PageHead, StatusPill } from '@/components/app/primitives';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ErrorState } from '@/components/ui/error-state';
import { api } from '@/lib/api';
import { formatCurrency } from '@opencoop/shared';
import { ChevronRight, UserPlus } from 'lucide-react';
import { CapitalTimelineChart } from '@/components/charts/capital-timeline-chart';
import { CapitalByProjectChart } from '@/components/charts/capital-by-project-chart';
import { ShareholderGrowthChart } from '@/components/charts/shareholder-growth-chart';
import { TransactionActivityChart } from '@/components/charts/transaction-activity-chart';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export type Period = 'day' | 'month' | 'quarter' | 'year' | 'all';

interface Stats {
  totalShareholders: number;
  activeShareholders: number;
  totalCapital: number;
  pendingRegistrations: number;
}

interface ReferralAnalytics {
  totalReferrals: number;
  convertedReferrals: number;
  conversionRate: number;
  sharesFromReferrals: number;
  capitalFromReferrals: number;
  topReferrers: Array<{
    id: string;
    name: string;
    referralCode: string;
    totalReferred: number;
    convertedReferred: number;
  }>;
}

export default function AdminPage() {
  const t = useTranslations();
  const { selectedCoop } = useAdmin();
  const { hasPermission } = usePermissions();
  const { locale } = useLocale();
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState<Period>('month');
  const [referralStats, setReferralStats] = useState<ReferralAnalytics | null>(null);

  const loadStats = useCallback(() => {
    if (!selectedCoop) return;
    setLoading(true);
    setError(null);
    Promise.all([
      api<Stats>(`/admin/coops/${selectedCoop.id}/stats`),
      api<ReferralAnalytics>(`/admin/coops/${selectedCoop.id}/analytics/referrals`).catch(
        () => null,
      ),
    ])
      .then(([statsData, referralData]) => {
        setStats(statsData);
        setReferralStats(referralData);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load'))
      .finally(() => setLoading(false));
  }, [selectedCoop]);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  if (!selectedCoop) {
    return <p className="text-muted-foreground">{t('admin.selectCoop')}</p>;
  }

  const title = `${selectedCoop.name} - ${t('common.overview')}`;

  if (error) {
    return (
      <div className="space-y-6">
        <PageHead title={title} />
        <ErrorState onRetry={loadStats} />
      </div>
    );
  }

  // Labels are headings so the strip stays navigable and testable by heading name.
  const label = (text: string) => <h2 className="m-0 text-inherit font-normal">{text}</h2>;
  const kpis = [
    {
      label: label(t('admin.shareholders.total')),
      value: stats?.totalShareholders ?? 0,
    },
    {
      label: label(t('admin.shareholders.active')),
      value: stats?.activeShareholders ?? 0,
    },
    {
      label: label(t('admin.totalCapital')),
      value: formatCurrency(stats?.totalCapital ?? 0, locale),
    },
    {
      label: label(t('transactions.pending')),
      value: stats?.pendingRegistrations ?? 0,
    },
  ];
  const pending = stats?.pendingRegistrations ?? 0;
  // Same rule as the Transacties item in components/app/nav-model.ts.
  const canReview = hasPermission('canManageTransactions');

  return (
    <div>
      <PageHead title={title} />

      <KpiStrip items={kpis} loading={loading} />

      {!loading && canReview && pending > 0 && (
        <section aria-labelledby="oc-attn" className="mb-6">
          <h2 id="oc-attn" className="sr-only">
            {t('appShell.pages.attentionTitle')}
          </h2>
          <Link
            href="/dashboard/admin/transactions"
            className="flex min-h-[44px] items-center gap-3 rounded-[10px] border border-[var(--oc-border-subtle)] px-3.5 py-2.5 text-sm text-foreground no-underline hover:bg-[var(--oc-row-hover)]"
          >
            <StatusPill tone="warn">{t('transactions.statuses.PENDING')}</StatusPill>
            <span className="min-w-0 flex-1 break-words">
              {t('appShell.pages.pendingRegistrations', { count: pending })}
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 font-semibold">
              {t('appShell.pages.review')}
              <ChevronRight className="h-4 w-4" aria-hidden />
            </span>
          </Link>
        </section>
      )}

      {/* Charts */}
      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-lg font-semibold">{t('analytics.charts')}</h2>
        <Tabs value={period} onValueChange={(v) => setPeriod(v as Period)}>
          <TabsList className="h-auto min-h-8 w-full max-w-full justify-start">
            <TabsTrigger value="day" className="text-xs px-2 py-1">
              {t('analytics.periods.day')}
            </TabsTrigger>
            <TabsTrigger value="month" className="text-xs px-2 py-1">
              {t('analytics.periods.month')}
            </TabsTrigger>
            <TabsTrigger value="quarter" className="text-xs px-2 py-1">
              {t('analytics.periods.quarter')}
            </TabsTrigger>
            <TabsTrigger value="year" className="text-xs px-2 py-1">
              {t('analytics.periods.year')}
            </TabsTrigger>
            <TabsTrigger value="all" className="text-xs px-2 py-1">
              {t('analytics.periods.all')}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <CapitalTimelineChart period={period} />
        <CapitalByProjectChart />
        <ShareholderGrowthChart period={period} />
        <TransactionActivityChart period={period} />
      </div>

      {/* Referral Analytics */}
      {referralStats &&
        (referralStats.totalReferrals > 0 || referralStats.topReferrers.length > 0) && (
          <>
            <h2 className="mt-8 mb-3 flex items-center gap-2 text-lg font-semibold">
              <UserPlus className="h-5 w-5 text-success" aria-hidden />
              {t('referral.admin.title')}
            </h2>
            <KpiStrip
              items={[
                { label: t('referral.admin.totalReferrals'), value: referralStats.totalReferrals },
                {
                  label: t('referral.admin.convertedReferrals'),
                  value: referralStats.convertedReferrals,
                },
                {
                  label: t('referral.admin.conversionRate'),
                  value: `${(referralStats.conversionRate * 100).toFixed(1)}%`,
                },
                {
                  label: t('referral.admin.capitalFromReferrals'),
                  value: formatCurrency(referralStats.capitalFromReferrals, locale),
                },
              ]}
            />

            {referralStats.topReferrers.length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-semibold">{t('referral.admin.leaderboard')}</h3>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('referral.admin.name')}</TableHead>
                      <TableHead>{t('referral.admin.code')}</TableHead>
                      <TableHead className="text-right">{t('referral.admin.referred')}</TableHead>
                      <TableHead className="text-right">
                        {t('referral.admin.convertedReferrals')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {referralStats.topReferrers.map((referrer) => (
                      <TableRow key={referrer.id}>
                        <TableCell className="font-medium">{referrer.name}</TableCell>
                        <TableCell className="oc-mono text-xs">{referrer.referralCode}</TableCell>
                        <TableCell className="text-right">{referrer.totalReferred}</TableCell>
                        <TableCell className="text-right">{referrer.convertedReferred}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </>
        )}
    </div>
  );
}
