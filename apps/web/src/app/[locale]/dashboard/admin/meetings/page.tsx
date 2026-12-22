'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAdmin } from '@/contexts/admin-context';
import { useLocale } from '@/contexts/locale-context';
import {
  applyColumnFiltersAndSort,
  toggleColumnSort,
  type ColumnSortState,
} from '@/lib/table-utils';
import { Plus, Eye, ArrowUpDown, ArrowUp, ArrowDown, CalendarDays } from 'lucide-react';
import {
  EmptyState,
  PageHead,
  SkeletonRows,
  StatusPill,
  statusTone,
} from '@/components/app/primitives';
import { PageActions } from '@/components/app/shell-context';
import { formatDateTime } from '@opencoop/shared';
import type { MeetingDto, MeetingStatus, MeetingType } from '@opencoop/shared';

interface MeetingListItem extends MeetingDto {
  agendaItems?: { id: string }[];
  _count?: { attendances: number; proxies: number };
}

type MeetingColumn = 'title' | 'date' | 'type' | 'status' | 'rsvps';

export default function MeetingsListPage() {
  const t = useTranslations();
  const { selectedCoop } = useAdmin();
  const { locale } = useLocale();
  const [meetings, setMeetings] = useState<MeetingListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [columnFilters, setColumnFilters] = useState<Partial<Record<MeetingColumn, string>>>({});
  const [columnSort, setColumnSort] = useState<ColumnSortState<MeetingColumn>>({
    column: null,
    direction: 'asc',
  });

  const fetchMeetings = useCallback(async () => {
    if (!selectedCoop) return;
    setLoading(true);
    try {
      const data = await api<MeetingListItem[] | { data: MeetingListItem[] }>(
        `/admin/coops/${selectedCoop.id}/meetings`,
      );
      setMeetings(Array.isArray(data) ? data : data.data || []);
      setError(null);
    } catch {
      setError(t('common.error'));
    } finally {
      setLoading(false);
    }
  }, [selectedCoop, t]);

  useEffect(() => {
    fetchMeetings();
  }, [fetchMeetings]);

  const statusLabel = (status: MeetingStatus) =>
    t(`meetings.status.${status.toLowerCase()}` as 'meetings.status.draft');

  const typeLabel = (type: MeetingType) =>
    t(`meetings.type.${type.toLowerCase()}` as 'meetings.type.annual');

  const visibleMeetings = useMemo(
    () =>
      applyColumnFiltersAndSort(
        meetings,
        {
          title: { accessor: (meeting) => meeting.title },
          date: { accessor: (meeting) => meeting.scheduledAt },
          type: { accessor: (meeting) => meeting.type },
          status: { accessor: (meeting) => meeting.status },
          rsvps: { accessor: (meeting) => meeting._count?.attendances ?? 0 },
        },
        columnFilters,
        columnSort,
      ),
    [meetings, columnFilters, columnSort],
  );

  const sortIcon = (column: MeetingColumn) => {
    if (columnSort.column !== column) return <ArrowUpDown className="h-4 w-4 ml-1" />;
    return columnSort.direction === 'asc' ? (
      <ArrowUp className="h-4 w-4 ml-1" />
    ) : (
      <ArrowDown className="h-4 w-4 ml-1" />
    );
  };

  if (!selectedCoop) {
    return (
      <div className="p-6">
        <p className="text-muted-foreground">{t('admin.selectCoop')}</p>
      </div>
    );
  }

  return (
    <div>
      <PageActions>
        <Button asChild>
          <Link href="/dashboard/admin/meetings/new">
            <Plus className="h-4 w-4 mr-2" aria-hidden />
            {t('meetings.newMeeting')}
          </Link>
        </Button>
      </PageActions>
      <PageHead title={t('meetings.title')}>
        {/* The top bar hides its actions on phones, so the primary sits next to the title there. */}
        <span className="oc-only-mobile">
          <Button asChild>
            <Link href="/dashboard/admin/meetings/new">
              <Plus className="h-4 w-4 mr-2" aria-hidden />
              {t('meetings.newMeeting')}
            </Link>
          </Button>
        </span>
      </PageHead>

      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {loading ? (
        <SkeletonRows rows={5} cols={4} />
      ) : meetings.length === 0 ? (
        <EmptyState
          icon={<CalendarDays className="h-5 w-5" />}
          title={t('meetings.empty')}
          action={
            <Button asChild variant="outline" className="mt-4 self-start">
              <Link href="/dashboard/admin/meetings/new">
                <Plus className="h-4 w-4 mr-2" aria-hidden />
                {t('meetings.newMeeting')}
              </Link>
            </Button>
          }
        />
      ) : (
        <>
          {/* Phone: 64px list rows */}
          <ul className="oc-only-mobile m-0 list-none flex-col p-0">
            {visibleMeetings.map((meeting) => (
              <li key={meeting.id} className="border-b border-[var(--oc-border-subtle)]">
                <Link
                  href={`/dashboard/admin/meetings/${meeting.id}`}
                  className="flex min-h-[64px] items-center gap-3 py-2 text-foreground no-underline"
                >
                  <div className="min-w-0 flex-1">
                    <b className="block truncate text-base font-medium">{meeting.title}</b>
                    <small className="block truncate text-[13px] text-muted-foreground">
                      {formatDateTime(meeting.scheduledAt, locale, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                      {' · '}
                      {typeLabel(meeting.type)}
                    </small>
                  </div>
                  <StatusPill tone={statusTone(meeting.status)}>
                    {statusLabel(meeting.status)}
                  </StatusPill>
                </Link>
              </li>
            ))}
            {visibleMeetings.length === 0 && (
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
                      onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'title'))}
                    >
                      {t('meetings.columns.title')}
                      {sortIcon('title')}
                    </Button>
                  </TableHead>
                  <TableHead>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'date'))}
                    >
                      {t('meetings.columns.date')}
                      {sortIcon('date')}
                    </Button>
                  </TableHead>
                  <TableHead>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'type'))}
                    >
                      {t('meetings.columns.type')}
                      {sortIcon('type')}
                    </Button>
                  </TableHead>
                  <TableHead>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'status'))}
                    >
                      {t('meetings.columns.status')}
                      {sortIcon('status')}
                    </Button>
                  </TableHead>
                  <TableHead className="text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="ml-auto"
                      onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'rsvps'))}
                    >
                      {t('meetings.columns.rsvps')}
                      {sortIcon('rsvps')}
                    </Button>
                  </TableHead>
                  <TableHead className="text-right">{t('meetings.columns.actions')}</TableHead>
                </TableRow>
                <TableRow>
                  <TableHead>
                    <Input
                      value={columnFilters.title || ''}
                      onChange={(e) =>
                        setColumnFilters((prev) => ({ ...prev, title: e.target.value }))
                      }
                      placeholder={t('common.filter')}
                      className="h-8"
                    />
                  </TableHead>
                  <TableHead>
                    <Input
                      value={columnFilters.date || ''}
                      onChange={(e) =>
                        setColumnFilters((prev) => ({ ...prev, date: e.target.value }))
                      }
                      placeholder={t('common.filter')}
                      className="h-8"
                    />
                  </TableHead>
                  <TableHead>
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
                      value={columnFilters.rsvps || ''}
                      onChange={(e) =>
                        setColumnFilters((prev) => ({ ...prev, rsvps: e.target.value }))
                      }
                      placeholder={t('common.filter')}
                      className="h-8"
                    />
                  </TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleMeetings.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center text-muted-foreground py-6">
                      {t('common.noResults')}
                    </TableCell>
                  </TableRow>
                ) : (
                  visibleMeetings.map((meeting) => (
                    <TableRow key={meeting.id}>
                      <TableCell>
                        <Link
                          href={`/dashboard/admin/meetings/${meeting.id}`}
                          className="font-medium hover:underline"
                        >
                          {meeting.title}
                        </Link>
                      </TableCell>
                      <TableCell>
                        {formatDateTime(meeting.scheduledAt, locale, {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </TableCell>
                      <TableCell>{typeLabel(meeting.type)}</TableCell>
                      <TableCell>
                        <StatusPill tone={statusTone(meeting.status)}>
                          {statusLabel(meeting.status)}
                        </StatusPill>
                      </TableCell>
                      <TableCell className="text-right">
                        {meeting._count?.attendances ?? 0}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button asChild variant="ghost" size="sm">
                          <Link
                            href={`/dashboard/admin/meetings/${meeting.id}`}
                            aria-label={meeting.title}
                          >
                            <Eye className="h-4 w-4" />
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}
