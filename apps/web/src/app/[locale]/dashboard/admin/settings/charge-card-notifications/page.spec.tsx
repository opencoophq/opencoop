/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import nl from '../../../../../../../messages/nl.json';
import ChargeCardNotificationsPage from './page';

// Resolve keys against the real NL messages so the assertions read the shipped copy.
jest.mock('next-intl', () => ({
  useTranslations: (ns?: string) => (key: string, values?: Record<string, string>) => {
    const path = (ns ? `${ns}.${key}` : key).split('.');
    const text = path.reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], nl);
    return String(text).replace(/\{(\w+)\}/g, (_, name) => values?.[name] ?? `{${name}}`);
  },
}));
jest.mock('@/i18n/routing', () => ({
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
jest.mock('@/contexts/admin-context', () => ({
  useAdmin: () => ({ selectedCoop: { id: 'coop-1', name: 'Testcoop' } }),
}));
const showToast = jest.fn();
jest.mock('@/components/app/shell-context', () => ({
  useShellSlots: () => ({ showToast }),
}));
const api = jest.fn();
jest.mock('@/lib/api', () => ({ api: (...args: unknown[]) => api(...args) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const copy = nl.chargeCards.notifications;
const BASE = '/admin/coops/coop-1/charge-card-notifications';

let container: HTMLDivElement;
let root: Root;

const flush = () => act(async () => {});

async function render(settings: {
  enabled: boolean;
  recipients: { id: string; email: string; enabled: boolean }[];
}) {
  api.mockImplementation(async (path: string) => {
    if (path === BASE) return { maxRecipients: 10, ...settings };
    throw new Error(`unexpected ${path}`);
  });
  act(() => root.render(<ChargeCardNotificationsPage />));
  await flush();
}

const input = () => container.querySelector('input[type="email"]') as HTMLInputElement;
const addButton = () =>
  Array.from(container.querySelectorAll('button')).find((b) => b.textContent === copy.add)!;
const toggle = () => container.querySelector('[role="switch"]') as HTMLButtonElement;
const alertText = () => container.querySelector('[role="alert"]')?.textContent;

function type(value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit() {
  await act(async () => {
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  api.mockReset();
  showToast.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Meldingen laadpasaanvragen page', () => {
  it('shows title, explanation, privacy footer and the empty state', async () => {
    await render({ enabled: true, recipients: [] });
    expect(container.textContent).toContain(copy.title);
    expect(container.textContent).toContain(copy.explanation);
    expect(container.textContent).toContain(copy.footer);
    expect(container.textContent).toContain(copy.empty);
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    expect(input().placeholder).toBe(copy.emailPlaceholder);
  });

  it('shows the required and invalid errors without calling the API', async () => {
    await render({ enabled: true, recipients: [] });
    await submit();
    expect(alertText()).toBe(copy.errors.required);
    type('geen-adres');
    await submit();
    expect(alertText()).toBe(copy.errors.invalid);
    expect(api).toHaveBeenCalledTimes(1); // only the initial load
  });

  it('shows the duplicate error for an address already listed, in any case', async () => {
    await render({
      enabled: true,
      recipients: [{ id: 'r1', email: 'a@example.com', enabled: true }],
    });
    type('A@Example.com');
    await submit();
    expect(alertText()).toBe(copy.errors.duplicate);
  });

  it('adds a recipient and confirms with a toast', async () => {
    await render({ enabled: true, recipients: [] });
    api.mockResolvedValueOnce({
      id: 'r1',
      email: 'nieuw@example.com',
      enabled: true,
      createdAt: '',
    });
    type('nieuw@example.com');
    await submit();
    expect(api).toHaveBeenLastCalledWith(`${BASE}/recipients`, {
      method: 'POST',
      body: { email: 'nieuw@example.com' },
    });
    expect(container.textContent).toContain('nieuw@example.com');
    expect(showToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'nieuw@example.com is toegevoegd.', tone: 'ok' }),
      6000,
    );
    expect(input().value).toBe('');
  });

  it('shows the API error code as the matching message', async () => {
    await render({ enabled: true, recipients: [] });
    api.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'RECIPIENT_LIMIT' }));
    type('elf@example.com');
    await submit();
    expect(alertText()).toBe(copy.errors.limit);
    api.mockRejectedValueOnce(new Error('network'));
    await submit();
    expect(alertText()).toBe(copy.errors.saveFailed);
  });

  it('removes without a modal and offers undo for 6 seconds', async () => {
    await render({
      enabled: true,
      recipients: [{ id: 'r1', email: 'weg@example.com', enabled: true }],
    });
    api.mockResolvedValueOnce(undefined);
    const trash = container.querySelector(
      'button[aria-label="weg@example.com verwijderen"]',
    ) as HTMLButtonElement;
    await act(async () => trash.click());
    expect(api).toHaveBeenLastCalledWith(`${BASE}/recipients/r1`, { method: 'DELETE' });
    expect(container.textContent).not.toContain('weg@example.com');
    const [toast, ms] = showToast.mock.calls[0];
    expect(toast.message).toBe('weg@example.com is verwijderd.');
    expect(toast.action.label).toBe(copy.toast.undo);
    expect(ms).toBe(6000);

    api.mockResolvedValueOnce({ id: 'r2', email: 'weg@example.com', enabled: true, createdAt: '' });
    await act(async () => toast.action.onClick());
    expect(api).toHaveBeenLastCalledWith(`${BASE}/recipients`, {
      method: 'POST',
      body: { email: 'weg@example.com' },
    });
    expect(container.textContent).toContain('weg@example.com');
  });

  it('turns notifications off: list dimmed, input and add disabled, toast', async () => {
    await render({
      enabled: true,
      recipients: [{ id: 'r1', email: 'a@example.com', enabled: true }],
    });
    api.mockResolvedValueOnce({
      enabled: false,
      maxRecipients: 10,
      recipients: [{ id: 'r1', email: 'a@example.com', enabled: true }],
    });
    await act(async () => toggle().click());
    expect(api).toHaveBeenLastCalledWith(BASE, { method: 'PATCH', body: { enabled: false } });
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(input().disabled).toBe(true);
    expect(addButton().disabled).toBe(true);
    expect(container.querySelector('.opacity-60')?.textContent).toContain('a@example.com');
    expect(showToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: copy.toast.disabled }),
      6000,
    );
  });
});
