'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useAdmin } from '@/contexts/admin-context';
import { useLocale } from '@/contexts/locale-context';
import { Link } from '@/i18n/routing';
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
import {
  ShareholderStatusBadge,
  type ShareholderStatus,
} from '@/components/shareholder-status-badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import { DatePicker } from '@/components/ui/date-picker';
import { api } from '@/lib/api';
import { apiFetch } from '@/lib/api';
import {
  applyColumnFiltersAndSort,
  toggleColumnSort,
  type ColumnSortState,
} from '@/lib/table-utils';
import {
  Search,
  Plus,
  ChevronLeft,
  ChevronRight,
  Trash2,
  Upload,
  Download,
  AlertCircle,
  CheckCircle2,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Gift,
  Users,
} from 'lucide-react';
import {
  PageActions,
  SidebarSlot,
  Inspector,
  InspectorHead,
  InspectorSection,
} from '@/components/app/shell-context';
import {
  StatusPill,
  KpiStrip,
  PageHead,
  EmptyState,
  SkeletonRows,
  initials,
} from '@/components/app/primitives';
import { useRowKeys, rowProps } from '@/components/app/use-row-keys';

interface ShareholderRow {
  id: string;
  type: string;
  status: ShareholderStatus;
  firstName?: string;
  lastName?: string;
  companyName?: string;
  email?: string;
  createdAt: string;
  // Precomputed server-side (lean list payload). `sharesOwned` = sum of quantity
  // across ACTIVE/COMPLETED BUY registrations; `memberSince` = earliest
  // registerDate (falls back to createdAt). Nested registrations are no longer
  // returned by the list endpoint.
  sharesOwned: number;
  giftBuyer?: boolean;
  memberSince: string;
  isEcoPowerClient?: boolean;
}

interface PaginatedResponse {
  items: ShareholderRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

interface ImportResult {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  created: number;
  skipped: number;
  errors: Array<{ row: number; errors: string[] }>;
  dryRun: boolean;
}

const beneficialOwnerSchema = z.object({
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  nationalId: z.string().optional(),
  ownershipPercentage: z.coerce.number().min(0).max(100),
});

const createShareholderSchema = z
  .object({
    type: z.enum(['INDIVIDUAL', 'COMPANY', 'MINOR']),
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    email: z.string().email().optional().or(z.literal('')),
    birthDate: z.string().optional(),
    phone: z.string().optional(),
    companyName: z.string().optional(),
    companyId: z.string().optional(),
    vatNumber: z.string().optional(),
    street: z.string().optional(),
    houseNumber: z.string().optional(),
    postalCode: z.string().optional(),
    city: z.string().optional(),
    country: z.string().optional(),
    bankIban: z.string().optional(),
    bankBic: z.string().optional(),
    beneficialOwners: z.array(beneficialOwnerSchema).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === 'INDIVIDUAL') {
      if (!data.firstName?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['firstName'],
          params: { required: true },
        });
      }
      if (!data.lastName?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['lastName'],
          params: { required: true },
        });
      }
      if (!data.email?.trim()) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['email'], params: { required: true } });
      }
    } else if (data.type === 'COMPANY') {
      if (!data.companyName?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['companyName'],
          params: { required: true },
        });
      }
      if (!data.email?.trim()) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['email'], params: { required: true } });
      }
    } else if (data.type === 'MINOR') {
      if (!data.firstName?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['firstName'],
          params: { required: true },
        });
      }
      if (!data.lastName?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['lastName'],
          params: { required: true },
        });
      }
      if (!data.birthDate?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['birthDate'],
          params: { required: true },
        });
      }
    }
  });

type CreateShareholderForm = z.infer<typeof createShareholderSchema>;
type ShareholderColumn =
  | 'name'
  | 'type'
  | 'email'
  | 'shares'
  | 'status'
  | 'ecoPower'
  | 'memberSince';

export default function ShareholdersPage() {
  const t = useTranslations();
  const { selectedCoop } = useAdmin();
  const { locale } = useLocale();
  const [allShareholders, setAllShareholders] = useState<ShareholderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [ecoPowerEnabled, setEcoPowerEnabled] = useState(false);
  const [ecoPowerClientFilter, setEcoPowerClientFilter] = useState('all');
  const [columnFilters, setColumnFilters] = useState<Partial<Record<ShareholderColumn, string>>>(
    {},
  );
  const [columnSort, setColumnSort] = useState<ColumnSortState<ShareholderColumn>>({
    column: null,
    direction: 'asc',
  });

  // Create dialog state
  const [createOpen, setCreateOpen] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createSuccess, setCreateSuccess] = useState<string | null>(null);

  // Import dialog state
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<ImportResult | null>(null);
  const [importLoading, setImportLoading] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [importStep, setImportStep] = useState<'upload' | 'preview' | 'done'>('upload');
  const pageSize = 25;

  const form = useForm<z.input<typeof createShareholderSchema>, unknown, CreateShareholderForm>({
    resolver: zodResolver(createShareholderSchema),
    defaultValues: {
      type: 'INDIVIDUAL',
      firstName: '',
      lastName: '',
      email: '',
      birthDate: '',
      phone: '',
      companyName: '',
      companyId: '',
      vatNumber: '',
      street: '',
      houseNumber: '',
      postalCode: '',
      city: '',
      country: '',
      bankIban: '',
      bankBic: '',
      beneficialOwners: [],
    },
  });

  const {
    fields: ownerFields,
    append: appendOwner,
    remove: removeOwner,
  } = useFieldArray({
    control: form.control,
    name: 'beneficialOwners',
  });

  const watchType = form.watch('type');

  const loadData = useCallback(async () => {
    if (!selectedCoop) return;
    setLoading(true);
    const params = new URLSearchParams({ page: '1', pageSize: '10000' });
    if (search) params.set('search', search);
    if (statusFilter !== 'all') params.set('status', statusFilter);
    if (typeFilter !== 'all') params.set('type', typeFilter);
    if (ecoPowerClientFilter !== 'all') params.set('ecoPowerClient', ecoPowerClientFilter);

    try {
      const result = await api<PaginatedResponse>(
        `/admin/coops/${selectedCoop.id}/shareholders?${params}`,
      );
      setAllShareholders(result.items);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [selectedCoop, search, statusFilter, typeFilter, ecoPowerClientFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!selectedCoop) return;
    api<{ ecoPowerEnabled: boolean }>(`/admin/coops/${selectedCoop.id}/settings`)
      .then((settings) => setEcoPowerEnabled(settings.ecoPowerEnabled || false))
      .catch(() => {
        /* fire-and-forget: ecoPower flag toggles an optional column; defaults to off */
      });
  }, [selectedCoop]);

  const getName = (sh: ShareholderRow) =>
    (sh.type === 'COMPANY'
      ? sh.companyName || ''
      : `${sh.firstName || ''} ${sh.lastName || ''}`.trim()) ||
    sh.email ||
    '—';

  // sharesOwned and memberSince are precomputed server-side (lean list payload).
  const activeShares = (sh: ShareholderRow) => sh.sharesOwned ?? 0;

  const memberSince = (sh: ShareholderRow) => sh.memberSince ?? sh.createdAt;

  const visibleShareholders = useMemo(
    () =>
      applyColumnFiltersAndSort(
        allShareholders,
        {
          name: { accessor: (sh) => getName(sh) },
          type: { accessor: (sh) => sh.type },
          email: { accessor: (sh) => sh.email || '' },
          shares: { accessor: (sh) => activeShares(sh) },
          status: { accessor: (sh) => sh.status },
          ecoPower: { accessor: (sh) => (sh.isEcoPowerClient ? 'yes' : 'no') },
          memberSince: { accessor: (sh) => memberSince(sh) },
        },
        columnFilters,
        columnSort,
      ),
    [allShareholders, columnFilters, columnSort],
  );

  const totalPages = Math.max(1, Math.ceil(visibleShareholders.length / pageSize));
  const pagedShareholders = useMemo(
    () => visibleShareholders.slice((page - 1) * pageSize, page * pageSize),
    [visibleShareholders, page, pageSize],
  );

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, typeFilter, ecoPowerClientFilter, columnFilters, columnSort]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const renderSortIcon = (column: ShareholderColumn) => {
    if (columnSort.column !== column) return <ArrowUpDown className="h-4 w-4 ml-1" />;
    return columnSort.direction === 'asc' ? (
      <ArrowUp className="h-4 w-4 ml-1" />
    ) : (
      <ArrowDown className="h-4 w-4 ml-1" />
    );
  };

  const openCreateDialog = () => {
    form.reset({
      type: 'INDIVIDUAL',
      firstName: '',
      lastName: '',
      email: '',
      birthDate: '',
      phone: '',
      companyName: '',
      companyId: '',
      vatNumber: '',
      street: '',
      houseNumber: '',
      postalCode: '',
      city: '',
      country: '',
      bankIban: '',
      bankBic: '',
      beneficialOwners: [],
    });
    setCreateError(null);
    setCreateSuccess(null);
    setCreateOpen(true);
  };

  const onCreateSubmit = async (formData: CreateShareholderForm) => {
    if (!selectedCoop) return;
    setCreateLoading(true);
    setCreateError(null);

    try {
      const {
        street,
        houseNumber,
        postalCode,
        city,
        country,
        email,
        bankIban,
        bankBic,
        birthDate,
        beneficialOwners,
        ...rest
      } = formData;

      const body: Record<string, unknown> = { ...rest };

      // Only send email if non-empty
      if (email) body.email = email;

      // Only send bank fields if non-empty
      if (bankIban) body.bankIban = bankIban;
      if (bankBic) body.bankBic = bankBic;

      // Only send birthDate if non-empty
      if (birthDate) body.birthDate = birthDate;

      // Convert flat address fields to nested object
      if (street || houseNumber || postalCode || city || country) {
        body.address = {
          street: street || '',
          number: houseNumber || '',
          postalCode: postalCode || '',
          city: city || '',
          country: country || '',
        };
      }

      // Send beneficial owners for companies
      if (formData.type === 'COMPANY' && beneficialOwners && beneficialOwners.length > 0) {
        body.beneficialOwners = beneficialOwners;
      }

      await api(`/admin/coops/${selectedCoop.id}/shareholders`, {
        method: 'POST',
        body,
      });

      setCreateOpen(false);
      setCreateSuccess(t('admin.shareholders.create.success'));
      loadData();

      // Clear success after 5 seconds
      setTimeout(() => setCreateSuccess(null), 5000);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setCreateLoading(false);
    }
  };

  const openImportDialog = () => {
    setImportFile(null);
    setImportPreview(null);
    setImportError(null);
    setImportSuccess(null);
    setImportStep('upload');
    setImportOpen(true);
  };

  const handleImportFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedCoop) return;

    setImportFile(file);
    setImportLoading(true);
    setImportError(null);

    try {
      const formData = new FormData();
      formData.append('file', file);

      const result = await api<ImportResult>(
        `/admin/coops/${selectedCoop.id}/shareholders/import?dryRun=true`,
        { method: 'POST', body: formData },
      );

      setImportPreview(result);
      setImportStep('preview');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setImportLoading(false);
    }
  };

  const handleImportConfirm = async () => {
    if (!importFile || !selectedCoop) return;

    setImportLoading(true);
    setImportError(null);

    try {
      const formData = new FormData();
      formData.append('file', importFile);

      const result = await api<ImportResult>(
        `/admin/coops/${selectedCoop.id}/shareholders/import?dryRun=false`,
        { method: 'POST', body: formData },
      );

      setImportSuccess(t('admin.shareholders.import.success', { count: result.created }));
      setImportStep('done');
      loadData();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setImportLoading(false);
    }
  };

  const handleDownloadTemplate = async () => {
    if (!selectedCoop) return;
    try {
      const response = await apiFetch(
        `/admin/coops/${selectedCoop.id}/shareholders/import/template`,
      );
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'shareholders-import-template.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  };

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isPhone, setIsPhone] = useState(false);
  const [statusCounts, setStatusCounts] = useState<Record<string, number> | null>(null);
  const [typeCounts, setTypeCounts] = useState<Record<string, number> | null>(null);

  // One table or one list, never both in the DOM: phones get 64px rows.
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const sync = () => setIsPhone(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // Sidebar counts come from the loaded list. A dimension that is filtered server-side keeps
  // its last unfiltered counts, so the other options do not drop to zero.
  useEffect(() => {
    if (loading) return;
    if (statusFilter === 'all') {
      const c: Record<string, number> = {
        total: allShareholders.length,
        ACTIVE: 0,
        PENDING: 0,
        INACTIVE: 0,
      };
      for (const sh of allShareholders) c[sh.status] = (c[sh.status] ?? 0) + 1;
      setStatusCounts(c);
    }
    if (typeFilter === 'all') {
      const c: Record<string, number> = { INDIVIDUAL: 0, COMPANY: 0, MINOR: 0 };
      for (const sh of allShareholders) c[sh.type] = (c[sh.type] ?? 0) + 1;
      setTypeCounts(c);
    }
  }, [allShareholders, loading, statusFilter, typeFilter]);

  const selected = useMemo(
    () => visibleShareholders.find((sh) => sh.id === selectedId) ?? null,
    [visibleShareholders, selectedId],
  );
  const selectedIndex = pagedShareholders.findIndex((sh) => sh.id === selectedId);
  const openRow = useCallback(
    (i: number) => {
      const sh = pagedShareholders[i];
      if (sh) setSelectedId(sh.id);
    },
    [pagedShareholders],
  );
  const closeInspector = useCallback(() => setSelectedId(null), []);
  useRowKeys(pagedShareholders, selectedIndex, openRow, !isPhone);

  const kpiActive = allShareholders.filter((sh) => sh.status === 'ACTIVE').length;
  const kpiPending = allShareholders.filter((sh) => sh.status === 'PENDING').length;
  const kpiInactive = allShareholders.filter((sh) => sh.status === 'INACTIVE').length;
  const kpiShares = allShareholders.reduce((n, sh) => n + (Number(sh.sharesOwned) || 0), 0);

  if (!selectedCoop) return <p className="text-muted-foreground">{t('admin.selectCoop')}</p>;

  const statusLabel = (s: string) => t(`shareholder.statuses.${s}`);
  const typeLabel = (s: string) => t(`shareholder.types.${s}`);
  const fmtNum = (n: number) => (Number.isFinite(n) ? n.toLocaleString(locale) : '-');
  const fmtDate = (d: string | null | undefined) => {
    const date = d ? new Date(d) : null;
    return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString(locale) : '-';
  };

  const kpis = [
    {
      label: t('admin.shareholders.title'),
      value: fmtNum(allShareholders.length),
      sub: t('appShell.shareholders.activeSub', { count: fmtNum(kpiActive) }),
    },
    { label: t('appShell.shareholders.sharesHeld'), value: fmtNum(kpiShares) },
    { label: statusLabel('PENDING'), value: fmtNum(kpiPending) },
    { label: statusLabel('INACTIVE'), value: fmtNum(kpiInactive) },
  ];

  const filtersActive =
    !!search || statusFilter !== 'all' || typeFilter !== 'all' || ecoPowerClientFilter !== 'all';

  const addButton = (
    <Button onClick={openCreateDialog}>
      <Plus className="h-4 w-4 mr-2" />
      {t('admin.shareholders.add')}
    </Button>
  );
  const importButton = (
    <Button variant="outline" onClick={openImportDialog}>
      <Upload className="h-4 w-4 mr-2" />
      {t('admin.shareholders.import.button')}
    </Button>
  );

  const sideItem = (label: string, on: boolean, count: number | undefined, onClick: () => void) => (
    <button
      type="button"
      className={'oc-side-item' + (on ? ' is-on' : '')}
      aria-pressed={on}
      onClick={onClick}
    >
      <span>{label}</span>
      {count !== undefined && <span className="count">{fmtNum(count)}</span>}
    </button>
  );

  const typeTotal = (['INDIVIDUAL', 'COMPANY', 'MINOR'] as const).reduce(
    (n, k) => n + (typeCounts?.[k] ?? 0),
    0,
  );

  return (
    <div>
      <PageActions>
        {importButton}
        {addButton}
      </PageActions>

      <SidebarSlot>
        <div className="oc-side-group">
          <div className="oc-side-label">{t('appShell.views')}</div>
          {sideItem(
            t('common.all'),
            statusFilter === 'all',
            statusCounts ? statusCounts.total : undefined,
            () => setStatusFilter('all'),
          )}
          {(['ACTIVE', 'PENDING', 'INACTIVE'] as const).map((s) => (
            <div key={s}>
              {sideItem(statusLabel(s), statusFilter === s, statusCounts?.[s], () =>
                setStatusFilter(s),
              )}
            </div>
          ))}
        </div>
        <div className="oc-side-group">
          <div className="oc-side-label">{t('common.type')}</div>
          {sideItem(t('common.all'), typeFilter === 'all', typeCounts ? typeTotal : undefined, () =>
            setTypeFilter('all'),
          )}
          {(['INDIVIDUAL', 'COMPANY', 'MINOR'] as const).map((k) => (
            <div key={k}>
              {sideItem(typeLabel(k), typeFilter === k, typeCounts?.[k], () => setTypeFilter(k))}
            </div>
          ))}
        </div>
      </SidebarSlot>

      <PageHead title={t('admin.shareholders.title')} />
      <div className="oc-only-mobile mb-4 flex-wrap gap-2">
        {importButton}
        {addButton}
      </div>

      <KpiStrip items={kpis} loading={loading && allShareholders.length === 0} />

      {createSuccess && (
        <Alert className="mb-4">
          <AlertDescription>{createSuccess}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardContent className="pt-6">
          <div className="flex flex-wrap gap-3 mb-4">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder={t('common.search')}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                className="pl-10"
              />
            </div>
            <Select
              value={statusFilter}
              onValueChange={(v) => {
                setStatusFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-[150px]">
                <SelectValue placeholder={t('common.status')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('common.all')}</SelectItem>
                <SelectItem value="ACTIVE">{t('shareholder.statuses.ACTIVE')}</SelectItem>
                <SelectItem value="PENDING">{t('shareholder.statuses.PENDING')}</SelectItem>
                <SelectItem value="INACTIVE">{t('shareholder.statuses.INACTIVE')}</SelectItem>
              </SelectContent>
            </Select>
            <Select
              value={typeFilter}
              onValueChange={(v) => {
                setTypeFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-[150px]">
                <SelectValue placeholder={t('common.type')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('common.all')}</SelectItem>
                <SelectItem value="INDIVIDUAL">{t('shareholder.types.INDIVIDUAL')}</SelectItem>
                <SelectItem value="COMPANY">{t('shareholder.types.COMPANY')}</SelectItem>
                <SelectItem value="MINOR">{t('shareholder.types.MINOR')}</SelectItem>
              </SelectContent>
            </Select>
            {ecoPowerEnabled && (
              <Select
                value={ecoPowerClientFilter}
                onValueChange={(v) => {
                  setEcoPowerClientFilter(v);
                  setPage(1);
                }}
              >
                <SelectTrigger className="w-[180px]">
                  <SelectValue placeholder={t('ecopower.filterEcoPowerClient')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('common.all')}</SelectItem>
                  <SelectItem value="true">{t('ecopower.filterEcoPowerClient')}</SelectItem>
                </SelectContent>
              </Select>
            )}
          </div>

          {loading ? (
            <SkeletonRows rows={8} cols={4} />
          ) : allShareholders.length === 0 ? (
            filtersActive ? (
              <p className="text-muted-foreground text-center py-8">{t('common.noResults')}</p>
            ) : (
              <EmptyState
                icon={<Users className="h-5 w-5" />}
                title={t('appShell.shareholders.emptyTitle')}
                action={addButton}
              >
                {t('appShell.shareholders.emptyText')}
              </EmptyState>
            )
          ) : (
            <>
              {isPhone ? (
                <ul aria-label={t('admin.shareholders.title')} className="m-0 list-none p-0">
                  {pagedShareholders.map((sh, i) => (
                    <li
                      key={sh.id}
                      {...rowProps(i, sh.id === selectedId, openRow)}
                      className="flex min-h-[64px] items-center gap-3 border-b border-[var(--oc-border-subtle)] py-2"
                    >
                      <span className="oc-av !h-9 !w-9" aria-hidden>
                        {initials(getName(sh))}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-base font-medium">{getName(sh)}</div>
                        <div className="truncate text-[13px] text-[var(--oc-text-muted)]">
                          {typeLabel(sh.type)}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <span className="text-[14px] tabular-nums">{fmtNum(activeShares(sh))}</span>
                        <ShareholderStatusBadge status={sh.status} />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'name'))}
                        >
                          {t('common.name')}
                          {renderSortIcon('name')}
                        </Button>
                      </TableHead>
                      <TableHead className="opt3">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'type'))}
                        >
                          {t('common.type')}
                          {renderSortIcon('type')}
                        </Button>
                      </TableHead>
                      <TableHead>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'email'))}
                        >
                          {t('common.email')}
                          {renderSortIcon('email')}
                        </Button>
                      </TableHead>
                      <TableHead className="text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="ml-auto"
                          onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'shares'))}
                        >
                          {t('shares.title')}
                          {renderSortIcon('shares')}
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
                      {ecoPowerEnabled && (
                        <TableHead className="opt2">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setColumnSort((prev) => toggleColumnSort(prev, 'ecoPower'))
                            }
                          >
                            {t('ecopower.client')}
                            {renderSortIcon('ecoPower')}
                          </Button>
                        </TableHead>
                      )}
                      <TableHead className="opt2">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setColumnSort((prev) => toggleColumnSort(prev, 'memberSince'))
                          }
                        >
                          {t('shareholder.memberSince')}
                          {renderSortIcon('memberSince')}
                        </Button>
                      </TableHead>
                    </TableRow>
                    <TableRow>
                      <TableHead>
                        <Input
                          value={columnFilters.name || ''}
                          onChange={(e) =>
                            setColumnFilters((prev) => ({ ...prev, name: e.target.value }))
                          }
                          placeholder={t('common.filter')}
                          className="h-8"
                        />
                      </TableHead>
                      <TableHead className="opt3">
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
                          value={columnFilters.email || ''}
                          onChange={(e) =>
                            setColumnFilters((prev) => ({ ...prev, email: e.target.value }))
                          }
                          placeholder={t('common.filter')}
                          className="h-8"
                        />
                      </TableHead>
                      <TableHead>
                        <Input
                          value={columnFilters.shares || ''}
                          onChange={(e) =>
                            setColumnFilters((prev) => ({ ...prev, shares: e.target.value }))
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
                      {ecoPowerEnabled && (
                        <TableHead className="opt2">
                          <Input
                            value={columnFilters.ecoPower || ''}
                            onChange={(e) =>
                              setColumnFilters((prev) => ({ ...prev, ecoPower: e.target.value }))
                            }
                            placeholder={t('common.filter')}
                            className="h-8"
                          />
                        </TableHead>
                      )}
                      <TableHead className="opt2">
                        <Input
                          value={columnFilters.memberSince || ''}
                          onChange={(e) =>
                            setColumnFilters((prev) => ({ ...prev, memberSince: e.target.value }))
                          }
                          placeholder={t('common.filter')}
                          className="h-8"
                        />
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pagedShareholders.map((sh, i) => (
                      <TableRow key={sh.id} {...rowProps(i, sh.id === selectedId, openRow)}>
                        <TableCell>
                          <div className="oc-who">
                            <span className="oc-av" aria-hidden>
                              {initials(getName(sh))}
                            </span>
                            <div className="min-w-0">
                              <b>
                                <Link
                                  href={`/dashboard/admin/shareholders/${sh.id}`}
                                  className="text-primary hover:underline"
                                >
                                  {getName(sh)}
                                </Link>
                              </b>
                              <small>{typeLabel(sh.type)}</small>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="opt3">
                          <div className="flex items-center gap-1.5">
                            <Badge variant="outline">{typeLabel(sh.type)}</Badge>
                            {sh.giftBuyer && (
                              <span title={t('registration.beneficiaryType.gift')}>
                                <Gift
                                  className="h-4 w-4 text-muted-foreground"
                                  aria-label={t('registration.beneficiaryType.gift')}
                                />
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-muted-foreground">{sh.email || '-'}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {fmtNum(activeShares(sh))}
                        </TableCell>
                        <TableCell>
                          <ShareholderStatusBadge status={sh.status} />
                        </TableCell>
                        {ecoPowerEnabled && (
                          <TableCell className="opt2">
                            {sh.isEcoPowerClient && <StatusPill tone="ok">Ecopower</StatusPill>}
                          </TableCell>
                        )}
                        <TableCell className="opt2 tabular-nums">
                          {fmtDate(memberSince(sh))}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}

              {visibleShareholders.length === 0 && (
                <p className="text-muted-foreground text-center py-8">{t('common.noResults')}</p>
              )}

              {totalPages > 1 && (
                <div className="flex items-center justify-between mt-4">
                  <p className="text-sm text-muted-foreground">
                    {t('common.showing')} {(page - 1) * pageSize + 1}-
                    {Math.min(page * pageSize, visibleShareholders.length)} {t('common.of')}{' '}
                    {visibleShareholders.length}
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

      <Inspector open={!!selected} onClose={closeInspector} placeholder={t('appShell.selectRow')}>
        {selected && (
          <>
            <InspectorHead
              initials={initials(getName(selected))}
              title={getName(selected)}
              sub={`${typeLabel(selected.type)} · ${t('shareholder.memberSince').toLowerCase()} ${fmtDate(memberSince(selected))}`}
              onClose={closeInspector}
            />
            <div className="mb-4 mt-3">
              <ShareholderStatusBadge status={selected.status} />
            </div>
            <InspectorSection title={t('admin.shareholderDetail.contactInfo')}>
              <dl className="oc-kv">
                <div>
                  <dt>{t('common.email')}</dt>
                  <dd>{selected.email || '-'}</dd>
                </div>
              </dl>
            </InspectorSection>
            <InspectorSection title={t('appShell.shareholders.holdings')}>
              <dl className="oc-kv">
                <div>
                  <dt>{t('shares.title')}</dt>
                  <dd className="tabular-nums">{fmtNum(activeShares(selected))}</dd>
                </div>
              </dl>
            </InspectorSection>
            <div className="oc-ins-actions">
              <Button variant="outline" asChild>
                <Link href={`/dashboard/admin/shareholders/${selected.id}`}>
                  {t('admin.shareholders.editDetails')}
                </Link>
              </Button>
            </div>
          </>
        )}
      </Inspector>

      {/* Import Shareholders Dialog */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t('admin.shareholders.import.title')}</DialogTitle>
            <DialogDescription>{t('admin.shareholders.import.description')}</DialogDescription>
          </DialogHeader>

          {importStep === 'upload' && (
            <div className="space-y-4">
              <div className="border-2 border-dashed rounded-lg p-8 text-center">
                <Upload className="h-8 w-8 mx-auto mb-3 text-muted-foreground" />
                <p className="text-sm text-muted-foreground mb-3">
                  {t('admin.shareholders.import.selectFile')}
                </p>
                <Input
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  onChange={handleImportFileSelect}
                  className="max-w-xs mx-auto"
                  id="import-upload"
                />
                <p className="text-xs text-muted-foreground mt-2">
                  {t('admin.shareholders.import.supportedFormats')}
                </p>
              </div>

              {importLoading && (
                <div className="flex items-center justify-center py-4">
                  <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary mr-2" />
                  <span className="text-sm text-muted-foreground">
                    {t('admin.shareholders.import.dryRunning')}
                  </span>
                </div>
              )}

              {importError && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription>{importError}</AlertDescription>
                </Alert>
              )}

              <DialogFooter>
                <Button variant="outline" size="sm" onClick={handleDownloadTemplate}>
                  <Download className="h-4 w-4 mr-2" />
                  {t('admin.shareholders.import.downloadTemplate')}
                </Button>
              </DialogFooter>
            </div>
          )}

          {importStep === 'preview' && importPreview && (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-4">
                <Card>
                  <CardContent className="pt-4 pb-4 text-center">
                    <p className="text-2xl font-bold tabular-nums">{importPreview.totalRows}</p>
                    <p className="text-xs text-muted-foreground">
                      {t('admin.shareholders.import.totalRows')}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-4 text-center">
                    <p className="text-2xl font-bold tabular-nums text-green-600">
                      {importPreview.validRows}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t('admin.shareholders.import.validRows')}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-4 pb-4 text-center">
                    <p className="text-2xl font-bold tabular-nums text-red-600">
                      {importPreview.invalidRows}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t('admin.shareholders.import.invalidRows')}
                    </p>
                  </CardContent>
                </Card>
              </div>

              {importPreview.errors.length > 0 && (
                <div className="border rounded-lg max-h-48 overflow-y-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-16">{t('admin.shareholders.import.row')}</TableHead>
                        <TableHead>{t('admin.shareholders.import.errors')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {importPreview.errors.map((err) => (
                        <TableRow key={err.row}>
                          <TableCell className="font-mono text-sm">{err.row}</TableCell>
                          <TableCell>
                            <ul className="text-sm text-destructive list-disc pl-4">
                              {err.errors.map((e, i) => (
                                <li key={i}>{e}</li>
                              ))}
                            </ul>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              {importError && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription>{importError}</AlertDescription>
                </Alert>
              )}

              <DialogFooter>
                <Button variant="outline" onClick={() => setImportStep('upload')}>
                  {t('common.cancel')}
                </Button>
                <Button
                  onClick={handleImportConfirm}
                  disabled={importLoading || importPreview.validRows === 0}
                >
                  {importLoading
                    ? t('admin.shareholders.import.importing')
                    : t('admin.shareholders.import.confirm', { count: importPreview.validRows })}
                </Button>
              </DialogFooter>
            </div>
          )}

          {importStep === 'done' && (
            <div className="space-y-4 text-center py-4">
              <CheckCircle2 className="h-12 w-12 mx-auto text-green-600" />
              <p className="text-lg font-medium">{importSuccess}</p>
              <DialogFooter>
                <Button onClick={() => setImportOpen(false)}>{t('common.confirm')}</Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Create Shareholder Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t('admin.shareholders.create.title')}</DialogTitle>
            <DialogDescription>{t('admin.shareholders.create.description')}</DialogDescription>
          </DialogHeader>

          <form onSubmit={form.handleSubmit(onCreateSubmit)} className="space-y-6">
            {/* Type selector */}
            <div className="space-y-2">
              <Label>{t('admin.shareholders.create.type')}</Label>
              <Select
                value={watchType}
                onValueChange={(v) =>
                  form.setValue('type', v as 'INDIVIDUAL' | 'COMPANY' | 'MINOR')
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="INDIVIDUAL">{t('shareholder.types.INDIVIDUAL')}</SelectItem>
                  <SelectItem value="COMPANY">{t('shareholder.types.COMPANY')}</SelectItem>
                  <SelectItem value="MINOR">{t('shareholder.types.MINOR')}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Conditional fields by type */}
            {watchType === 'COMPANY' ? (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label>{t('shareholder.fields.companyName')} *</Label>
                  <Input
                    {...form.register('companyName')}
                    className={form.formState.errors.companyName ? 'border-destructive' : ''}
                  />
                </div>
                <div className="space-y-2">
                  <Label>{t('common.email')} *</Label>
                  <Input
                    type="email"
                    {...form.register('email')}
                    className={form.formState.errors.email ? 'border-destructive' : ''}
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>{t('shareholder.fields.companyId')}</Label>
                    <Input {...form.register('companyId')} placeholder="0XXX.XXX.XXX" />
                  </div>
                  <div className="space-y-2">
                    <Label>{t('shareholder.fields.vatNumber')}</Label>
                    <Input {...form.register('vatNumber')} placeholder="BE0XXX.XXX.XXX" />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>{t('common.phone')}</Label>
                  <Input {...form.register('phone')} />
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>{t('shareholder.fields.firstName')} *</Label>
                    <Input
                      {...form.register('firstName')}
                      className={form.formState.errors.firstName ? 'border-destructive' : ''}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>{t('shareholder.fields.lastName')} *</Label>
                    <Input
                      {...form.register('lastName')}
                      className={form.formState.errors.lastName ? 'border-destructive' : ''}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>
                    {t('common.email')} {watchType === 'INDIVIDUAL' ? '*' : ''}
                  </Label>
                  <Input
                    type="email"
                    {...form.register('email')}
                    className={form.formState.errors.email ? 'border-destructive' : ''}
                  />
                </div>
                <div className="space-y-2">
                  <Label>
                    {t('shareholder.fields.birthDate')} {watchType === 'MINOR' ? '*' : ''}
                  </Label>
                  <DatePicker
                    value={form.watch('birthDate')}
                    onChange={(value) => form.setValue('birthDate', value || '')}
                    captionLayout="dropdown"
                    fromYear={1920}
                    toYear={new Date().getFullYear()}
                  />
                  {form.formState.errors.birthDate && (
                    <p className="text-sm text-destructive">
                      {form.formState.errors.birthDate.message}
                    </p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label>{t('common.phone')}</Label>
                  <Input {...form.register('phone')} />
                </div>
              </div>
            )}

            {/* Address fields */}
            <div className="space-y-4">
              <h4 className="text-sm font-medium border-t pt-4">
                {t('admin.shareholderDetail.contactInfo')}
              </h4>
              <div className="grid grid-cols-3 gap-4">
                <div className="col-span-2 space-y-2">
                  <Label>{t('common.street')}</Label>
                  <Input {...form.register('street')} />
                </div>
                <div className="space-y-2">
                  <Label>{t('common.houseNumber')}</Label>
                  <Input {...form.register('houseNumber')} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>{t('common.postalCode')}</Label>
                  <Input {...form.register('postalCode')} />
                </div>
                <div className="space-y-2">
                  <Label>{t('common.city')}</Label>
                  <Input {...form.register('city')} />
                </div>
              </div>
              <div className="space-y-2">
                <Label>{t('common.country')}</Label>
                <Input {...form.register('country')} />
              </div>
            </div>

            {/* Bank details */}
            <div className="space-y-4">
              <h4 className="text-sm font-medium border-t pt-4">{t('payments.bankDetails')}</h4>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>{t('payments.iban')}</Label>
                  <Input {...form.register('bankIban')} placeholder="BE68 5390 0754 7034" />
                </div>
                <div className="space-y-2">
                  <Label>{t('payments.bic')}</Label>
                  <Input {...form.register('bankBic')} placeholder="BBRUBEBB" />
                </div>
              </div>
            </div>

            {/* Beneficial owners (COMPANY only) */}
            {watchType === 'COMPANY' && (
              <div className="space-y-4">
                <h4 className="text-sm font-medium border-t pt-4">
                  {t('admin.shareholders.create.beneficialOwners')}
                </h4>
                {ownerFields.map((field, index) => (
                  <div key={field.id} className="border rounded-lg p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium">#{index + 1}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => removeOwner(index)}
                      >
                        <Trash2 className="h-4 w-4 mr-1" />
                        {t('admin.shareholders.create.removeOwner')}
                      </Button>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label>{t('shareholder.fields.firstName')}</Label>
                        <Input {...form.register(`beneficialOwners.${index}.firstName`)} />
                      </div>
                      <div className="space-y-2">
                        <Label>{t('shareholder.fields.lastName')}</Label>
                        <Input {...form.register(`beneficialOwners.${index}.lastName`)} />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label>{t('shareholder.fields.nationalId')}</Label>
                        <Input {...form.register(`beneficialOwners.${index}.nationalId`)} />
                      </div>
                      <div className="space-y-2">
                        <Label>{t('admin.shareholders.create.ownershipPercentage')}</Label>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          step={0.01}
                          {...form.register(`beneficialOwners.${index}.ownershipPercentage`)}
                        />
                      </div>
                    </div>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    appendOwner({
                      firstName: '',
                      lastName: '',
                      nationalId: '',
                      ownershipPercentage: 0,
                    })
                  }
                >
                  <Plus className="h-4 w-4 mr-2" />
                  {t('admin.shareholders.create.addOwner')}
                </Button>
              </div>
            )}

            {createError && (
              <Alert variant="destructive">
                <AlertDescription>{createError}</AlertDescription>
              </Alert>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={createLoading}>
                {createLoading ? t('common.loading') : t('admin.shareholders.create.submit')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
