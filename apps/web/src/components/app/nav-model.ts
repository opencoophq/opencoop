/**
 * The logged-in app's navigation (TE-34 Slice B, DESIGN.md 4.1 and 4.2). The rail shows one
 * icon per section; the contextual sidebar lists that section's pages. The same model feeds
 * the mobile tab bar, the Cmd+K "Ga naar" group and the breadcrumb, so a page the user may
 * not see never shows up anywhere. Pure data: no React, unit tested in nav-model.spec.ts.
 */

export type IconName =
  | 'overview'
  | 'members'
  | 'equity'
  | 'dividends'
  | 'bank'
  | 'meetings'
  | 'messages'
  | 'reports'
  | 'settings'
  | 'system'
  | 'shares'
  | 'transactions'
  | 'documents'
  | 'chargeCards'
  | 'personal';

export interface NavItem {
  href: string;
  /** Translation key (next-intl, root namespace). */
  labelKey: string;
  badge?: number;
  /** Matches only the exact path, not the pages below it (overview pages). */
  exact?: boolean;
}

export interface NavSection {
  id: string;
  labelKey: string;
  /** Short label for the mobile tab bar. */
  shortKey?: string;
  icon: IconName;
  items: NavItem[];
  /** Rail foot (Instellingen) instead of the main list. */
  foot?: boolean;
  /** Keyboard jump: G then this key. */
  jump?: string;
}

export interface NavInput {
  role: string | null | undefined;
  /** True when the user is a coop admin with a selected coop. */
  hasCoop: boolean;
  can: (permission: string) => boolean;
  coop?: {
    chargeCardsEnabled?: boolean;
    hasChargeCards?: boolean;
    volunteersEnabled?: boolean;
    formalRegisterEnabled?: boolean;
  } | null;
  shareholderCoop?: { chargeCardsEnabled?: boolean; hasChargeCards?: boolean } | null;
  badges?: {
    pendingShareholders?: number;
    pendingRegistrations?: number;
    unmatchedBankTransactions?: number;
    unreadMessages?: number;
  };
}

const A = '/dashboard/admin';

function section(s: NavSection, items: Array<NavItem | false | null | undefined>): NavSection[] {
  const kept = items.filter(Boolean) as NavItem[];
  return kept.length ? [{ ...s, items: kept }] : [];
}

export function isAdminRole(role: string | null | undefined) {
  return role === 'COOP_ADMIN' || role === 'SYSTEM_ADMIN';
}

export function buildNav(input: NavInput): NavSection[] {
  const { can, coop, badges = {} } = input;
  const out: NavSection[] = [];

  if (!isAdminRole(input.role)) {
    const sc = input.shareholderCoop;
    const one = (id: string, icon: IconName, href: string, labelKey: string, extra = {}) =>
      out.push({ id, icon, labelKey, items: [{ href, labelKey, ...extra }] });
    one('overview', 'overview', '/dashboard', 'common.overview', { exact: true });
    one('shares', 'shares', '/dashboard/shares', 'shares.title');
    one('transactions', 'transactions', '/dashboard/transactions', 'transactions.title');
    one('dividends', 'dividends', '/dashboard/dividends', 'dividends.title');
    one('meetings', 'meetings', '/dashboard/meetings', 'meetings.title');
    if (sc?.chargeCardsEnabled || sc?.hasChargeCards)
      one('chargeCards', 'chargeCards', '/dashboard/charge-cards', 'chargeCards.nav');
    one('documents', 'documents', '/dashboard/documents', 'common.documents');
    one('messages', 'messages', '/dashboard/inbox', 'messages.title', {
      badge: badges.unreadMessages,
    });
    one('personal', 'personal', '/dashboard/personal-data', 'personalData.title');
    out.push({
      id: 'settings',
      icon: 'settings',
      labelKey: 'common.settings',
      foot: true,
      items: [{ href: '/dashboard/settings', labelKey: 'common.settings' }],
    });
    return out;
  }

  if (input.hasCoop) {
    out.push(
      ...section({ id: 'overview', icon: 'overview', labelKey: 'common.overview', items: [] }, [
        { href: A, labelKey: 'common.overview', exact: true },
      ]),
      ...section(
        {
          id: 'members',
          icon: 'members',
          labelKey: 'admin.shareholders.title',
          shortKey: 'appShell.tabs.members',
          jump: 'a',
          items: [],
        },
        [
          can('canManageShareholders') && {
            href: `${A}/shareholders`,
            labelKey: 'admin.shareholders.title',
            badge: badges.pendingShareholders,
          },
          (can('canManageShareholders') ||
            can('canViewChargeCards') ||
            can('canManageChargeCards')) &&
            !!(coop?.chargeCardsEnabled || coop?.hasChargeCards) && {
              href: `${A}/charge-cards`,
              labelKey: 'chargeCards.admin.title',
            },
          can('canViewVolunteers') &&
            !!coop?.volunteersEnabled && { href: `${A}/volunteers`, labelKey: 'volunteers.nav' },
          can('canViewShareholderRegister') &&
            !!coop?.formalRegisterEnabled && { href: `${A}/register`, labelKey: 'register.nav' },
        ],
      ),
      ...section(
        {
          id: 'equity',
          icon: 'equity',
          labelKey: 'appShell.sections.equity',
          jump: 't',
          items: [],
        },
        [
          can('canManageTransactions') && {
            href: `${A}/transactions`,
            labelKey: 'transactions.title',
            badge: badges.pendingRegistrations,
          },
          can('canManageShareClasses') && {
            href: `${A}/share-classes`,
            labelKey: 'admin.shareClasses.title',
          },
          can('canManageProjects') && { href: `${A}/projects`, labelKey: 'admin.projects.title' },
        ],
      ),
      ...section(
        {
          id: 'dividends',
          icon: 'dividends',
          labelKey: 'dividends.title',
          shortKey: 'appShell.tabs.dividends',
          jump: 'd',
          items: [],
        },
        [can('canManageDividends') && { href: `${A}/dividends`, labelKey: 'dividends.title' }],
      ),
      ...section(
        {
          id: 'bank',
          icon: 'bank',
          labelKey: 'admin.bankImport.title',
          shortKey: 'appShell.tabs.bank',
          jump: 'i',
          items: [],
        },
        [
          can('canManageTransactions') && {
            href: `${A}/bank-import`,
            labelKey: 'admin.bankImport.title',
            badge: badges.unmatchedBankTransactions,
          },
        ],
      ),
      ...section(
        { id: 'meetings', icon: 'meetings', labelKey: 'meetings.title', jump: 'v', items: [] },
        [can('canManageMeetings') && { href: `${A}/meetings`, labelKey: 'meetings.title' }],
      ),
      ...section({ id: 'messages', icon: 'messages', labelKey: 'messages.title', items: [] }, [
        can('canManageMessages') && { href: `${A}/messages`, labelKey: 'messages.title' },
      ]),
      ...section({ id: 'reports', icon: 'reports', labelKey: 'reports.title', items: [] }, [
        can('canViewReports') && { href: `${A}/reports`, labelKey: 'reports.title' },
      ]),
    );
  }

  if (input.role === 'SYSTEM_ADMIN') {
    out.push({
      id: 'system',
      icon: 'system',
      labelKey: 'system.title',
      items: [
        { href: '/dashboard/system', labelKey: 'common.overview', exact: true },
        { href: '/dashboard/system/coops', labelKey: 'system.coops.title' },
        { href: '/dashboard/system/users', labelKey: 'system.users.title' },
        { href: '/dashboard/system/audit', labelKey: 'system.nav.audit' },
      ],
    });
  }

  // Instellingen holds Kanalen, Facturatie, Team and the changelog (DESIGN.md 1). The admin's own
  // profile and settings live in the account menu ("Profiel en instellingen").
  out.push(
    ...section(
      { id: 'settings', icon: 'settings', labelKey: 'common.settings', foot: true, items: [] },
      [
        input.hasCoop &&
          can('canManageSettings') && {
            href: `${A}/settings`,
            labelKey: 'appShell.coopSettings',
            exact: true,
          },
        input.hasCoop &&
          can('canManageSettings') && {
            href: `${A}/settings/channels`,
            labelKey: 'admin.channels.title',
          },
        input.hasCoop &&
          can('canManageSettings') && {
            href: `${A}/settings/charge-card-notifications`,
            labelKey: 'chargeCards.notifications.title',
          },
        input.hasCoop &&
          can('canManageSettings') && { href: `${A}/billing`, labelKey: 'admin.billing.title' },
        input.hasCoop &&
          can('canManageAdmins') && { href: `${A}/team`, labelKey: 'admin.team.title' },
        input.hasCoop && { href: `${A}/changelog`, labelKey: 'changelog.title' },
      ],
    ),
  );
  return out;
}

export function itemMatches(item: NavItem, pathname: string) {
  return item.exact
    ? pathname === item.href
    : pathname === item.href || pathname.startsWith(item.href + '/');
}

/** The section and item for a path; the longest matching href wins (settings vs channels). */
export function findActive(sections: NavSection[], pathname: string) {
  let best: { section: NavSection; item: NavItem } | null = null;
  for (const s of sections) {
    for (const item of s.items) {
      if (itemMatches(item, pathname) && (!best || item.href.length > best.item.href.length)) {
        best = { section: s, item };
      }
    }
  }
  return best;
}

/** Up to four sections for the phone tab bar; the fifth slot is always "Meer". */
export function mobileTabs(sections: NavSection[], role: string | null | undefined) {
  const preferred = isAdminRole(role)
    ? ['overview', 'members', 'dividends', 'bank', 'equity', 'meetings', 'system']
    : ['overview', 'shares', 'dividends', 'messages', 'transactions'];
  const byId = new Map(sections.map((s) => [s.id, s]));
  return preferred
    .map((id) => byId.get(id))
    .filter((s): s is NavSection => !!s)
    .slice(0, 4);
}

/** Strips the locale prefix that next/navigation's usePathname keeps (/nl/dashboard -> /dashboard). */
export function stripLocale(pathname: string) {
  return pathname.replace(/^\/(nl|en|fr|de)(?=\/|$)/, '') || '/';
}
