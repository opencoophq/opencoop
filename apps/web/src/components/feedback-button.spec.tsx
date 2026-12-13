/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import nl from '../../messages/nl.json';
import { FeedbackButton } from './feedback-button';

// Resolve keys against the real NL messages so the assertions read the shipped copy.
const lookup = (path: string) =>
  path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], nl) as string;
jest.mock('next-intl', () => ({
  useTranslations: (ns?: string) => (key: string) => lookup(ns ? `${ns}.${key}` : key),
  useLocale: () => 'nl',
}));
jest.mock('@/lib/api', () => ({ api: jest.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const user = { email: 'lid@example.be', name: 'Lid', role: 'SHAREHOLDER' };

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

const dialogTitle = () =>
  [...document.querySelectorAll('[role="dialog"] h2')].map((h) => h.textContent);

describe('FeedbackButton', () => {
  it('rail: an icon button in the rail, no floating button, opens the dialog', () => {
    act(() => root.render(<FeedbackButton user={user} placement="rail" />));
    const button = container.querySelector<HTMLButtonElement>('[data-testid="feedback-rail"]');
    expect(button).not.toBeNull();
    expect(button!.className).toBe('oc-rail-btn');
    expect(button!.getAttribute('aria-label')).toBe('Feedback geven');
    expect(container.querySelector('.fixed, .oc-fab')).toBeNull();

    act(() => button!.click());
    expect(dialogTitle()).toEqual(['Feedback geven']);
  });

  it('none: no button at all; the dialog follows the open prop', () => {
    const onOpenChange = jest.fn();
    act(() =>
      root.render(
        <FeedbackButton user={user} placement="none" open={false} onOpenChange={onOpenChange} />,
      ),
    );
    expect(container.querySelector('button')).toBeNull();
    expect(dialogTitle()).toEqual([]);

    act(() =>
      root.render(<FeedbackButton user={user} placement="none" open onOpenChange={onOpenChange} />),
    );
    expect(dialogTitle()).toEqual(['Feedback geven']);
  });

  it('speaks to the reader with u in Dutch', () => {
    expect(JSON.stringify(nl.feedback)).not.toMatch(/\b(je|jij|jou|jouw)\b/i);
  });
});
