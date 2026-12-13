/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import nl from '../../../messages/nl.json';
import { ShareholderNotesCard, type ShareholderNote } from './shareholder-notes-card';

// Resolve keys against the real NL messages so the assertions read the shipped copy.
jest.mock('next-intl', () => ({
  useTranslations: (ns: string) => (key: string, values?: Record<string, string | number>) => {
    const path = `${ns}.${key}`.split('.');
    const text = path.reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], nl);
    return String(text).replace(/\{(\w+)\}/g, (_, k) => String(values?.[k] ?? ''));
  },
}));

const mockApi = jest.fn();
jest.mock('@/lib/api', () => ({ api: (...args: unknown[]) => mockApi(...args) }));

let mockPermissions: { canManageShareholders: boolean; canViewPII: boolean } | null;
jest.mock('@/contexts/permissions-context', () => ({
  usePermissions: () => ({ permissions: mockPermissions }),
}));
jest.mock('@/contexts/locale-context', () => ({ useLocale: () => ({ locale: 'nl-BE' }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const note = (over: Partial<ShareholderNote> = {}): ShareholderNote => ({
  id: 'n1',
  shareholderId: 's1',
  body: 'Gesprek over de uitkering.',
  authorLabel: 'Sofie Test',
  isOwn: true,
  source: 'dashboard',
  createdAt: '2026-12-13T14:05:00.000Z',
  updatedAt: '2026-12-13T14:05:00.000Z',
  edited: false,
  canEdit: true,
  canDelete: true,
  ...over,
});

let host: HTMLDivElement;
let root: Root;

const flush = () => act(async () => {});

async function render(items: ShareholderNote[] = [note()], nextCursor: string | null = null) {
  mockApi.mockResolvedValueOnce({ items, nextCursor });
  await act(async () => {
    root.render(<ShareholderNotesCard coopId="c1" shareholderId="s1" />);
  });
  await flush();
}

const buttonByText = (text: string) =>
  Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === text) as
    | HTMLButtonElement
    | undefined;
const textarea = () => host.querySelector('textarea') as HTMLTextAreaElement;

function type(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  mockApi.mockReset();
  mockPermissions = { canManageShareholders: true, canViewPII: true };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('ShareholderNotesCard', () => {
  it('renders the note body as literal text, never as HTML', async () => {
    await render([note({ body: '<b>x</b>\nregel twee' })]);
    const p = host.querySelector('ol p') as HTMLElement;
    expect(p.textContent).toBe('<b>x</b>\nregel twee');
    expect(host.querySelector('ol b')).toBeNull();
    expect(host.textContent).toContain('Sofie Test (u)');
  });

  it('shows Bewerken and Verwijderen only with canEdit and canDelete', async () => {
    await render([note({ canEdit: false, canDelete: false, isOwn: false })]);
    expect(buttonByText('Bewerken')).toBeUndefined();
    expect(buttonByText('Verwijderen')).toBeUndefined();
    act(() => root.unmount());
    root = createRoot(host);
    await render([note({ canEdit: true, canDelete: false })]);
    expect(buttonByText('Bewerken')).toBeDefined();
    expect(buttonByText('Verwijderen')).toBeUndefined();
  });

  it('disables the add button when empty or over 4000 characters', async () => {
    await render([]);
    const add = () => buttonByText('Notitie toevoegen')!;
    expect(add().disabled).toBe(true);
    type(textarea(), 'ok');
    expect(add().disabled).toBe(false);
    type(textarea(), 'x'.repeat(4001));
    expect(add().disabled).toBe(true);
    expect(host.textContent).toContain('4001 / 4000');
  });

  it('submits with Ctrl+Enter and puts the new note first', async () => {
    await render([note()]);
    type(textarea(), 'Nieuwe tekst');
    mockApi.mockResolvedValueOnce(note({ id: 'n2', body: 'Nieuwe tekst' }));
    await act(async () => {
      textarea().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }),
      );
    });
    await flush();
    expect(mockApi).toHaveBeenLastCalledWith('/admin/coops/c1/shareholders/s1/notes', {
      method: 'POST',
      body: { body: 'Nieuwe tekst' },
    });
    const first = host.querySelector('ol li p') as HTMLElement;
    expect(first.textContent).toBe('Nieuwe tekst');
  });

  it('maps a 403 on save to the forbidden text', async () => {
    await render([]);
    type(textarea(), 'tekst');
    mockApi.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 403 }));
    await act(async () => {
      buttonByText('Notitie toevoegen')!.click();
    });
    await flush();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      'U mag deze notitie niet wijzigen.',
    );
    expect(textarea().value).toBe('tekst');
  });

  it('hides the card when the list answers 403', async () => {
    mockApi.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 403 }));
    await act(async () => {
      root.render(<ShareholderNotesCard coopId="c1" shareholderId="s1" />);
    });
    await flush();
    expect(host.innerHTML).toBe('');
  });

  it('renders nothing and does not fetch without canViewPII', async () => {
    mockPermissions = { canManageShareholders: true, canViewPII: false };
    await act(async () => {
      root.render(<ShareholderNotesCard coopId="c1" shareholderId="s1" />);
    });
    expect(host.innerHTML).toBe('');
    expect(mockApi).not.toHaveBeenCalled();
  });

  it('removes a note after the delete confirmation', async () => {
    await render([note()]);
    act(() => buttonByText('Verwijderen')!.click());
    expect(host.textContent).toContain('Notitie verwijderen?');
    mockApi.mockResolvedValueOnce(undefined);
    const confirm = host.querySelector('[role="alertdialog"] button') as HTMLButtonElement;
    await act(async () => confirm.click());
    await flush();
    expect(host.querySelector('ol')).toBeNull();
    expect(host.textContent).toContain('Nog geen notities');
  });

  it('keeps Meer laden when every loaded note is deleted but older pages exist', async () => {
    await render([note()], 'n1');
    act(() => buttonByText('Verwijderen')!.click());
    mockApi.mockResolvedValueOnce(undefined);
    const confirm = host.querySelector('[role="alertdialog"] button') as HTMLButtonElement;
    await act(async () => confirm.click());
    await flush();
    expect(host.textContent).not.toContain('Nog geen notities');
    expect(buttonByText('Meer laden')).toBeDefined();
  });

  it('counts the trimmed text, like the API', async () => {
    await render([]);
    type(textarea(), `  ${'a'.repeat(4000)}  `);
    expect(buttonByText('Notitie toevoegen')!.disabled).toBe(false);
    expect(host.textContent).toContain('4000 / 4000');
  });

  it('does not add a note before the list has loaded', async () => {
    let resolveList!: (v: unknown) => void;
    mockApi.mockReturnValueOnce(new Promise((r) => (resolveList = r)));
    await act(async () => {
      root.render(<ShareholderNotesCard coopId="c1" shareholderId="s1" />);
    });
    type(textarea(), 'Te vroeg');
    expect(buttonByText('Notitie toevoegen')!.disabled).toBe(true);
    await act(async () => resolveList({ items: [], nextCursor: null }));
    await flush();
    expect(buttonByText('Notitie toevoegen')!.disabled).toBe(false);
    expect(mockApi).toHaveBeenCalledTimes(1);
  });
});
