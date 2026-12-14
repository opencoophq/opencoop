import { buildNav, findActive, mobileTabs, stripLocale, type NavInput } from './nav-model';
import { statusTone, initials } from './primitives';
import nl from '../../../messages/nl.json';
import en from '../../../messages/en.json';
import fr from '../../../messages/fr.json';
import de from '../../../messages/de.json';

const all = () => true;
const none = () => false;
const admin = (over: Partial<NavInput> = {}): NavInput => ({
  role: 'COOP_ADMIN',
  hasCoop: true,
  can: all,
  coop: {},
  ...over,
});
const hrefs = (input: NavInput) => buildNav(input).flatMap((s) => s.items.map((i) => i.href));

describe('buildNav', () => {
  it('groups the admin pages into rail sections with Instellingen in the foot', () => {
    const sections = buildNav(admin());
    expect(sections.map((s) => s.id)).toEqual([
      'overview',
      'members',
      'equity',
      'dividends',
      'bank',
      'meetings',
      'messages',
      'reports',
      'settings',
    ]);
    expect(sections.find((s) => s.id === 'settings')?.foot).toBe(true);
    expect(sections.find((s) => s.id === 'equity')?.items.map((i) => i.href)).toEqual([
      '/dashboard/admin/transactions',
      '/dashboard/admin/share-classes',
      '/dashboard/admin/projects',
    ]);
  });

  it('keeps the permission rules of the old sidebar', () => {
    const can = (p: string) => p === 'canManageDividends';
    expect(hrefs(admin({ can }))).toEqual([
      '/dashboard/admin',
      '/dashboard/admin/dividends',
      '/dashboard/admin/changelog',
    ]);
    // No permissions: no empty sections on the rail.
    expect(buildNav(admin({ can: none })).every((s) => s.items.length > 0)).toBe(true);
  });

  it('shows per-coop modules only when enabled', () => {
    expect(hrefs(admin())).not.toContain('/dashboard/admin/charge-cards');
    const on = admin({
      coop: { chargeCardsEnabled: true, volunteersEnabled: true, formalRegisterEnabled: true },
    });
    expect(hrefs(on)).toEqual(
      expect.arrayContaining([
        '/dashboard/admin/charge-cards',
        '/dashboard/admin/volunteers',
        '/dashboard/admin/register',
      ]),
    );
  });

  it('adds the system section for system admins only', () => {
    expect(buildNav(admin()).some((s) => s.id === 'system')).toBe(false);
    expect(buildNav(admin({ role: 'SYSTEM_ADMIN' })).some((s) => s.id === 'system')).toBe(true);
  });

  it('gives shareholders their own pages, charge cards only when the coop has them', () => {
    const base = { role: 'SHAREHOLDER', hasCoop: false, can: none };
    expect(hrefs(base)).toEqual([
      '/dashboard',
      '/dashboard/shares',
      '/dashboard/transactions',
      '/dashboard/dividends',
      '/dashboard/meetings',
      '/dashboard/documents',
      '/dashboard/inbox',
      '/dashboard/personal-data',
      '/dashboard/settings',
    ]);
    expect(hrefs({ ...base, shareholderCoop: { hasChargeCards: true } })).toContain(
      '/dashboard/charge-cards',
    );
  });

  it('carries attention badges', () => {
    const s = buildNav(admin({ badges: { unmatchedBankTransactions: 3 } }));
    expect(s.find((x) => x.id === 'bank')?.items[0].badge).toBe(3);
  });
});

describe('charge card notification settings item', () => {
  const HREF = '/dashboard/admin/settings/charge-card-notifications';
  it('shows under Instellingen with canManageSettings only', () => {
    const settings = buildNav(admin()).find((s) => s.id === 'settings');
    expect(settings?.items.map((i) => i.href)).toContain(HREF);
    const can = (key: string) => key !== 'canManageSettings';
    expect(hrefs(admin({ can }))).not.toContain(HREF);
  });

  it('is the active item on its own page', () => {
    expect(findActive(buildNav(admin()), HREF)?.item.href).toBe(HREF);
  });
});

describe('findActive', () => {
  const sections = buildNav(admin());
  it('matches detail pages to their list and prefers the longest href', () => {
    expect(findActive(sections, '/dashboard/admin/shareholders/abc')?.item.href).toBe(
      '/dashboard/admin/shareholders',
    );
    expect(findActive(sections, '/dashboard/admin/settings/channels')?.item.href).toBe(
      '/dashboard/admin/settings/channels',
    );
    expect(findActive(sections, '/dashboard/admin')?.section.id).toBe('overview');
    expect(findActive(sections, '/dashboard/admin/unknown')).toBeNull();
  });
});

describe('mobileTabs', () => {
  it('uses Overzicht, Leden, Dividend, Bank for admins, four at most', () => {
    expect(mobileTabs(buildNav(admin()), 'COOP_ADMIN').map((s) => s.id)).toEqual([
      'overview',
      'members',
      'dividends',
      'bank',
    ]);
  });
  it('fills up with the next sections when one is not allowed', () => {
    const can = (p: string) => p !== 'canManageShareholders';
    expect(mobileTabs(buildNav(admin({ can })), 'COOP_ADMIN').map((s) => s.id)).toEqual([
      'overview',
      'dividends',
      'bank',
      'equity',
    ]);
  });
});

describe('helpers', () => {
  it('strips the locale prefix', () => {
    expect(stripLocale('/nl/dashboard/admin')).toBe('/dashboard/admin');
    expect(stripLocale('/de')).toBe('/');
    expect(stripLocale('/dashboard')).toBe('/dashboard');
  });
  it('maps status enums to pill tones, unknown to neutral', () => {
    expect(statusTone('ACTIVE')).toBe('ok');
    expect(statusTone('PENDING')).toBe('warn');
    expect(statusTone('UNMATCHED')).toBe('warn');
    expect(statusTone('IGNORED')).toBe('neutral');
    expect(statusTone(undefined)).toBe('neutral');
    expect(statusTone('SOMETHING_NEW')).toBe('neutral');
  });
  it('makes initials', () => {
    expect(initials('Jan De Smet')).toBe('JS');
    expect(initials('Bakkerij')).toBe('BA');
    expect(initials('')).toBe('?');
    expect(initials(null)).toBe('?');
  });
});

describe('app shell copy', () => {
  type Tree = { [k: string]: string | Tree };
  const keys = (o: Tree, p = ''): string[] =>
    Object.entries(o).flatMap(([k, v]) =>
      typeof v === 'string' ? [p + k] : keys(v as Tree, p + k + '.'),
    );
  const values = (o: Tree): string[] =>
    Object.values(o).flatMap((v) => (typeof v === 'string' ? [v] : values(v as Tree)));
  const locales = { nl, en, fr, de } as unknown as Record<string, { appShell: Tree }>;

  it('has the same appShell keys in every locale', () => {
    const ref = keys(locales.nl.appShell).sort();
    for (const [code, m] of Object.entries(locales)) {
      expect([code, keys(m.appShell).sort()]).toEqual([code, ref]);
    }
  });

  it('has no en or em dashes and uses the formal u-form in Dutch', () => {
    for (const m of Object.values(locales)) {
      for (const v of values(m.appShell)) expect(v).not.toMatch(/[–—]/);
    }
    for (const v of values(locales.nl.appShell)) expect(v).not.toMatch(/\b(je|jij|jouw)\b/i);
  });

  it('every nav label key exists in every locale', () => {
    const get = (o: unknown, path: string) =>
      path.split('.').reduce<unknown>((acc, k) => (acc as Record<string, unknown>)?.[k], o);
    const inputs: NavInput[] = [
      admin({
        role: 'SYSTEM_ADMIN',
        coop: { chargeCardsEnabled: true, volunteersEnabled: true, formalRegisterEnabled: true },
      }),
      { role: 'SHAREHOLDER', hasCoop: false, can: none, shareholderCoop: { hasChargeCards: true } },
    ];
    for (const input of inputs) {
      for (const s of buildNav(input)) {
        for (const key of [s.labelKey, s.shortKey, ...s.items.map((i) => i.labelKey)]) {
          if (!key) continue;
          for (const [code, m] of Object.entries(locales)) {
            expect([code, key, typeof get(m, key)]).toEqual([code, key, 'string']);
          }
        }
      }
    }
  });
});
