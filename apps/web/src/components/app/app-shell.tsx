'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useTheme } from 'next-themes';
import {
  LayoutDashboard,
  Users,
  ArrowLeftRight,
  Coins,
  Landmark,
  CalendarCheck,
  Mail,
  BarChart3,
  Settings,
  Shield,
  FileText,
  FileDown,
  Zap,
  UserCog,
  Search,
  Sun,
  Moon,
  ChevronRight,
  PanelLeft,
  MoreHorizontal,
  LogOut,
  MessageSquarePlus,
  UserPlus,
  Check,
  BookOpen,
  Keyboard,
  type LucideIcon,
} from 'lucide-react';
import { Link, usePathname, useRouter } from '@/i18n/routing';
import { OpenCoopMark } from '@/components/site/brand';
import { FeedbackButton } from '@/components/feedback-button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SITE_CANVAS } from '@/lib/theme';
import { findActive, mobileTabs, type IconName, type NavSection } from './nav-model';
import { CommandPalette, type PaletteCommand } from './command-palette';
import { modalPanelOpen, useFocusTrap, useMediaQuery } from './use-focus-trap';
import { ShellProvider } from './shell-context';
import { initials } from './primitives';

const ICONS: Record<IconName, LucideIcon> = {
  overview: LayoutDashboard,
  members: Users,
  equity: ArrowLeftRight,
  dividends: Coins,
  bank: Landmark,
  meetings: CalendarCheck,
  messages: Mail,
  reports: BarChart3,
  settings: Settings,
  system: Shield,
  shares: FileText,
  transactions: ArrowLeftRight,
  documents: FileDown,
  chargeCards: Zap,
  personal: UserCog,
};

const LOCALES = [
  { code: 'nl', label: 'Nederlands' },
  { code: 'en', label: 'English' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
] as const;

export interface ShellCoop {
  id: string;
  name: string;
  logoUrl?: string;
}

export interface ShellSession {
  id: string;
  name?: string;
  email: string;
}

export interface PontoState {
  status: string;
  lastSyncAt: string | null;
  authExpiresAt: string | null;
}

interface AppShellProps {
  user: { email: string; name?: string; role: string };
  sections: NavSection[];
  /** The coop in context (admin's selected coop, or the shareholder's coop). */
  coop: ShellCoop | null;
  adminCoops: ShellCoop[];
  onSelectCoop: (id: string) => void;
  sessions: ShellSession[];
  activeSessionId: string | null;
  onSwitchSession: (id: string) => void;
  onLogout: () => void;
  ponto: PontoState | null;
  /** Coop id for the Cmd+K shareholder search, only with canManageShareholders. */
  shareholderSearchCoopId: string | null;
  banners?: ReactNode;
  children: ReactNode;
}

const isMac = () =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');

function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return (
    el.isContentEditable ||
    /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) ||
    !!el.closest('[role="dialog"],[role="menu"],[role="listbox"]')
  );
}

export function AppShell(props: AppShellProps) {
  const { user, sections, coop } = props;
  const t = useTranslations();
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();

  const [mounted, setMounted] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [inspector, setInspectorState] = useState({ mounted: false, open: false });
  const [actionsEl, setActionsEl] = useState<HTMLElement | null>(null);
  const [sidebarEl, setSidebarEl] = useState<HTMLElement | null>(null);
  const [inspectorEl, setInspectorEl] = useState<HTMLElement | null>(null);
  const [sideEl, setSideEl] = useState<HTMLElement | null>(null);
  // Below these widths the sidebar is a drawer and the inspector a slide-over or sheet, both
  // over a scrim: modal, so focus moves in, Tab stays inside and returns on close.
  const drawerIsModal = useMediaQuery('(max-width: 1023px)');
  const inspectorIsModal = useMediaQuery('(max-width: 1279px)');
  const [mac, setMac] = useState(true);
  const pendingG = useRef<number | undefined>(undefined);
  const gArmed = useRef(false);

  useEffect(() => {
    setMounted(true);
    setMac(isMac());
  }, []);

  const active = findActive(sections, pathname);
  const activeSection = active?.section ?? null;
  const mainSections = sections.filter((s) => !s.foot);
  const footSections = sections.filter((s) => s.foot);
  const tabs = mobileTabs(sections, user.role);
  const dark = mounted ? resolvedTheme !== 'light' : true;
  // A sidebar for a one-page section would repeat the rail; the page gets the room instead.
  const sidebarHasPages = (activeSection?.items.length ?? 0) > 1;
  const [sidebarHasSlot, setSidebarHasSlot] = useState(false);
  const showSidebar = (sidebarHasPages || sidebarHasSlot) && !sidebarCollapsed;

  // Page-provided sidebar content (SidebarSlot) also opens the column.
  useEffect(() => {
    if (!sidebarEl) return;
    const update = () => setSidebarHasSlot(sidebarEl.childElementCount > 0);
    update();
    const mo = new MutationObserver(update);
    mo.observe(sidebarEl, { childList: true });
    return () => mo.disconnect();
  }, [sidebarEl]);

  useFocusTrap(sideEl, drawerOpen && drawerIsModal);
  useFocusTrap(inspectorEl, inspector.mounted && inspector.open && inspectorIsModal);

  const onInspectorChange = useCallback((m: boolean, open: boolean) => {
    setInspectorState((prev) =>
      prev.mounted === m && prev.open === open ? prev : { mounted: m, open },
    );
  }, []);

  // Close drawer, sheet and palette on navigation.
  useEffect(() => {
    setDrawerOpen(false);
    setMoreOpen(false);
  }, [pathname]);

  const toggleTheme = useCallback(() => {
    const root = document.documentElement;
    root.classList.add('theme-switching');
    setTheme(dark ? 'light' : 'dark');
    requestAnimationFrame(() =>
      requestAnimationFrame(() => root.classList.remove('theme-switching')),
    );
  }, [dark, setTheme]);

  // Browser chrome follows the choice, like the public site's switch.
  useEffect(() => {
    if (resolvedTheme !== 'light' && resolvedTheme !== 'dark') return;
    document
      .querySelectorAll('meta[name="theme-color"]')
      .forEach((meta) => meta.setAttribute('content', SITE_CANVAS[resolvedTheme]));
  }, [resolvedTheme]);

  const navigate = useCallback((href: string) => router.push(href), [router]);

  // Keyboard (DESIGN.md 8). J/K and Enter live with the tables (useRowKeys).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawerOpen(false);
        setMoreOpen(false);
        return;
      }
      // The drawer or inspector is modal over a scrim: nothing may act behind it.
      if (modalPanelOpen()) {
        gArmed.current = false;
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      if (gArmed.current) {
        gArmed.current = false;
        clearTimeout(pendingG.current);
        const target = sections.find((s) => s.jump === e.key.toLowerCase());
        if (target) {
          e.preventDefault();
          navigate(target.items[0].href);
        }
        return;
      }
      if (e.key === 'g') {
        gArmed.current = true;
        pendingG.current = window.setTimeout(() => (gArmed.current = false), 1200);
      } else if (e.key === '[') {
        e.preventDefault();
        setSidebarCollapsed((c) => !c);
      } else if (e.key === 'T' && e.shiftKey) {
        e.preventDefault();
        toggleTheme();
      } else if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sections, navigate, toggleTheme]);

  const commands: PaletteCommand[] = useMemo(
    () => [
      {
        id: 'theme',
        label: t(dark ? 'homepage.switchLight' : 'homepage.switchDark'),
        hint: '⇧T',
        run: toggleTheme,
      },
      {
        id: 'shortcuts',
        label: t('appShell.shortcuts.title'),
        hint: '?',
        run: () => setShortcutsOpen(true),
      },
      { id: 'logout', label: t('auth.logout'), run: props.onLogout },
    ],
    [t, dark, toggleTheme, props.onLogout],
  );

  const coopMark = (c: ShellCoop | null, size = '') => (
    <span className={'oc-coop-mark' + size} aria-hidden>
      {c?.logoUrl && !size ? <img src={c.logoUrl} alt="" /> : initials(c?.name ?? 'OpenCoop')}
    </span>
  );
  const sectionLabel = (s: NavSection) => t(s.labelKey);
  const userName = user.name || user.email;

  const railLink = (s: NavSection) => {
    const Icon = ICONS[s.icon];
    const on = activeSection?.id === s.id;
    const badge = s.items.some((i) => !!i.badge);
    return (
      <Link
        key={s.id}
        href={s.items[0].href}
        className={'oc-rail-btn' + (on ? ' is-on' : '')}
        aria-label={sectionLabel(s)}
        aria-current={on ? 'page' : undefined}
        data-nav={s.id}
      >
        <Icon className="oc-icon" aria-hidden />
        {badge && <span className="oc-rail-badge" aria-hidden />}
        <span className="oc-tip" role="tooltip">
          {sectionLabel(s)}
        </span>
      </Link>
    );
  };

  const sidebarPages = (s: NavSection | null, inSheet = false) =>
    s && (s.items.length > 1 || inSheet) ? (
      <div className="oc-side-group">
        {inSheet && s.items.length > 1 && <div className="oc-side-label">{sectionLabel(s)}</div>}
        <nav aria-label={sectionLabel(s)}>
          {s.items.map((item) => {
            const on = active?.item.href === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={'oc-side-item' + (on ? ' is-on' : '')}
                aria-current={on ? 'page' : undefined}
              >
                <span>{t(item.labelKey)}</span>
                {!!item.badge && (
                  <span
                    className="oc-pill warn sm"
                    aria-label={t('appShell.attention', { count: item.badge })}
                  >
                    {item.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      </div>
    ) : null;

  const pontoItem = () => {
    const p = props.ponto;
    if (!p) return null;
    if (p.status === 'EXPIRED' || p.status === 'REVOKED') {
      return (
        <span className="sb-item sb-danger">
          <span className="oc-dot danger" aria-hidden />
          {t('appShell.status.pontoBroken')}
        </span>
      );
    }
    if (p.status !== 'ACTIVE') return null;
    const soon =
      p.authExpiresAt && new Date(p.authExpiresAt).getTime() - Date.now() < 14 * 86400_000;
    const time = p.lastSyncAt
      ? new Date(p.lastSyncAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
      : null;
    return (
      <span className="sb-item">
        <span className={'oc-dot ' + (soon ? 'warn' : 'ok')} aria-hidden />
        {soon
          ? t('appShell.status.pontoExpiring')
          : time
            ? t('appShell.status.pontoSynced', { time })
            : t('appShell.status.pontoConnected')}
      </span>
    );
  };

  const accountMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="oc-avatar"
          aria-label={t('appShell.account', { name: userName })}
          data-testid="account-menu"
        >
          {initials(user.name || user.email.split('@')[0].replace(/[._-]/g, ' '))}
          <span className="oc-tip" role="tooltip">
            {userName}
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="end" className="oc-menu w-64">
        <DropdownMenuLabel className="font-normal">
          <p className="truncate text-sm font-semibold">{user.name || user.email}</p>
          {user.name && <p className="truncate text-xs text-muted-foreground">{user.email}</p>}
        </DropdownMenuLabel>
        <DropdownMenuItem asChild>
          <Link href="/dashboard/settings" className="flex items-center gap-2">
            <UserCog className="h-4 w-4" aria-hidden />
            {t('appShell.profile')}
          </Link>
        </DropdownMenuItem>
        {props.sessions
          .filter((s) => s.id !== props.activeSessionId)
          .map((s) => (
            <DropdownMenuItem key={s.id} onClick={() => props.onSwitchSession(s.id)}>
              <div className="min-w-0">
                {s.name && <p className="truncate text-sm font-medium">{s.name}</p>}
                <p className="truncate text-xs text-muted-foreground">{s.email}</p>
              </div>
            </DropdownMenuItem>
          ))}
        <DropdownMenuItem asChild>
          <Link href="/login?addAccount=true" className="flex items-center gap-2">
            <UserPlus className="h-4 w-4" aria-hidden />
            {t('auth.addAccount')}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a
            href="https://docs.opencoop.be"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2"
          >
            <BookOpen className="h-4 w-4" aria-hidden />
            {t('common.docs')}
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => setShortcutsOpen(true)}
          className="flex items-center gap-2"
        >
          <Keyboard className="h-4 w-4" aria-hidden />
          {t('appShell.shortcuts.title')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={props.onLogout}
          className="flex items-center gap-2 text-destructive focus:text-destructive"
        >
          <LogOut className="h-4 w-4" aria-hidden />
          {t('auth.logout')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {/* Compact language row, as in Energy Fleet: NL EN FR DE, the active one underlined. */}
        <DropdownMenuGroup className="oc-menu-langs" aria-label={t('appShell.language')}>
          {LOCALES.map((l) => (
            <DropdownMenuItem
              key={l.code}
              role="menuitemradio"
              aria-checked={locale === l.code}
              aria-label={l.label}
              title={l.label}
              lang={l.code}
              onSelect={() => router.replace(pathname, { locale: l.code })}
              className="oc-menu-lang"
              data-testid={`menu-locale-${l.code}`}
            >
              {l.code.toUpperCase()}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const crumbs = active ? (
    <nav className="oc-crumbs" aria-label={t('appShell.breadcrumb')}>
      <ol>
        {sectionLabel(active.section) !== t(active.item.labelKey) && (
          <li>
            <Link href={active.section.items[0].href}>{sectionLabel(active.section)}</Link>
            <ChevronRight className="sep" aria-hidden />
          </li>
        )}
        <li>
          {pathname === active.item.href ? (
            <span aria-current="page">{t(active.item.labelKey)}</span>
          ) : (
            <>
              <Link href={active.item.href}>{t(active.item.labelKey)}</Link>
              <ChevronRight className="sep" aria-hidden />
              <span aria-current="page">{t('appShell.detail')}</span>
            </>
          )}
        </li>
      </ol>
    </nav>
  ) : (
    <span className="oc-crumbs" />
  );

  return (
    <ShellProvider
      actionsEl={actionsEl}
      sidebarEl={sidebarEl}
      inspectorEl={inspectorEl}
      onInspectorChange={onInspectorChange}
    >
      <div
        className="oc-app oc-shell"
        data-sidebar={showSidebar ? 'on' : 'off'}
        data-inspector={inspector.mounted ? 'on' : 'off'}
        data-insp-open={inspector.open ? 'true' : 'false'}
        data-drawer={drawerOpen ? 'open' : 'closed'}
        data-testid="app-shell"
      >
        <a className="oc-skip" href="#oc-main">
          {t('appShell.skip')}
        </a>

        <nav className="oc-rail" aria-label={t('appShell.mainNav')} data-testid="app-rail">
          <Link
            href={sections[0]?.items[0]?.href ?? '/dashboard'}
            className="oc-rail-logo"
            aria-label="OpenCoop"
          >
            <OpenCoopMark className="h-[28px] w-[28px]" />
          </Link>
          <div className="oc-rail-items">{mainSections.map(railLink)}</div>
          <div className="oc-rail-foot">
            <FeedbackButton user={user} placement="rail" />
            {footSections.map(railLink)}
            <button
              type="button"
              className="oc-rail-btn oc-theme-btn"
              data-theme-toggle=""
              onClick={toggleTheme}
              aria-label={t(dark ? 'homepage.switchLight' : 'homepage.switchDark')}
            >
              <Moon className="oc-icon oc-icon-moon" aria-hidden />
              <Sun className="oc-icon oc-icon-sun" aria-hidden />
              <span className="oc-tip" role="tooltip">
                {t(dark ? 'homepage.light' : 'homepage.dark')}
              </span>
            </button>
            {props.adminCoops.length > 0 && coop && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="oc-coop-btn"
                    aria-label={t('appShell.coopSwitch', { name: coop.name })}
                    data-testid="coop-switcher"
                  >
                    {coopMark(coop)}
                    <span className="oc-tip" role="tooltip">
                      {coop.name}
                    </span>
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="right" align="end" className="oc-menu w-64">
                  <div className="oc-menu-label">{t('appShell.coop')}</div>
                  {props.adminCoops.map((c) => (
                    <DropdownMenuItem
                      key={c.id}
                      role="menuitemradio"
                      aria-checked={c.id === coop.id}
                      onClick={() => props.onSelectCoop(c.id)}
                      className="oc-menu-coop flex items-center gap-2.5"
                    >
                      {coopMark(c, c.id === coop.id ? '' : ' alt')}
                      <b className="min-w-0 flex-1 truncate">{c.name}</b>
                      {c.id === coop.id && (
                        <Check className="h-4 w-4 text-[var(--oc-accent)]" aria-hidden />
                      )}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {accountMenu}
          </div>
        </nav>

        <aside
          ref={setSideEl}
          className="oc-side"
          id="oc-side"
          aria-label={activeSection ? sectionLabel(activeSection) : t('appShell.views')}
        >
          {activeSection && (
            <div className="oc-side-head">
              <div className="oc-side-title">{sectionLabel(activeSection)}</div>
            </div>
          )}
          {sidebarPages(activeSection)}
          <div ref={setSidebarEl} className="contents" />
        </aside>
        {drawerOpen && (
          <div className="oc-scrim lg:hidden" onClick={() => setDrawerOpen(false)} aria-hidden />
        )}

        <main className="oc-main" id="oc-main" tabIndex={-1}>
          <header className="oc-top">
            {(sidebarHasPages || sidebarHasSlot) && (
              <button
                type="button"
                className="oc-icon-btn oc-only-tablet"
                aria-label={t('appShell.openViews')}
                aria-controls="oc-side"
                aria-expanded={drawerOpen}
                onClick={() => setDrawerOpen((o) => !o)}
              >
                <PanelLeft className="h-[18px] w-[18px]" aria-hidden />
              </button>
            )}
            <span className="oc-only-mobile items-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="oc-m-logo oc-m-logo-light"
                src="/home/lockup-horizontal-light.svg"
                width={129}
                height={31}
                alt="OpenCoop"
              />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="oc-m-logo oc-m-logo-dark"
                src="/home/lockup-horizontal-dark.svg"
                width={129}
                height={31}
                alt="OpenCoop"
              />
            </span>
            {crumbs}
            <button
              type="button"
              className="oc-search-trigger"
              onClick={() => setPaletteOpen(true)}
              aria-label={t('appShell.searchLabel', { keys: mac ? '⌘K' : 'Ctrl K' })}
              aria-haspopup="dialog"
              data-testid="search-trigger"
            >
              <Search className="h-[18px] w-[18px]" aria-hidden />
              <span className="st-label">{t('appShell.search')}</span>
              <kbd className="oc-kbd">{mac ? '⌘K' : 'Ctrl K'}</kbd>
            </button>
            <div className="oc-top-actions" ref={setActionsEl} />
          </header>
          {props.banners && <div className="oc-banners">{props.banners}</div>}
          <div className="oc-view" data-testid="app-view">
            {props.children}
          </div>
        </main>

        <aside
          className="oc-insp"
          ref={setInspectorEl}
          aria-label={t('appShell.details')}
          data-testid="app-inspector"
        />
        {inspector.mounted && inspector.open && (
          <div
            className="oc-scrim xl:hidden"
            aria-hidden
            onClick={() => {
              const close = inspectorEl?.querySelector<HTMLButtonElement>('.oc-ins-close');
              close?.click();
            }}
          />
        )}

        <footer className="oc-status" data-testid="app-status">
          {coop && (
            <span className="sb-item">
              {coopMark(coop, ' xs')}
              {coop.name}
            </span>
          )}
          {pontoItem()}
          <span className="sb-spacer" />
          <span className="sb-item sb-hide-tablet">
            <kbd className="oc-kbd">{mac ? '⌘K' : 'Ctrl K'}</kbd> {t('appShell.status.search')}
          </span>
          <span className="sb-item sb-hide-tablet">
            <kbd className="oc-kbd">J</kbd>
            <kbd className="oc-kbd">K</kbd> {t('appShell.status.row')}
          </span>
          <span className="sb-item sb-hide-tablet">
            <kbd className="oc-kbd">?</kbd> {t('appShell.status.shortcuts')}
          </span>
        </footer>

        <nav className="oc-tabbar" aria-label={t('appShell.mobileNav')} data-testid="app-tabbar">
          {tabs.map((s) => {
            const Icon = ICONS[s.icon];
            const on = activeSection?.id === s.id;
            return (
              <Link
                key={s.id}
                href={s.items[0].href}
                className={on ? 'is-on' : undefined}
                aria-current={on ? 'page' : undefined}
              >
                <Icon className="oc-icon" aria-hidden />
                {s.items.some((i) => !!i.badge) && <span className="oc-rail-badge" aria-hidden />}
                <span>{t(s.shortKey ?? s.labelKey)}</span>
              </Link>
            );
          })}
          <button
            type="button"
            className={
              moreOpen || (activeSection && !tabs.includes(activeSection)) ? 'is-on' : undefined
            }
            onClick={() => setMoreOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
          >
            <MoreHorizontal className="oc-icon" aria-hidden />
            <span>{t('appShell.tabs.more')}</span>
          </button>
        </nav>
      </div>

      {moreOpen && (
        <MoreSheet onClose={() => setMoreOpen(false)} label={t('appShell.tabs.more')}>
          {sections.map((s) => (
            <div key={s.id}>{sidebarPages(s, true)}</div>
          ))}
          <div className="oc-side-group">
            <div className="oc-side-label">{t('appShell.preferences')}</div>
            <button type="button" className="oc-side-item" onClick={toggleTheme}>
              <span>{t(dark ? 'homepage.switchLight' : 'homepage.switchDark')}</span>
              {dark ? (
                <Sun className="h-4 w-4" aria-hidden />
              ) : (
                <Moon className="h-4 w-4" aria-hidden />
              )}
            </button>
            {props.adminCoops.length > 1 &&
              props.adminCoops.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={'oc-side-item' + (c.id === coop?.id ? ' is-on' : '')}
                  onClick={() => props.onSelectCoop(c.id)}
                  aria-pressed={c.id === coop?.id}
                >
                  <span>{c.name}</span>
                </button>
              ))}
          </div>
          <div className="oc-side-group">
            <div className="oc-side-label">{t('appShell.language')}</div>
            {LOCALES.map((l) => (
              <button
                key={l.code}
                type="button"
                className={'oc-side-item' + (locale === l.code ? ' is-on' : '')}
                onClick={() => router.replace(pathname, { locale: l.code })}
                aria-pressed={locale === l.code}
                lang={l.code}
              >
                <span>{l.label}</span>
              </button>
            ))}
          </div>
          <div className="oc-side-group">
            <div className="oc-side-label">{user.name || user.email}</div>
            <Link href="/dashboard/settings" className="oc-side-item">
              <span>{t('appShell.profile')}</span>
              <UserCog className="h-4 w-4" aria-hidden />
            </Link>
            {props.sessions
              .filter((s) => s.id !== props.activeSessionId)
              .map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="oc-side-item"
                  onClick={() => props.onSwitchSession(s.id)}
                >
                  <span className="min-w-0 truncate">{s.name || s.email}</span>
                </button>
              ))}
            <Link href="/login?addAccount=true" className="oc-side-item">
              <span>{t('auth.addAccount')}</span>
              <UserPlus className="h-4 w-4" aria-hidden />
            </Link>
            <button
              type="button"
              className="oc-side-item"
              data-testid="feedback-sheet-item"
              onClick={() => {
                setMoreOpen(false);
                setFeedbackOpen(true);
              }}
            >
              <span>{t('feedback.title')}</span>
              <MessageSquarePlus className="h-4 w-4" aria-hidden />
            </button>
            <button type="button" className="oc-side-item" onClick={props.onLogout}>
              <span>{t('auth.logout')}</span>
              <LogOut className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </MoreSheet>
      )}

      {/* The phone "More" sheet opens the feedback dialog; the rail has its own button. */}
      <FeedbackButton
        user={user}
        placement="none"
        open={feedbackOpen}
        onOpenChange={setFeedbackOpen}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        sections={sections}
        onNavigate={navigate}
        commands={commands}
        shareholderSearchCoopId={props.shareholderSearchCoopId}
      />

      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('appShell.shortcuts.title')}</DialogTitle>
          </DialogHeader>
          <dl className="oc-shortcuts">
            {(
              [
                [[mac ? '⌘' : 'Ctrl', 'K'], 'palette'],
                [['J', 'K'], 'rows'],
                [['↵'], 'open'],
                [['Esc'], 'close'],
                [['G', 'A'], 'goMembers'],
                [['G', 'D'], 'goDividends'],
                [['G', 'I'], 'goBank'],
                [['['], 'sidebar'],
                [['⇧', 'T'], 'theme'],
              ] as const
            ).map(([keys, key]) => (
              <div key={key} className="contents">
                <dt>
                  {keys.map((k) => (
                    <kbd key={k} className="oc-kbd">
                      {k}
                    </kbd>
                  ))}
                </dt>
                <dd>{t(`appShell.shortcuts.${key}`)}</dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>
    </ShellProvider>
  );
}

function MoreSheet({
  onClose,
  label,
  children,
}: {
  onClose: () => void;
  label: string;
  children: ReactNode;
}) {
  return (
    <DialogPrimitive.Root open onOpenChange={(o) => !o && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="oc-scrim" />
        <DialogPrimitive.Content
          className="oc-sheet oc-app"
          aria-describedby={undefined}
          data-testid="more-sheet"
        >
          <DialogPrimitive.Title className="sr-only">{label}</DialogPrimitive.Title>
          <div className="oc-grabber" aria-hidden />
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
