import { Prisma } from '@opencoop/database';
import { AppUrlService } from '../../common/urls/app-url.service';
import { TrialReminderService } from './trial-reminder.service';
import { DEMO_COOP_SLUG } from './plan-entitlements';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-12-02T08:00:00.000Z');

function uniqueViolation() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

describe('TrialReminderService (#353)', () => {
  const savedFrontendUrl = process.env.FRONTEND_URL;
  const sentKeys = new Set<string>();
  const prisma = {
    coop: { findMany: jest.fn() },
    coopAdmin: { findMany: jest.fn() },
    trialReminder: {
      // Behaves like the @@unique([coopId, kind]) index.
      create: jest.fn(async ({ data }: { data: { coopId: string; kind: string } }) => {
        const key = `${data.coopId}:${data.kind}`;
        if (sentKeys.has(key)) throw uniqueViolation();
        sentKeys.add(key);
        return { id: key, ...data };
      }),
    },
  };
  const emailService = { sendTrialReminder: jest.fn() };
  const service = new TrialReminderService(prisma as any, emailService as any, new AppUrlService());

  const coop = (extra: Record<string, unknown> = {}) => ({
    id: 'coop_1',
    name: 'Zon & Co',
    slug: 'zon',
    plan: 'ESSENTIALS',
    active: true,
    customDomain: null,
    customDomainStatus: 'NONE',
    trialEndsAt: new Date(now.getTime() + 7 * DAY),
    subscription: null,
    ...extra,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    sentKeys.clear();
    process.env.FRONTEND_URL = 'https://opencoop.be/';
    prisma.coopAdmin.findMany.mockResolvedValue([
      { user: { email: 'an@zon.be', preferredLanguage: 'fr' } },
      { user: { email: 'bart@zon.be', preferredLanguage: null } },
    ]);
  });

  afterAll(() => {
    if (savedFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = savedFrontendUrl;
  });

  it('queries only paid Stripe trial coops in the reminder range, never FREE, INVOICE or demo', async () => {
    prisma.coop.findMany.mockResolvedValue([]);

    await service.sendDueReminders(now);

    expect(prisma.coop.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          plan: { not: 'FREE' },
          billingMode: 'STRIPE',
          active: true,
          slug: { not: DEMO_COOP_SLUG },
          trialEndsAt: {
            gt: new Date(now.getTime() - 3 * DAY),
            lte: new Date(now.getTime() + 7 * DAY + 2 * 60 * 60 * 1000),
          },
        },
      }),
    );
  });

  it('sends one email per admin in their language, with the billing link', async () => {
    prisma.coop.findMany.mockResolvedValue([coop()]);

    await expect(service.sendDueReminders(now)).resolves.toBe(1);

    expect(prisma.trialReminder.create).toHaveBeenCalledWith({
      data: { coopId: 'coop_1', kind: 'DAYS_7' },
    });
    expect(emailService.sendTrialReminder).toHaveBeenCalledTimes(2);
    expect(emailService.sendTrialReminder).toHaveBeenCalledWith('coop_1', 'an@zon.be', {
      language: 'fr',
      kind: 'DAYS_7',
      coopName: 'Zon & Co',
      billingUrl: 'https://opencoop.be/fr/dashboard/admin/billing',
      trialEndsAt: coop().trialEndsAt,
    });
    expect(emailService.sendTrialReminder).toHaveBeenCalledWith('coop_1', 'bart@zon.be', {
      language: 'nl',
      kind: 'DAYS_7',
      coopName: 'Zon & Co',
      billingUrl: 'https://opencoop.be/nl/dashboard/admin/billing',
      trialEndsAt: coop().trialEndsAt,
    });
  });

  it('writes the reminder row before it queues any email', async () => {
    prisma.coop.findMany.mockResolvedValue([coop()]);
    const order: string[] = [];
    prisma.trialReminder.create.mockImplementationOnce(async ({ data }) => {
      order.push('claim');
      sentKeys.add(`${data.coopId}:${data.kind}`);
      return { id: 'x', ...data };
    });
    emailService.sendTrialReminder.mockImplementation(async () => {
      order.push('email');
    });

    await service.sendDueReminders(now);

    expect(order).toEqual(['claim', 'email', 'email']);
  });

  it('sends nothing on a second run for the same coop and kind (P2002)', async () => {
    prisma.coop.findMany.mockResolvedValue([coop()]);

    await service.sendDueReminders(now);
    await expect(service.sendDueReminders(new Date(now.getTime() + 60_000))).resolves.toBe(0);

    expect(prisma.trialReminder.create).toHaveBeenCalledTimes(2);
    expect(emailService.sendTrialReminder).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['DAYS_1', new Date(now.getTime() + 12 * 60 * 60 * 1000)],
    ['ENDED', new Date(now.getTime() - 60 * 60 * 1000)],
  ])('sends %s in its window', async (kind, trialEndsAt) => {
    prisma.coop.findMany.mockResolvedValue([coop({ trialEndsAt })]);

    await service.sendDueReminders(now);

    expect(prisma.trialReminder.create).toHaveBeenCalledWith({ data: { coopId: 'coop_1', kind } });
    expect(emailService.sendTrialReminder).toHaveBeenCalledWith(
      'coop_1',
      'an@zon.be',
      expect.objectContaining({ kind }),
    );
  });

  it('sends nothing between windows (3 days left)', async () => {
    prisma.coop.findMany.mockResolvedValue([
      coop({ trialEndsAt: new Date(now.getTime() + 3 * DAY) }),
    ]);

    await expect(service.sendDueReminders(now)).resolves.toBe(0);
    expect(prisma.trialReminder.create).not.toHaveBeenCalled();
    expect(emailService.sendTrialReminder).not.toHaveBeenCalled();
  });

  it.each([
    ['a live subscription', { status: 'PAST_DUE', stripeSubscriptionId: 'sub_1' }],
    ['an ACTIVE subscription', { status: 'ACTIVE', stripeSubscriptionId: null }],
  ])('skips a coop with %s', async (_label, subscription) => {
    prisma.coop.findMany.mockResolvedValue([coop({ subscription })]);

    await expect(service.sendDueReminders(now)).resolves.toBe(0);
    expect(prisma.trialReminder.create).not.toHaveBeenCalled();
    expect(emailService.sendTrialReminder).not.toHaveBeenCalled();
  });

  it('still reminds a coop with only the TRIALING checkout placeholder or a CANCELED subscription', async () => {
    prisma.coop.findMany.mockResolvedValue([
      coop({ id: 'coop_a', subscription: { status: 'TRIALING', stripeSubscriptionId: null } }),
      coop({ id: 'coop_b', subscription: { status: 'CANCELED', stripeSubscriptionId: 'sub_old' } }),
    ]);

    await expect(service.sendDueReminders(now)).resolves.toBe(2);
  });

  it('keeps going with the next coop when one fails', async () => {
    prisma.coop.findMany.mockResolvedValue([coop({ id: 'coop_a' }), coop({ id: 'coop_b' })]);
    prisma.trialReminder.create.mockRejectedValueOnce(new Error('db down'));

    await expect(service.sendDueReminders(now)).resolves.toBe(1);
    expect(emailService.sendTrialReminder).toHaveBeenCalledWith(
      'coop_b',
      expect.any(String),
      expect.any(Object),
    );
  });
});
