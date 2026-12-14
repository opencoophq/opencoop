import { randomBytes } from 'crypto';
import { PrismaClient } from '@opencoop/database';
import { AppUrlService } from '../../common/urls/app-url.service';
import { EmailService } from '../email/email.service';
import { OgmService } from '../ogm/ogm.service';
import { ChargeCardRequestNotifier } from './charge-card-request-notifier';
import { ChargeCardsService } from './charge-cards.service';
import {
  cleanupTestCoops,
  createTestChargeCard,
  createTestCoop,
  createTestPrisma,
  createTestShareholder,
  describeDb,
} from '../../test-utils/test-db';

describeDb('charge card request notifications (database)', () => {
  let prisma: PrismaClient;
  let queue: { add: jest.Mock };
  let notifier: ChargeCardRequestNotifier;
  let cards: ChargeCardsService;
  const userIds: string[] = [];

  beforeAll(async () => {
    prisma = createTestPrisma();
    await cleanupTestCoops(prisma);
  });

  afterAll(async () => {
    await cleanupTestCoops(prisma);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  beforeEach(() => {
    queue = { add: jest.fn().mockResolvedValue({ id: 'job' }) };
    const email = new EmailService(prisma as any, queue as any);
    notifier = new ChargeCardRequestNotifier(prisma as any, email, new AppUrlService());
    cards = new ChargeCardsService(
      prisma as any,
      new OgmService(prisma as any),
      // The existing coop notice (coopEmail) is not under test here.
      { sendChargeCardCoopNotice: jest.fn().mockResolvedValue(undefined) } as any,
      notifier,
    );
  });

  async function coopWithMember() {
    const coop = await createTestCoop(prisma, { chargeCardsEnabled: true });
    const user = await prisma.user.create({
      data: { email: `ccn-${randomBytes(6).toString('hex')}@dbtest.invalid` },
    });
    userIds.push(user.id);
    const sh = await createTestShareholder(prisma, coop.id);
    await prisma.shareholder.update({ where: { id: sh.id }, data: { userId: user.id } });
    return { coop, user, sh };
  }

  const queuedTo = () => queue.add.mock.calls.map(([, job]) => job.to).sort();

  it('emails every enabled recipient once when a card is requested, and nobody of another coop', async () => {
    const { coop, user, sh } = await coopWithMember();
    const other = await createTestCoop(prisma);
    await prisma.chargeCardNotificationRecipient.createMany({
      data: [
        { coopId: coop.id, email: 'one@example.com' },
        { coopId: coop.id, email: 'two@example.com' },
        { coopId: coop.id, email: 'off@example.com', enabled: false },
        { coopId: other.id, email: 'other-coop@example.com' },
      ],
    });

    const { card } = await cards.request(sh.id, user.id, { label: 'Auto werk' });

    expect(queuedTo()).toEqual(['one@example.com', 'two@example.com']);
    const job = queue.add.mock.calls[0][1];
    expect(job).toMatchObject({
      coopId: coop.id,
      templateKey: 'charge-card-request-notice',
      subject: 'Nieuwe laadpasaanvraag bij DB test coop',
      templateData: { cardLabel: 'Auto werk', coopName: 'DB test coop' },
    });
    expect(job.templateData.dashboardUrl).toMatch(/\/nl\/dashboard\/admin\/charge-cards$/);
    // GDPR: only coop name, label, time, link and logo; no shareholder data in the job.
    expect(Object.keys(job.templateData).sort()).toEqual(
      ['cardLabel', 'coopName', 'dashboardUrl', 'logoUrl', 'requestedAt'].sort(),
    );
    const serialised = JSON.stringify(job);
    expect(serialised).not.toContain(sh.id);
    expect(serialised).not.toContain(user.email);
    expect(serialised).not.toContain(card.ogmCode);

    const deliveries = await prisma.chargeCardNotificationDelivery.findMany({
      where: { chargeCardId: card.id },
    });
    expect(deliveries).toHaveLength(2);
    expect(deliveries.every((d) => d.coopId === coop.id && d.emailLogId)).toBe(true);
    const logs = await prisma.emailLog.findMany({
      where: { id: { in: deliveries.map((d) => d.emailLogId!) } },
    });
    expect(logs.map((l) => l.templateKey)).toEqual([
      'charge-card-request-notice',
      'charge-card-request-notice',
    ]);
  });

  it('dedupes: running the trigger again for the same request sends nothing more', async () => {
    const { coop, user, sh } = await coopWithMember();
    await prisma.chargeCardNotificationRecipient.create({
      data: { coopId: coop.id, email: 'once@example.com' },
    });
    const { card } = await cards.request(sh.id, user.id, {});
    const row = await prisma.chargeCard.findUniqueOrThrow({ where: { id: card.id } });

    await expect(notifier.notifyRequested(row)).resolves.toBe(0);
    await expect(
      Promise.all([notifier.notifyRequested(row), notifier.notifyRequested(row)]),
    ).resolves.toEqual([0, 0]);

    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(
      await prisma.chargeCardNotificationDelivery.count({ where: { chargeCardId: card.id } }),
    ).toBe(1);
  });

  it('two concurrent first runs for one request send exactly one mail per recipient', async () => {
    const { coop, sh } = await coopWithMember();
    await prisma.chargeCardNotificationRecipient.create({
      data: { coopId: coop.id, email: 'race@example.com' },
    });
    const card = await createTestChargeCard(prisma, coop.id, sh.id);
    const sent = await Promise.all([
      notifier.notifyRequested(card),
      notifier.notifyRequested(card),
      notifier.notifyRequested(card),
    ]);
    expect(sent.reduce((a, b) => a + b, 0)).toBe(1);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('a mail failure does not block or fail the request, and a later retry still sends', async () => {
    const { coop, user, sh } = await coopWithMember();
    await prisma.chargeCardNotificationRecipient.create({
      data: { coopId: coop.id, email: 'flaky@example.com' },
    });
    queue.add.mockRejectedValueOnce(new Error('redis down'));

    const result = await cards.request(sh.id, user.id, { label: 'Thuis' });

    expect(result.card.status).toBe('REQUESTED');
    expect(await prisma.chargeCard.count({ where: { id: result.card.id } })).toBe(1);
    // The failed claim was released.
    expect(
      await prisma.chargeCardNotificationDelivery.count({
        where: { chargeCardId: result.card.id },
      }),
    ).toBe(0);

    const row = await prisma.chargeCard.findUniqueOrThrow({ where: { id: result.card.id } });
    await expect(notifier.notifyRequested(row)).resolves.toBe(1);
    expect(queue.add).toHaveBeenCalledTimes(2);
  });

  it('sends nothing when the coop switched the notices off', async () => {
    const { coop, user, sh } = await coopWithMember();
    await prisma.coop.update({
      where: { id: coop.id },
      data: { chargeCardRequestNotificationsEnabled: false },
    });
    await prisma.chargeCardNotificationRecipient.create({
      data: { coopId: coop.id, email: 'muted@example.com' },
    });
    await cards.request(sh.id, user.id, {});
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('does not notify on a new shareholder or on a re-enable request', async () => {
    const { coop, user, sh } = await coopWithMember();
    await prisma.chargeCardNotificationRecipient.create({
      data: { coopId: coop.id, email: 'quiet@example.com' },
    });
    await createTestShareholder(prisma, coop.id);
    const active = await createTestChargeCard(prisma, coop.id, sh.id, { status: 'ACTIVE' });
    await cards.requestReenable(sh.id, user.id, active.id);
    expect(queue.add).not.toHaveBeenCalled();
  });

  describe('database constraints', () => {
    it('stores addresses lower-case only, unique per coop', async () => {
      const coop = await createTestCoop(prisma);
      await expect(
        prisma.chargeCardNotificationRecipient.create({
          data: { coopId: coop.id, email: 'Upper@Example.com' },
        }),
      ).rejects.toThrow(/charge_card_notification_recipients_email_lowercase/);
      await prisma.chargeCardNotificationRecipient.create({
        data: { coopId: coop.id, email: 'same@example.com' },
      });
      await expect(
        prisma.chargeCardNotificationRecipient.create({
          data: { coopId: coop.id, email: 'same@example.com' },
        }),
      ).rejects.toMatchObject({ code: 'P2002' });
    });

    it('refuses a delivery that pairs a card or recipient of another coop (composite FK)', async () => {
      const { coop: a, sh } = await coopWithMember();
      const b = await createTestCoop(prisma);
      const cardA = await createTestChargeCard(prisma, a.id, sh.id);
      const recipientA = await prisma.chargeCardNotificationRecipient.create({
        data: { coopId: a.id, email: 'a@example.com' },
      });
      const recipientB = await prisma.chargeCardNotificationRecipient.create({
        data: { coopId: b.id, email: 'b@example.com' },
      });

      // Card of A, recipient of B, row in A.
      await expect(
        prisma.$executeRaw`INSERT INTO "charge_card_notification_deliveries" ("id", "coopId", "chargeCardId", "recipientId")
          VALUES (${'x1-' + cardA.id}, ${a.id}, ${cardA.id}, ${recipientB.id})`,
      ).rejects.toThrow(/charge_card_notification_deliveries_coopId_recipientId_fkey/);
      // Row in B pointing at A's card.
      await expect(
        prisma.$executeRaw`INSERT INTO "charge_card_notification_deliveries" ("id", "coopId", "chargeCardId", "recipientId")
          VALUES (${'x2-' + cardA.id}, ${b.id}, ${cardA.id}, ${recipientB.id})`,
      ).rejects.toThrow(/charge_card_notification_deliveries_coopId_chargeCardId_fkey/);
      // Same coop: fine.
      await expect(
        prisma.$executeRaw`INSERT INTO "charge_card_notification_deliveries" ("id", "coopId", "chargeCardId", "recipientId")
          VALUES (${'x3-' + cardA.id}, ${a.id}, ${cardA.id}, ${recipientA.id})`,
      ).resolves.toBe(1);
    });
  });
});
