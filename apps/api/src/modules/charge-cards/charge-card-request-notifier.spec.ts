import { ChargeCardRequestNotifier, RequestedCard } from './charge-card-request-notifier';

const card: RequestedCard = {
  id: 'card-1',
  coopId: 'coop-1',
  label: 'Auto werk',
  requestedAt: new Date('2026-12-14T10:05:00.000Z'),
};

function coop(overrides: Record<string, unknown> = {}) {
  return {
    id: 'coop-1',
    name: 'Zonnecoop Test',
    active: true,
    plan: 'PROFESSIONAL',
    billingMode: 'STRIPE',
    trialEndsAt: null,
    customDomain: null,
    customDomainStatus: null,
    subscription: null,
    chargeCardRequestNotificationsEnabled: true,
    channels: [{ logoUrl: '/uploads/logos/logo.png' }],
    ...overrides,
  };
}

describe('ChargeCardRequestNotifier', () => {
  let prisma: any;
  let email: { sendChargeCardRequestNotice: jest.Mock };
  let urls: { forCoop: jest.Mock };
  let notifier: ChargeCardRequestNotifier;

  beforeEach(() => {
    prisma = {
      coop: { findUnique: jest.fn().mockResolvedValue(coop()) },
      chargeCardNotificationRecipient: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'r-1', email: 'one@example.com' },
          { id: 'r-2', email: 'two@example.com' },
        ]),
      },
      chargeCardNotificationDelivery: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    email = { sendChargeCardRequestNotice: jest.fn().mockResolvedValue({ id: 'log-1' }) };
    urls = { forCoop: jest.fn().mockReturnValue('https://opencoop.test') };
    notifier = new ChargeCardRequestNotifier(prisma, email as any, urls as any);
  });

  it('queues one notice per enabled recipient with only coop name, label, time, link and logo', async () => {
    await expect(notifier.notifyRequested(card)).resolves.toBe(2);

    expect(prisma.chargeCardNotificationRecipient.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { coopId: 'coop-1', enabled: true } }),
    );
    expect(email.sendChargeCardRequestNotice).toHaveBeenCalledTimes(2);
    const expected = {
      coopName: 'Zonnecoop Test',
      cardLabel: 'Auto werk',
      requestedAt: '2026-12-14T10:05:00.000Z',
      dashboardUrl: 'https://opencoop.test/nl/dashboard/admin/charge-cards',
      logoUrl: 'https://opencoop.test/uploads/logos/logo.png',
    };
    expect(email.sendChargeCardRequestNotice).toHaveBeenNthCalledWith(
      1,
      'coop-1',
      'one@example.com',
      expected,
    );
    expect(email.sendChargeCardRequestNotice).toHaveBeenNthCalledWith(
      2,
      'coop-1',
      'two@example.com',
      expected,
    );
    // Claim first, then record the email log id.
    expect(prisma.chargeCardNotificationDelivery.createMany).toHaveBeenCalledWith({
      data: [{ coopId: 'coop-1', chargeCardId: 'card-1', recipientId: 'r-1' }],
      skipDuplicates: true,
    });
    expect(prisma.chargeCardNotificationDelivery.update).toHaveBeenCalledWith({
      where: { chargeCardId_recipientId: { chargeCardId: 'card-1', recipientId: 'r-1' } },
      data: { emailLogId: 'log-1' },
    });
  });

  it('sends nothing when the coop switched the notices off', async () => {
    prisma.coop.findUnique.mockResolvedValue(
      coop({ chargeCardRequestNotificationsEnabled: false }),
    );
    await expect(notifier.notifyRequested(card)).resolves.toBe(0);
    expect(prisma.chargeCardNotificationRecipient.findMany).not.toHaveBeenCalled();
    expect(email.sendChargeCardRequestNotice).not.toHaveBeenCalled();
  });

  it('sends nothing when the coop has no enabled recipients', async () => {
    prisma.chargeCardNotificationRecipient.findMany.mockResolvedValue([]);
    await expect(notifier.notifyRequested(card)).resolves.toBe(0);
    expect(email.sendChargeCardRequestNotice).not.toHaveBeenCalled();
  });

  it('dedupes: a recipient already notified for this card gets no second mail', async () => {
    prisma.chargeCardNotificationDelivery.createMany
      .mockResolvedValueOnce({ count: 0 }) // r-1 already has a delivery row
      .mockResolvedValueOnce({ count: 1 });
    await expect(notifier.notifyRequested(card)).resolves.toBe(1);
    expect(email.sendChargeCardRequestNotice).toHaveBeenCalledTimes(1);
    expect(email.sendChargeCardRequestNotice).toHaveBeenCalledWith(
      'coop-1',
      'two@example.com',
      expect.anything(),
    );
  });

  it('does not throw when queueing fails, releases that claim and still sends to the others', async () => {
    email.sendChargeCardRequestNotice
      .mockRejectedValueOnce(new Error('redis down'))
      .mockResolvedValueOnce({ id: 'log-2' });

    await expect(notifier.notifyRequested(card)).resolves.toBe(1);
    expect(prisma.chargeCardNotificationDelivery.deleteMany).toHaveBeenCalledWith({
      where: { chargeCardId: 'card-1', recipientId: 'r-1', emailLogId: null },
    });
    expect(email.sendChargeCardRequestNotice).toHaveBeenCalledTimes(2);
  });

  it('does not throw when the database fails', async () => {
    prisma.coop.findUnique.mockRejectedValue(new Error('db down'));
    await expect(notifier.notifyRequested(card)).resolves.toBe(0);
  });

  it('does not throw when the claim insert fails', async () => {
    prisma.chargeCardNotificationDelivery.createMany.mockRejectedValue(new Error('db down'));
    await expect(notifier.notifyRequested(card)).resolves.toBe(0);
    expect(email.sendChargeCardRequestNotice).not.toHaveBeenCalled();
  });

  it('keeps an absolute logo URL and sends no logo when the coop has none', async () => {
    prisma.coop.findUnique.mockResolvedValueOnce(
      coop({ channels: [{ logoUrl: 'https://cdn.example.com/l.png' }] }),
    );
    await notifier.notifyRequested(card);
    expect(email.sendChargeCardRequestNotice.mock.calls[0][2].logoUrl).toBe(
      'https://cdn.example.com/l.png',
    );

    email.sendChargeCardRequestNotice.mockClear();
    prisma.coop.findUnique.mockResolvedValueOnce(coop({ channels: [] }));
    await notifier.notifyRequested(card);
    expect(email.sendChargeCardRequestNotice.mock.calls[0][2].logoUrl).toBeNull();
  });

  it('builds the link on the coop URL (custom domain when active)', async () => {
    urls.forCoop.mockReturnValue('https://laden.example.com');
    await notifier.notifyRequested(card);
    expect(urls.forCoop).toHaveBeenCalledWith(expect.objectContaining({ id: 'coop-1' }));
    expect(email.sendChargeCardRequestNotice.mock.calls[0][2].dashboardUrl).toBe(
      'https://laden.example.com/nl/dashboard/admin/charge-cards',
    );
  });
});
