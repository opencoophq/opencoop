'use client';

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { AppShell, type PontoState } from '@/components/app/app-shell';
import { buildNav } from '@/components/app/nav-model';
import { AdminProvider, useAdmin } from '@/contexts/admin-context';
import { PermissionsProvider, usePermissions } from '@/contexts/permissions-context';
import { Loader2, LogOut, Mail as MailIcon, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { flushPendingWrites } from '@/lib/pending-writes';
import { api, resolveLogoUrl } from '@/lib/api';
import { getTrialNotice } from '@/lib/trial-notice';
import { PlanLimitDialog } from '@/components/plan-limit-dialog';
import {
  getAllSessions,
  switchSession,
  removeSession,
  getActiveSessionId,
  clearAllSessions,
  type Session,
} from '@/lib/sessions';
import { consumePostLoginRedirect, rememberPostLoginRedirect } from '@/lib/post-login-redirect';

// Logout waits this long at most for pending writes (lib/pending-writes) to go out.
const PENDING_WRITES_WAIT_MS = 3000;

function DashboardContent({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const t = useTranslations();
  const { selectedCoop, adminCoops, setSelectedCoop, setAdminCoops } = useAdmin();
  const { hasPermission } = usePermissions();
  const trialNotice = selectedCoop ? getTrialNotice(selectedCoop) : null;
  const [fixPaymentLoading, setFixPaymentLoading] = useState(false);
  const handleFixPayment = async () => {
    if (!selectedCoop) return;
    setFixPaymentLoading(true);
    try {
      const result = await api<{ url: string }>(`/admin/coops/${selectedCoop.id}/billing/portal`, {
        method: 'POST',
      });
      window.location.href = result.url;
    } catch {
      // Error handled by api helper
    } finally {
      setFixPaymentLoading(false);
    }
  };
  const [user, setUser] = useState<{
    email: string;
    name?: string;
    role: string;
    emailVerified?: boolean;
  } | null>(null);
  const [emailVerified, setEmailVerified] = useState<boolean | null>(null);
  const [resendingVerification, setResendingVerification] = useState(false);
  const [verificationResent, setVerificationResent] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [savedSessions, setSavedSessions] = useState<Session[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [adminStats, setAdminStats] = useState<{
    pendingRegistrations: number;
    pendingShareholders: number;
    unmatchedBankTransactions: number;
  } | null>(null);
  const [shareholderCoop, setShareholderCoop] = useState<{
    name: string;
    logoUrl?: string;
    chargeCardsEnabled?: boolean;
    hasChargeCards?: boolean;
    volunteersEnabled?: boolean;
  } | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    const token = localStorage.getItem('accessToken');
    const userData = localStorage.getItem('user');

    if (!token || !userData) {
      rememberPostLoginRedirect(pathname);
      router.push('/login');
      return;
    }

    try {
      const parsed = JSON.parse(userData);
      setUser(parsed);
      setSavedSessions(getAllSessions());
      setActiveSessionId(getActiveSessionId());

      // Always fetch profile to get emailVerified status
      api<{
        emailVerified?: boolean;
        adminCoops?: typeof adminCoops;
        shareholderCoops?: Array<{
          name: string;
          logoUrl?: string;
          chargeCardsEnabled?: boolean;
          hasChargeCards?: boolean;
          volunteersEnabled?: boolean;
        }>;
        shareholders?: Array<{ id: string }>;
      }>('/auth/me')
        .then((data) => {
          // Restricted profile: only the address and this flag. Keep the deep link for the
          // sign-in after confirmation.
          if (data.emailVerified === false) {
            setEmailVerified(false);
            return;
          }

          // Only now do we know the token actually works: a stale token fails
          // here, `api()` redirects to /login itself (see api.ts), and that
          // redirect re-remembers the path. Consuming it before this point
          // would discard the deep link for exactly that case.
          const pendingRedirect = consumePostLoginRedirect();
          if (pendingRedirect && pendingRedirect !== pathname) {
            router.replace(pendingRedirect);
          }

          setEmailVerified(data.emailVerified ?? true);

          if (data.adminCoops) {
            setAdminCoops(data.adminCoops);
            if (data.adminCoops.length > 0 && !selectedCoop) {
              setSelectedCoop(data.adminCoops[0]);
            }
          }

          if (data.shareholderCoops?.length) {
            setShareholderCoop(data.shareholderCoops[0]);
          }

          // Fetch unread message count for shareholder inbox badge
          if (data.shareholders?.[0]) {
            api<{ count: number }>(`/shareholders/${data.shareholders[0].id}/unread-count`)
              .then((res) => setUnreadCount(res.count))
              .catch(() => {
                /* fire-and-forget: unread badge count is optional, falls back to 0 */
              });
          }
        })
        .catch((err: unknown) => {
          // A 401 already cleared auth and redirected inside `api()`; keep the spinner.
          if (err instanceof Error && err.message === 'Unauthorized') return;
          // Other failures (timeout, 429, 5xx): fall back to the cached user so the
          // layout does not stay on the full-page spinner forever.
          setEmailVerified(parsed.emailVerified ?? true);
        });
    } catch {
      router.push('/login');
    }
  }, []);

  // Fetch admin stats for attention dots
  useEffect(() => {
    if (!selectedCoop) return;
    api<typeof adminStats>(`/admin/coops/${selectedCoop.id}/stats`)
      .then((data) => {
        if (data) setAdminStats(data);
      })
      .catch(() => {
        /* fire-and-forget: stats drive optional attention dots, not primary nav content */
      });
  }, [selectedCoop]);

  // Ponto sync for the status bar; the status endpoint needs canManageSettings.
  const [ponto, setPonto] = useState<PontoState | null>(null);
  const canSeePonto = hasPermission('canManageSettings');
  useEffect(() => {
    setPonto(null);
    if (!selectedCoop || !canSeePonto) return;
    api<{ pontoEnabled: boolean; connection: PontoState | null }>(
      `/admin/coops/${selectedCoop.id}/ponto/status`,
    )
      .then((data) => setPonto(data?.pontoEnabled ? data.connection : null))
      .catch(() => {
        /* fire-and-forget: the status bar hides the Ponto item */
      });
  }, [selectedCoop, canSeePonto]);

  // Writes held for an undo window, and those already sent, settle first, pinned to this
  // account (at most PENDING_WRITES_WAIT_MS): logout revokes the session, a switch leaves it.
  const afterPendingWrites = (next: () => void) => {
    void Promise.race([
      flushPendingWrites(),
      new Promise((resolve) => window.setTimeout(resolve, PENDING_WRITES_WAIT_MS)),
    ]).finally(next);
  };

  const handleLogout = () => afterPendingWrites(logoutNow);

  const logoutNow = () => {
    api('/auth/logout', { method: 'POST' }).catch(() => {
      /* fire-and-forget: local session is cleared below regardless of server response */
    });
    if (activeSessionId) removeSession(activeSessionId);
    const remaining = getAllSessions();
    if (remaining.length > 0) {
      switchSession(remaining[0].id);
      window.location.href = '/dashboard';
    } else {
      localStorage.removeItem('accessToken');
      localStorage.removeItem('refreshToken');
      localStorage.removeItem('user');
      clearAllSessions();
      window.location.href = '/login';
    }
  };

  const handleSwitchSession = (sessionId: string) => {
    if (sessionId === activeSessionId) return;
    afterPendingWrites(() => {
      switchSession(sessionId);
      window.location.href = '/dashboard';
    });
  };

  // The coop in context: the admin's selected coop, else the shareholder's coop.
  const activeCoop = selectedCoop || shareholderCoop;
  const rawLogoUrl = activeCoop && 'logoUrl' in activeCoop ? activeCoop.logoUrl : undefined;
  const coopLogoUrl = resolveLogoUrl(rawLogoUrl) ?? undefined;

  const sections = buildNav({
    role: user?.role,
    hasCoop: !!selectedCoop,
    can: (p) => hasPermission(p as Parameters<typeof hasPermission>[0]),
    coop: selectedCoop,
    shareholderCoop,
    badges: {
      pendingShareholders: adminStats?.pendingShareholders,
      pendingRegistrations: adminStats?.pendingRegistrations,
      unmatchedBankTransactions: adminStats?.unmatchedBankTransactions,
      unreadMessages: unreadCount,
    },
  });

  const handleResendVerification = async () => {
    setResendingVerification(true);
    setVerificationResent(false);
    try {
      await api('/auth/resend-verification', { method: 'POST' });
      setVerificationResent(true);
    } catch {
      // silently fail
    } finally {
      setResendingVerification(false);
    }
  };

  if (!user || emailVerified === null) {
    // Same frame as the app while the session is checked, so nothing jumps when it loads.
    return (
      <div
        className="oc-app oc-shell"
        data-sidebar="off"
        aria-busy="true"
        data-testid="app-loading"
      >
        <div className="oc-rail" />
        <div className="oc-main">
          <div className="oc-top" />
          <div className="oc-view">
            <span className="oc-skel mb-4 h-6 w-48" />
            <span className="oc-skel mb-2 h-4 w-full max-w-xl" />
            <span className="oc-skel h-4 w-2/3 max-w-md" />
          </div>
        </div>
        <div className="oc-status" />
      </div>
    );
  }

  if (emailVerified === false) {
    return (
      <div className="oc-app flex min-h-screen items-center justify-center bg-[var(--oc-app-chrome)] px-4">
        <div className="w-full max-w-md rounded-xl border bg-[var(--oc-app-main)] p-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl border text-[var(--oc-accent)]">
            <MailIcon className="h-6 w-6" aria-hidden />
          </div>
          <h2 className="mb-2 text-lg font-semibold">{t('auth.verifyEmail')}</h2>
          <p className="mb-6 text-sm text-muted-foreground">{t('auth.verifyEmailDescription')}</p>
          {verificationResent ? (
            <p className="mb-4 text-sm font-medium text-success">{t('auth.verifyEmailSent')}</p>
          ) : (
            <Button
              onClick={handleResendVerification}
              disabled={resendingVerification}
              variant="outline"
              className="mb-4 w-full"
            >
              {resendingVerification && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('auth.resendVerification')}
            </Button>
          )}
          <Button variant="ghost" onClick={handleLogout} className="w-full">
            <LogOut className="mr-2 h-4 w-4" />
            {t('auth.logout')}
          </Button>
        </div>
      </div>
    );
  }

  const warnBanner =
    'border-[var(--oc-warning-border)] bg-[var(--oc-warning-bg)] text-[var(--oc-warning)] [&>svg]:text-[var(--oc-warning)]';
  const dangerBanner =
    'border-[color-mix(in_srgb,var(--oc-danger)_30%,transparent)] bg-[var(--oc-danger-bg)] text-[var(--oc-danger)] [&>svg]:text-[var(--oc-danger)]';
  const infoBanner =
    'border-[var(--oc-border)] bg-[var(--oc-nav-active-bg)] text-[var(--oc-text)] [&>svg]:text-[var(--oc-accent)]';

  const banners =
    selectedCoop && selectedCoop.active === false ? (
      <Alert className={warnBanner}>
        <AlertTriangle className="h-4 w-4" />
        <AlertDescription>{t('onboarding.pendingActivation')}</AlertDescription>
      </Alert>
    ) : selectedCoop && trialNotice ? (
      <Alert className={trialNotice.kind !== 'trial' ? dangerBanner : infoBanner}>
        <AlertTriangle className="h-4 w-4" />
        <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>
            {trialNotice.kind === 'pastDue'
              ? t('admin.billing.pastDueBanner')
              : trialNotice.kind === 'readOnly'
                ? t('admin.billing.readOnlyBanner')
                : trialNotice.daysLeft <= 1
                  ? t('admin.billing.trialBannerLastDay')
                  : t('admin.billing.trialBanner', { days: trialNotice.daysLeft })}
          </span>
          {trialNotice.kind === 'pastDue' ? (
            <Button
              size="sm"
              variant="outline"
              disabled={fixPaymentLoading}
              onClick={handleFixPayment}
            >
              {t('admin.billing.pastDueBannerButton')}
            </Button>
          ) : (
            <Button size="sm" variant="outline" asChild>
              <Link href="/dashboard/admin/billing">{t('admin.billing.choosePlan')}</Link>
            </Button>
          )}
        </AlertDescription>
      </Alert>
    ) : null;

  const shellCoop = activeCoop
    ? { id: selectedCoop?.id ?? 'shareholder', name: activeCoop.name, logoUrl: coopLogoUrl }
    : null;

  return (
    <AppShell
      user={user}
      sections={sections}
      coop={shellCoop}
      adminCoops={adminCoops.map((c) => ({
        id: c.id,
        name: c.name,
        logoUrl: resolveLogoUrl(c.logoUrl) ?? undefined,
      }))}
      onSelectCoop={(id) => {
        const next = adminCoops.find((c) => c.id === id);
        if (next) setSelectedCoop(next);
      }}
      sessions={savedSessions}
      activeSessionId={activeSessionId}
      onSwitchSession={handleSwitchSession}
      onLogout={handleLogout}
      ponto={ponto}
      shareholderSearchCoopId={
        selectedCoop && hasPermission('canManageShareholders') ? selectedCoop.id : null
      }
      banners={banners}
    >
      {children}
      <PlanLimitDialog />
    </AppShell>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <AdminProvider>
      <PermissionsProvider>
        <DashboardContent>{children}</DashboardContent>
      </PermissionsProvider>
    </AdminProvider>
  );
}
