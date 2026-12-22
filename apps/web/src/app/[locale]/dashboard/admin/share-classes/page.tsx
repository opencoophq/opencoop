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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { api } from '@/lib/api';
import { isPlanLimitError } from '@/lib/plan-limit';
import { dividendFractionToPercentInput, dividendPercentToFraction } from '@/lib/dividend-rate';
import {
  applyColumnFiltersAndSort,
  toggleColumnSort,
  type ColumnSortState,
} from '@/lib/table-utils';
import { formatCurrency } from '@opencoop/shared';
import { ArrowDown, ArrowUp, ArrowUpDown, Plus, Pencil, Upload } from 'lucide-react';

interface ShareClass {
  id: string;
  name: string;
  code: string;
  pricePerShare: number;
  minShares: number;
  maxShares: number | null;
  hasVotingRights: boolean;
  dividendRateOverride: number | null;
  isActive: boolean;
}

interface FormState {
  name: string;
  code: string;
  pricePerShare: string;
  minShares: string;
  maxShares: string;
  hasVotingRights: boolean;
  dividendRateOverride: string;
  isActive: boolean;
}

type ShareClassColumn = 'name' | 'code' | 'pricePerShare' | 'minShares' | 'maxShares' | 'voting' | 'status';

export default function ShareClassesPage() {
  const t = useTranslations();
  const { selectedCoop } = useAdmin();
  const { locale } = useLocale();
  const [classes, setClasses] = useState<ShareClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ShareClass | null>(null);
  const [form, setForm] = useState<FormState>({
    name: '',
    code: '',
    pricePerShare: '',
    minShares: '1',
    maxShares: '',
    hasVotingRights: true,
    dividendRateOverride: '',
    isActive: true,
  });
  const [columnFilters, setColumnFilters] = useState<Partial<Record<ShareClassColumn, string>>>({});
  const [columnSort, setColumnSort] = useState<ColumnSortState<ShareClassColumn>>({
    column: null,
    direction: 'asc',
  });

  const loadData = useCallback(async () => {
    if (!selectedCoop) return;
    setLoading(true);
    try {
      const data = await api<ShareClass[]>(`/admin/coops/${selectedCoop.id}/share-classes`);
      setClasses(data);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [selectedCoop]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      name: '',
      code: '',
      pricePerShare: '',
      minShares: '1',
      maxShares: '',
      hasVotingRights: true,
      dividendRateOverride: '',
      isActive: true,
    });
    setDialogOpen(true);
  };

  const openEdit = (sc: ShareClass) => {
    setEditing(sc);
    setForm({
      name: sc.name,
      code: sc.code,
      pricePerShare: String(Number(sc.pricePerShare)),
      minShares: String(sc.minShares),
      maxShares: sc.maxShares ? String(sc.maxShares) : '',
      hasVotingRights: sc.hasVotingRights,
      dividendRateOverride: dividendFractionToPercentInput(Number(sc.dividendRateOverride)),
      isActive: sc.isActive,
    });
    setDialogOpen(true);
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedCoop) return;
    setImporting(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const result = await api<{ imported: number; skipped: number }>(
        `/admin/coops/${selectedCoop.id}/share-classes/import`,
        { method: 'POST', body: formData },
      );
      setSuccess(t('admin.importSuccess', { imported: result.imported, skipped: result.skipped }));
      loadData();
    } catch (err) {
      // PLAN_LIMIT is shown by PlanLimitDialog.
      if (!isPlanLimitError(err)) setError(t('common.error'));
    } finally {
      setImporting(false);
      e.target.value = '';
    }
  };

  const handleSave = async () => {
    if (!selectedCoop) return;
    const body: Record<string, unknown> = {
      name: form.name,
      code: form.code,
      pricePerShare: parseFloat(form.pricePerShare),
      minShares: parseInt(form.minShares) || 1,
      hasVotingRights: form.hasVotingRights,
    };
    if (form.maxShares) body.maxShares = parseInt(form.maxShares);
    if (form.dividendRateOverride) {
      body.dividendRateOverride = dividendPercentToFraction(parseFloat(form.dividendRateOverride));
    }
    if (editing) body.isActive = form.isActive;

    const url = editing
      ? `/admin/coops/${selectedCoop.id}/share-classes/${editing.id}`
      : `/admin/coops/${selectedCoop.id}/share-classes`;

    setError(null);
    try {
      await api(url, { method: editing ? 'PUT' : 'POST', body });
      setDialogOpen(false);
      loadData();
    } catch (err) {
      setDialogOpen(false);
      // PLAN_LIMIT is shown by PlanLimitDialog.
      if (!isPlanLimitError(err)) setError(t('common.error'));
    }
  };

  const visibleClasses = useMemo(
    () =>
      applyColumnFiltersAndSort(
        classes,
        {
          name: { accessor: (sc) => sc.name },
          code: { accessor: (sc) => sc.code },
          pricePerShare: { accessor: (sc) => sc.pricePerShare },
          minShares: { accessor: (sc) => sc.minShares },
          maxShares: { accessor: (sc) => sc.maxShares ?? Number.MAX_SAFE_INTEGER },
          voting: { accessor: (sc) => sc.hasVotingRights },
          status: { accessor: (sc) => (sc.isActive ? 'active' : 'inactive') },
        },
        columnFilters,
        columnSort,
      ),
    [classes, columnFilters, columnSort],
  );

  const renderSortIcon = (column: ShareClassColumn) => {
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
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between mb-6">
        <h1 className="text-2xl font-bold">{t('admin.shareClasses.title')}</h1>
        <div className="flex flex-wrap gap-2">
          <input
            type="file"
            accept=".csv"
            onChange={handleImport}
            className="hidden"
            id="share-classes-csv-upload"
          />
          <Button
            variant="outline"
            onClick={() => document.getElementById('share-classes-csv-upload')?.click()}
            disabled={importing}
          >
            <Upload className="h-4 w-4 mr-2" />
            {t('admin.shareClasses.importCsv')}
          </Button>
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4 mr-2" />
            {t('admin.shareClasses.add')}
          </Button>
        </div>
      </div>

      {success && (
        <Alert className="mb-6">
          <AlertDescription>{success}</AlertDescription>
        </Alert>
      )}

      {error && (
        <Alert variant="destructive" className="mb-6">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="flex justify-center py-8">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
            </div>
          ) : classes.length === 0 ? (
            <p className="text-muted-foreground text-center py-8">{t('common.noResults')}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    <Button variant="ghost" size="sm" onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'name'))}>
                      {t('common.name')}
                      {renderSortIcon('name')}
                    </Button>
                  </TableHead>
                  <TableHead>
                    <Button variant="ghost" size="sm" onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'code'))}>
                      {t('admin.shareClasses.code')}
                      {renderSortIcon('code')}
                    </Button>
                  </TableHead>
                  <TableHead className="text-right">
                    <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'pricePerShare'))}>
                      {t('shares.pricePerShare')}
                      {renderSortIcon('pricePerShare')}
                    </Button>
                  </TableHead>
                  <TableHead className="text-right">
                    <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'minShares'))}>
                      {t('admin.shareClasses.minShares')}
                      {renderSortIcon('minShares')}
                    </Button>
                  </TableHead>
                  <TableHead className="text-right">
                    <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'maxShares'))}>
                      {t('admin.shareClasses.maxShares')}
                      {renderSortIcon('maxShares')}
                    </Button>
                  </TableHead>
                  <TableHead>
                    <Button variant="ghost" size="sm" onClick={() => setColumnSort((prev) => toggleColumnSort(prev, 'voting'))}>
                      {t('admin.shareClasses.votingRights')}
                      {renderSortIcon('voting')}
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
                      value={columnFilters.name || ''}
                      onChange={(e) => setColumnFilters((prev) => ({ ...prev, name: e.target.value }))}
                      placeholder={t('common.filter')}
                      className="h-8"
                    />
                  </TableHead>
                  <TableHead>
                    <Input
                      value={columnFilters.code || ''}
                      onChange={(e) => setColumnFilters((prev) => ({ ...prev, code: e.target.value }))}
                      placeholder={t('common.filter')}
                      className="h-8"
                    />
                  </TableHead>
                  <TableHead>
                    <Input
                      value={columnFilters.pricePerShare || ''}
                      onChange={(e) => setColumnFilters((prev) => ({ ...prev, pricePerShare: e.target.value }))}
                      placeholder={t('common.filter')}
                      className="h-8"
                    />
                  </TableHead>
                  <TableHead>
                    <Input
                      value={columnFilters.minShares || ''}
                      onChange={(e) => setColumnFilters((prev) => ({ ...prev, minShares: e.target.value }))}
                      placeholder={t('common.filter')}
                      className="h-8"
                    />
                  </TableHead>
                  <TableHead>
                    <Input
                      value={columnFilters.maxShares || ''}
                      onChange={(e) => setColumnFilters((prev) => ({ ...prev, maxShares: e.target.value }))}
                      placeholder={t('common.filter')}
                      className="h-8"
                    />
                  </TableHead>
                  <TableHead>
                    <Input
                      value={columnFilters.voting || ''}
                      onChange={(e) => setColumnFilters((prev) => ({ ...prev, voting: e.target.value }))}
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
                {visibleClasses.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center text-muted-foreground py-6">
                      {t('common.noResults')}
                    </TableCell>
                  </TableRow>
                ) : (
                  visibleClasses.map((sc) => (
                    <TableRow key={sc.id}>
                      <TableCell className="font-medium">{sc.name}</TableCell>
                      <TableCell>{sc.code}</TableCell>
                      <TableCell className="text-right">
                        {formatCurrency(Number(sc.pricePerShare), locale)}
                      </TableCell>
                      <TableCell className="text-right">{sc.minShares}</TableCell>
                      <TableCell className="text-right">{sc.maxShares ?? '\u221e'}</TableCell>
                      <TableCell>{sc.hasVotingRights ? '\u2713' : '-'}</TableCell>
                      <TableCell>
                        <Badge variant={sc.isActive ? 'default' : 'secondary'}>
                          {sc.isActive ? t('common.active') : t('common.inactive')}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Button variant="ghost" size="sm" onClick={() => openEdit(sc)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing ? t('admin.shareClasses.edit') : t('admin.shareClasses.add')}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>{t('common.name')}</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div>
              <Label>{t('admin.shareClasses.code')}</Label>
              <Input
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                disabled={!!editing}
              />
            </div>
            <div>
              <Label>{t('shares.pricePerShare')} (&euro;)</Label>
              <Input
                type="number"
                step="0.01"
                value={form.pricePerShare}
                onChange={(e) => setForm({ ...form, pricePerShare: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>{t('admin.shareClasses.minShares')}</Label>
                <Input
                  type="number"
                  value={form.minShares}
                  onChange={(e) => setForm({ ...form, minShares: e.target.value })}
                />
              </div>
              <div>
                <Label>{t('admin.shareClasses.maxShares')}</Label>
                <Input
                  type="number"
                  value={form.maxShares}
                  onChange={(e) => setForm({ ...form, maxShares: e.target.value })}
                  placeholder={'\u221e'}
                />
              </div>
            </div>
            <div>
              <Label>{t('dividends.dividendRate')} (%)</Label>
              <Input
                type="number"
                step="0.01"
                value={form.dividendRateOverride}
                onChange={(e) => setForm({ ...form, dividendRateOverride: e.target.value })}
                placeholder={t('dividends.useDefault')}
              />
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                checked={form.hasVotingRights}
                onCheckedChange={(c) => setForm({ ...form, hasVotingRights: !!c })}
              />
              <Label>{t('admin.shareClasses.votingRights')}</Label>
            </div>
            {editing && (
              <div className="flex items-center gap-2">
                <Checkbox
                  checked={form.isActive}
                  onCheckedChange={(c) => setForm({ ...form, isActive: !!c })}
                />
                <Label>{t('common.active')}</Label>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button onClick={handleSave}>{t('common.save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
