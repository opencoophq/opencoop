'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale as useUiLanguage, useTranslations } from 'next-intl';
import { useAdmin } from '@/contexts/admin-context';
import { useLocale } from '@/contexts/locale-context';
import { api } from '@/lib/api';
import { formatCurrency } from '@opencoop/shared';
import { Card, CardContent } from '@/components/ui/card';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { ReportFilters } from './report-filters';
import { ExportButtons } from './export-buttons';
import { CapitalExportButtons } from './capital-export-buttons';
import { CopyTableButton } from './copy-table-button';
import { ChartActionBar } from '@/components/charts/chart-action-bar';

const COLORS = [
  'hsl(221, 83%, 53%)',
  'hsl(142, 71%, 45%)',
  'hsl(262, 83%, 58%)',
  'hsl(25, 95%, 53%)',
  'hsl(350, 89%, 60%)',
  'hsl(174, 72%, 40%)',
  'hsl(47, 96%, 53%)',
  'hsl(280, 67%, 51%)',
];

interface Movement {
  date: string;
  type: string;
  shareholderName: string;
  shareClass: string;
  quantity: number;
  amount: number;
}

interface CapitalTimelineBucket {
  date: string;
  projects: { projectId: string | null; projectName: string; capital: number }[];
  total: number;
}

interface RegisterMeasures {
  shares: number;
  subscribed: number;
  paidIn: number;
}

interface RegisterClassLine {
  shareClassCode: string;
  shareClassName: string;
  opening: RegisterMeasures;
  mutations: RegisterMeasures;
  closing: RegisterMeasures;
  difference: RegisterMeasures;
  reconciled: boolean;
}

/** Present only when the coop's capital export is on (see RegisterCapitalStatement in the API). */
interface RegisterSection {
  lastSequenceNumber: number;
  reconciled: boolean;
  classes: RegisterClassLine[];
  total: Omit<RegisterClassLine, 'shareClassCode' | 'shareClassName'>;
}

const REGISTER_TYPES = [
  'ISSUE',
  'PAYMENT',
  'TRANSFER',
  'WITHDRAWAL',
  'EXCLUSION',
  'REPAYMENT',
  'CORRECTION',
] as const;

const num = (n: number | null | undefined) => (Number.isFinite(n) ? Number(n) : 0);

interface CapitalStatement {
  openingBalance: number;
  closingBalance: number;
  movements: Movement[];
  capitalTimeline?: CapitalTimelineBucket[];
  register?: RegisterSection;
  /** The capital export is on, but the register is not initialised: legacy figures. */
  registerNotInitialised?: boolean;
}

export function CapitalStatementPreview() {
  const t = useTranslations('reports');
  const { selectedCoop } = useAdmin();
  const { locale } = useLocale();
  const now = new Date();
  const [from, setFrom] = useState(`${now.getFullYear()}-01-01`);
  const [to, setTo] = useState(now.toISOString().split('T')[0]);
  const [data, setData] = useState<CapitalStatement | null>(null);
  const [loading, setLoading] = useState(false);
  const tableRef = useRef<HTMLTableElement>(null);
  const language = useUiLanguage();
  const areaChartRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!selectedCoop) return;
    setLoading(true);
    api<CapitalStatement>(
      `/admin/coops/${selectedCoop.id}/reports/capital-statement?from=${from}&to=${to}`,
    )
      .then(setData)
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  }, [selectedCoop?.id, from, to]);

  const typeLabel = (type: string) => {
    if (data?.register && (REGISTER_TYPES as readonly string[]).includes(type)) {
      return t(`registerTypes.${type}`);
    }
    const map: Record<string, string> = {
      BUY: t('types.buy'),
      SELL: t('types.sell'),
    };
    return map[type] || type;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <ReportFilters
          type="dateRange"
          from={from}
          to={to}
          onFromChange={setFrom}
          onToChange={setTo}
        />
        <div className="flex items-center gap-2">
          <CopyTableButton tableRef={tableRef} />
          <ExportButtons
            reportType="capital-statement"
            // The register-based PDF and the register-not-initialised notice are translated;
            // the plain legacy request stays as it was.
            params={
              data?.register || data?.registerNotInitialised
                ? { from, to, locale: language }
                : { from, to }
            }
            disabled={!data}
            pdfSupported
          />
        </div>
      </div>

      {data?.register && <CapitalExportButtons from={from} to={to} disabled={!data} />}

      {data?.registerNotInitialised && (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
          {t('capitalStatement.registerNotInitialised')}
        </p>
      )}

      {data && (
        <div className="space-y-4">
          {data.register ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                ['capitalStatement.openingSubscribed', data.register.total.opening.subscribed],
                ['capitalStatement.closingSubscribed', data.register.total.closing.subscribed],
                ['capitalStatement.openingPaidIn', data.register.total.opening.paidIn],
                ['capitalStatement.closingPaidIn', data.register.total.closing.paidIn],
              ].map(([key, value]) => (
                <Card key={key as string}>
                  <CardContent className="pt-4">
                    <p className="text-sm text-muted-foreground">{t(key as string)}</p>
                    <p className="text-xl font-bold">
                      {formatCurrency(num(value as number), locale)}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Card>
                <CardContent className="pt-4">
                  <p className="text-sm text-muted-foreground">
                    {t('capitalStatement.openingBalance')}
                  </p>
                  <p className="text-xl font-bold">{formatCurrency(data.openingBalance, locale)}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-4">
                  <p className="text-sm text-muted-foreground">
                    {t('capitalStatement.closingBalance')}
                  </p>
                  <p className="text-xl font-bold">{formatCurrency(data.closingBalance, locale)}</p>
                </CardContent>
              </Card>
            </div>
          )}

          {/* Capital Growth by Project — stacked area chart */}
          {data.capitalTimeline &&
            data.capitalTimeline.length > 0 &&
            (() => {
              const projectKeys = data.capitalTimeline[0].projects.map(
                (p) => p.projectId ?? 'unassigned',
              );
              const projectLabels = new Map(
                data.capitalTimeline[0].projects.map((p) => [
                  p.projectId ?? 'unassigned',
                  p.projectName,
                ]),
              );
              const chartData = data.capitalTimeline.map((b) => {
                const point: Record<string, unknown> = { date: b.date };
                for (const p of b.projects) {
                  point[p.projectId ?? 'unassigned'] = p.capital;
                }
                return point;
              });
              return (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-sm font-semibold">
                      {t('capitalStatement.capitalGrowthByProject')}
                    </h3>
                    <ChartActionBar
                      chartRef={areaChartRef}
                      filename={`capital-growth-${from}-${to}`}
                    />
                  </div>
                  <div ref={areaChartRef}>
                    <ResponsiveContainer width="100%" height={280}>
                      <AreaChart data={chartData}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis
                          dataKey="date"
                          tickFormatter={(d: string) => {
                            const dt = new Date(d);
                            return `${dt.getUTCMonth() + 1}/${String(dt.getUTCFullYear()).slice(2)}`;
                          }}
                          fontSize={11}
                        />
                        <YAxis
                          tickFormatter={(v: number) =>
                            v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v)
                          }
                          fontSize={11}
                        />
                        <Tooltip
                          formatter={(value: any, name: any) => [
                            formatCurrency(Number(value) || 0, locale),
                            projectLabels.get(String(name)) ?? name,
                          ]}
                          labelFormatter={(d) => new Date(String(d)).toLocaleDateString(locale)}
                        />
                        <Legend
                          formatter={(value) => (
                            <span className="text-xs">{projectLabels.get(value) ?? value}</span>
                          )}
                        />
                        {projectKeys.map((key, i) => (
                          <Area
                            key={key}
                            type="monotone"
                            dataKey={key}
                            stackId="1"
                            stroke={COLORS[i % COLORS.length]}
                            fill={COLORS[i % COLORS.length]}
                            fillOpacity={0.6}
                          />
                        ))}
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              );
            })()}

          {data.register && (
            <p className="text-sm text-muted-foreground">{t('capitalStatement.dateRule')}</p>
          )}

          {data.movements.length > 0 ? (
            <div className="border rounded-md overflow-auto">
              <table ref={tableRef} className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium">
                      {t('capitalStatement.date')}
                    </th>
                    <th className="text-left px-3 py-2 font-medium">
                      {t('capitalStatement.type')}
                    </th>
                    <th className="text-left px-3 py-2 font-medium">
                      {t('capitalStatement.shareholder')}
                    </th>
                    <th className="text-left px-3 py-2 font-medium">
                      {t('capitalStatement.shareClass')}
                    </th>
                    <th className="text-right px-3 py-2 font-medium">
                      {t('capitalStatement.qty')}
                    </th>
                    <th className="text-right px-3 py-2 font-medium">
                      {data.register
                        ? t('capitalStatement.paidInAmount')
                        : t('capitalStatement.amount')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.movements.map((m, i) => (
                    <tr key={i} className="border-t">
                      <td className="px-3 py-2">{new Date(m.date).toLocaleDateString(locale)}</td>
                      <td className="px-3 py-2">{typeLabel(m.type)}</td>
                      <td className="px-3 py-2">{m.shareholderName}</td>
                      <td className="px-3 py-2">{m.shareClass}</td>
                      <td className="px-3 py-2 text-right">{m.quantity}</td>
                      <td className="px-3 py-2 text-right">{formatCurrency(m.amount, locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t('noMovements')}</p>
          )}

          {data.register && <RegisterReconciliation register={data.register} />}
        </div>
      )}
    </div>
  );
}

function RegisterReconciliation({ register }: { register: RegisterSection }) {
  const t = useTranslations('reports.capitalStatement');
  const { locale } = useLocale();
  const rows: { key: 'opening' | 'mutations' | 'closing' | 'difference'; label: string }[] = [
    { key: 'opening', label: t('reconciliation.opening') },
    { key: 'mutations', label: t('reconciliation.mutations') },
    { key: 'closing', label: t('reconciliation.closing') },
    { key: 'difference', label: t('reconciliation.difference_row') },
  ];
  const lines = [
    ...register.classes.map((c) => ({
      id: c.shareClassCode,
      title: `${c.shareClassName} (${c.shareClassCode})`,
      line: c,
    })),
    { id: 'total', title: t('reconciliation.total'), line: register.total },
  ];

  return (
    <section className="space-y-3" aria-labelledby="register-reconciliation-title">
      <div className="flex flex-wrap items-center gap-3">
        <h3 id="register-reconciliation-title" className="text-sm font-semibold">
          {t('reconciliation.title')}
        </h3>
        <output
          className={
            register.reconciled
              ? 'rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800 dark:bg-green-900/30 dark:text-green-300'
              : 'rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800 dark:bg-red-900/30 dark:text-red-300'
          }
        >
          {register.reconciled ? t('reconciliation.ok') : t('reconciliation.difference')}
        </output>
        <span className="text-xs text-muted-foreground">
          {t('reconciliation.cutoff', { n: num(register.lastSequenceNumber) })}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        {register.reconciled ? t('reconciliation.okText') : t('reconciliation.differenceText')}
      </p>
      <div className="border rounded-md overflow-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th scope="col" className="text-left px-3 py-2 font-medium">
                {t('reconciliation.class')}
              </th>
              <th scope="col" className="text-left px-3 py-2 font-medium">
                {t('reconciliation.row')}
              </th>
              <th scope="col" className="text-right px-3 py-2 font-medium">
                {t('reconciliation.shares')}
              </th>
              <th scope="col" className="text-right px-3 py-2 font-medium">
                {t('reconciliation.subscribed')}
              </th>
              <th scope="col" className="text-right px-3 py-2 font-medium">
                {t('reconciliation.paidIn')}
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map(({ id, title, line }) =>
              rows.map((r, i) => {
                const m = line[r.key];
                const bad =
                  r.key === 'difference' &&
                  (num(m.shares) !== 0 || num(m.subscribed) !== 0 || num(m.paidIn) !== 0);
                return (
                  <tr
                    key={`${id}-${r.key}`}
                    className={`${i === 0 ? 'border-t-2' : 'border-t'} ${bad ? 'bg-red-50 text-red-800 dark:bg-red-900/20 dark:text-red-300' : ''}`}
                  >
                    <td className="px-3 py-2 font-medium">{i === 0 ? title : ''}</td>
                    <td className="px-3 py-2">{r.label}</td>
                    <td className="px-3 py-2 text-right">{num(m.shares)}</td>
                    <td className="px-3 py-2 text-right">
                      {formatCurrency(num(m.subscribed), locale)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {formatCurrency(num(m.paidIn), locale)}
                    </td>
                  </tr>
                );
              }),
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
