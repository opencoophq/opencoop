import { Test } from '@nestjs/testing';
import { ConflictException } from '@nestjs/common';
import { MessagesScheduler } from './messages.scheduler';
import { MessagesService } from './messages.service';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { BillingService } from '../billing/billing.service';
import { ViesService } from '../billing/vies.service';
import { AppUrlService } from '../../common/urls/app-url.service';
import { CoopPermissionsService } from '../../common/utils/coop-permissions';
import { AuditService } from '../audit/audit.service';
import { HostResolverService } from '../hosts/host-resolver.service';

describe('MessagesScheduler', () => {
  let scheduler: MessagesScheduler;
  const prisma = {
    conversation: { findMany: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    coopAdmin: { findMany: jest.fn() },
    coop: { findUnique: jest.fn() },
  };
  const messages = { send: jest.fn() };
  const email = { send: jest.fn() };
  const billing = { isReadOnly: jest.fn() };
  const coopPermissions = { permissionsWithRole: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        MessagesScheduler,
        { provide: PrismaService, useValue: prisma },
        { provide: MessagesService, useValue: messages },
        { provide: EmailService, useValue: email },
        { provide: BillingService, useValue: billing },
        { provide: CoopPermissionsService, useValue: coopPermissions },
      ],
    }).compile();
    scheduler = module.get(MessagesScheduler);
    jest.clearAllMocks();
    prisma.conversation.updateMany.mockResolvedValue({ count: 1 });
    billing.isReadOnly.mockResolvedValue(false);
    coopPermissions.permissionsWithRole.mockResolvedValue({
      permissions: { canManageMessages: true },
      role: 'USER',
    });
  });

  it('sends every due scheduled conversation with the scheduling user as actor', async () => {
    prisma.conversation.findMany.mockResolvedValue([
      { id: 'a', coopId: 'c', createdById: 'u1', subject: 'A', sendAttempts: 0 },
      { id: 'b', coopId: 'c', createdById: 'u2', subject: 'B', sendAttempts: 0 },
    ]);
    await scheduler.tick();
    expect(prisma.conversation.findMany).toHaveBeenCalledWith({
      where: { status: 'SCHEDULED', scheduledAt: { lte: expect.any(Date) } },
      orderBy: { scheduledAt: 'asc' },
      select: { id: true, coopId: true, createdById: true, subject: true, sendAttempts: true },
    });
    const scheduledBefore = prisma.conversation.findMany.mock.calls[0][0].where.scheduledAt.lte;
    expect(messages.send).toHaveBeenCalledWith('a', 'c', { userId: 'u1' }, { scheduledBefore });
    expect(messages.send).toHaveBeenCalledWith('b', 'c', { userId: 'u2' }, { scheduledBefore });
  });

  it('counts a failure and leaves the row scheduled', async () => {
    prisma.conversation.findMany.mockResolvedValue([
      { id: 'a', coopId: 'c', createdById: 'u1', subject: 'A', sendAttempts: 0 },
    ]);
    messages.send.mockRejectedValueOnce(new Error('smtp down'));
    await scheduler.tick();
    expect(prisma.conversation.update).toHaveBeenCalledWith({
      where: { id: 'a' },
      data: { sendAttempts: 1 },
    });
    expect(email.send).not.toHaveBeenCalled();
  });

  it('treats a successful send with notification failures as sent', async () => {
    prisma.conversation.findMany.mockResolvedValue([
      { id: 'a', coopId: 'c', createdById: 'u1', subject: 'A', sendAttempts: 0 },
    ]);
    messages.send.mockResolvedValueOnce({
      id: 'a',
      status: 'SENT',
      recipientCount: 1,
      notificationFailures: 1,
    });

    await scheduler.tick();

    expect(messages.send).toHaveBeenCalledTimes(1);
    expect(prisma.conversation.update).not.toHaveBeenCalled();
    expect(prisma.conversation.updateMany).not.toHaveBeenCalled();
    expect(email.send).not.toHaveBeenCalled();
  });

  it('reverts a read-only coop conversation without attempting to send', async () => {
    prisma.conversation.findMany.mockResolvedValue([
      { id: 'a', coopId: 'c', createdById: 'u1', subject: 'A', sendAttempts: 1 },
    ]);
    billing.isReadOnly.mockResolvedValueOnce(true);
    prisma.coop.findUnique.mockResolvedValue({ name: 'Coop', emailEnabled: true });
    prisma.coopAdmin.findMany.mockResolvedValue([{ user: { email: 'admin@x.be', name: 'Admin' } }]);

    await scheduler.tick();

    expect(messages.send).not.toHaveBeenCalled();
    expect(prisma.conversation.updateMany).toHaveBeenCalledWith({
      where: { id: 'a', status: 'SCHEDULED' },
      data: { status: 'DRAFT', scheduledAt: null },
    });
    expect(email.send).toHaveBeenCalledWith(
      expect.objectContaining({
        templateData: expect.objectContaining({
          messagePreview: expect.stringContaining("the cooperative's subscription is read-only"),
        }),
      }),
    );
    expect(prisma.conversation.update).not.toHaveBeenCalled();
  });

  it('reverts a conversation when its author lost message authority', async () => {
    prisma.conversation.findMany.mockResolvedValue([
      { id: 'a', coopId: 'c', createdById: 'u1', subject: 'A', sendAttempts: 1 },
    ]);
    coopPermissions.permissionsWithRole.mockResolvedValueOnce({
      permissions: { canManageMessages: false },
      role: 'USER',
    });
    prisma.coop.findUnique.mockResolvedValue({ name: 'Coop', emailEnabled: true });
    prisma.coopAdmin.findMany.mockResolvedValue([{ user: { email: 'admin@x.be', name: 'Admin' } }]);

    await scheduler.tick();

    expect(messages.send).not.toHaveBeenCalled();
    expect(prisma.conversation.updateMany).toHaveBeenCalledWith({
      where: { id: 'a', status: 'SCHEDULED' },
      data: { status: 'DRAFT', scheduledAt: null },
    });
    expect(email.send).toHaveBeenCalledWith(
      expect.objectContaining({
        templateData: expect.objectContaining({
          messagePreview: expect.stringContaining(
            'the sender no longer has permission to send messages',
          ),
        }),
      }),
    );
    expect(prisma.conversation.update).not.toHaveBeenCalled();
  });

  it('lets a system administrator send for a read-only coop', async () => {
    prisma.conversation.findMany.mockResolvedValue([
      { id: 'a', coopId: 'c', createdById: 'system', subject: 'A', sendAttempts: 0 },
    ]);
    coopPermissions.permissionsWithRole.mockResolvedValueOnce({
      permissions: {},
      role: 'SYSTEM_ADMIN',
    });

    await scheduler.tick();

    expect(billing.isReadOnly).not.toHaveBeenCalled();
    expect(messages.send).toHaveBeenCalledTimes(1);
    expect(prisma.conversation.updateMany).not.toHaveBeenCalled();
  });

  it('sends normally when the author remains authorized and the coop is writable', async () => {
    prisma.conversation.findMany.mockResolvedValue([
      { id: 'a', coopId: 'c', createdById: 'u1', subject: 'A', sendAttempts: 0 },
    ]);

    await scheduler.tick();

    expect(coopPermissions.permissionsWithRole).toHaveBeenCalledWith('u1', 'c');
    expect(billing.isReadOnly).toHaveBeenCalledWith('c');
    expect(messages.send).toHaveBeenCalledTimes(1);
    expect(prisma.conversation.updateMany).not.toHaveBeenCalled();
  });

  it('flips back to draft after the third failure and mails the admins', async () => {
    prisma.conversation.findMany.mockResolvedValue([
      { id: 'a', coopId: 'c', createdById: 'u1', subject: 'A', sendAttempts: 2 },
    ]);
    messages.send.mockRejectedValueOnce(new Error('smtp down'));
    prisma.coop.findUnique.mockResolvedValue({ name: 'Coop', emailEnabled: true });
    prisma.coopAdmin.findMany.mockResolvedValue([{ user: { email: 'admin@x.be', name: 'Admin' } }]);
    await scheduler.tick();
    expect(prisma.conversation.updateMany).toHaveBeenCalledWith({
      where: { id: 'a', status: 'SCHEDULED' },
      data: { status: 'DRAFT', scheduledAt: null, sendAttempts: 3 },
    });
    expect(email.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'admin@x.be',
        templateKey: 'admin-message-notification',
        templateData: expect.objectContaining({ adminName: 'Admin', messageSubject: 'A' }),
      }),
    );
  });

  it('does not revert or mail admins when the final failure happened after the send claim', async () => {
    prisma.conversation.findMany.mockResolvedValue([
      { id: 'a', coopId: 'c', createdById: 'u1', subject: 'A', sendAttempts: 2 },
    ]);
    messages.send.mockRejectedValueOnce(new Error('audit down'));
    prisma.conversation.updateMany.mockResolvedValueOnce({ count: 0 });

    await scheduler.tick();

    expect(prisma.conversation.updateMany).toHaveBeenCalledWith({
      where: { id: 'a', status: 'SCHEDULED' },
      data: { status: 'DRAFT', scheduledAt: null, sendAttempts: 3 },
    });
    expect(prisma.conversation.update).not.toHaveBeenCalled();
    expect(prisma.coop.findUnique).not.toHaveBeenCalled();
    expect(email.send).not.toHaveBeenCalled();
  });

  it('skips a conversation cancelled or rescheduled after the due snapshot', async () => {
    prisma.conversation.findMany.mockResolvedValue([
      { id: 'a', coopId: 'c', createdById: 'u1', subject: 'A', sendAttempts: 2 },
    ]);
    messages.send.mockRejectedValueOnce(new ConflictException('Conversation is no longer due'));
    await scheduler.tick();
    const scheduledBefore = prisma.conversation.findMany.mock.calls[0][0].where.scheduledAt.lte;
    expect(messages.send).toHaveBeenCalledWith('a', 'c', { userId: 'u1' }, { scheduledBefore });
    expect(prisma.conversation.update).not.toHaveBeenCalled();
    expect(email.send).not.toHaveBeenCalled();
  });

  it('keeps going when one conversation fails', async () => {
    prisma.conversation.findMany.mockResolvedValue([
      { id: 'a', coopId: 'c', createdById: 'u1', subject: 'A', sendAttempts: 0 },
      { id: 'b', coopId: 'c', createdById: 'u1', subject: 'B', sendAttempts: 0 },
    ]);
    messages.send.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce({});
    await scheduler.tick();
    expect(messages.send).toHaveBeenCalledTimes(2);
  });

  describe('with the real read-only rule (EE-75)', () => {
    const now = new Date('2026-12-02T12:00:00.000Z');
    let realBillingScheduler: MessagesScheduler;

    beforeEach(async () => {
      jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] });
      const module = await Test.createTestingModule({
        providers: [
          MessagesScheduler,
          BillingService,
          ViesService,
          AppUrlService,
          { provide: PrismaService, useValue: prisma },
          { provide: MessagesService, useValue: messages },
          { provide: EmailService, useValue: email },
          { provide: CoopPermissionsService, useValue: coopPermissions },
          { provide: AuditService, useValue: { log: jest.fn() } },
          {
            provide: HostResolverService,
            useValue: { invalidateCoop: jest.fn().mockResolvedValue(undefined) },
          },
        ],
      }).compile();
      realBillingScheduler = module.get(MessagesScheduler);
      prisma.conversation.findMany.mockResolvedValue([
        { id: 'a', coopId: 'c', createdById: 'u1', subject: 'A', sendAttempts: 0 },
      ]);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    function coopRow(over: Record<string, unknown>) {
      return {
        id: 'c',
        slug: 'c',
        plan: 'ESSENTIALS',
        billingMode: 'STRIPE',
        trialEndsAt: new Date(now.getTime() - 60_000),
        subscription: null,
        ...over,
      };
    }

    it('reverts instead of sending for a coop whose trial expired unpaid', async () => {
      prisma.coop.findUnique.mockResolvedValue(coopRow({}));

      await realBillingScheduler.tick();

      expect(messages.send).not.toHaveBeenCalled();
      expect(prisma.conversation.updateMany).toHaveBeenCalledWith({
        where: { id: 'a', status: 'SCHEDULED' },
        data: { status: 'DRAFT', scheduledAt: null },
      });
    });

    it.each([
      ['FREE', { plan: 'FREE', trialEndsAt: null }],
      ['INVOICE', { plan: 'PROFESSIONAL', billingMode: 'INVOICE', trialEndsAt: null }],
    ])('sends for a %s coop', async (_label, over) => {
      prisma.coop.findUnique.mockResolvedValue(coopRow(over));

      await realBillingScheduler.tick();

      expect(messages.send).toHaveBeenCalledTimes(1);
      expect(prisma.conversation.updateMany).not.toHaveBeenCalled();
    });
  });
});
