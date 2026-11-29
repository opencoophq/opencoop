'use client';

import { useEffect, useState, useCallback } from 'react';
import { useTranslations, useLocale as useIntlLocale } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useAdmin } from '@/contexts/admin-context';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { api } from '@/lib/api';
import { useLocale } from '@/contexts/locale-context';
import { isValidAmount } from '@/lib/charge-cards-validation';
import {
  Info,
  AlertTriangle,
  Link2,
  Copy,
  Check,
  Layers,
  ChevronRight,
  Landmark,
  Building2,
  Key,
} from 'lucide-react';
import { Link } from '@/i18n/routing';
import { SenderDomainCard, type SenderDomainState } from './sender-domain-card';

type EmailProvider = 'platform' | 'smtp' | 'graph';

interface CoopAddress {
  street?: string;
  number?: string;
  postalCode?: string;
  city?: string;
  country?: string;
}

interface FormState {
  name: string;
  requiresApproval: boolean;
  minimumHoldingPeriod: string;
  bankName: string;
  bankIban: string;
  bankBic: string;
  termsUrl: string;
  emailEnabled: boolean;
  emailProvider: EmailProvider;
  smtpHost: string;
  smtpPort: string;
  smtpUser: string;
  smtpPass: string;
  smtpFrom: string;
  graphClientId: string;
  graphClientSecret: string;
  graphTenantId: string;
  graphFromEmail: string;
  ecoPowerEnabled: boolean;
  ecoPowerMinThresholdType: string;
  ecoPowerMinThreshold: string;
  volunteersEnabled: boolean;
  volunteerInterests: string;
  chargeCardsEnabled: boolean;
  chargeCardFee: string;
  chargeCardReplacementFee: string;
  chargeCardVatRate: string;
  legalForm: string;
  foundedDate: string;
  certificateSignatory: string;
  coopPhone: string;
  coopEmail: string;
  coopWebsite: string;
  vatNumber: string;
  coopAddressStreet: string;
  coopAddressNumber: string;
  coopAddressPostalCode: string;
  coopAddressCity: string;
  coopAddressCountry: string;
  emailAudienceProvider: string;
  brevoApiKey: string;
  brevoMembersListId: string;
  brevoResignedListId: string;
  brevoProspectsListId: string;
}

interface SettingsResponse {
  name: string;
  requiresApproval: boolean;
  minimumHoldingPeriod: number;
  bankName: string | null;
  bankIban: string | null;
  bankBic: string | null;
  termsUrl: string | null;
  emailEnabled: boolean;
  emailProvider: string | null;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpUser: string | null;
  smtpFrom: string | null;
  graphClientId: string | null;
  graphTenantId: string | null;
  graphFromEmail: string | null;
  ecoPowerEnabled: boolean;
  ecoPowerMinThresholdType: string | null;
  ecoPowerMinThreshold: number | null;
  volunteersEnabled: boolean;
  volunteerInterests: string[] | null;
  chargeCardsEnabled: boolean;
  chargeCardFee: string | null;
  chargeCardReplacementFee: string | null;
  chargeCardVatRate: string | null;
  apiKeyPrefix: string | null;
  legalForm: string | null;
  foundedDate: string | null;
  certificateSignatory: string | null;
  certificateSignatureUrl: string | null;
  coopAddress: CoopAddress | null;
  coopPhone: string | null;
  coopEmail: string | null;
  coopWebsite: string | null;
  vatNumber: string | null;
  emailAudienceProvider: string | null;
  brevoMembersListId: string | null;
  brevoResignedListId: string | null;
  brevoProspectsListId: string | null;
  brevoLastSyncAt: string | null;
  brevoLastSyncStatus: string | null;
  senderDomain: string | null;
  senderFromAddress: string | null;
  senderFromName: string | null;
  senderDomainStatus: string | null;
  senderDomainCheckedAt: string | null;
  senderDomainRecords: unknown;
  senderDomainError: string | null;
}

interface PontoConnection {
  id: string;
  status: 'PENDING' | 'ACTIVE' | 'EXPIRED' | 'REVOKED' | 'DISCONNECT_PENDING' | string;
  iban: string | null;
  bankName: string | null;
  lastSyncAt: string | null;
  lastRefreshAt: string | null;
  authExpiresAt: string | null;
  createdAt: string;
  accounts?: PontoAccount[];
}

interface PontoAccount {
  id: string;
  iban: string | null;
  description: string | null;
  currency: string | null;
  syncEnabled: boolean;
  lastSyncAt: string | null;
  revokedAt: string | null;
}

type PontoAutoMatchRule = 'EXACT_REMAINING' | 'ANY_AMOUNT';

interface PontoStatus {
  pontoEnabled: boolean;
  autoMatchPayments: boolean;
  autoMatchRule: PontoAutoMatchRule;
  connection: PontoConnection | null;
}

function toEmailProvider(value: string | null): EmailProvider {
  if (value === 'smtp') return 'smtp';
  if (value === 'graph') return 'graph';
  return 'platform';
}

function maskIban(iban: string): string {
  if (!iban || iban.length < 8) return iban || '';
  return `${iban.slice(0, 4)} **** **** ${iban.slice(-4)}`;
}

function formatRelativeTime(dateString: string, locale: string): string {
  const date = new Date(dateString);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHr = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHr / 24);

  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });

  if (diffDay > 0) return rtf.format(-diffDay, 'day');
  if (diffHr > 0) return rtf.format(-diffHr, 'hour');
  if (diffMin > 0) return rtf.format(-diffMin, 'minute');
  return rtf.format(-diffSec, 'second');
}

function getDaysUntilExpiry(dateString: string): number {
  const expiry = new Date(dateString);
  const now = new Date();
  return Math.ceil((expiry.getTime() - now.getTime()) / 86400000);
}

function toOptionalNumber(value: string): number | undefined {
  const parsed = parseFloat(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

interface AdminSettingsPageProps {
  mcpUrl?: string;
}

export default function AdminSettingsPage({ mcpUrl }: AdminSettingsPageProps) {
  const t = useTranslations();
  const { selectedCoop } = useAdmin();
  const intlLocale = useIntlLocale();
  const { locale: formatLocale } = useLocale();
  const searchParams = useSearchParams();

  // Settings form state
  const [form, setForm] = useState<FormState>({
    name: '',
    requiresApproval: true,
    minimumHoldingPeriod: '0',
    bankName: '',
    bankIban: '',
    bankBic: '',
    termsUrl: '',
    emailEnabled: true,
    emailProvider: 'platform',
    smtpHost: '',
    smtpPort: '',
    smtpUser: '',
    smtpPass: '',
    smtpFrom: '',
    graphClientId: '',
    graphClientSecret: '',
    graphTenantId: '',
    graphFromEmail: '',
    ecoPowerEnabled: false,
    ecoPowerMinThresholdType: 'EURO',
    ecoPowerMinThreshold: '',
    volunteersEnabled: false,
    volunteerInterests: '',
    chargeCardsEnabled: false,
    chargeCardFee: '6.00',
    chargeCardReplacementFee: '12.00',
    chargeCardVatRate: '21',
    legalForm: '',
    foundedDate: '',
    certificateSignatory: '',
    coopPhone: '',
    coopEmail: '',
    coopWebsite: '',
    vatNumber: '',
    coopAddressStreet: '',
    coopAddressNumber: '',
    coopAddressPostalCode: '',
    coopAddressCity: '',
    coopAddressCountry: '',
    emailAudienceProvider: '',
    brevoApiKey: '',
    brevoMembersListId: '',
    brevoResignedListId: '',
    brevoProspectsListId: '',
  });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [isSystemAdmin, setIsSystemAdmin] = useState(false);
  const [signatureUrl, setSignatureUrl] = useState<string | null>(null);
  const [signatureUploading, setSignatureUploading] = useState(false);

  // Shareholder links state
  const [copiedLink, setCopiedLink] = useState<string | null>(null);

  // Ponto state
  const [pontoStatus, setPontoStatus] = useState<PontoStatus | null>(null);
  const [pontoLoading, setPontoLoading] = useState(false);
  const [showDisconnectDialog, setShowDisconnectDialog] = useState(false);

  // Brevo audience sync state
  const [brevoLastSync, setBrevoLastSync] = useState<{ at: string | null; status: string | null }>({
    at: null,
    status: null,
  });
  const [audienceLists, setAudienceLists] = useState<{ id: string; name: string }[]>([]);
  const [audienceMsg, setAudienceMsg] = useState<{ text: string; error: boolean } | null>(null);
  const [audienceLoading, setAudienceLoading] = useState(false);
  const [senderDomain, setSenderDomain] = useState<SenderDomainState | null>(null);

  // Ecopower API key state
  const [apiKeyPrefix, setApiKeyPrefix] = useState<string | null>(null);
  const [showApiKeyDialog, setShowApiKeyDialog] = useState(false);
  const [newApiKey, setNewApiKey] = useState('');
  const [apiKeyCopied, setApiKeyCopied] = useState(false);
  const [showRegenerateConfirm, setShowRegenerateConfirm] = useState(false);

  // MCP API keys
  const [mcpApiKeys, setMcpApiKeys] = useState<
    Array<{
      id: string;
      prefix: string;
      name: string;
      scope: 'READ_ONLY' | 'READ_WRITE';
      createdAt: string;
      lastUsedAt: string | null;
    }>
  >([]);
  const [showCreateMcpKeyDialog, setShowCreateMcpKeyDialog] = useState(false);
  const [mcpKeyName, setMcpKeyName] = useState('');
  const [mcpKeyScope, setMcpKeyScope] = useState<'READ_ONLY' | 'READ_WRITE'>('READ_ONLY');
  const [newMcpKey, setNewMcpKey] = useState('');
  const [mcpKeyCopied, setMcpKeyCopied] = useState(false);
  const [mcpConfigCopied, setMcpConfigCopied] = useState(false);
  const [mcpKeyToRevoke, setMcpKeyToRevoke] = useState<string | null>(null);

  useEffect(() => {
    const userData = localStorage.getItem('user');
    if (userData) {
      try {
        const parsed = JSON.parse(userData);
        setIsSystemAdmin(parsed.role === 'SYSTEM_ADMIN');
      } catch {
        // ignore
      }
    }
  }, []);

  const showMessage = useCallback((msg: string) => {
    setMessage(msg);
    setTimeout(() => setMessage(''), 3000);
  }, []);

  // Handle ?ponto=connected or ?ponto=error query params
  useEffect(() => {
    const pontoParam = searchParams.get('ponto');
    if (pontoParam === 'connected') {
      showMessage(t('admin.settings.pontoConnected'));
      // Clean URL
      const url = new URL(window.location.href);
      url.searchParams.delete('ponto');
      window.history.replaceState({}, '', url.toString());
    } else if (pontoParam === 'error') {
      setError(t('admin.settings.pontoError'));
      const url = new URL(window.location.href);
      url.searchParams.delete('ponto');
      url.searchParams.delete('reason');
      window.history.replaceState({}, '', url.toString());
    }
  }, [searchParams, showMessage, t]);

  const handleLoadLists = useCallback(async () => {
    if (!selectedCoop) return;
    setAudienceLoading(true);
    try {
      setAudienceLists(
        await api<{ id: string; name: string }[]>(
          `/admin/coops/${selectedCoop.id}/audience-sync/lists`,
        ),
      );
    } catch {
      setAudienceMsg({ text: t('brevo.loadListsFail'), error: true });
    } finally {
      setAudienceLoading(false);
    }
  }, [selectedCoop, t]);

  useEffect(() => {
    if (!selectedCoop) return;
    setLoading(true);
    setSenderDomain(null);

    Promise.all([
      api<SettingsResponse>(`/admin/coops/${selectedCoop.id}/settings`),
      api<PontoStatus>(`/admin/coops/${selectedCoop.id}/ponto/status`).catch(() => null),
    ])
      .then(([settings, ponto]) => {
        setForm({
          name: settings.name || '',
          requiresApproval: settings.requiresApproval,
          minimumHoldingPeriod: (settings.minimumHoldingPeriod || 0).toString(),
          bankName: settings.bankName || '',
          bankIban: settings.bankIban || '',
          bankBic: settings.bankBic || '',
          termsUrl: settings.termsUrl || '',
          emailEnabled: settings.emailEnabled,
          emailProvider: toEmailProvider(settings.emailProvider),
          smtpHost: settings.smtpHost || '',
          smtpPort: settings.smtpPort?.toString() || '',
          smtpUser: settings.smtpUser || '',
          smtpPass: '',
          smtpFrom: settings.smtpFrom || '',
          graphClientId: settings.graphClientId || '',
          graphClientSecret: '',
          graphTenantId: settings.graphTenantId || '',
          graphFromEmail: settings.graphFromEmail || '',
          ecoPowerEnabled: settings.ecoPowerEnabled || false,
          ecoPowerMinThresholdType: settings.ecoPowerMinThresholdType || 'EURO',
          ecoPowerMinThreshold: settings.ecoPowerMinThreshold?.toString() || '',
          chargeCardsEnabled: settings.chargeCardsEnabled || false,
          volunteersEnabled: settings.volunteersEnabled || false,
          volunteerInterests: (settings.volunteerInterests || []).join(', '),
          chargeCardFee:
            settings.chargeCardFee != null ? Number(settings.chargeCardFee).toFixed(2) : '6.00',
          chargeCardReplacementFee:
            settings.chargeCardReplacementFee != null
              ? Number(settings.chargeCardReplacementFee).toFixed(2)
              : '12.00',
          chargeCardVatRate:
            settings.chargeCardVatRate != null ? String(Number(settings.chargeCardVatRate)) : '21',
          legalForm: settings.legalForm || '',
          foundedDate: settings.foundedDate || '',
          certificateSignatory: settings.certificateSignatory || '',
          coopPhone: settings.coopPhone || '',
          coopEmail: settings.coopEmail || '',
          coopWebsite: settings.coopWebsite || '',
          vatNumber: settings.vatNumber || '',
          coopAddressStreet: (settings.coopAddress as CoopAddress)?.street || '',
          coopAddressNumber: (settings.coopAddress as CoopAddress)?.number || '',
          coopAddressPostalCode: (settings.coopAddress as CoopAddress)?.postalCode || '',
          coopAddressCity: (settings.coopAddress as CoopAddress)?.city || '',
          coopAddressCountry: (settings.coopAddress as CoopAddress)?.country || '',
          emailAudienceProvider: settings.emailAudienceProvider || '',
          brevoApiKey: '',
          brevoMembersListId: settings.brevoMembersListId || '',
          brevoResignedListId: settings.brevoResignedListId || '',
          brevoProspectsListId: settings.brevoProspectsListId || '',
        });
        setSignatureUrl(settings.certificateSignatureUrl || null);
        setApiKeyPrefix(settings.apiKeyPrefix || null);
        setBrevoLastSync({
          at: settings.brevoLastSyncAt,
          status: settings.brevoLastSyncStatus,
        });
        setSenderDomain({
          senderDomain: settings.senderDomain ?? null,
          senderFromAddress: settings.senderFromAddress ?? null,
          senderFromName: settings.senderFromName ?? null,
          senderDomainStatus: settings.senderDomainStatus ?? null,
          senderDomainCheckedAt: settings.senderDomainCheckedAt ?? null,
          senderDomainRecords: settings.senderDomainRecords ?? null,
          senderDomainError: settings.senderDomainError ?? null,
        });
        if (ponto) {
          setPontoStatus(ponto);
        }
        if (settings.emailAudienceProvider === 'brevo' && settings.brevoMembersListId) {
          void handleLoadLists();
        }
      })
      .catch(() => {
        setError(t('admin.settings.error'));
      })
      .finally(() => setLoading(false));

    // Load MCP API keys
    api<
      Array<{
        id: string;
        prefix: string;
        name: string;
        scope: 'READ_ONLY' | 'READ_WRITE';
        createdAt: string;
        lastUsedAt: string | null;
      }>
    >(`/admin/coops/${selectedCoop.id}/api-keys`)
      .then(setMcpApiKeys)
      .catch(() => setError(t('admin.settings.error')));
  }, [selectedCoop, t, handleLoadLists]);

  const handleSave = async () => {
    if (!selectedCoop) return;
    setError('');

    if (
      form.chargeCardsEnabled &&
      (!isValidAmount(form.chargeCardFee) ||
        !isValidAmount(form.chargeCardReplacementFee) ||
        !isValidAmount(form.chargeCardVatRate, { min: 0, max: 100 }))
    ) {
      setError(t('chargeCards.settings.invalidAmount'));
      return;
    }

    try {
      const body: Record<string, unknown> = {
        name: form.name,
        requiresApproval: form.requiresApproval,
        minimumHoldingPeriod: parseInt(form.minimumHoldingPeriod, 10) || 0,
        bankName: form.bankName,
        bankIban: form.bankIban,
        bankBic: form.bankBic,
        emailProvider: form.emailProvider === 'platform' ? null : form.emailProvider,
        ecoPowerEnabled: form.ecoPowerEnabled,
        ecoPowerMinThresholdType: form.ecoPowerEnabled ? form.ecoPowerMinThresholdType : null,
        ecoPowerMinThreshold: form.ecoPowerEnabled
          ? parseFloat(form.ecoPowerMinThreshold) || null
          : null,
        chargeCardsEnabled: form.chargeCardsEnabled,
        volunteersEnabled: form.volunteersEnabled,
        volunteerInterests: form.volunteerInterests
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
        chargeCardFee: toOptionalNumber(form.chargeCardFee),
        chargeCardReplacementFee: toOptionalNumber(form.chargeCardReplacementFee),
        chargeCardVatRate: toOptionalNumber(form.chargeCardVatRate),
        legalForm: form.legalForm || null,
        foundedDate: form.foundedDate || null,
        certificateSignatory: form.certificateSignatory || null,
        coopPhone: form.coopPhone || null,
        coopEmail: form.coopEmail || null,
        coopWebsite: form.coopWebsite || null,
        vatNumber: form.vatNumber || null,
        coopAddress:
          form.coopAddressStreet ||
          form.coopAddressNumber ||
          form.coopAddressPostalCode ||
          form.coopAddressCity ||
          form.coopAddressCountry
            ? {
                street: form.coopAddressStreet || '',
                number: form.coopAddressNumber || '',
                postalCode: form.coopAddressPostalCode || '',
                city: form.coopAddressCity || '',
                country: form.coopAddressCountry || '',
              }
            : null,
      };

      if (isSystemAdmin) {
        body.emailEnabled = form.emailEnabled;
      }

      if (form.emailProvider === 'smtp') {
        body.smtpHost = form.smtpHost;
        body.smtpPort = form.smtpPort ? parseInt(form.smtpPort, 10) : undefined;
        body.smtpUser = form.smtpUser;
        body.smtpFrom = form.smtpFrom;
        if (form.smtpPass) body.smtpPass = form.smtpPass;
      }

      if (form.emailProvider === 'graph') {
        body.graphClientId = form.graphClientId;
        body.graphTenantId = form.graphTenantId;
        body.graphFromEmail = form.graphFromEmail;
        if (form.graphClientSecret) body.graphClientSecret = form.graphClientSecret;
      }

      body.emailAudienceProvider = form.emailAudienceProvider || null;
      body.brevoMembersListId = form.brevoMembersListId || null;
      body.brevoResignedListId = form.brevoResignedListId || null;
      body.brevoProspectsListId = form.brevoProspectsListId || null;
      if (form.brevoApiKey) body.brevoApiKey = form.brevoApiKey;

      await api(`/admin/coops/${selectedCoop.id}/settings`, { method: 'PUT', body });
      showMessage(t('admin.settings.saved'));
    } catch {
      setError(t('admin.settings.error'));
    }
  };

  const handleSignatureUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!selectedCoop || !e.target.files?.[0]) return;
    setSignatureUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', e.target.files[0]);
      const result = await api<{ certificateSignatureUrl: string }>(
        `/admin/coops/${selectedCoop.id}/signature`,
        { method: 'POST', body: formData },
      );
      setSignatureUrl(result.certificateSignatureUrl);
    } catch {
      setError(t('admin.settings.error'));
    } finally {
      setSignatureUploading(false);
      e.target.value = '';
    }
  };

  const handleSignatureRemove = async () => {
    if (!selectedCoop) return;
    try {
      await api(`/admin/coops/${selectedCoop.id}/signature`, { method: 'DELETE' });
      setSignatureUrl(null);
    } catch {
      setError(t('admin.settings.error'));
    }
  };

  const handleCopyLink = async (key: string, url: string) => {
    await navigator.clipboard.writeText(url);
    setCopiedLink(key);
    setTimeout(() => setCopiedLink(null), 2000);
  };

  // Ponto handlers
  const handlePontoConnect = async () => {
    if (!selectedCoop) return;
    setPontoLoading(true);
    try {
      const { authorizationUrl } = await api<{ authorizationUrl: string }>(
        `/admin/coops/${selectedCoop.id}/ponto/connect`,
      );
      window.location.href = authorizationUrl;
    } catch {
      setError(t('admin.settings.pontoError'));
      setPontoLoading(false);
    }
  };

  const handlePontoDisconnect = async () => {
    if (!selectedCoop) return;
    setPontoLoading(true);
    setShowDisconnectDialog(false);
    try {
      const result = await api<{ success: boolean; pendingRevoke?: boolean }>(
        `/admin/coops/${selectedCoop.id}/ponto/disconnect`,
        { method: 'POST' },
      );
      if (result?.pendingRevoke) {
        setPontoStatus((prev) =>
          prev && prev.connection
            ? { ...prev, connection: { ...prev.connection, status: 'DISCONNECT_PENDING' } }
            : prev,
        );
        showMessage(t('admin.settings.disconnectPendingMessage'));
      } else {
        setPontoStatus((prev) => (prev ? { ...prev, connection: null } : prev));
        showMessage(t('admin.settings.disconnected'));
      }
      const fresh = await api<PontoStatus>(`/admin/coops/${selectedCoop.id}/ponto/status`).catch(
        () => null,
      );
      if (fresh) setPontoStatus(fresh);
    } catch {
      setError(t('admin.settings.pontoError'));
    } finally {
      setPontoLoading(false);
    }
  };

  const handlePontoReauthorize = async () => {
    if (!selectedCoop) return;
    setPontoLoading(true);
    try {
      const { authorizationUrl } = await api<{ authorizationUrl: string }>(
        `/admin/coops/${selectedCoop.id}/ponto/reauthorize`,
        { method: 'POST' },
      );
      window.location.href = authorizationUrl;
    } catch {
      setError(t('admin.settings.pontoError'));
      setPontoLoading(false);
    }
  };

  const handleTestAudience = async () => {
    if (!selectedCoop) return;
    setAudienceLoading(true);
    try {
      const r = await api<{ ok: boolean; detail?: string; warning?: string }>(
        `/admin/coops/${selectedCoop.id}/audience-sync/test`,
        { method: 'POST' },
      );
      const warningText = r.warning?.startsWith('MISSING_ATTRIBUTES')
        ? t('brevo.missingAttributes')
        : r.warning;
      setAudienceMsg(
        r.ok
          ? {
              text: warningText ? `${t('brevo.testOk')} ${warningText}` : t('brevo.testOk'),
              error: false,
            }
          : { text: `${t('brevo.testFail')}: ${r.detail ?? ''}`, error: true },
      );
    } catch {
      setAudienceMsg({ text: t('brevo.testFail'), error: true });
    } finally {
      setAudienceLoading(false);
    }
  };

  const handleSyncNow = async () => {
    if (!selectedCoop) return;
    setAudienceLoading(true);
    try {
      await api<{ queued: boolean }>(`/admin/coops/${selectedCoop.id}/audience-sync/run`, {
        method: 'POST',
      });
      setAudienceMsg({ text: t('brevo.syncQueued'), error: false });
    } catch {
      setAudienceMsg({ text: t('brevo.error'), error: true });
    } finally {
      setAudienceLoading(false);
    }
  };

  const handleAutoMatchToggle = async (checked: boolean) => {
    if (!selectedCoop) return;
    try {
      await api(`/admin/coops/${selectedCoop.id}/ponto/settings`, {
        method: 'PUT',
        body: { autoMatchPayments: checked },
      });
      setPontoStatus((prev) => (prev ? { ...prev, autoMatchPayments: checked } : prev));
    } catch {
      setError(t('admin.settings.error'));
    }
  };

  const handleAutoMatchRuleChange = async (rule: PontoAutoMatchRule) => {
    if (!selectedCoop || !pontoStatus) return;
    const previous = pontoStatus.autoMatchRule;
    setPontoStatus((prev) => (prev ? { ...prev, autoMatchRule: rule } : prev));
    try {
      await api(`/admin/coops/${selectedCoop.id}/ponto/settings`, {
        method: 'PUT',
        body: { autoMatchRule: rule },
      });
    } catch {
      setPontoStatus((prev) => (prev ? { ...prev, autoMatchRule: previous } : prev));
      setError(t('admin.settings.error'));
    }
  };

  const handlePontoAccountSyncToggle = async (accountId: string, syncEnabled: boolean) => {
    if (!selectedCoop) return;
    const setSync = (value: boolean) =>
      setPontoStatus((prev) =>
        prev && prev.connection
          ? {
              ...prev,
              connection: {
                ...prev.connection,
                accounts: (prev.connection.accounts ?? []).map((a) =>
                  a.id === accountId ? { ...a, syncEnabled: value } : a,
                ),
              },
            }
          : prev,
      );
    const previous =
      pontoStatus?.connection?.accounts?.find((a) => a.id === accountId)?.syncEnabled ??
      !syncEnabled;
    setSync(syncEnabled);
    try {
      await api(`/admin/coops/${selectedCoop.id}/ponto/accounts/${accountId}`, {
        method: 'PATCH',
        body: { syncEnabled },
      });
    } catch {
      setSync(previous);
      setError(t('admin.settings.pontoAccountSyncError'));
    }
  };

  const handleRegenerateApiKey = async () => {
    if (!selectedCoop) return;
    setShowRegenerateConfirm(false);
    try {
      const { apiKey } = await api<{ apiKey: string }>(
        `/admin/coops/${selectedCoop.id}/api-key/regenerate`,
        { method: 'POST' },
      );
      setNewApiKey(apiKey);
      setShowApiKeyDialog(true);
      setApiKeyPrefix(apiKey.substring(0, 8));
    } catch {
      setError(t('admin.settings.error'));
    }
  };

  const handleCreateMcpKey = async () => {
    if (!selectedCoop || !mcpKeyName.trim()) return;
    try {
      const result = await api<{
        rawKey: string;
        id: string;
        prefix: string;
        name: string;
        scope: 'READ_ONLY' | 'READ_WRITE';
        createdAt: string;
      }>(`/admin/coops/${selectedCoop.id}/api-keys`, {
        method: 'POST',
        body: { name: mcpKeyName.trim(), scope: mcpKeyScope },
      });
      setNewMcpKey(result.rawKey);
      setMcpApiKeys((prev) => [
        {
          id: result.id,
          prefix: result.prefix,
          name: result.name,
          scope: result.scope,
          createdAt: result.createdAt,
          lastUsedAt: null,
        },
        ...prev,
      ]);
      setMcpKeyName('');
      setMcpKeyScope('READ_ONLY');
      setShowCreateMcpKeyDialog(false);
    } catch {
      setError(t('admin.settings.error'));
    }
  };

  const handleRevokeMcpKey = async (keyId: string) => {
    if (!selectedCoop) return;
    setMcpKeyToRevoke(null);
    try {
      await api(`/admin/coops/${selectedCoop.id}/api-keys/${keyId}`, { method: 'DELETE' });
      setMcpApiKeys((prev) => prev.filter((k) => k.id !== keyId));
    } catch {
      setError(t('admin.settings.error'));
    }
  };

  const getMcpConfigSnippet = (key: string) =>
    JSON.stringify(
      {
        mcpServers: {
          opencoop: {
            type: 'http',
            url: mcpUrl ?? `${window.location.origin}/api/mcp`,
            headers: { Authorization: `Bearer ${key}` },
          },
        },
      },
      null,
      2,
    );

  if (!selectedCoop) return <p className="text-muted-foreground">{t('admin.selectCoop')}</p>;

  if (loading) {
    return (
      <div className="flex justify-center py-8">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  const emailDisabled = !form.emailEnabled;

  const baseUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const coopBasePath = `${baseUrl}/${intlLocale}/${selectedCoop.slug}`;
  const shareholderLinks = [
    { key: 'publicPage', url: coopBasePath },
    { key: 'registrationLink', url: `${coopBasePath}/default/register` },
    { key: 'loginLink', url: `${coopBasePath}/login` },
    ...(form.chargeCardsEnabled
      ? [{ key: 'chargeCardEntryLink', url: `${coopBasePath}/laadpas` }]
      : []),
    ...(form.volunteersEnabled
      ? [{ key: 'volunteerSignupLink', url: `${coopBasePath}/vrijwilligers` }]
      : []),
  ];

  // Ponto expiry calculations
  const connection = pontoStatus?.connection;
  const isExpired = connection?.status === 'EXPIRED';
  const daysUntilExpiry =
    connection?.authExpiresAt && !isExpired ? getDaysUntilExpiry(connection.authExpiresAt) : null;
  const pontoAccounts = connection?.accounts ?? [];
  const isExpiringSoon = daysUntilExpiry !== null && daysUntilExpiry <= 7 && daysUntilExpiry > 0;

  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-bold mb-6">{t('common.settings')}</h1>
      {message && (
        <Alert className="mb-4">
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* Ponto expiry/expired banner */}
      {pontoStatus?.pontoEnabled && isExpired && (
        <Alert variant="destructive" className="mb-4">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>{t('admin.settings.connectionExpired')}</AlertDescription>
        </Alert>
      )}

      <div className="space-y-6">
        {/* Shareholder Links */}
        <Card>
          <CardHeader className="flex flex-row items-center space-y-0">
            <Link2 className="h-5 w-5 text-muted-foreground mr-2" />
            <CardTitle>{t('admin.shareholderLinks')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {shareholderLinks.map(({ key, url }) => (
              <div
                key={key}
                className="flex items-center justify-between gap-3 rounded-md border px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium">{t(`admin.${key}`)}</p>
                  <p className="text-xs text-muted-foreground truncate">{url}</p>
                </div>
                <button
                  onClick={() => handleCopyLink(key, url)}
                  className="shrink-0 rounded-md p-1.5 hover:bg-muted transition-colors"
                  title={copiedLink === key ? t('admin.copied') : 'Copy'}
                >
                  {copiedLink === key ? (
                    <Check className="h-4 w-4 text-green-600" />
                  ) : (
                    <Copy className="h-4 w-4 text-muted-foreground" />
                  )}
                </button>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Channels (Branding & Registration) */}
        <Link href="/dashboard/admin/settings/channels" className="block">
          <Card className="hover:border-primary/50 transition-colors cursor-pointer">
            <CardContent className="py-4">
              <div className="flex items-center gap-3">
                <Layers className="h-5 w-5 text-muted-foreground" />
                <div className="flex-1">
                  <p className="font-semibold">{t('admin.channels.title')}</p>
                  <p className="text-sm text-muted-foreground">
                    {t('admin.channels.settingsDescription')}
                  </p>
                </div>
                <ChevronRight className="h-5 w-5 text-muted-foreground" />
              </div>
            </CardContent>
          </Card>
        </Link>

        {/* General Settings */}
        <Card>
          <CardHeader>
            <CardTitle>{t('admin.settings.general')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label>{t('common.name')}</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                checked={form.requiresApproval}
                onCheckedChange={(c) => setForm({ ...form, requiresApproval: !!c })}
              />
              <Label>{t('admin.settings.requiresApproval')}</Label>
            </div>
            <div>
              <Label>{t('admin.settings.termsUrl')}</Label>
              <Input
                value={form.termsUrl}
                onChange={(e) => setForm({ ...form, termsUrl: e.target.value })}
                placeholder="https://..."
              />
            </div>
            <div>
              <Label>{t('admin.settings.minHoldingPeriod')}</Label>
              <Input
                type="number"
                min={0}
                value={form.minimumHoldingPeriod}
                onChange={(e) => setForm({ ...form, minimumHoldingPeriod: e.target.value })}
              />
            </div>
          </CardContent>
        </Card>

        {/* Coop Information */}
        <Card>
          <CardHeader className="flex flex-row items-center space-y-0">
            <Building2 className="h-5 w-5 text-muted-foreground mr-2" />
            <CardTitle>{t('admin.settings.coopInfo')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label>{t('admin.settings.legalForm')}</Label>
              <Input
                value={form.legalForm}
                onChange={(e) => setForm({ ...form, legalForm: e.target.value })}
              />
            </div>
            <div>
              <Label>{t('admin.settings.foundedDate')}</Label>
              <Input
                value={form.foundedDate}
                onChange={(e) => setForm({ ...form, foundedDate: e.target.value })}
              />
            </div>
            <div>
              <Label>{t('admin.settings.certificateSignatory')}</Label>
              <Input
                value={form.certificateSignatory}
                onChange={(e) => setForm({ ...form, certificateSignatory: e.target.value })}
              />
            </div>
            <div>
              <Label>{t('admin.settings.certificateSignatureImage')}</Label>
              <div className="mt-1 space-y-2">
                {signatureUrl && (
                  <div className="flex items-center gap-3 p-2 border rounded-md bg-muted/30">
                    <img
                      src={`${process.env.NEXT_PUBLIC_API_URL}${signatureUrl}`}
                      alt="Signature"
                      className="h-10 object-contain"
                    />
                    <Button type="button" variant="ghost" size="sm" onClick={handleSignatureRemove}>
                      {t('admin.settings.removeSignature')}
                    </Button>
                  </div>
                )}
                <label className="cursor-pointer">
                  <Input
                    type="file"
                    accept="image/png,image/jpeg"
                    className="hidden"
                    onChange={handleSignatureUpload}
                    disabled={signatureUploading}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    asChild
                    disabled={signatureUploading}
                  >
                    <span>
                      {signatureUploading
                        ? t('common.uploading')
                        : t('admin.settings.uploadSignature')}
                    </span>
                  </Button>
                </label>
              </div>
            </div>
            <div>
              <Label>{t('admin.settings.vatNumber')}</Label>
              <Input
                value={form.vatNumber}
                onChange={(e) => setForm({ ...form, vatNumber: e.target.value })}
                placeholder="BE0123.456.789"
              />
            </div>
            <div>
              <Label>{t('admin.settings.coopPhone')}</Label>
              <Input
                value={form.coopPhone}
                onChange={(e) => setForm({ ...form, coopPhone: e.target.value })}
              />
            </div>
            <div>
              <Label>{t('admin.settings.coopEmail')}</Label>
              <Input
                type="email"
                value={form.coopEmail}
                onChange={(e) => setForm({ ...form, coopEmail: e.target.value })}
              />
            </div>
            <div>
              <Label>{t('admin.settings.coopWebsite')}</Label>
              <Input
                value={form.coopWebsite}
                onChange={(e) => setForm({ ...form, coopWebsite: e.target.value })}
                placeholder="https://..."
              />
            </div>

            <div className="pt-2">
              <Label className="text-base font-semibold">{t('admin.settings.coopAddress')}</Label>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div className="col-span-2">
                <Label>{t('admin.settings.addressStreet')}</Label>
                <Input
                  value={form.coopAddressStreet}
                  onChange={(e) => setForm({ ...form, coopAddressStreet: e.target.value })}
                />
              </div>
              <div>
                <Label>{t('admin.settings.addressNumber')}</Label>
                <Input
                  value={form.coopAddressNumber}
                  onChange={(e) => setForm({ ...form, coopAddressNumber: e.target.value })}
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <div>
                <Label>{t('admin.settings.addressPostalCode')}</Label>
                <Input
                  value={form.coopAddressPostalCode}
                  onChange={(e) => setForm({ ...form, coopAddressPostalCode: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <Label>{t('admin.settings.addressCity')}</Label>
                <Input
                  value={form.coopAddressCity}
                  onChange={(e) => setForm({ ...form, coopAddressCity: e.target.value })}
                />
              </div>
            </div>
            <div>
              <Label>{t('admin.settings.addressCountry')}</Label>
              <Input
                value={form.coopAddressCountry}
                onChange={(e) => setForm({ ...form, coopAddressCountry: e.target.value })}
              />
            </div>
          </CardContent>
        </Card>

        {/* Bank Details */}
        <Card>
          <CardHeader>
            <CardTitle>{t('admin.settings.bankDetails')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label>{t('admin.settings.bankName')}</Label>
              <Input
                value={form.bankName}
                onChange={(e) => setForm({ ...form, bankName: e.target.value })}
              />
            </div>
            <div>
              <Label>IBAN</Label>
              <Input
                value={form.bankIban}
                onChange={(e) => setForm({ ...form, bankIban: e.target.value })}
              />
            </div>
            <div>
              <Label>BIC</Label>
              <Input
                value={form.bankBic}
                onChange={(e) => setForm({ ...form, bankBic: e.target.value })}
              />
            </div>
          </CardContent>
        </Card>

        {/* Bank Connection (Ponto) */}
        {pontoStatus?.pontoEnabled && (
          <Card>
            <CardHeader className="flex flex-row items-center space-y-0">
              <Landmark className="h-5 w-5 text-muted-foreground mr-2" />
              <CardTitle>{t('admin.settings.bankConnection')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {(!connection ||
                connection.status === 'REVOKED' ||
                connection.status === 'PENDING') && (
                <>
                  <p className="text-sm text-muted-foreground">
                    {t('admin.settings.bankConnectionDescription')}
                  </p>
                  <Button onClick={handlePontoConnect} disabled={pontoLoading}>
                    {pontoLoading
                      ? t('admin.settings.connecting')
                      : t('admin.settings.connectBankAccount')}
                  </Button>
                </>
              )}

              {connection && connection.status === 'ACTIVE' && (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      {connection.bankName && (
                        <p className="text-sm text-muted-foreground">{connection.bankName}</p>
                      )}
                    </div>
                    <Badge className="bg-green-100 text-green-800 border-green-200 hover:bg-green-100">
                      {t('admin.settings.connected')}
                    </Badge>
                  </div>

                  <div className="space-y-2">
                    <p className="text-sm font-medium">{t('admin.settings.pontoAccounts')}</p>
                    {pontoAccounts.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        {t('admin.settings.pontoNoAccounts')}
                      </p>
                    ) : (
                      <ul className="space-y-2">
                        {pontoAccounts.map((account) => {
                          const revoked = !!account.revokedAt;
                          return (
                            <li
                              key={account.id}
                              className="flex items-start justify-between gap-3 rounded-md border p-3"
                            >
                              <div className="space-y-1 min-w-0">
                                <p className="text-sm font-medium font-mono">
                                  {account.iban ? maskIban(account.iban) : '-'}
                                </p>
                                {account.description && (
                                  <p className="text-sm text-muted-foreground truncate">
                                    {account.description}
                                  </p>
                                )}
                                <p className="text-xs text-muted-foreground">
                                  {t('admin.settings.lastSync')}:{' '}
                                  {account.lastSyncAt
                                    ? formatRelativeTime(account.lastSyncAt, intlLocale)
                                    : t('admin.settings.never')}
                                </p>
                              </div>
                              {revoked ? (
                                <Badge variant="secondary" className="text-muted-foreground">
                                  {t('admin.settings.pontoAccountRemoved')}
                                </Badge>
                              ) : (
                                <div className="flex items-center gap-2 shrink-0">
                                  <Checkbox
                                    id={`ponto-sync-${account.id}`}
                                    checked={account.syncEnabled}
                                    onCheckedChange={(checked) =>
                                      handlePontoAccountSyncToggle(account.id, !!checked)
                                    }
                                  />
                                  <Label
                                    htmlFor={`ponto-sync-${account.id}`}
                                    className="cursor-pointer text-sm"
                                  >
                                    {t('admin.settings.pontoSyncAccount')}
                                  </Label>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  <p className="text-xs text-muted-foreground">
                    {t('admin.settings.lastSync')}:{' '}
                    {connection.lastSyncAt
                      ? formatRelativeTime(connection.lastSyncAt, intlLocale)
                      : t('admin.settings.never')}
                  </p>

                  {connection.authExpiresAt && (
                    <p className="text-xs text-muted-foreground">
                      {t('admin.settings.pontoRenewBy', {
                        date: new Date(connection.authExpiresAt).toLocaleDateString(formatLocale),
                      })}
                    </p>
                  )}

                  {isExpiringSoon && (
                    <Alert>
                      <AlertTriangle className="h-4 w-4" />
                      <AlertDescription className="space-y-2">
                        <p>{t('admin.settings.connectionExpiring', { days: daysUntilExpiry })}</p>
                        <Button size="sm" onClick={handlePontoReauthorize} disabled={pontoLoading}>
                          {pontoLoading
                            ? t('admin.settings.connecting')
                            : t('admin.settings.reauthorize')}
                        </Button>
                      </AlertDescription>
                    </Alert>
                  )}

                  <div className="space-y-3 rounded-md border p-3">
                    <div className="flex items-start gap-3">
                      <Checkbox
                        id="autoMatch"
                        checked={pontoStatus.autoMatchPayments}
                        onCheckedChange={(checked) => handleAutoMatchToggle(!!checked)}
                      />
                      <div className="space-y-1">
                        <Label htmlFor="autoMatch" className="cursor-pointer">
                          {t('admin.settings.autoMatchPayments')}
                        </Label>
                        <p className="text-xs text-muted-foreground">
                          {t('admin.settings.autoMatchDescription')}
                        </p>
                      </div>
                    </div>

                    {pontoStatus.autoMatchPayments && (
                      <RadioGroup
                        value={pontoStatus.autoMatchRule ?? 'EXACT_REMAINING'}
                        onValueChange={(value) =>
                          handleAutoMatchRuleChange(value as PontoAutoMatchRule)
                        }
                        aria-label={t('admin.settings.autoMatchRuleLabel')}
                        className="pl-7"
                      >
                        <div className="flex items-start gap-2">
                          <RadioGroupItem
                            value="EXACT_REMAINING"
                            id="autoMatchRule-exact"
                            className="mt-0.5"
                          />
                          <Label
                            htmlFor="autoMatchRule-exact"
                            className="cursor-pointer font-normal"
                          >
                            {t('admin.settings.autoMatchRuleExact')}{' '}
                            <Badge variant="secondary">
                              {t('admin.settings.autoMatchRuleRecommended')}
                            </Badge>
                          </Label>
                        </div>
                        <div className="flex items-start gap-2">
                          <RadioGroupItem
                            value="ANY_AMOUNT"
                            id="autoMatchRule-any"
                            className="mt-0.5"
                          />
                          <Label htmlFor="autoMatchRule-any" className="cursor-pointer font-normal">
                            {t('admin.settings.autoMatchRuleAny')}
                          </Label>
                        </div>
                      </RadioGroup>
                    )}
                  </div>

                  <Button
                    variant="outline"
                    onClick={() => setShowDisconnectDialog(true)}
                    disabled={pontoLoading}
                  >
                    {pontoLoading
                      ? t('admin.settings.disconnecting')
                      : t('admin.settings.disconnectBankAccount')}
                  </Button>
                </>
              )}

              {connection && connection.status === 'DISCONNECT_PENDING' && (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      {connection.bankName && (
                        <p className="text-sm text-muted-foreground">{connection.bankName}</p>
                      )}
                    </div>
                    <Badge variant="secondary">{t('admin.settings.disconnectingBadge')}</Badge>
                  </div>

                  <Alert>
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription>
                      {t('admin.settings.disconnectPendingAlert')}
                    </AlertDescription>
                  </Alert>

                  <Button variant="outline" onClick={handlePontoDisconnect} disabled={pontoLoading}>
                    {pontoLoading
                      ? t('admin.settings.disconnecting')
                      : t('admin.settings.retryDisconnect')}
                  </Button>
                </>
              )}

              {connection && connection.status === 'EXPIRED' && (
                <>
                  <div className="flex items-center justify-between">
                    <div className="space-y-1">
                      {connection.iban && (
                        <p className="text-sm font-medium font-mono">{maskIban(connection.iban)}</p>
                      )}
                      {connection.bankName && (
                        <p className="text-sm text-muted-foreground">{connection.bankName}</p>
                      )}
                    </div>
                    <Badge variant="destructive">{t('admin.settings.expired')}</Badge>
                  </div>

                  <Alert variant="destructive">
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription>{t('admin.settings.connectionExpired')}</AlertDescription>
                  </Alert>

                  <Button onClick={handlePontoReauthorize} disabled={pontoLoading}>
                    {pontoLoading
                      ? t('admin.settings.connecting')
                      : t('admin.settings.reauthorize')}
                  </Button>
                </>
              )}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>{t('volunteers.settings.title')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">{t('volunteers.settings.description')}</p>
            <p className="text-sm text-muted-foreground">
              {t('volunteers.settings.permissionHint')}
            </p>
            <div className="flex items-center gap-2">
              <Checkbox
                id="volunteers-enabled"
                checked={form.volunteersEnabled}
                onCheckedChange={(c) => setForm({ ...form, volunteersEnabled: !!c })}
              />
              <Label htmlFor="volunteers-enabled">{t('volunteers.settings.enabled')}</Label>
            </div>
            {form.volunteersEnabled && (
              <div className="space-y-1">
                <Label htmlFor="volunteer-interests">{t('volunteers.settings.interests')}</Label>
                <Input
                  id="volunteer-interests"
                  value={form.volunteerInterests}
                  onChange={(e) => setForm({ ...form, volunteerInterests: e.target.value })}
                  placeholder="flyers, stands, workshops, technical, admin"
                />
                <p className="text-xs text-muted-foreground">
                  {t('volunteers.settings.interestsHelp')}
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Charge cards */}
        <Card>
          <CardHeader>
            <CardTitle>{t('chargeCards.settings.title')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">{t('chargeCards.settings.description')}</p>
            <div className="flex items-center gap-2">
              <Checkbox
                id="charge-cards-enabled"
                checked={form.chargeCardsEnabled}
                onCheckedChange={(c) => setForm({ ...form, chargeCardsEnabled: !!c })}
              />
              <Label htmlFor="charge-cards-enabled">{t('chargeCards.settings.enabled')}</Label>
            </div>
            {form.chargeCardsEnabled && (
              <div className="grid gap-4 pl-6 border-l-2 border-muted sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="charge-card-fee">{t('chargeCards.settings.fee')}</Label>
                  <Input
                    id="charge-card-fee"
                    type="number"
                    min={0.01}
                    step="0.01"
                    value={form.chargeCardFee}
                    onChange={(e) => setForm({ ...form, chargeCardFee: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="charge-card-replacement-fee">
                    {t('chargeCards.settings.replacementFee')}
                  </Label>
                  <Input
                    id="charge-card-replacement-fee"
                    type="number"
                    min={0.01}
                    step="0.01"
                    value={form.chargeCardReplacementFee}
                    onChange={(e) => setForm({ ...form, chargeCardReplacementFee: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="charge-card-vat-rate">{t('chargeCards.settings.vatRate')}</Label>
                  <Input
                    id="charge-card-vat-rate"
                    type="number"
                    min={0}
                    max={100}
                    step="0.01"
                    value={form.chargeCardVatRate}
                    onChange={(e) => setForm({ ...form, chargeCardVatRate: e.target.value })}
                  />
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Ecopower Integration */}
        <Card>
          <CardHeader>
            <CardTitle>{t('ecopower.title')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">{t('ecopower.description')}</p>
            <div className="flex items-center gap-2">
              <Checkbox
                checked={form.ecoPowerEnabled}
                onCheckedChange={(c) => setForm({ ...form, ecoPowerEnabled: !!c })}
              />
              <Label>{t('ecopower.enabled')}</Label>
            </div>

            {form.ecoPowerEnabled && (
              <div className="space-y-4 pl-6 border-l-2 border-muted">
                <div>
                  <Label>{t('ecopower.thresholdType')}</Label>
                  <Select
                    value={form.ecoPowerMinThresholdType}
                    onValueChange={(v) => setForm({ ...form, ecoPowerMinThresholdType: v })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="EURO">{t('ecopower.thresholdTypeEuro')}</SelectItem>
                      <SelectItem value="SHARES">{t('ecopower.thresholdTypeShares')}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>{t('ecopower.thresholdValue')}</Label>
                  <Input
                    type="number"
                    min={0}
                    value={form.ecoPowerMinThreshold}
                    onChange={(e) => setForm({ ...form, ecoPowerMinThreshold: e.target.value })}
                    placeholder={
                      form.ecoPowerMinThresholdType === 'EURO'
                        ? t('ecopower.thresholdValueHintEuro')
                        : t('ecopower.thresholdValueHintShares')
                    }
                  />
                </div>

                {/* API Key Section */}
                <div className="pt-4 border-t">
                  <Label className="text-base font-semibold">{t('ecopower.apiKey')}</Label>
                  <p className="text-sm text-muted-foreground mt-1">
                    {t('ecopower.apiKeyDescription')}
                  </p>
                  {apiKeyPrefix ? (
                    <p className="text-sm font-mono mt-2">
                      {apiKeyPrefix}
                      {'••••••••••••••••'}
                    </p>
                  ) : (
                    <p className="text-sm text-muted-foreground mt-2">{t('ecopower.noApiKey')}</p>
                  )}
                  <Button
                    variant="outline"
                    className="mt-2"
                    onClick={() =>
                      apiKeyPrefix ? setShowRegenerateConfirm(true) : handleRegenerateApiKey()
                    }
                  >
                    {t('ecopower.regenerateApiKey')}
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Brevo audience sync */}
        <Card>
          <CardHeader>
            <CardTitle>{t('brevo.title')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">{t('brevo.description')}</p>
            <div className="flex items-center gap-2">
              <Checkbox
                checked={form.emailAudienceProvider === 'brevo'}
                onCheckedChange={(c) =>
                  setForm({ ...form, emailAudienceProvider: c ? 'brevo' : '' })
                }
              />
              <Label>{t('brevo.enable')}</Label>
            </div>

            {form.emailAudienceProvider === 'brevo' && (
              <div className="space-y-4 pl-6 border-l-2 border-muted">
                <div>
                  <Label>{t('brevo.apiKey')}</Label>
                  <Input
                    type="password"
                    value={form.brevoApiKey}
                    placeholder="xkeysib-…"
                    onChange={(e) => setForm({ ...form, brevoApiKey: e.target.value })}
                  />
                  <p className="text-xs text-muted-foreground mt-1">{t('brevo.apiKeyNote')}</p>
                </div>

                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    type="button"
                    onClick={handleLoadLists}
                    disabled={audienceLoading}
                  >
                    {t('brevo.loadLists')}
                  </Button>
                  <Button
                    variant="outline"
                    type="button"
                    onClick={handleTestAudience}
                    disabled={audienceLoading}
                  >
                    {t('brevo.testConnection')}
                  </Button>
                </div>

                <div>
                  <Label>{t('brevo.membersList')}</Label>
                  <Select
                    value={form.brevoMembersListId}
                    onValueChange={(v) => setForm({ ...form, brevoMembersListId: v })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={t('brevo.pickList')} />
                    </SelectTrigger>
                    <SelectContent>
                      {audienceLists.map((l) => (
                        <SelectItem key={l.id} value={l.id}>
                          {l.name} (#{l.id})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <Label>{t('brevo.resignedList')}</Label>
                  <Input
                    value={form.brevoResignedListId}
                    placeholder={t('brevo.optional')}
                    onChange={(e) => setForm({ ...form, brevoResignedListId: e.target.value })}
                  />
                </div>

                <div>
                  <Label>{t('brevo.prospectsList')}</Label>
                  <Input
                    value={form.brevoProspectsListId}
                    placeholder={t('brevo.optional')}
                    onChange={(e) => setForm({ ...form, brevoProspectsListId: e.target.value })}
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    {t('brevo.prospectsListHint')}
                  </p>
                </div>

                <div className="flex gap-2 pt-2">
                  <Button type="button" onClick={handleSyncNow} disabled={audienceLoading}>
                    {t('brevo.syncNow')}
                  </Button>
                </div>

                <p className="text-xs text-muted-foreground">
                  {t('admin.settings.lastSync')}:{' '}
                  {brevoLastSync.at
                    ? `${formatRelativeTime(brevoLastSync.at, intlLocale)}${
                        brevoLastSync.status ? ` (${brevoLastSync.status})` : ''
                      }`
                    : t('admin.settings.never')}
                </p>

                {audienceMsg && (
                  <Alert variant={audienceMsg.error ? 'destructive' : undefined}>
                    <AlertDescription>{audienceMsg.text}</AlertDescription>
                  </Alert>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Email Settings */}
        <Card>
          <CardHeader>
            <CardTitle>{t('admin.settings.email')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {isSystemAdmin && (
              <div className="flex items-center gap-2">
                <Checkbox
                  checked={form.emailEnabled}
                  onCheckedChange={(c) => setForm({ ...form, emailEnabled: !!c })}
                />
                <Label>{t('admin.settings.emailEnabled')}</Label>
              </div>
            )}

            {emailDisabled && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription>{t('admin.settings.emailDisabledWarning')}</AlertDescription>
              </Alert>
            )}

            <div className={emailDisabled ? 'opacity-50 pointer-events-none' : ''}>
              <div className="space-y-4">
                <div>
                  <Label>{t('admin.settings.emailProvider')}</Label>
                  <Select
                    value={form.emailProvider}
                    onValueChange={(v) => setForm({ ...form, emailProvider: v as EmailProvider })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="platform">
                        {t('admin.settings.emailProviderPlatform')}
                      </SelectItem>
                      <SelectItem value="smtp">{t('admin.settings.emailProviderSmtp')}</SelectItem>
                      <SelectItem value="graph">
                        {t('admin.settings.emailProviderGraph')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {form.emailProvider === 'platform' && (
                  <Alert>
                    <Info className="h-4 w-4" />
                    <AlertDescription>{t('admin.settings.platformDescription')}</AlertDescription>
                  </Alert>
                )}

                {form.emailProvider === 'smtp' && (
                  <div className="space-y-4">
                    <Alert>
                      <Info className="h-4 w-4" />
                      <AlertDescription>{t('admin.settings.smtpDescription')}</AlertDescription>
                    </Alert>
                    <div>
                      <Label>{t('admin.settings.smtpHost')}</Label>
                      <Input
                        value={form.smtpHost}
                        onChange={(e) => setForm({ ...form, smtpHost: e.target.value })}
                        placeholder="smtp.example.com"
                      />
                    </div>
                    <div>
                      <Label>{t('admin.settings.smtpPort')}</Label>
                      <Input
                        type="number"
                        value={form.smtpPort}
                        onChange={(e) => setForm({ ...form, smtpPort: e.target.value })}
                        placeholder="587"
                      />
                    </div>
                    <div>
                      <Label>{t('admin.settings.smtpUser')}</Label>
                      <Input
                        value={form.smtpUser}
                        onChange={(e) => setForm({ ...form, smtpUser: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label>{t('admin.settings.smtpPass')}</Label>
                      <Input
                        type="password"
                        value={form.smtpPass}
                        onChange={(e) => setForm({ ...form, smtpPass: e.target.value })}
                        placeholder={t('admin.settings.smtpPassPlaceholder')}
                      />
                    </div>
                    <div>
                      <Label>{t('admin.settings.smtpFrom')}</Label>
                      <Input
                        value={form.smtpFrom}
                        onChange={(e) => setForm({ ...form, smtpFrom: e.target.value })}
                        placeholder="noreply@example.com"
                      />
                    </div>
                  </div>
                )}

                {form.emailProvider === 'graph' && (
                  <div className="space-y-4">
                    <Alert>
                      <Info className="h-4 w-4" />
                      <AlertDescription>
                        <p>{t('admin.settings.graphDescription')}</p>
                        <p className="mt-2 text-xs">{t('admin.settings.graphSetupInstructions')}</p>
                      </AlertDescription>
                    </Alert>
                    <div>
                      <Label>{t('admin.settings.graphClientId')}</Label>
                      <Input
                        value={form.graphClientId}
                        onChange={(e) => setForm({ ...form, graphClientId: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label>{t('admin.settings.graphClientSecret')}</Label>
                      <Input
                        type="password"
                        value={form.graphClientSecret}
                        onChange={(e) => setForm({ ...form, graphClientSecret: e.target.value })}
                        placeholder={t('admin.settings.graphClientSecretPlaceholder')}
                      />
                    </div>
                    <div>
                      <Label>{t('admin.settings.graphTenantId')}</Label>
                      <Input
                        value={form.graphTenantId}
                        onChange={(e) => setForm({ ...form, graphTenantId: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label>{t('admin.settings.graphFromEmail')}</Label>
                      <Input
                        type="email"
                        value={form.graphFromEmail}
                        onChange={(e) => setForm({ ...form, graphFromEmail: e.target.value })}
                        placeholder="noreply@yourdomain.com"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {senderDomain && (
              <SenderDomainCard
                key={selectedCoop.id}
                coopId={selectedCoop.id}
                coopEmail={form.coopEmail}
                initial={senderDomain}
              />
            )}
          </CardContent>
        </Card>

        {/* AI API Keys */}
        <Card>
          <CardHeader className="flex flex-row items-center space-y-0">
            <Key className="h-5 w-5 text-muted-foreground mr-2" />
            <div className="flex-1">
              <CardTitle>{t('admin.settings.apiKeys.title')}</CardTitle>
              <p className="text-sm text-muted-foreground mt-1">
                {t('admin.settings.apiKeys.description')}
              </p>
            </div>
            <Button size="sm" onClick={() => setShowCreateMcpKeyDialog(true)}>
              {t('admin.settings.apiKeys.create')}
            </Button>
          </CardHeader>
          <CardContent>
            {mcpApiKeys.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('admin.settings.apiKeys.noKeys')}</p>
            ) : (
              <div className="space-y-3">
                {mcpApiKeys.map((key) => (
                  <div
                    key={key.id}
                    className="flex items-center justify-between p-3 bg-muted rounded-md"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm">{key.name}</span>
                        <Badge variant={key.scope === 'READ_WRITE' ? 'destructive' : 'secondary'}>
                          {t(
                            `admin.settings.apiKeys.${key.scope === 'READ_WRITE' ? 'readWrite' : 'readOnly'}`,
                          )}
                        </Badge>
                        <code className="text-xs text-muted-foreground">
                          {key.prefix}
                          {'••••••••'}
                        </code>
                      </div>
                      <div className="flex gap-3 text-xs text-muted-foreground">
                        <span>
                          {t('admin.settings.apiKeys.createdAt')}:{' '}
                          {new Date(key.createdAt).toLocaleDateString(formatLocale)}
                        </span>
                        <span>
                          {t('admin.settings.apiKeys.lastUsed')}:{' '}
                          {key.lastUsedAt
                            ? new Date(key.lastUsedAt).toLocaleDateString(formatLocale)
                            : t('admin.settings.apiKeys.never')}
                        </span>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setMcpKeyToRevoke(key.id)}
                    >
                      {t('admin.settings.apiKeys.revoke')}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Button onClick={handleSave}>{t('common.save')}</Button>
      </div>

      {/* API Key Regenerate Confirmation */}
      <Dialog open={showRegenerateConfirm} onOpenChange={setShowRegenerateConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('ecopower.regenerateApiKey')}</DialogTitle>
            <DialogDescription>{t('ecopower.regenerateConfirm')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowRegenerateConfirm(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="destructive" onClick={handleRegenerateApiKey}>
              {t('ecopower.regenerateApiKey')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* New API Key Display */}
      <Dialog
        open={showApiKeyDialog}
        onOpenChange={(open) => {
          if (!open) {
            setShowApiKeyDialog(false);
            setNewApiKey('');
            setApiKeyCopied(false);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('ecopower.apiKey')}</DialogTitle>
            <DialogDescription>{t('ecopower.apiKeyCopied')}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2 p-3 bg-muted rounded-md">
            <code className="text-sm flex-1 break-all">{newApiKey}</code>
            <button
              onClick={async () => {
                await navigator.clipboard.writeText(newApiKey);
                setApiKeyCopied(true);
              }}
              className="shrink-0 rounded-md p-1.5 hover:bg-background transition-colors"
            >
              {apiKeyCopied ? (
                <Check className="h-4 w-4 text-green-600" />
              ) : (
                <Copy className="h-4 w-4 text-muted-foreground" />
              )}
            </button>
          </div>
          <DialogFooter>
            <Button
              onClick={() => {
                setShowApiKeyDialog(false);
                setNewApiKey('');
                setApiKeyCopied(false);
              }}
            >
              OK
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Disconnect confirmation dialog */}
      <Dialog open={showDisconnectDialog} onOpenChange={setShowDisconnectDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('admin.settings.disconnectBankAccount')}</DialogTitle>
            <DialogDescription>{t('admin.settings.confirmDisconnect')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDisconnectDialog(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="destructive" onClick={handlePontoDisconnect}>
              {t('admin.settings.disconnectBankAccount')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create MCP API Key dialog */}
      <Dialog
        open={showCreateMcpKeyDialog}
        onOpenChange={(open) => {
          setShowCreateMcpKeyDialog(open);
          if (!open) {
            setMcpKeyName('');
            setMcpKeyScope('READ_ONLY');
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('admin.settings.apiKeys.create')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>{t('admin.settings.apiKeys.name')}</Label>
              <Input
                placeholder={t('admin.settings.apiKeys.namePlaceholder')}
                value={mcpKeyName}
                onChange={(e) => setMcpKeyName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleCreateMcpKey()}
              />
            </div>
            <div>
              <Label>{t('admin.settings.apiKeys.scope')}</Label>
              <Select
                value={mcpKeyScope}
                onValueChange={(value: 'READ_ONLY' | 'READ_WRITE') => setMcpKeyScope(value)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="READ_ONLY">{t('admin.settings.apiKeys.readOnly')}</SelectItem>
                  <SelectItem value="READ_WRITE">
                    {t('admin.settings.apiKeys.readWrite')}
                  </SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground mt-1">
                {t('admin.settings.apiKeys.scopeHint')}
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreateMcpKeyDialog(false)}>
              {t('common.cancel')}
            </Button>
            <Button onClick={handleCreateMcpKey} disabled={!mcpKeyName.trim()}>
              {t('admin.settings.apiKeys.create')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Show new MCP key dialog */}
      <Dialog
        open={!!newMcpKey}
        onOpenChange={() => {
          setNewMcpKey('');
          setMcpKeyCopied(false);
          setMcpConfigCopied(false);
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t('admin.settings.apiKeys.created')}</DialogTitle>
            <DialogDescription>
              <span className="flex items-center gap-1.5 text-amber-600">
                <AlertTriangle className="h-4 w-4" />
                {t('admin.settings.apiKeys.createdWarning')}
              </span>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex items-center gap-2 p-3 bg-muted rounded-md">
              <code className="text-sm flex-1 break-all">{newMcpKey}</code>
              <button
                onClick={async () => {
                  await navigator.clipboard.writeText(newMcpKey);
                  setMcpKeyCopied(true);
                }}
                className="shrink-0 rounded-md p-1.5 hover:bg-background transition-colors"
              >
                {mcpKeyCopied ? (
                  <Check className="h-4 w-4 text-green-600" />
                ) : (
                  <Copy className="h-4 w-4 text-muted-foreground" />
                )}
              </button>
            </div>
            <div>
              <Label className="text-sm font-medium">
                {t('admin.settings.apiKeys.claudeConfig')}
              </Label>
              <div className="relative mt-1">
                {/* Block-level pre with overflow-x-auto means the muted bg always
                    spans the full dialog width even when content is short, and
                    a scrollbar appears within the box if a line is too long
                    (e.g. a really long bearer token). The previous
                    `inline-block min-w-full` trick let the bg extend past the
                    dialog when scrolling, which looked broken. */}
                <pre className="text-xs p-3 pr-12 bg-muted rounded-md overflow-x-auto whitespace-pre">
                  {getMcpConfigSnippet(newMcpKey)}
                </pre>
                <button
                  onClick={async () => {
                    await navigator.clipboard.writeText(getMcpConfigSnippet(newMcpKey));
                    setMcpConfigCopied(true);
                  }}
                  className="absolute top-2 right-2 rounded-md p-1.5 bg-muted/80 backdrop-blur hover:bg-background transition-colors"
                >
                  {mcpConfigCopied ? (
                    <Check className="h-4 w-4 text-green-600" />
                  ) : (
                    <Copy className="h-4 w-4 text-muted-foreground" />
                  )}
                </button>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button
              onClick={() => {
                setNewMcpKey('');
                setMcpKeyCopied(false);
                setMcpConfigCopied(false);
              }}
            >
              OK
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke MCP key confirmation */}
      <Dialog open={!!mcpKeyToRevoke} onOpenChange={() => setMcpKeyToRevoke(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('admin.settings.apiKeys.revoke')}</DialogTitle>
            <DialogDescription>{t('admin.settings.apiKeys.revokeConfirm')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMcpKeyToRevoke(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={() => mcpKeyToRevoke && handleRevokeMcpKey(mcpKeyToRevoke)}
            >
              {t('admin.settings.apiKeys.revoke')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
