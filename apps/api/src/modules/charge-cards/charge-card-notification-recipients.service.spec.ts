import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@opencoop/database';
import {
  ChargeCardNotificationRecipientsService,
  MAX_CHARGE_CARD_NOTIFICATION_RECIPIENTS,
  normaliseRecipientEmail,
} from './charge-card-notification-recipients.service';

const created = new Date('2026-12-14T10:00:00.000Z');

function codeOf(promise: Promise<unknown>) {
  return promise.then(
    () => 'resolved',
    (err) => (err.getResponse?.() as { code?: string })?.code ?? err.constructor.name,
  );
}

describe('ChargeCardNotificationRecipientsService', () => {
  let prisma: any;
  let audit: { log: jest.Mock };
  let service: ChargeCardNotificationRecipientsService;

  beforeEach(() => {
    prisma = {
      coop: {
        findUnique: jest.fn().mockResolvedValue({ chargeCardRequestNotificationsEnabled: true }),
        update: jest.fn().mockResolvedValue({}),
      },
      chargeCardNotificationRecipient: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(({ data }: any) =>
          Promise.resolve({ id: 'r-1', email: data.email, enabled: true, createdAt: created }),
        ),
        update: jest.fn(),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn((cb: (tx: unknown) => unknown) => cb(prisma)),
    };
    audit = { log: jest.fn().mockResolvedValue(undefined) };
    service = new ChargeCardNotificationRecipientsService(prisma, audit as any);
  });

  it('normalises addresses: trimmed and lower-case', () => {
    expect(normaliseRecipientEmail('  Meldingen@Example.COM ')).toBe('meldingen@example.com');
    expect(normaliseRecipientEmail(undefined)).toBe('');
  });

  describe('get', () => {
    it('returns the switch, the limit and the recipients of this coop only', async () => {
      prisma.chargeCardNotificationRecipient.findMany.mockResolvedValue([
        { id: 'r-1', email: 'a@example.com', enabled: true, createdAt: created },
      ]);
      await expect(service.get('coop-1')).resolves.toEqual({
        enabled: true,
        maxRecipients: 10,
        recipients: [
          { id: 'r-1', email: 'a@example.com', enabled: true, createdAt: created.toISOString() },
        ],
      });
      expect(prisma.chargeCardNotificationRecipient.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { coopId: 'coop-1' } }),
      );
    });

    it('404s for an unknown coop', async () => {
      prisma.coop.findUnique.mockResolvedValue(null);
      await expect(service.get('nope')).rejects.toThrow(NotFoundException);
    });
  });

  describe('add', () => {
    it('stores the address lower-cased with the creating admin, and audits it', async () => {
      const row = await service.add('coop-1', ' Meldingen@Example.com ', 'admin-1');
      expect(row).toEqual({
        id: 'r-1',
        email: 'meldingen@example.com',
        enabled: true,
        createdAt: created.toISOString(),
      });
      expect(prisma.chargeCardNotificationRecipient.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { coopId: 'coop-1', email: 'meldingen@example.com', createdBy: 'admin-1' },
        }),
      );
      expect(prisma.$queryRaw).toHaveBeenCalled(); // coop row lock for the limit
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({ entity: 'ChargeCardNotificationRecipient', action: 'CREATE' }),
        prisma,
      );
    });

    it.each([
      ['', 'EMAIL_REQUIRED'],
      ['   ', 'EMAIL_REQUIRED'],
      ['not-an-address', 'INVALID_EMAIL'],
      ['a@b', 'INVALID_EMAIL'],
      [`${'x'.repeat(250)}@example.com`, 'INVALID_EMAIL'],
    ])('refuses %j with %s', async (input, code) => {
      await expect(codeOf(service.add('coop-1', input, 'admin-1'))).resolves.toBe(code);
      expect(prisma.chargeCardNotificationRecipient.create).not.toHaveBeenCalled();
    });

    it(`refuses the ${MAX_CHARGE_CARD_NOTIFICATION_RECIPIENTS + 1}th recipient with RECIPIENT_LIMIT`, async () => {
      prisma.chargeCardNotificationRecipient.count.mockResolvedValue(10);
      const err = await service.add('coop-1', 'eleven@example.com', 'admin-1').catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.getResponse().code).toBe('RECIPIENT_LIMIT');
      expect(prisma.chargeCardNotificationRecipient.create).not.toHaveBeenCalled();
    });

    it('turns the unique index (coopId, email) into 409 DUPLICATE_RECIPIENT', async () => {
      prisma.chargeCardNotificationRecipient.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }),
      );
      const err = await service.add('coop-1', 'dup@example.com', 'admin-1').catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse().code).toBe('DUPLICATE_RECIPIENT');
    });
  });

  describe('setEnabled (coop switch)', () => {
    it('updates the coop and audits a change', async () => {
      await service.setEnabled('coop-1', false, 'admin-1');
      expect(prisma.coop.update).toHaveBeenCalledWith({
        where: { id: 'coop-1' },
        data: { chargeCardRequestNotificationsEnabled: false },
      });
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          changes: [
            { field: 'chargeCardRequestNotificationsEnabled', oldValue: true, newValue: false },
          ],
        }),
      );
    });
  });

  describe('setRecipientEnabled and remove', () => {
    it('404s for a recipient of another coop (lookup is scoped by coopId)', async () => {
      prisma.chargeCardNotificationRecipient.findFirst.mockResolvedValue(null);
      await expect(service.setRecipientEnabled('coop-1', 'r-b', false, 'a')).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.remove('coop-1', 'r-b', 'a')).rejects.toThrow(NotFoundException);
      expect(prisma.chargeCardNotificationRecipient.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'r-b', coopId: 'coop-1' } }),
      );
      expect(prisma.chargeCardNotificationRecipient.update).not.toHaveBeenCalled();
      expect(prisma.chargeCardNotificationRecipient.deleteMany).not.toHaveBeenCalled();
    });

    it('toggles one recipient through the (coopId, id) key', async () => {
      prisma.chargeCardNotificationRecipient.findFirst.mockResolvedValue({
        id: 'r-1',
        email: 'a@example.com',
        enabled: true,
        createdAt: created,
      });
      prisma.chargeCardNotificationRecipient.update.mockResolvedValue({
        id: 'r-1',
        email: 'a@example.com',
        enabled: false,
        createdAt: created,
      });
      const row = await service.setRecipientEnabled('coop-1', 'r-1', false, 'admin-1');
      expect(row.enabled).toBe(false);
      expect(prisma.chargeCardNotificationRecipient.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { coopId_id: { coopId: 'coop-1', id: 'r-1' } } }),
      );
    });

    it('removes a recipient scoped by coopId and audits the address', async () => {
      prisma.chargeCardNotificationRecipient.findFirst.mockResolvedValue({
        email: 'a@example.com',
      });
      await service.remove('coop-1', 'r-1', 'admin-1');
      expect(prisma.chargeCardNotificationRecipient.deleteMany).toHaveBeenCalledWith({
        where: { id: 'r-1', coopId: 'coop-1' },
      });
      expect(audit.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'DELETE',
          changes: [{ field: 'email', oldValue: 'a@example.com', newValue: null }],
        }),
      );
    });
  });
});
