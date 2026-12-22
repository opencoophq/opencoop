'use client';

import { useEffect, useState, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { COOP_SLUG_PATTERN, DEFAULT_COOP_COUNTRY, isReservedCoopSlug } from '@opencoop/shared';
import { Link } from '@/i18n/routing';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { CountrySelect } from '@/components/country-select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useLocale } from '@/contexts/locale-context';
import { formatCurrency, formatDate } from '@opencoop/shared';
import { Plus, Edit, Users } from 'lucide-react';
import { api } from '@/lib/api';

interface Coop {
  id: string;
  name: string;
  slug: string;
  country?: string | null;
  emailEnabled: boolean;
  pontoEnabled: boolean;
  plan: string;
  trialEndsAt: string | null;
  subscriptionStatus: string | null;
  shareholdersCount: number;
  totalCapital: number;
  createdAt: string;
  reverseChargeRequestedVat?: string | null;
  reverseChargeRequestedAt?: string | null;
  reverseChargeApprovedVat?: string | null;
  reverseChargeApprovedAt?: string | null;
  reverseChargeApprovedById?: string | null;
}

const coopSchema = z.object({
  name: z.string().min(1),
  // Shape and reserved names are checked on create in onSubmit (new slugs only).
  slug: z.string().min(1),
  country: z.string().length(2),
  emailEnabled: z.boolean(),
  pontoEnabled: z.boolean(),
});

type CoopForm = z.infer<typeof coopSchema>;

export default function CoopsManagementPage() {
  const t = useTranslations();
  const { locale } = useLocale();
  const [coops, setCoops] = useState<Coop[]>([]);
  const [loading, setLoading] = useState(true);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingCoop, setEditingCoop] = useState<Coop | null>(null);
  const [saving, setSaving] = useState(false);

  const form = useForm<CoopForm>({
    resolver: zodResolver(coopSchema),
    defaultValues: {
      name: '',
      slug: '',
      country: DEFAULT_COOP_COUNTRY,
      emailEnabled: true,
      pontoEnabled: false,
    },
  });

  const fetchCoops = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api<Coop[] | { data: Coop[] }>('/system/coops');
      setCoops(Array.isArray(data) ? data : data.data || []);
    } catch {
      // Handle error silently
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCoops();
  }, [fetchCoops]);

  const openCreateDialog = () => {
    setEditingCoop(null);
    form.reset({
      name: '',
      slug: '',
      country: DEFAULT_COOP_COUNTRY,
      emailEnabled: true,
      pontoEnabled: false,
    });
    setDialogOpen(true);
  };

  const openEditDialog = (coop: Coop) => {
    setEditingCoop(coop);
    form.reset({
      name: coop.name,
      slug: coop.slug,
      country: coop.country || DEFAULT_COOP_COUNTRY,
      emailEnabled: coop.emailEnabled,
      pontoEnabled: coop.pontoEnabled,
    });
    setDialogOpen(true);
  };

  const onSubmit = async (data: CoopForm) => {
    // New slugs only: an existing coop keeps its slug, even one reserved later.
    if (!editingCoop) {
      if (!COOP_SLUG_PATTERN.test(data.slug)) {
        form.setError('slug', { message: t('system.coops.slugInvalid') });
        return;
      }
      if (isReservedCoopSlug(data.slug)) {
        form.setError('slug', { message: t('system.coops.slugReserved') });
        return;
      }
    }

    setSaving(true);
    setError(null);

    try {
      // PUT has no slug field (the API refuses unknown fields), and a slug never changes.
      const updateBody = {
        name: data.name,
        country: data.country,
        emailEnabled: data.emailEnabled,
        pontoEnabled: data.pontoEnabled,
      };
      const url = editingCoop ? `/system/coops/${editingCoop.id}` : '/system/coops';
      await api(url, {
        method: editingCoop ? 'PUT' : 'POST',
        body: editingCoop ? updateBody : data,
      });
      setSuccess(t('common.success'));
      setDialogOpen(false);
      fetchCoops();
    } catch {
      setError(t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  const [rcBusyId, setRcBusyId] = useState<string | null>(null);

  const approveReverseCharge = async (coop: Coop) => {
    if (!coop.reverseChargeRequestedVat) return;
    const confirmed = window.confirm(
      t('system.coops.reverseCharge.confirmApprove', {
        name: coop.name,
        vat: coop.reverseChargeRequestedVat,
      }),
    );
    if (!confirmed) return;
    setRcBusyId(coop.id);
    setError(null);
    setSuccess(null);
    try {
      await api(`/system/coops/${coop.id}/reverse-charge-approval`, {
        method: 'PUT',
        body: { vatNumber: coop.reverseChargeRequestedVat },
      });
      setSuccess(t('common.success'));
      await fetchCoops();
    } catch {
      setError(t('common.error'));
    } finally {
      setRcBusyId(null);
    }
  };

  const revokeReverseCharge = async (coop: Coop) => {
    if (!window.confirm(t('system.coops.reverseCharge.confirmRevoke', { name: coop.name }))) return;
    setRcBusyId(coop.id);
    setError(null);
    setSuccess(null);
    try {
      await api(`/system/coops/${coop.id}/reverse-charge-approval`, { method: 'DELETE' });
      setSuccess(t('common.success'));
      await fetchCoops();
    } catch {
      setError(t('common.error'));
    } finally {
      setRcBusyId(null);
    }
  };

  const fmtCurrency = (amount: number) => formatCurrency(amount, locale);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-bold">{t('system.coops.title')}</h1>
        <Button onClick={openCreateDialog} className="self-start sm:self-auto">
          <Plus className="h-4 w-4 mr-2" />
          {t('system.coops.addCoop')}
        </Button>
      </div>

      {success && (
        <Alert>
          <AlertDescription>{success}</AlertDescription>
        </Alert>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="animate-pulse space-y-4">
              {[...Array(5)].map((_, i) => (
                <div key={i} className="h-12 bg-muted rounded" />
              ))}
            </div>
          ) : coops.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">{t('common.noResults')}</div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('system.coops.coopName')}</TableHead>
                  <TableHead>{t('system.coops.slug')}</TableHead>
                  <TableHead>{t('common.country')}</TableHead>
                  <TableHead>{t('system.coops.plan')}</TableHead>
                  <TableHead>{t('system.coops.subscriptionStatus')}</TableHead>
                  <TableHead>{t('system.coops.emailStatus')}</TableHead>
                  <TableHead>{t('system.coops.pontoStatus')}</TableHead>
                  <TableHead className="text-right">{t('system.coops.shareholders')}</TableHead>
                  <TableHead className="text-right">{t('system.coops.totalCapital')}</TableHead>
                  <TableHead>{t('system.coops.createdAt')}</TableHead>
                  <TableHead className="text-right">{t('system.coops.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {coops.map((coop) => (
                  <TableRow key={coop.id}>
                    <TableCell className="font-medium">
                      {coop.name}
                      {(coop.reverseChargeRequestedVat || coop.reverseChargeApprovedVat) && (
                        <div className="mt-1 space-y-1 text-xs font-normal text-muted-foreground">
                          {coop.reverseChargeRequestedVat && (
                            <p>
                              {t('system.coops.reverseCharge.requested', {
                                vat: coop.reverseChargeRequestedVat,
                              })}
                              {coop.reverseChargeRequestedAt &&
                                ` (${formatDate(coop.reverseChargeRequestedAt, locale)})`}
                            </p>
                          )}
                          {coop.reverseChargeApprovedVat && (
                            <p>
                              {t('system.coops.reverseCharge.approved', {
                                vat: coop.reverseChargeApprovedVat,
                              })}
                              {coop.reverseChargeApprovedAt &&
                                ` (${formatDate(coop.reverseChargeApprovedAt, locale)})`}
                            </p>
                          )}
                          <div className="flex gap-2">
                            {coop.reverseChargeRequestedVat &&
                              coop.reverseChargeRequestedVat !== coop.reverseChargeApprovedVat && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={rcBusyId === coop.id}
                                  onClick={() => approveReverseCharge(coop)}
                                >
                                  {t('system.coops.reverseCharge.approve')}
                                </Button>
                              )}
                            {coop.reverseChargeApprovedVat && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={rcBusyId === coop.id}
                                onClick={() => revokeReverseCharge(coop)}
                              >
                                {t('system.coops.reverseCharge.revoke')}
                              </Button>
                            )}
                          </div>
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <code className="text-sm bg-muted px-1 rounded">{coop.slug}</code>
                    </TableCell>
                    <TableCell>{coop.country || '—'}</TableCell>
                    <TableCell>
                      <Badge variant={coop.plan === 'FREE' ? 'secondary' : 'default'}>
                        {coop.plan}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {coop.subscriptionStatus ? (
                        <Badge
                          variant={coop.subscriptionStatus === 'ACTIVE' ? 'default' : 'secondary'}
                        >
                          {coop.subscriptionStatus}
                        </Badge>
                      ) : coop.trialEndsAt ? (
                        <span className="text-sm text-muted-foreground">
                          Trial ends {formatDate(coop.trialEndsAt, locale)}
                        </span>
                      ) : (
                        <span className="text-sm text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant={coop.emailEnabled ? 'default' : 'secondary'}>
                        {coop.emailEnabled
                          ? t('system.coops.emailEnabled')
                          : t('system.coops.emailDisabled')}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={coop.pontoEnabled ? 'default' : 'secondary'}>
                        {coop.pontoEnabled
                          ? t('system.coops.pontoEnabled')
                          : t('system.coops.pontoDisabled')}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">{coop.shareholdersCount}</TableCell>
                    <TableCell className="text-right">{fmtCurrency(coop.totalCapital)}</TableCell>
                    <TableCell>{formatDate(coop.createdAt, locale)}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        <Button variant="ghost" size="sm" onClick={() => openEditDialog(coop)}>
                          <Edit className="h-4 w-4" />
                        </Button>
                        <Button asChild variant="ghost" size="sm">
                          <Link href={`/dashboard/system/coops/${coop.id}/admins`}>
                            <Users className="h-4 w-4" />
                          </Link>
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Create/Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingCoop ? t('system.coops.editCoop') : t('system.coops.addCoop')}
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div className="space-y-2">
              <Label>{t('system.coops.coopName')}</Label>
              <Input {...form.register('name')} />
              {form.formState.errors.name && (
                <p className="text-sm text-destructive">{form.formState.errors.name.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label>{t('system.coops.slug')}</Label>
              <Input {...form.register('slug')} placeholder="my-coop" readOnly={!!editingCoop} />
              {form.formState.errors.slug && (
                <p className="text-sm text-destructive">{form.formState.errors.slug.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="coop-country">{t('common.country')}</Label>
              <CountrySelect
                id="coop-country"
                locale={locale}
                value={form.watch('country')}
                onValueChange={(c) => form.setValue('country', c)}
              />
            </div>

            <div className="flex items-center gap-2">
              <Checkbox
                checked={form.watch('emailEnabled')}
                onCheckedChange={(c) => form.setValue('emailEnabled', !!c)}
              />
              <Label>{t('system.coops.emailEnabled')}</Label>
            </div>

            <div className="flex items-center gap-2">
              <Checkbox
                checked={form.watch('pontoEnabled')}
                onCheckedChange={(c) => form.setValue('pontoEnabled', !!c)}
              />
              <Label>{t('system.coops.pontoEnabled')}</Label>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? t('common.loading') : t('common.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
