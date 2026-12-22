'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useAdmin } from '@/contexts/admin-context';
import { api } from '@/lib/api';
import { useLocale } from '@/contexts/locale-context';
import {
  EU_COUNTRY_CODES,
  isEuCountry,
  isReverseChargeApproved,
  normalizeVatNumber,
} from '@opencoop/shared';
import { usePermissions } from '@/contexts/permissions-context';
import { PLAN_PRICES } from '@/lib/plan-pricing';
import { getBillingActions } from '@/lib/billing-actions';
import {
  CONFIRM_PAYMENT_ACTION,
  pollBillingUntilActive,
  showTrialLine,
  startPaymentConfirmation,
  trialDaysLeft,
} from '@/lib/billing-page';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { ErrorState } from '@/components/ui/error-state';
import { CreditCard, Check, Clock, AlertTriangle, ExternalLink, Loader2 } from 'lucide-react';

interface BillingInfo {
  plan: 'FREE' | 'ESSENTIALS' | 'PROFESSIONAL';
  trialEndsAt?: string;
  isReadOnly: boolean;
  /** 'INVOICE' for coops billed by invoice outside Stripe. */
  billingMode?: string | null;
  billingDetails?: {
    country: string;
    vatNumber: string | null;
    reverseChargeApprovedVat?: string | null;
  };
  subscription?: {
    id: string;
    status: string;
    billingPeriod: string;
    currentPeriodStart?: string;
    currentPeriodEnd?: string;
    cancelAtPeriodEnd: boolean;
    canceledAt?: string;
  };
}

const OUTSIDE_EU = 'OTHER';

const CHECKOUT_ERROR_KEYS: Record<string, string> = {
  BILLING_COUNTRY_NOT_SUPPORTED: 'errorCountryNotSupported',
  VAT_NUMBER_INVALID: 'errorVatInvalid',
  VAT_CHECK_UNAVAILABLE: 'errorVatCheckUnavailable',
};

export default function BillingPage() {
  const t = useTranslations('admin.billing');
  const tCommon = useTranslations('common');
  const { locale } = useLocale();
  const { selectedCoop } = useAdmin();
  const { hasPermission } = usePermissions();
  const searchParams = useSearchParams();
  const [billing, setBilling] = useState<BillingInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [portalLoading, setPortalLoading] = useState(false);
  const [country, setCountry] = useState('BE');
  const [vatNumber, setVatNumber] = useState('');
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  const countryOptions = useMemo(() => {
    const names = new Intl.DisplayNames([locale], { type: 'region' });
    return EU_COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) =>
      a.name.localeCompare(b.name, locale),
    );
  }, [locale]);
  const [upgradeLoading, setUpgradeLoading] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const [payment, setPayment] = useState<'processing' | 'confirmed' | 'timeout'>('processing');

  const success = searchParams.get('success');
  const canceled = searchParams.get('canceled');
  const confirmPayment = searchParams.get('action') === CONFIRM_PAYMENT_ACTION;
  const [redirecting, setRedirecting] = useState(false);

  const loadBilling = useCallback(() => {
    if (!selectedCoop) return;
    setLoading(true);
    setError(null);
    api<BillingInfo>(`/admin/coops/${selectedCoop.id}/billing`)
      .then((data) => {
        setBilling(data);
        const details = data.billingDetails ?? { country: 'BE', vatNumber: null };
        const code = (details.country ?? 'BE').trim().toUpperCase();
        setCountry(isEuCountry(code) ? code : OUTSIDE_EU);
        setVatNumber(details.vatNumber ?? '');
        setCheckoutError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load'))
      .finally(() => setLoading(false));
  }, [selectedCoop]);

  useEffect(() => {
    loadBilling();
  }, [loadBilling]);

  // After Stripe checkout the webhook may lag: poll until the subscription is ACTIVE.
  // The cleanup cancels a stale poll; a re-run (new coop, StrictMode) starts a fresh one.
  const coopId = selectedCoop?.id;
  useEffect(() => {
    if (!success || !coopId) return;
    let cancelled = false;
    setPayment('processing');
    let last: BillingInfo | null = null;
    pollBillingUntilActive<BillingInfo>({
      fetchBilling: () => api<BillingInfo>(`/admin/coops/${coopId}/billing`),
      onFetched: (value) => {
        last = value;
      },
      isCancelled: () => cancelled,
    }).then((result) => {
      if (cancelled) return;
      if (result === 'active' && last) setBilling(last);
      setPayment(result === 'active' ? 'confirmed' : 'timeout');
    });
    return () => {
      cancelled = true;
    };
  }, [success, coopId]);

  // Link from the payment-action-required email when Stripe gave no hosted invoice
  // URL: fetch a fresh Stripe page (open invoice, else portal) that can run 3-D Secure.
  const canManageBilling = hasPermission('canManageSettings');
  useEffect(() => {
    if (!confirmPayment || !coopId || !canManageBilling) return;
    let cancelled = false;
    setRedirecting(true);
    startPaymentConfirmation({
      requestLink: () =>
        api<{ url: string }>(`/admin/coops/${coopId}/billing/confirm-payment`, { method: 'POST' }),
      navigate: (url) => {
        if (!cancelled) window.location.href = url;
      },
    }).then((sent) => {
      // On failure the page stays, with the Fix payment and portal actions.
      if (!sent && !cancelled) setRedirecting(false);
    });
    return () => {
      cancelled = true;
    };
  }, [confirmPayment, coopId, canManageBilling]);

  const handleCheckout = async (
    plan: 'ESSENTIALS' | 'PROFESSIONAL',
    billingPeriod: 'MONTHLY' | 'YEARLY',
  ) => {
    if (!selectedCoop) return;
    setCheckoutLoading(true);
    setCheckoutError(null);
    try {
      const trimmedVat = vatNumber.trim();
      const result = await api<{ url: string }>(
        `/admin/coops/${selectedCoop.id}/billing/checkout`,
        {
          method: 'POST',
          body: { plan, billingPeriod, country, ...(trimmedVat ? { vatNumber: trimmedVat } : {}) },
        },
      );
      window.location.href = result.url;
    } catch (e) {
      if ((e as { status?: number }).status === 409) {
        // A live subscription exists already: show the real state instead of a second checkout.
        setNotice({ kind: 'error', text: t('checkoutConflict') });
        loadBilling();
      } else {
        const code = e instanceof Error ? (e as Error & { code?: string }).code : undefined;
        setCheckoutError(t((code && CHECKOUT_ERROR_KEYS[code]) || 'errorCheckoutFailed'));
      }
    } finally {
      setCheckoutLoading(false);
    }
  };

  const handlePortal = async () => {
    if (!selectedCoop) return;
    setPortalLoading(true);
    try {
      const result = await api<{ url: string }>(`/admin/coops/${selectedCoop.id}/billing/portal`, {
        method: 'POST',
      });
      window.location.href = result.url;
    } catch {
      // Error handled by api helper
    } finally {
      setPortalLoading(false);
    }
  };

  const handleUpgrade = async () => {
    if (!selectedCoop || !window.confirm(t('upgradeConfirm'))) return;
    setUpgradeLoading(true);
    setNotice(null);
    try {
      await api(`/admin/coops/${selectedCoop.id}/billing/upgrade`, { method: 'POST' });
      setNotice({ kind: 'success', text: t('upgradeRequested') });
      loadBilling();
    } catch (e) {
      // The api helper only throws; show why the upgrade failed (e.g. a declined card).
      setNotice({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setUpgradeLoading(false);
    }
  };

  if (loading || redirecting) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold">{t('title')}</h1>
        <ErrorState onRetry={loadBilling} />
      </div>
    );
  }

  if (!billing) return null;

  const now = new Date();
  const daysLeft = trialDaysLeft(billing, now);
  const trialVisible = showTrialLine(billing, now);

  const isInvoiced = billing.billingMode === 'INVOICE';
  const actions = getBillingActions({ ...billing, canManage: canManageBilling });

  const isOutsideEu = country === OUTSIDE_EU;
  const trimmedVatNumber = vatNumber.trim();
  const vatMalformed =
    !isOutsideEu &&
    trimmedVatNumber !== '' &&
    normalizeVatNumber(country, trimmedVatNumber) === null;
  const checkoutBlocked = checkoutLoading || isOutsideEu || vatMalformed;
  const normalizedVat = trimmedVatNumber ? normalizeVatNumber(country, trimmedVatNumber) : null;
  const vatHintKey =
    country === 'BE'
      ? 'vatHintDomestic'
      : !trimmedVatNumber
        ? 'vatHintEuNoVat'
        : normalizedVat &&
            isReverseChargeApproved(billing.billingDetails?.reverseChargeApprovedVat, normalizedVat)
          ? 'vatHintReverseCharge'
          : 'vatHintPendingApproval';

  const statusBadge = () => {
    if (isInvoiced) {
      return <Badge className="bg-green-100 text-green-700">{t('statusInvoiced')}</Badge>;
    }
    if (billing.plan === 'FREE') {
      return <Badge className="bg-green-100 text-green-700">{t('planFree')}</Badge>;
    }
    if (billing.subscription?.status === 'ACTIVE') {
      return <Badge className="bg-green-100 text-green-700">{t('statusActive')}</Badge>;
    }
    if (billing.subscription?.status === 'PAST_DUE') {
      return <Badge variant="destructive">{t('statusPastDue')}</Badge>;
    }
    if (trialVisible) {
      return (
        <Badge className="bg-blue-100 text-blue-700">{t('statusTrial', { days: daysLeft })}</Badge>
      );
    }
    if (billing.isReadOnly) {
      return <Badge variant="destructive">{t('statusExpired')}</Badge>;
    }
    return <Badge variant="secondary">{billing.subscription?.status ?? t('statusNone')}</Badge>;
  };

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">{t('title')}</h1>

      {success && payment === 'processing' && (
        <Alert>
          <Loader2 className="h-4 w-4 animate-spin" />
          <AlertDescription>{t('paymentProcessing')}</AlertDescription>
        </Alert>
      )}
      {success && payment === 'confirmed' && (
        <Alert>
          <Check className="h-4 w-4" />
          <AlertDescription>{t('checkoutSuccess')}</AlertDescription>
        </Alert>
      )}
      {success && payment === 'timeout' && (
        <Alert>
          <Clock className="h-4 w-4" />
          <AlertDescription>{t('paymentProcessingTimeout')}</AlertDescription>
        </Alert>
      )}

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          {notice.kind === 'error' ? (
            <AlertTriangle className="h-4 w-4" />
          ) : (
            <Check className="h-4 w-4" />
          )}
          <AlertDescription>{notice.text}</AlertDescription>
        </Alert>
      )}

      {canceled && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>{t('checkoutCanceled')}</AlertDescription>
        </Alert>
      )}

      {/* Current Plan */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CreditCard className="h-5 w-5" />
            {t('currentPlan')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-3">
            <span className="text-2xl font-bold">{billing.plan}</span>
            {statusBadge()}
          </div>

          {trialVisible && billing.trialEndsAt && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Clock className="h-4 w-4" />
              {t('trialEnds', { date: new Date(billing.trialEndsAt).toLocaleDateString(locale) })}
            </div>
          )}

          {billing.subscription?.cancelAtPeriodEnd && (
            <Alert className="border-yellow-300 bg-yellow-50 text-yellow-800">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>{t('cancelingAtPeriodEnd')}</AlertDescription>
            </Alert>
          )}

          {billing.subscription?.currentPeriodEnd && billing.subscription.status === 'ACTIVE' && (
            <p className="text-sm text-muted-foreground">
              {t('nextBilling', {
                date: new Date(billing.subscription.currentPeriodEnd).toLocaleDateString(locale),
              })}
            </p>
          )}
        </CardContent>
      </Card>

      {/* Subscribe or Manage */}
      {isInvoiced && (
        <Card>
          <CardContent className="pt-6 text-sm text-muted-foreground">
            {t('invoiceMode')}
          </CardContent>
        </Card>
      )}
      {!canManageBilling && !isInvoiced && (
        <p className="text-sm text-muted-foreground">{t('billingNoPermission')}</p>
      )}
      {actions.showFixPayment && (
        <Card className="border-red-300">
          <CardHeader>
            <CardTitle>{t('fixPayment')}</CardTitle>
            <CardDescription>{t('fixPaymentDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="destructive" onClick={handlePortal} disabled={portalLoading}>
              {portalLoading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {t('fixPayment')}
            </Button>
          </CardContent>
        </Card>
      )}
      {actions.showUpgrade && (
        <Card>
          <CardHeader>
            <CardTitle>{t('upgradeTitle')}</CardTitle>
            <CardDescription>{t('upgradeDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={handleUpgrade} disabled={upgradeLoading}>
              {upgradeLoading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {t('upgradeButton')}
            </Button>
          </CardContent>
        </Card>
      )}
      {actions.showSubscribe && (
        <Card>
          <CardHeader>
            <CardTitle>{t('subscribe')}</CardTitle>
            <CardDescription>{t('subscribeDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-3">
              <h3 className="font-semibold">{t('billingDetailsTitle')}</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="billing-country">{t('billingCountry')}</Label>
                  <Select
                    value={country}
                    onValueChange={(v) => {
                      setCountry(v);
                      setCheckoutError(null);
                    }}
                  >
                    <SelectTrigger id="billing-country">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {countryOptions.map((option) => (
                        <SelectItem key={option.code} value={option.code}>
                          {option.name}
                        </SelectItem>
                      ))}
                      <SelectItem value={OUTSIDE_EU}>{t('billingCountryOutsideEu')}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="billing-vat-number">{t('vatNumber')}</Label>
                  <Input
                    id="billing-vat-number"
                    value={vatNumber}
                    placeholder={t('vatNumberPlaceholder')}
                    aria-invalid={vatMalformed}
                    aria-describedby="billing-vat-hint"
                    disabled={isOutsideEu}
                    onChange={(e) => {
                      setVatNumber(e.target.value);
                      setCheckoutError(null);
                    }}
                  />
                </div>
              </div>
              <div id="billing-vat-hint" aria-live="polite" className="text-sm">
                {isOutsideEu ? (
                  <p className="text-yellow-800">{t('errorCountryNotSupported')}</p>
                ) : vatMalformed ? (
                  <p className="text-destructive">{t('errorVatInvalid')}</p>
                ) : vatHintKey === 'vatHintPendingApproval' ? (
                  <p className="text-yellow-800">{t(vatHintKey)}</p>
                ) : (
                  <p className="text-muted-foreground">{t(vatHintKey)}</p>
                )}
              </div>
            </div>

            {checkoutError && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription>{checkoutError}</AlertDescription>
              </Alert>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <Card className="border-2">
                <CardContent className="pt-6">
                  <h3 className="font-semibold mb-1">Essentials</h3>
                  <p className="text-sm text-muted-foreground mb-4">{t('essentialsDescription')}</p>
                  <div className="space-y-2">
                    <Button
                      className="w-full"
                      disabled={checkoutBlocked}
                      onClick={() => handleCheckout('ESSENTIALS', 'YEARLY')}
                    >
                      {checkoutLoading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                      {`${t('subscribeYearly', { price: PLAN_PRICES.ESSENTIALS.yearly })} ${tCommon('exclVat')}`}
                    </Button>
                    <Button
                      variant="outline"
                      className="w-full"
                      disabled={checkoutBlocked}
                      onClick={() => handleCheckout('ESSENTIALS', 'MONTHLY')}
                    >
                      {`${t('subscribeMonthly', { price: PLAN_PRICES.ESSENTIALS.monthly })} ${tCommon('exclVat')}`}
                    </Button>
                  </div>
                </CardContent>
              </Card>
              <Card className="border-2 border-primary">
                <CardContent className="pt-6">
                  <h3 className="font-semibold mb-1">Professional</h3>
                  <p className="text-sm text-muted-foreground mb-4">
                    {t('professionalDescription')}
                  </p>
                  <div className="space-y-2">
                    <Button
                      className="w-full"
                      disabled={checkoutBlocked}
                      onClick={() => handleCheckout('PROFESSIONAL', 'YEARLY')}
                    >
                      {checkoutLoading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                      {`${t('subscribeYearly', { price: PLAN_PRICES.PROFESSIONAL.yearly })} ${tCommon('exclVat')}`}
                    </Button>
                    <Button
                      variant="outline"
                      className="w-full"
                      disabled={checkoutBlocked}
                      onClick={() => handleCheckout('PROFESSIONAL', 'MONTHLY')}
                    >
                      {`${t('subscribeMonthly', { price: PLAN_PRICES.PROFESSIONAL.monthly })} ${tCommon('exclVat')}`}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Manage Billing (Stripe Portal) */}
      {actions.showPortal && (
        <Card>
          <CardHeader>
            <CardTitle>{t('manageBilling')}</CardTitle>
            <CardDescription>{t('manageBillingDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={handlePortal} disabled={portalLoading} variant="outline">
              {portalLoading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              <ExternalLink className="h-4 w-4 mr-2" />
              {t('openBillingPortal')}
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
