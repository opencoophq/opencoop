/** @jest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import nl from '../../messages/nl.json';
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

  it('shows the email hint only on phones, and only when the email was sent', () => {
    render({ showEmailQrHint: true });
    const hint = container.querySelector('[data-testid="qr-email-hint"]') as HTMLElement;
    expect(hint.classList.contains('hidden')).toBe(true);
    expect(hint.classList.contains('phone:flex')).toBe(true);
    expect(hint.textContent).toContain(nl.payments.qrInEmailHint);
  });

  it('shows no email hint by default (no confirmation email known)', () => {
    render();
    expect(container.querySelector('[data-testid="qr-email-hint"]')).toBeNull();
  });

  it.each([[''], [null], [undefined]])(
    'with IBAN %p: no QR, no caption, no email hint, no IBAN row',
    async (iban) => {
      render({ iban, qrCaption: 'Scan caption', showEmailQrHint: true });
      expect(container.querySelector('[data-testid="payment-qr"]')).toBeNull();
      expect(container.textContent).not.toContain('Scan caption');
      expect(container.querySelector('[data-testid="qr-email-hint"]')).toBeNull();
      expect(rows()).toHaveLength(3);
      expect(rows().map((r) => r.getAttribute('aria-label'))).not.toContainEqual(
        expect.stringContaining(nl.payments.iban),
      );
      const copyAll = Array.from(container.querySelectorAll('button')).find(
        (b) => !b.getAttribute('aria-label'),
      )!;
      await act(async () => {
        copyAll.click();
      });
      const text = writeText.mock.calls[writeText.mock.calls.length - 1][0] as string;
      expect(text).not.toContain(nl.payments.iban);
      expect(text).toContain('Testcoop');
    },
  );

  it('uses the beneficiary label it is given', () => {
    render({ beneficiaryLabel: 'Begunstigde (registratie)' });
    expect(rows()[0].textContent).toContain('Begunstigde (registratie)');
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
