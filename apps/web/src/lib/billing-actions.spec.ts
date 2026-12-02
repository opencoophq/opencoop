import { getBillingActions } from './billing-actions';

const sub = (status: string) => ({ subscription: { status } });

describe('getBillingActions', () => {
  it('shows nothing for invoiced coops, whatever the subscription', () => {
    for (const status of ['ACTIVE', 'PAST_DUE', 'TRIALING', 'CANCELED']) {
      expect(
        getBillingActions({ plan: 'ESSENTIALS', billingMode: 'INVOICE', ...sub(status) }),
      ).toEqual({
        showSubscribe: false,
        showFixPayment: false,
        showUpgrade: false,
        showPortal: false,
      });
    }
    expect(getBillingActions({ plan: 'ESSENTIALS', billingMode: 'INVOICE' }).showSubscribe).toBe(
      false,
    );
  });

  it('shows nothing for null or undefined input', () => {
    expect(getBillingActions(null).showSubscribe).toBe(false);
    expect(getBillingActions(undefined).showPortal).toBe(false);
  });

  it('FREE: no subscribe, no upgrade', () => {
    const a = getBillingActions({ plan: 'FREE' });
    expect(a).toEqual({
      showSubscribe: false,
      showFixPayment: false,
      showUpgrade: false,
      showPortal: false,
    });
  });

  it('subscribe: no subscription (trial without checkout)', () => {
    expect(getBillingActions({ plan: 'ESSENTIALS' })).toEqual({
      showSubscribe: true,
      showFixPayment: false,
      showUpgrade: false,
      showPortal: false,
    });
    expect(getBillingActions({ plan: 'ESSENTIALS', subscription: null }).showSubscribe).toBe(true);
  });

  it('subscribe: TRIALING placeholder and CANCELED', () => {
    expect(getBillingActions({ plan: 'ESSENTIALS', ...sub('TRIALING') })).toEqual({
      showSubscribe: true,
      showFixPayment: false,
      showUpgrade: false,
      showPortal: true,
    });
    expect(getBillingActions({ plan: 'PROFESSIONAL', ...sub('CANCELED') }).showSubscribe).toBe(
      true,
    );
  });

  it.each(['ACTIVE', 'PAST_DUE', 'UNPAID', 'INCOMPLETE'])('no subscribe for %s', (status) => {
    expect(getBillingActions({ plan: 'ESSENTIALS', ...sub(status) }).showSubscribe).toBe(false);
  });

  it.each(['PAST_DUE', 'UNPAID'])('fix payment for %s', (status) => {
    const a = getBillingActions({ plan: 'PROFESSIONAL', ...sub(status) });
    expect(a.showFixPayment).toBe(true);
    expect(a.showPortal).toBe(true);
  });

  it.each(['ACTIVE', 'INCOMPLETE', 'TRIALING', 'CANCELED'])('no fix payment for %s', (status) => {
    expect(getBillingActions({ plan: 'ESSENTIALS', ...sub(status) }).showFixPayment).toBe(false);
  });

  it('upgrade only for ESSENTIALS + ACTIVE', () => {
    expect(getBillingActions({ plan: 'ESSENTIALS', ...sub('ACTIVE') }).showUpgrade).toBe(true);
    expect(getBillingActions({ plan: 'PROFESSIONAL', ...sub('ACTIVE') }).showUpgrade).toBe(false);
    expect(getBillingActions({ plan: 'ESSENTIALS', ...sub('PAST_DUE') }).showUpgrade).toBe(false);
    expect(getBillingActions({ plan: 'ESSENTIALS', ...sub('TRIALING') }).showUpgrade).toBe(false);
    expect(getBillingActions({ plan: 'ESSENTIALS' }).showUpgrade).toBe(false);
  });

  it('portal follows the subscription row', () => {
    expect(getBillingActions({ plan: 'ESSENTIALS', ...sub('ACTIVE') }).showPortal).toBe(true);
    expect(getBillingActions({ plan: 'ESSENTIALS', ...sub('CANCELED') }).showPortal).toBe(true);
    expect(getBillingActions({ plan: 'ESSENTIALS' }).showPortal).toBe(false);
  });

  it('canManage false hides every action', () => {
    for (const status of ['ACTIVE', 'PAST_DUE', 'TRIALING', 'CANCELED']) {
      expect(getBillingActions({ plan: 'ESSENTIALS', canManage: false, ...sub(status) })).toEqual({
        showSubscribe: false,
        showFixPayment: false,
        showUpgrade: false,
        showPortal: false,
      });
    }
    expect(getBillingActions({ plan: 'ESSENTIALS', canManage: true }).showSubscribe).toBe(true);
  });
});
