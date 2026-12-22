// Screenshots of the logged-in app shell (TE-34 Slice B) in Day and Night at desktop,
// iPad and phone widths, plus the Cmd+K palette, the iPad slide-over and the phone sheets.
// Usage: node scripts/app-screenshots.mjs <baseUrl> <apiBase> <outDir>
// Env: ADMIN_EMAIL / ADMIN_PASSWORD (default: demo seed admin), ONLY (substring filter on shot names).
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const [baseUrl = 'http://localhost:3002', apiBase = 'http://localhost:3001', outDir = 'app-shots'] =
  process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const only = process.env.ONLY || '';

const VIEWPORTS = {
  desktop: { viewport: { width: 1440, height: 900 } },
  ipad: { viewport: { width: 820, height: 1180 }, hasTouch: true },
  'ipad-landscape': { viewport: { width: 1180, height: 820 }, hasTouch: true },
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
};

const ROUTES = [
  ['overzicht', '/nl/dashboard/admin'],
  ['aandeelhouders', '/nl/dashboard/admin/shareholders'],
  ['transacties', '/nl/dashboard/admin/transactions'],
  ['dividenden', '/nl/dashboard/admin/dividends'],
  ['bank', '/nl/dashboard/admin/bank-import'],
  ['vergaderingen', '/nl/dashboard/admin/meetings'],
  ['instellingen', '/nl/dashboard/admin/settings'],
];

async function login(email, password) {
  const res = await fetch(`${apiBase}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`login failed: ${res.status}`);
  return res.json();
}

const auth = await login(
  process.env.ADMIN_EMAIL || 'admin@zonnecooperatie.be',
  process.env.ADMIN_PASSWORD || 'demo1234',
);
const browser = await chromium.launch();
const shots = [];

async function withPage(device, theme, fn) {
  const context = await browser.newContext({
    ...VIEWPORTS[device],
    deviceScaleFactor: 2,
    colorScheme: theme === 'night' ? 'dark' : 'light',
  });
  await context.addInitScript((a) => {
    localStorage.setItem('accessToken', a.accessToken);
    if (a.refreshToken) localStorage.setItem('refreshToken', a.refreshToken);
    localStorage.setItem('user', JSON.stringify(a.user));
    localStorage.setItem('opencoop-cookie-notice-dismissed', '1');
  }, auth);
  const page = await context.newPage();
  try {
    await fn(page);
  } finally {
    await context.close();
  }
}

async function open(page, route) {
  await page.goto(baseUrl + route, { waitUntil: 'networkidle' });
  await page.getByTestId('app-shell').waitFor({ timeout: 30_000 });
  await page.waitForTimeout(900);
}

async function shot(page, name) {
  const file = path.join(outDir, `${name}.png`);
  await page.screenshot({ path: file });
  shots.push(file);
  console.log(file);
}

for (const theme of ['day', 'night']) {
  for (const device of ['desktop', 'ipad', 'phone']) {
    for (const [name, route] of ROUTES) {
      const id = `${device}-${name}-${theme}`;
      if (only && !id.includes(only)) continue;
      await withPage(device, theme, async (page) => {
        await open(page, route);
        // Select the first row where the page has an inspector, like the design boards.
        if (device === 'desktop' && ['aandeelhouders', 'dividenden', 'bank'].includes(name)) {
          const row = page.locator('[data-inspect-row]').first();
          if (await row.count()) {
            await row.click();
            await page.waitForTimeout(500);
          }
        }
        await shot(page, id);
      });
    }
  }
  const extras = [
    [
      `desktop-palette-${theme}`,
      'desktop',
      async (page) => {
        await open(page, '/nl/dashboard/admin/shareholders');
        await page.getByTestId('search-trigger').click();
        await page.getByTestId('command-palette').waitFor();
        await page.keyboard.type('a');
        await page.waitForTimeout(600);
      },
    ],
    [
      `ipad-slideover-${theme}`,
      'ipad-landscape',
      async (page) => {
        await open(page, '/nl/dashboard/admin/shareholders');
        await page.locator('[data-inspect-row]').first().click();
        await page.waitForTimeout(700);
      },
    ],
    [
      `ipad-drawer-${theme}`,
      'ipad',
      async (page) => {
        await open(page, '/nl/dashboard/admin/shareholders');
        await page.getByRole('button', { name: 'Weergaven openen' }).click();
        await page.waitForTimeout(500);
      },
    ],
    [
      `phone-sheet-${theme}`,
      'phone',
      async (page) => {
        await open(page, '/nl/dashboard/admin/shareholders');
        await page.locator('[data-inspect-row]:visible').first().click();
        await page.waitForTimeout(700);
      },
    ],
    [
      `phone-more-${theme}`,
      'phone',
      async (page) => {
        await open(page, '/nl/dashboard/admin');
        await page.getByTestId('app-tabbar').getByRole('button', { name: 'Meer' }).click();
        await page.getByTestId('more-sheet').waitFor();
        await page.waitForTimeout(500);
      },
    ],
  ];
  for (const [id, device, fn] of extras) {
    if (only && !id.includes(only)) continue;
    try {
      await withPage(device, theme, async (page) => {
        await fn(page);
        await shot(page, id);
      });
    } catch (err) {
      console.error(`${id}: ${err.message}`);
    }
  }
}
await browser.close();
console.log(`${shots.length} screenshots in ${outDir}`);
