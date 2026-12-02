/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import nl from '../../messages/nl.json';
import tailwindConfig from '../../tailwind.config';
import { PaymentDetails } from './payment-details';

// Resolve keys against the real NL messages so the assertions read the shipped copy.
jest.mock('next-intl', () => ({
  useTranslations: () => (key: string) =>
    key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], nl) as string,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const IBAN = 'BE68539007547034';
const OGM = '+++090/9337/55493+++';

let container: HTMLDivElement;
let root: Root;
let writeText: jest.Mock;

function render(props: Partial<React.ComponentProps<typeof PaymentDetails>> = {}) {
  act(() => {
    root.render(
      <PaymentDetails
        beneficiaryName="Testcoop"
        iban={IBAN}
        amount={25}
        ogmCode={OGM}
        unstructured="Aankoop aandelen"
        {...props}
      />,
    );
  });
}

const rows = () =>
  Array.from(container.querySelectorAll('button')).filter((b) => b.getAttribute('aria-label'));

beforeEach(() => {
  jest.useFakeTimers();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  jest.useRealTimers();
});

describe('PaymentDetails', () => {
  it('wraps the QR in phone:hidden and renders an svg', () => {
    render();
    const qr = container.querySelector('[data-testid="payment-qr"]') as HTMLElement;
    expect(qr.classList.contains('phone:hidden')).toBe(true);
    expect(qr.querySelector('svg')).not.toBeNull();
  });

  it('shows the email hint only on phones', () => {
    render();
    const hint = container.querySelector('[data-testid="qr-email-hint"]') as HTMLElement;
    expect(hint.classList.contains('hidden')).toBe(true);
    expect(hint.classList.contains('phone:flex')).toBe(true);
    expect(hint.textContent).toContain(nl.payments.qrInEmailHint);
  });

  it('renders no QR without an IBAN but keeps the rows', () => {
    render({ iban: '' });
    expect(container.querySelector('[data-testid="payment-qr"] svg')).toBeNull();
  });

  it('renders four copy rows with compact copy values', async () => {
    render({ iban: 'BE68 5390 0754 7034' });
    expect(rows()).toHaveLength(4);
    const copied: string[] = [];
    for (const row of rows()) {
      await act(async () => {
        row.click();
      });
      copied.push(writeText.mock.calls[writeText.mock.calls.length - 1][0]);
    }
    expect(copied).toEqual(['Testcoop', IBAN, '25.00', OGM]);
  });

  it('omits the OGM row without an ogmCode', () => {
    render({ ogmCode: undefined });
    expect(rows()).toHaveLength(3);
  });

  it('shows the copied label after a click', async () => {
    render();
    await act(async () => {
      rows()[1].click();
    });
    expect(rows()[1].textContent).toContain('Gekopieerd');
  });

  it('shows the failed label when the clipboard rejects', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    writeText.mockRejectedValue(new Error('denied'));
    render();
    await act(async () => {
      rows()[0].click();
    });
    expect(rows()[0].textContent).toContain(nl.registration.copyFailed);
    warn.mockRestore();
  });
});

describe('tailwind phone screen', () => {
  it('uses the documented touch-only media query', () => {
    const screens = tailwindConfig.theme?.extend?.screens as Record<string, { raw: string }>;
    expect(screens.phone.raw).toBe(
      '(hover: none) and (pointer: coarse) and (max-width: 767px), (hover: none) and (pointer: coarse) and (max-height: 500px)',
    );
  });
});
