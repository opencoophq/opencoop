import { computeIsReadOnly } from './compute-readonly';

describe('computeIsReadOnly', () => {
  const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const past = new Date(Date.now() - 24 * 60 * 60 * 1000);

  it('never locks a FREE coop', () => {
    expect(
      computeIsReadOnly({ plan: 'FREE', trialEndsAt: past, subscription: { status: 'CANCELED' }, billingMode: 'STRIPE' }),
    ).toBe(false);
  });

  it('keeps an ACTIVE subscription writable', () => {
    expect(
      computeIsReadOnly({ plan: 'ESSENTIALS', trialEndsAt: past, subscription: { status: 'ACTIVE' }, billingMode: 'STRIPE' }),
    ).toBe(false);
  });

  it('keeps an open trial writable', () => {
    expect(
      computeIsReadOnly({ plan: 'PROFESSIONAL', trialEndsAt: future, subscription: { status: 'PAST_DUE' }, billingMode: 'STRIPE' }),
    ).toBe(false);
  });

  it('locks a lapsed trial whose subscription is not ACTIVE', () => {
    expect(
      computeIsReadOnly({ plan: 'ESSENTIALS', trialEndsAt: past, subscription: { status: 'PAST_DUE' }, billingMode: 'STRIPE' }),
    ).toBe(true);
    expect(
      computeIsReadOnly({ plan: 'ESSENTIALS', trialEndsAt: past, subscription: { status: 'CANCELED' }, billingMode: 'STRIPE' }),
    ).toBe(true);
    expect(
      computeIsReadOnly({ plan: 'ESSENTIALS', trialEndsAt: null, subscription: null, billingMode: 'STRIPE' }),
    ).toBe(true);
  });
});

describe('computeIsReadOnly around the 30-day trial (EE-75)', () => {
  const signup = new Date('2026-12-02T09:00:00.000Z');
  const trialEndsAt = new Date(signup.getTime() + 30 * 24 * 60 * 60 * 1000);
  const trialCoop = {
    plan: 'ESSENTIALS',
    trialEndsAt,
    subscription: null,
    billingMode: 'STRIPE',
  };

  afterEach(() => {
    jest.useRealTimers();
  });

  it('is writable one minute before the trial ends', () => {
    jest.useFakeTimers({ now: new Date(trialEndsAt.getTime() - 60_000) });
    expect(computeIsReadOnly(trialCoop)).toBe(false);
  });

  it('is read-only one minute after the trial ends', () => {
    jest.useFakeTimers({ now: new Date(trialEndsAt.getTime() + 60_000) });
    expect(computeIsReadOnly(trialCoop)).toBe(true);
  });

  it('is read-only after the trial with only the TRIALING checkout placeholder', () => {
    jest.useFakeTimers({ now: new Date(trialEndsAt.getTime() + 60_000) });
    expect(computeIsReadOnly({ ...trialCoop, subscription: { status: 'TRIALING' } })).toBe(true);
  });

  it('never locks FREE, whatever the trial or subscription', () => {
    jest.useFakeTimers({ now: new Date(trialEndsAt.getTime() + 60_000) });
    expect(computeIsReadOnly({ ...trialCoop, plan: 'FREE' })).toBe(false);
    expect(computeIsReadOnly({ ...trialCoop, plan: 'FREE', trialEndsAt: null })).toBe(false);
  });

  it('never locks an ACTIVE subscription after the trial', () => {
    jest.useFakeTimers({ now: new Date(trialEndsAt.getTime() + 60_000) });
    expect(computeIsReadOnly({ ...trialCoop, subscription: { status: 'ACTIVE' } })).toBe(false);
  });

  it('never locks an invoiced coop, even with no trial and no subscription', () => {
    expect(
      computeIsReadOnly({
        plan: 'PROFESSIONAL',
        trialEndsAt: null,
        subscription: null,
        billingMode: 'INVOICE',
      }),
    ).toBe(false);
  });

  it('locks PROFESSIONAL with no trial and no subscription on STRIPE: why INVOICE exists', () => {
    expect(
      computeIsReadOnly({
        plan: 'PROFESSIONAL',
        trialEndsAt: null,
        subscription: null,
        billingMode: 'STRIPE',
      }),
    ).toBe(true);
  });
});
