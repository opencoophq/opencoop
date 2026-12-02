import {
  CONFIRM_PAYMENT_ACTION,
  pollBillingUntilActive,
  showTrialLine,
  startPaymentConfirmation,
} from './billing-page';

const NOW = new Date('2026-06-01T12:00:00Z');
const future = '2026-06-10T12:00:00Z';
const past = '2026-05-20T12:00:00Z';

describe('showTrialLine', () => {
  it('true for a trial with days left and no subscription', () => {
    expect(showTrialLine({ plan: 'ESSENTIALS', trialEndsAt: future }, NOW)).toBe(true);
  });
  it('true for a TRIALING placeholder subscription', () => {
    expect(
      showTrialLine(
        { plan: 'ESSENTIALS', trialEndsAt: future, subscription: { status: 'TRIALING' } },
        NOW,
      ),
    ).toBe(true);
  });
  it('false when ACTIVE (Stripe paid trial)', () => {
    expect(
      showTrialLine(
        { plan: 'ESSENTIALS', trialEndsAt: future, subscription: { status: 'ACTIVE' } },
        NOW,
      ),
    ).toBe(false);
  });
  it('false when expired or unset', () => {
    expect(showTrialLine({ plan: 'ESSENTIALS', trialEndsAt: past }, NOW)).toBe(false);
    expect(showTrialLine({ plan: 'ESSENTIALS' }, NOW)).toBe(false);
    expect(showTrialLine(null, NOW)).toBe(false);
  });
  it('false for FREE and INVOICE', () => {
    expect(showTrialLine({ plan: 'FREE', trialEndsAt: future }, NOW)).toBe(false);
    expect(
      showTrialLine({ plan: 'ESSENTIALS', billingMode: 'INVOICE', trialEndsAt: future }, NOW),
    ).toBe(false);
  });
});

describe('pollBillingUntilActive', () => {
  const clock = () => {
    let t = 0;
    return { now: () => t, sleep: async (ms: number) => void (t += ms) };
  };
  const b = (status?: string) => ({ subscription: status ? { status } : null });

  it('returns active on first ACTIVE', async () => {
    const fetchBilling = jest.fn().mockResolvedValue(b('ACTIVE'));
    expect(await pollBillingUntilActive({ fetchBilling, ...clock() })).toBe('active');
    expect(fetchBilling).toHaveBeenCalledTimes(1);
  });

  it('returns active after INCOMPLETE then ACTIVE and reports the last value', async () => {
    const fetchBilling = jest
      .fn()
      .mockResolvedValueOnce(b('INCOMPLETE'))
      .mockResolvedValueOnce(b('ACTIVE'));
    const onFetched = jest.fn();
    expect(await pollBillingUntilActive({ fetchBilling, onFetched, ...clock() })).toBe('active');
    expect(fetchBilling).toHaveBeenCalledTimes(2);
    expect(onFetched).toHaveBeenLastCalledWith(b('ACTIVE'));
  });

  it('times out after 20s of non-ACTIVE (about 10 fetches)', async () => {
    const fetchBilling = jest.fn().mockResolvedValue(b('INCOMPLETE'));
    expect(await pollBillingUntilActive({ fetchBilling, ...clock() })).toBe('timeout');
    expect(fetchBilling.mock.calls.length).toBeGreaterThanOrEqual(10);
    expect(fetchBilling.mock.calls.length).toBeLessThanOrEqual(11);
  });

  it('keeps polling after a thrown fetch', async () => {
    const fetchBilling = jest
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(b('ACTIVE'));
    expect(await pollBillingUntilActive({ fetchBilling, ...clock() })).toBe('active');
    expect(fetchBilling).toHaveBeenCalledTimes(2);
  });

  it('stops when cancelled', async () => {
    const fetchBilling = jest.fn().mockResolvedValue(b('INCOMPLETE'));
    expect(
      await pollBillingUntilActive({ fetchBilling, isCancelled: () => true, ...clock() }),
    ).toBe('timeout');
    expect(fetchBilling).not.toHaveBeenCalled();
  });
});

describe('startPaymentConfirmation', () => {
  it('sends the user to the hosted invoice or portal URL from the API', async () => {
    const navigate = jest.fn();
    const sent = await startPaymentConfirmation({
      requestLink: async () => ({ url: 'https://invoice.stripe.com/i/abc' }),
      navigate,
    });
    expect(sent).toBe(true);
    expect(navigate).toHaveBeenCalledWith('https://invoice.stripe.com/i/abc');
  });

  it('stays on the page when the API gives no URL', async () => {
    const navigate = jest.fn();
    expect(
      await startPaymentConfirmation({ requestLink: async () => ({ url: null }), navigate }),
    ).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('stays on the page when the API call fails', async () => {
    const navigate = jest.fn();
    const sent = await startPaymentConfirmation({
      requestLink: async () => {
        throw new Error('boom');
      },
      navigate,
    });
    expect(sent).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('uses the query flag the email links with', () => {
    expect(CONFIRM_PAYMENT_ACTION).toBe('confirm-payment');
  });
});
