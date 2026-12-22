jest.mock('@react-pdf/renderer', () => ({ renderToBuffer: jest.fn() }));
jest.mock('@opencoop/pdf-templates', () => ({}));

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@opencoop/database';
import { AppUrlService } from '../../common/urls/app-url.service';
import { AuditService } from '../audit/audit.service';
import { MessagesService } from '../messages/messages.service';
import { ShareholdersService } from '../shareholders/shareholders.service';
import { AdminController } from './admin.controller';
import {
  cleanupTestCoops,
  createTestCoop,
  createTestPrisma,
  describeDb,
} from '../../test-utils/test-db';

/**
 * Body ids on coop A's admin routes that name a row of coop B (TE-32, the findings the
 * cross-tenant contract test recorded):
 * - POST conversations and POST conversations/:id/messages with existingDocumentIds;
 * - PUT shareholders/:id with registeredByUserId.
 * Each is refused, writes nothing, and the error names nothing of coop B.
 */
describeDb('Cross-tenant ids in admin request bodies (database)', () => {
  let prisma: PrismaClient;
  let controller: AdminController;
  const USER_DOMAIN = '@dbtest-xtenant-refs.invalid';
  const req = { ip: '127.0.0.1', headers: {} } as any;

  let coopA: { id: string };
  let coopB: { id: string };
  let actorId: string;
  let memberA: { id: string };
  let docA: { id: string };
  let docB: { id: string };
  let userA: { id: string };
  let userB: { id: string };
  let sentConvA: { id: string };

  const admin = () =>
    ({
      id: actorId,
      role: 'COOP_ADMIN',
      coopPermissions: {
        [coopA.id]: {
          canManageMessages: true,
          canManageShareholders: true,
          canViewVolunteers: true,
          canViewPII: true,
        },
      },
    }) as any;

  const attachmentsOf = (documentId: string) =>
    prisma.messageAttachment.count({ where: { shareholderDocumentId: documentId } });

  beforeAll(async () => {
    prisma = createTestPrisma();
    await cleanupTestCoops(prisma);
    await prisma.user.deleteMany({ where: { email: { endsWith: USER_DOMAIN } } });

    actorId = (
      await prisma.user.create({ data: { email: `admin${USER_DOMAIN}`, role: 'COOP_ADMIN' } })
    ).id;
    userA = await prisma.user.create({
      data: { email: `parent-a${USER_DOMAIN}`, role: 'SHAREHOLDER' },
    });
    userB = await prisma.user.create({
      data: { email: `parent-b${USER_DOMAIN}`, role: 'SHAREHOLDER' },
    });

    const audit = new AuditService(prisma as any);
    const messages = new MessagesService(
      prisma as any,
      audit,
      { send: jest.fn().mockResolvedValue(undefined) } as any,
      {} as any,
      new AppUrlService(),
    );
    const shareholders = new ShareholdersService(prisma as any, audit, {
      add: jest.fn().mockResolvedValue(undefined),
    } as any);
    controller = Object.create(AdminController.prototype);
    (controller as any).messagesService = messages;
    (controller as any).shareholdersService = shareholders;
    (controller as any).prisma = prisma;

    coopA = await createTestCoop(prisma);
    coopB = await createTestCoop(prisma);
    memberA = await prisma.shareholder.create({
      data: {
        coopId: coopA.id,
        type: 'MINOR',
        status: 'ACTIVE',
        memberNumber: 71,
        firstName: 'Mila',
        lastName: 'Aerts',
        birthDate: new Date('2018-03-01'),
      },
    });
    await prisma.shareholder.create({
      data: {
        coopId: coopA.id,
        type: 'INDIVIDUAL',
        status: 'ACTIVE',
        memberNumber: 72,
        userId: userA.id,
      },
    });
    const memberB = await prisma.shareholder.create({
      data: {
        coopId: coopB.id,
        type: 'INDIVIDUAL',
        status: 'ACTIVE',
        memberNumber: 73,
        userId: userB.id,
      },
    });
    docA = await prisma.shareholderDocument.create({
      data: { shareholderId: memberA.id, type: 'SHARE_CERTIFICATE', filePath: 'a.pdf' },
    });
    docB = await prisma.shareholderDocument.create({
      data: { shareholderId: memberB.id, type: 'SHARE_CERTIFICATE', filePath: 'b.pdf' },
    });
    sentConvA = await prisma.conversation.create({
      data: {
        coopId: coopA.id,
        subject: 'Sent',
        type: 'BROADCAST',
        status: 'SENT',
        createdById: actorId,
      },
    });
  });

  afterAll(async () => {
    await cleanupTestCoops(prisma);
    await prisma.auditLog.deleteMany({ where: { actorId } });
    await prisma.user.deleteMany({ where: { email: { endsWith: USER_DOMAIN } } });
    await prisma.$disconnect();
  });

  describe('POST conversations', () => {
    const draft = (existingDocumentIds: string[]) =>
      ({
        type: 'BROADCAST',
        subject: 'Draft',
        body: 'Hallo',
        status: 'DRAFT',
        existingDocumentIds,
      }) as any;

    it('refuses a coop B document and creates no conversation or attachment', async () => {
      const before = await prisma.conversation.count({ where: { coopId: coopA.id } });
      const err = await controller
        .createConversation(coopA.id, admin(), req, draft([docA.id, docB.id]))
        .catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(JSON.stringify(err.getResponse())).not.toContain(docB.id);
      expect(await prisma.conversation.count({ where: { coopId: coopA.id } })).toBe(before);
      expect(await attachmentsOf(docB.id)).toBe(0);
    });

    it('refuses an id that does not exist the same way', async () => {
      await expect(
        controller.createConversation(coopA.id, admin(), req, draft(['no-such-document'])),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("attaches coop A's own document", async () => {
      const conv = await controller.createConversation(
        coopA.id,
        admin(),
        req,
        draft([docA.id, docA.id]),
      );
      const attachments = await prisma.messageAttachment.findMany({
        where: { message: { conversationId: conv.id } },
      });
      expect(attachments.map((a) => a.shareholderDocumentId)).toEqual([docA.id, docA.id]);
    });
  });

  describe('POST conversations/:conversationId/messages', () => {
    it('refuses a coop B document and adds no message', async () => {
      const before = await prisma.message.count({ where: { conversationId: sentConvA.id } });
      const err = await controller
        .replyToConversation(coopA.id, sentConvA.id, admin(), {
          body: 'Antwoord',
          existingDocumentIds: [docB.id],
        })
        .catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(JSON.stringify(err.getResponse())).not.toContain(docB.id);
      expect(await prisma.message.count({ where: { conversationId: sentConvA.id } })).toBe(before);
      expect(await attachmentsOf(docB.id)).toBe(0);
    });

    it("attaches coop A's own document", async () => {
      const msg = await controller.replyToConversation(coopA.id, sentConvA.id, admin(), {
        body: 'Antwoord',
        existingDocumentIds: [docA.id],
      });
      expect(
        await prisma.messageAttachment.count({
          where: { messageId: msg.id, shareholderDocumentId: docA.id },
        }),
      ).toBe(1);
    });
  });

  describe('PUT shareholders/:id registeredByUserId', () => {
    it('refuses a coop B user as guardian and leaves the shareholder unchanged', async () => {
      const err = await controller
        .updateShareholder(coopA.id, memberA.id, admin(), req, {
          registeredByUserId: userB.id,
        } as any)
        .catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.message).toBe('Parent/guardian user not found');
      const row = await prisma.shareholder.findUniqueOrThrow({ where: { id: memberA.id } });
      expect(row.registeredByUserId).toBeNull();
    });

    it('refuses a user linked to no coop the same way', async () => {
      const loose = await prisma.user.create({
        data: { email: `loose${USER_DOMAIN}`, role: 'SHAREHOLDER' },
      });
      await expect(
        controller.updateShareholder(coopA.id, memberA.id, admin(), req, {
          registeredByUserId: loose.id,
        } as any),
      ).rejects.toThrow('Parent/guardian user not found');
    });

    it("accepts the user of one of coop A's shareholders", async () => {
      await controller.updateShareholder(coopA.id, memberA.id, admin(), req, {
        registeredByUserId: userA.id,
      } as any);
      const row = await prisma.shareholder.findUniqueOrThrow({ where: { id: memberA.id } });
      expect(row.registeredByUserId).toBe(userA.id);
    });
  });
});
