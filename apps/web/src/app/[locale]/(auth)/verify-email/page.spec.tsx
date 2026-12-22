/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import VerifyEmailPage from './page';

jest.mock('next-intl', () => {
  const t = (key: string) => key;
  return { useTranslations: () => t };
});
jest.mock('next/navigation', () => {
  const params = new URLSearchParams('token=confirm');
  return { useSearchParams: () => params };
});
jest.mock('@/i18n/routing', () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function linksAfter(response: unknown) {
  global.fetch = jest.fn().mockResolvedValue(response);
  await act(async () => root.render(<VerifyEmailPage />));
  return [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
}

describe('verify-email page', () => {
  it('offers a new password or sign-in without one after the first proof', async () => {
    const json = async () => ({ message: 'ok', passwordSetupToken: 'abc' });
    expect(await linksAfter({ ok: true, json })).toEqual(['/reset-password?token=abc', '/login']);
    expect(container.textContent).toContain('auth.verifyEmailNextStep');
  });

  it('goes to the dashboard when nothing was dropped', async () => {
    expect(await linksAfter({ ok: true, json: async () => ({ message: 'ok' }) })).toEqual([
      '/dashboard',
    ]);
  });

  it('still confirms when the body cannot be read', async () => {
    const json = async () => Promise.reject(new Error('empty'));
    expect(await linksAfter({ ok: true, json })).toEqual(['/dashboard']);
  });

  it('shows the error for a dead link', async () => {
    expect(await linksAfter({ ok: false })).toEqual(['/login']);
    expect(container.textContent).toContain('auth.verifyEmailError');
  });
});
