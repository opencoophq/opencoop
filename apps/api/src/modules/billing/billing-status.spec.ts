import { checkoutTrialEnd, dueTrialReminder, hasLiveStripeSubscription } from './billing-status';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const now = new Date('2026-12-02T09:00:00.000Z');
const at = (ms: number) => new Date(now.getTime() + ms);

describe('hasLiveStripeSubscription', () => {
  it.each(['ACTIVE', 'PAST_DUE', 'UNPAID', 'INCOMPLETE', 'TRIALING'])(
    'is true for %s with a Stripe subscription id',
    (status) => {
      expect(hasLiveStripeSubscription({ stripeSubscriptionId: 'sub_1', status })).toBe(true);
    },
  );

  it('is false for CANCELED', () => {
    expect(hasLiveStripeSubscription({ stripeSubscriptionId: 'sub_1', status: 'CANCELED' })).toBe(
      false,
    );
  });

  it('is false for the TRIALING checkout placeholder without a subscription id', () => {
    expect(hasLiveStripeSubscription({ stripeSubscriptionId: null, status: 'TRIALING' })).toBe(
      false,
    );
  });

  it.each([null, undefined])('is false for %p', (sub) => {
    expect(hasLiveStripeSubscription(sub)).toBe(false);
  });
});

describe('checkoutTrialEnd (#352)', () => {
  it('returns the trial end in Unix seconds when more than 48 hours remain', () => {
    const trialEndsAt = at(48 * HOUR + 1000);
    expect(checkoutTrialEnd(trialEndsAt, now)).toBe(Math.floor(trialEndsAt.getTime() / 1000));
  });

  it('floors milliseconds to whole seconds', () => {
    const trialEndsAt = new Date('2026-12-30T09:00:00.999Z');
    expect(checkoutTrialEnd(trialEndsAt, now)).toBe(
      Math.floor(new Date('2026-12-30T09:00:00.000Z').getTime() / 1000),
    );
  });

  it('returns undefined at exactly 48 hours', () => {
    expect(checkoutTrialEnd(at(48 * HOUR), now)).toBeUndefined();
  });

  it('returns undefined at 47 hours', () => {
    expect(checkoutTrialEnd(at(47 * HOUR), now)).toBeUndefined();
  });

  it('returns undefined when the trial is over', () => {
    expect(checkoutTrialEnd(at(-DAY), now)).toBeUndefined();
  });

  it('returns undefined without a trial date', () => {
    expect(checkoutTrialEnd(null, now)).toBeUndefined();
  });
});

describe('dueTrialReminder (#353)', () => {
  it.each([
    ['more than 7 days and 2 hours left', 7 * DAY + 2 * HOUR + 1, null],
    ['exactly 7 days and 2 hours left (DST slack)', 7 * DAY + 2 * HOUR, 'DAYS_7'],
    ['exactly 7 days left', 7 * DAY, 'DAYS_7'],
    ['6 days and 1 ms left', 6 * DAY + 1, 'DAYS_7'],
    ['exactly 6 days left', 6 * DAY, null],
    ['3 days left', 3 * DAY, null],
    ['1 day and 2 hours and 1 ms left', DAY + 2 * HOUR + 1, null],
    ['exactly 1 day and 2 hours left (DST slack)', DAY + 2 * HOUR, 'DAYS_1'],
    ['1 day and 1 ms left', DAY + 1, 'DAYS_1'],
    ['exactly 1 day left', DAY, 'DAYS_1'],
    ['1 ms left', 1, 'DAYS_1'],
    ['exactly at the trial end', 0, 'ENDED'],
    ['23 hours after the end', -23 * HOUR, 'ENDED'],
    ['1 day after the end (missed run catch-up)', -DAY, 'ENDED'],
    ['3 days minus 1 ms after the end', -3 * DAY + 1, 'ENDED'],
    ['exactly 3 days after the end', -3 * DAY, null],
    ['a week after the end', -7 * DAY, null],
  ])('%s → %p', (_label, remaining, expected) => {
    expect(dueTrialReminder(at(remaining as number), now)).toBe(expected);
  });

  it('hits every window for every trial end when one daily run is 25 hours late (autumn DST)', () => {
    // Runs at 09:00 local: 24h apart, except one 25h gap.
    const runs: Date[] = [];
    let t = now.getTime();
    for (let i = 0; i < 20; i++) {
      runs.push(new Date(t));
      t += i === 9 ? 25 * HOUR : DAY;
    }
    // Trial ends whose three windows lie fully inside the run schedule.
    for (
      let end = now.getTime() + 8 * DAY;
      end <= runs[19].getTime() - 3 * DAY;
      end += 15 * 60 * 1000
    ) {
      const kinds = new Set(runs.map((run) => dueTrialReminder(new Date(end), run)));
      expect([...kinds].filter(Boolean).sort()).toEqual(['DAYS_1', 'DAYS_7', 'ENDED']);
    }
  });
});
