import { getTrialNotice, trialDaysLeft } from './trial-notice';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const inDays = (d: number) => new Date(NOW.getTime() + d * 24 * 60 * 60 * 1000).toISOString();

describe('getTrialNotice', () => {
  const base = { plan: 'ESSENTIALS', isReadOnly: false };

  it('hides the banner 8 days before the trial ends', () => {
    expect(getTrialNotice({ ...base, trialEndsAt: inDays(8) }, NOW)).toBeNull();
  });

  it('shows it 7 days before', () => {
    expect(getTrialNotice({ ...base, trialEndsAt: inDays(7) }, NOW)).toEqual({
      kind: 'trial',
      daysLeft: 7,
    });
  });

  it('shows it on the last day', () => {
    expect(getTrialNotice({ ...base, trialEndsAt: inDays(0.4) }, NOW)).toEqual({
      kind: 'trial',
      daysLeft: 1,
    });
    expect(getTrialNotice({ ...base, trialEndsAt: inDays(0) }, NOW)).toEqual({
      kind: 'trial',
      daysLeft: 0,
    });
  });

  it('shows the read-only notice, with or without a trial date', () => {
    expect(
      getTrialNotice({ plan: 'ESSENTIALS', isReadOnly: true, trialEndsAt: inDays(-3) }, NOW),
    ).toEqual({
      kind: 'readOnly',
    });
    expect(getTrialNotice({ plan: 'PROFESSIONAL', isReadOnly: true }, NOW)).toEqual({
      kind: 'readOnly',
    });
  });

  it('hides it for FREE coops, even with a trial date', () => {
    expect(getTrialNotice({ plan: 'FREE', trialEndsAt: inDays(3) }, NOW)).toBeNull();
    expect(getTrialNotice({ plan: 'FREE', isReadOnly: true }, NOW)).toBeNull();
    expect(getTrialNotice({ plan: 'FREE', trialEndsAt: null, isReadOnly: false }, NOW)).toBeNull();
  });

  it('hides it for a coop without trialEndsAt that is not read-only', () => {
    expect(getTrialNotice({ ...base, trialEndsAt: null }, NOW)).toBeNull();
    expect(getTrialNotice({ ...base }, NOW)).toBeNull();
  });

  it('hides it for invoiced coops and active subscriptions', () => {
    expect(
      getTrialNotice({ ...base, trialEndsAt: inDays(2), billingMode: 'INVOICE' }, NOW),
    ).toBeNull();
    expect(
      getTrialNotice({ plan: 'ESSENTIALS', isReadOnly: true, billingMode: 'INVOICE' }, NOW),
    ).toBeNull();
    expect(
      getTrialNotice({ ...base, trialEndsAt: inDays(2), subscriptionStatus: 'ACTIVE' }, NOW),
    ).toBeNull();
  });

  it('shows the past-due notice, above read-only and trial', () => {
    expect(
      getTrialNotice({ ...base, subscriptionStatus: 'PAST_DUE', trialEndsAt: inDays(3) }, NOW),
    ).toEqual({ kind: 'pastDue' });
    expect(
      getTrialNotice({ plan: 'ESSENTIALS', isReadOnly: true, subscriptionStatus: 'PAST_DUE' }, NOW),
    ).toEqual({ kind: 'pastDue' });
    expect(getTrialNotice({ ...base, subscriptionStatus: 'PAST_DUE' }, NOW)).toEqual({
      kind: 'pastDue',
    });
  });

  it('hides past-due for FREE and invoiced coops', () => {
    expect(getTrialNotice({ plan: 'FREE', subscriptionStatus: 'PAST_DUE' }, NOW)).toBeNull();
    expect(
      getTrialNotice({ ...base, subscriptionStatus: 'PAST_DUE', billingMode: 'INVOICE' }, NOW),
    ).toBeNull();
  });

  it('keeps the read-only notice for UNPAID and INCOMPLETE read-only coops', () => {
    for (const subscriptionStatus of ['UNPAID', 'INCOMPLETE']) {
      expect(
        getTrialNotice({ plan: 'ESSENTIALS', isReadOnly: true, subscriptionStatus }, NOW),
      ).toEqual({ kind: 'readOnly' });
    }
  });

  it('hides it when the trial already ended but the coop is not read-only', () => {
    expect(getTrialNotice({ ...base, trialEndsAt: inDays(-2) }, NOW)).toBeNull();
  });

  it('ignores an invalid date', () => {
    expect(getTrialNotice({ ...base, trialEndsAt: 'nope' }, NOW)).toBeNull();
  });
});

describe('trialDaysLeft', () => {
  it('rounds up and rejects invalid input', () => {
    expect(trialDaysLeft(inDays(1.2), NOW)).toBe(2);
    expect(trialDaysLeft('nope', NOW)).toBeNull();
  });
});
