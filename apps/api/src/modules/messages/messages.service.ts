import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AppUrlService } from '../../common/urls/app-url.service';
import { AuditService } from '../audit/audit.service';
import { EmailService } from '../email/email.service';
import { AudienceService, Audience, VolunteerRecipient } from './audience.service';
import { sanitizeMessageHtml, textToMessageHtml } from './message-body';
import { CreateConversationDto } from './dto/create-conversation.dto';
import { UpdateDraftDto } from './dto/update-draft.dto';
import { CreateMessageDto } from './dto/create-message.dto';
import { AudienceDto } from './dto/audience.dto';
import { Prisma } from '@prisma/client';
import * as path from 'path';
import * as fs from 'fs';
import { resolveShareholderEmail } from '../shareholders/shareholder-email.resolver';

const MIN_SCHEDULE_LEAD_MS = 60_000;

export interface SendActor {
  userId: string;
  ip?: string;
  userAgent?: string;
}

interface SendOptions {
  shareholderIds?: string[];
  scheduledBefore?: Date;
}

@Injectable()
export class MessagesService {
  private readonly logger = new Logger(MessagesService.name);

  constructor(
    private prisma: PrismaService,
    private auditService: AuditService,
    private emailService: EmailService,
    private audienceService: AudienceService,
    private readonly urls: AppUrlService,
  ) {}

  // --- Admin methods ---

  async findAllForCoop(
    coopId: string,
    page: number = 1,
    options?: { includeVolunteers?: boolean },
  ) {
    const take = 20;
    const skip = (page - 1) * take;
    const where =
      options?.includeVolunteers === false
        ? { coopId, audienceType: { not: 'VOLUNTEERS' as const } }
        : { coopId };
    const [conversations, total] = await Promise.all([
      this.prisma.conversation.findMany({
        where,
        // Drafts and scheduled first, then most recently updated.
        orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
        skip,
        take,
        include: {
          messages: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { body: true, format: true, createdAt: true, senderType: true },
          },
          participants: {
            take: 3,
            include: {
              shareholder: {
                select: { firstName: true, lastName: true, companyName: true, type: true },
              },
            },
          },
          audienceProject: { select: { name: true } },
          _count: { select: { participants: true, messages: true } },
        },
      }),
      this.prisma.conversation.count({ where }),
    ]);
    const withCounts = await Promise.all(
      conversations.map(async (c) => {
        if (c.status === 'SENT') {
          const recipientCount =
            c.audienceType === 'VOLUNTEERS' && c.audienceVolunteerIds.length > 0
              ? c.audienceVolunteerIds.length
              : c._count.participants;
          return { ...c, recipientCount };
        }
        try {
          const recipientCount = await this.audienceService.count(coopId, this.audienceOf(c));
          return { ...c, recipientCount };
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          this.logger.warn(`Could not count recipients for conversation ${c.id}: ${reason}`);
          return { ...c, recipientCount: null };
        }
      }),
    );
    return { conversations: withCounts, total, page, totalPages: Math.ceil(total / take) };
  }

  private audienceOf(c: {
    type: 'BROADCAST' | 'DIRECT';
    audienceType: 'ALL' | 'PROJECT' | 'SELECTED' | 'VOLUNTEERS';
    audienceProjectId: string | null;
    audienceShareholderIds: string[];
    audienceVolunteerFilter?: unknown;
  }): Audience {
    if (c.type === 'DIRECT') {
      return { type: 'DIRECT', shareholderId: c.audienceShareholderIds[0] };
    }
    if (c.audienceType === 'VOLUNTEERS') {
      return {
        type: 'VOLUNTEERS',
        volunteerFilter: (c.audienceVolunteerFilter ?? {}) as Audience['volunteerFilter'],
      };
    }
    return {
      type: c.audienceType,
      projectId: c.audienceProjectId,
      shareholderIds: c.audienceShareholderIds,
    };
  }

  async findByIdForAdmin(conversationId: string, coopId: string) {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          include: { attachments: true },
        },
        participants: {
          include: {
            shareholder: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                companyName: true,
                email: true,
                type: true,
              },
            },
          },
        },
        _count: { select: { participants: true } },
      },
    });
    if (!conversation || conversation.coopId !== coopId) {
      throw new NotFoundException('Conversation not found');
    }
    return conversation;
  }

  async createConversation(
    coopId: string,
    dto: CreateConversationDto,
    userId: string,
    ip?: string,
    userAgent?: string,
    origin?: { apiKeyId?: string },
  ) {
    if (dto.type === 'DIRECT' && !dto.shareholderId) {
      throw new BadRequestException('shareholderId is required for DIRECT conversations');
    }
    const format = dto.format ?? 'TEXT';
    const body = format === 'HTML' ? sanitizeMessageHtml(dto.body) : dto.body;
    if (!body) throw new BadRequestException('Message body is empty');
    await this.assertDocumentsInCoop(coopId, dto.existingDocumentIds);

    const audience: AudienceDto =
      dto.type === 'DIRECT'
        ? { type: 'SELECTED', shareholderIds: [dto.shareholderId!] }
        : (dto.audience ?? { type: 'ALL' });
    if (audience.type === 'PROJECT' && !audience.projectId) {
      throw new BadRequestException('projectId is required for a PROJECT audience');
    }
    const sendsImmediately = (dto.status ?? 'SENT') === 'SENT';
    if (audience.type === 'PROJECT' && !sendsImmediately) {
      await this.audienceService.assertProjectBelongsToCoop(coopId, audience.projectId!);
    }
    let shareholderIds: string[] | undefined;
    if (sendsImmediately && audience.type === 'VOLUNTEERS') {
      const delivery = await this.audienceService.resolveVolunteerDelivery(
        coopId,
        audience.volunteerFilter,
      );
      if (delivery.recipients.length === 0) {
        throw new BadRequestException({ code: 'EMPTY_AUDIENCE', message: 'No recipients' });
      }
    } else if (sendsImmediately) {
      const resolved = await this.audienceService.resolve(
        coopId,
        dto.type === 'DIRECT' ? { type: 'DIRECT', shareholderId: dto.shareholderId } : audience,
      );
      if (resolved.shareholderIds.length === 0) {
        throw new BadRequestException({ code: 'EMPTY_AUDIENCE', message: 'No recipients' });
      }
      shareholderIds = resolved.shareholderIds;
    }

    const conversation = await this.prisma.$transaction(async (tx) => {
      const conv = await tx.conversation.create({
        data: {
          coopId,
          subject: dto.subject,
          type: dto.type,
          createdById: userId,
          status: 'DRAFT',
          audienceType: audience.type,
          audienceProjectId: audience.type === 'PROJECT' ? audience.projectId! : null,
          audienceShareholderIds:
            audience.type === 'SELECTED' ? (audience.shareholderIds ?? []) : [],
          audienceVolunteerFilter:
            audience.type === 'VOLUNTEERS'
              ? ((audience.volunteerFilter ?? {}) as Prisma.InputJsonValue)
              : Prisma.JsonNull,
          createdByApiKeyId: origin?.apiKeyId ?? null,
        },
      });

      const message = await tx.message.create({
        data: { conversationId: conv.id, senderType: 'ADMIN', senderId: userId, body, format },
      });

      if (dto.existingDocumentIds?.length) {
        await tx.messageAttachment.createMany({
          data: dto.existingDocumentIds.map((docId) => ({
            messageId: message.id,
            type: 'EXISTING_DOCUMENT',
            shareholderDocumentId: docId,
            fileName: '',
          })),
        });
      }
      return conv;
    });

    if (sendsImmediately) {
      try {
        await this.send(conversation.id, coopId, { userId, ip, userAgent }, { shareholderIds });
      } catch (error) {
        const current = await this.prisma.conversation.findUnique({
          where: { id: conversation.id },
          select: { status: true },
        });
        if (current?.status === 'SENT') {
          await this.auditService.log({
            coopId,
            entity: 'Conversation',
            entityId: conversation.id,
            action: 'CREATE',
            changes: [
              { field: 'type', oldValue: null, newValue: dto.type },
              { field: 'status', oldValue: null, newValue: 'SENT' },
              ...(origin?.apiKeyId
                ? [{ field: 'apiKeyId', oldValue: null, newValue: origin.apiKeyId }]
                : []),
            ],
            actorId: userId,
            ipAddress: ip,
            userAgent,
          });
          return conversation;
        } else {
          try {
            await this.prisma.conversation.delete({ where: { id: conversation.id } });
          } catch (deleteError) {
            const reason = deleteError instanceof Error ? deleteError.message : String(deleteError);
            this.logger.error(
              `Could not delete conversation ${conversation.id} after send failure: ${reason}`,
            );
          }
        }
        throw error;
      }
    }

    await this.auditService.log({
      coopId,
      entity: 'Conversation',
      entityId: conversation.id,
      action: 'CREATE',
      changes: [
        { field: 'type', oldValue: null, newValue: dto.type },
        { field: 'status', oldValue: null, newValue: dto.status ?? 'SENT' },
        ...(origin?.apiKeyId
          ? [{ field: 'apiKeyId', oldValue: null, newValue: origin.apiKeyId }]
          : []),
      ],
      actorId: userId,
      ipAddress: ip,
      userAgent,
    });
    return conversation;
  }

  /**
   * Every id must name a ShareholderDocument of a shareholder of this coop. An id from
   * another coop gets the same answer as an id that does not exist.
   */
  private async assertDocumentsInCoop(coopId: string, documentIds?: string[]) {
    if (!documentIds?.length) return;
    const unique = [...new Set(documentIds)];
    const found = await this.prisma.shareholderDocument.count({
      where: { id: { in: unique }, shareholder: { coopId } },
    });
    if (found !== unique.length) {
      throw new NotFoundException('Document not found');
    }
  }

  private async loadForAdmin(conversationId: string, coopId: string) {
    const conv = await this.prisma.conversation.findUnique({ where: { id: conversationId } });
    if (!conv || conv.coopId !== coopId) throw new NotFoundException('Conversation not found');
    return conv;
  }

  async countRecipients(conversationId: string, coopId: string): Promise<number> {
    const conv = await this.loadForAdmin(conversationId, coopId);
    if (conv.status === 'SENT') {
      return this.prisma.conversationParticipant.count({ where: { conversationId } });
    }
    return this.audienceService.count(coopId, this.audienceOf(conv));
  }

  async updateDraft(conversationId: string, coopId: string, dto: UpdateDraftDto, userId: string) {
    const conv = await this.loadForAdmin(conversationId, coopId);
    if (dto.audience && conv.type === 'DIRECT') {
      throw new BadRequestException("A direct message's recipient cannot be changed");
    }
    if (conv.status !== 'DRAFT') throw new ConflictException('Conversation is not a draft');

    if (dto.audience?.type === 'PROJECT') {
      if (!dto.audience.projectId) {
        throw new BadRequestException('projectId is required for a PROJECT audience');
      }
      await this.audienceService.assertProjectBelongsToCoop(coopId, dto.audience.projectId);
    }

    if (dto.body !== undefined || dto.format !== undefined) {
      const first = await this.prisma.message.findFirst({
        where: { conversationId, senderType: 'ADMIN' },
        orderBy: { createdAt: 'asc' },
        select: { id: true, body: true, format: true },
      });
      if (!first) throw new NotFoundException('Draft message not found');
      const format = dto.format ?? first.format;
      let body: string;
      if (dto.body !== undefined) {
        body = format === 'HTML' ? sanitizeMessageHtml(dto.body) : dto.body;
      } else if (format === 'HTML' && first.format !== 'HTML') {
        // Format-only change turning an existing TEXT body into HTML: sanitise it once, on the way in.
        body = sanitizeMessageHtml(first.body);
      } else {
        // Format-only change (or no change): keep the existing body as-is.
        body = first.body;
      }
      if (!body) throw new BadRequestException('Message body is empty');
      await this.prisma.message.update({ where: { id: first.id }, data: { body, format } });
    }

    const data: Record<string, unknown> = {};
    if (dto.subject !== undefined) data.subject = dto.subject;
    if (dto.audience) {
      data.audienceType = dto.audience.type;
      data.audienceProjectId = dto.audience.type === 'PROJECT' ? dto.audience.projectId : null;
      data.audienceShareholderIds =
        dto.audience.type === 'SELECTED' ? (dto.audience.shareholderIds ?? []) : [];
      data.audienceVolunteerFilter =
        dto.audience.type === 'VOLUNTEERS'
          ? ((dto.audience.volunteerFilter ?? {}) as Prisma.InputJsonValue)
          : Prisma.JsonNull;
    }
    data.updatedAt = new Date();
    const updated = await this.prisma.conversation.update({ where: { id: conversationId }, data });

    await this.auditService.log({
      coopId,
      entity: 'Conversation',
      entityId: conversationId,
      action: 'UPDATE',
      changes: [{ field: 'draft', oldValue: null, newValue: 'edited' }],
      actorId: userId,
    });
    return updated;
  }

  async deleteDraft(conversationId: string, coopId: string, userId: string) {
    const conv = await this.loadForAdmin(conversationId, coopId);
    if (conv.status !== 'DRAFT') throw new ConflictException('Conversation is not a draft');
    await this.prisma.conversation.delete({ where: { id: conversationId } });
    await this.auditService.log({
      coopId,
      entity: 'Conversation',
      entityId: conversationId,
      action: 'DELETE',
      changes: [{ field: 'status', oldValue: 'DRAFT', newValue: null }],
      actorId: userId,
    });
  }

  /**
   * The only path that creates participants and queues shareholder e-mail.
   * Guarded by an updateMany on status so two concurrent calls cannot both send.
   */
  async send(conversationId: string, coopId: string, actor: SendActor, options?: SendOptions) {
    const conv = await this.loadForAdmin(conversationId, coopId);
    if (conv.status === 'SENT') throw new ConflictException('Conversation already sent');

    const audience = this.audienceOf(conv);
    let volunteerRecipients: VolunteerRecipient[] | null = null;
    let shareholderIds: string[];
    if (audience.type === 'VOLUNTEERS') {
      const delivery = await this.audienceService.resolveVolunteerDelivery(
        coopId,
        audience.volunteerFilter,
      );
      if (delivery.recipients.length === 0) {
        throw new BadRequestException({ code: 'EMPTY_AUDIENCE', message: 'No recipients' });
      }
      shareholderIds = delivery.shareholderIds;
      volunteerRecipients = delivery.recipients;
    } else {
      shareholderIds =
        options?.shareholderIds ??
        (await this.audienceService.resolve(coopId, audience)).shareholderIds;
      if (shareholderIds.length === 0) {
        throw new BadRequestException({ code: 'EMPTY_AUDIENCE', message: 'No recipients' });
      }
    }

    const now = new Date();
    const claimed = await this.prisma.$transaction(async (tx) => {
      const r = await tx.conversation.updateMany({
        where: options?.scheduledBefore
          ? {
              id: conversationId,
              status: 'SCHEDULED',
              scheduledAt: { lte: options.scheduledBefore },
            }
          : { id: conversationId, status: { in: ['DRAFT', 'SCHEDULED'] } },
        data: { status: 'SENT', sentAt: now, scheduledAt: null, updatedAt: now },
      });
      if (r.count === 0) return false;
      if (shareholderIds.length > 0) {
        await tx.conversationParticipant.createMany({
          data: shareholderIds.map((shareholderId) => ({ conversationId, shareholderId })),
          skipDuplicates: true,
        });
      }
      if (volunteerRecipients) {
        await tx.conversation.update({
          where: { id: conversationId },
          data: {
            audienceVolunteerIds: volunteerRecipients.map((recipient) => recipient.volunteerId),
          },
        });
      }
      return true;
    });
    if (!claimed) {
      throw new ConflictException(
        options?.scheduledBefore ? 'Conversation is no longer due' : 'Conversation already sent',
      );
    }

    let notificationFailures = 0;
    try {
      if (volunteerRecipients) {
        await this.notifyVolunteerRecipients(conversationId, coopId, volunteerRecipients);
      } else {
        await this.notifyParticipants(conversationId, coopId);
      }
    } catch (error) {
      notificationFailures = 1;
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Could not notify participants for conversation ${conversationId}: ${reason}`,
      );
      await this.auditService.log({
        coopId,
        entity: 'Conversation',
        entityId: conversationId,
        action: 'UPDATE',
        changes: [{ field: 'notifyFailure', oldValue: null, newValue: reason }],
        actorId: actor.userId,
        ipAddress: actor.ip,
        userAgent: actor.userAgent,
      });
    }

    await this.auditService.log({
      coopId,
      entity: 'Conversation',
      entityId: conversationId,
      action: 'UPDATE',
      changes: [
        { field: 'status', oldValue: conv.status, newValue: 'SENT' },
        {
          field: 'recipients',
          oldValue: null,
          newValue: volunteerRecipients ? volunteerRecipients.length : shareholderIds.length,
        },
      ],
      actorId: actor.userId,
      ipAddress: actor.ip,
      userAgent: actor.userAgent,
    });
    return {
      id: conversationId,
      status: 'SENT' as const,
      sentAt: now,
      recipientCount: volunteerRecipients ? volunteerRecipients.length : shareholderIds.length,
      notificationFailures,
    };
  }

  async schedule(conversationId: string, coopId: string, scheduledAt: Date, userId: string) {
    const conv = await this.loadForAdmin(conversationId, coopId);
    if (conv.status !== 'DRAFT') throw new ConflictException('Conversation is not a draft');
    if (
      Number.isNaN(scheduledAt.getTime()) ||
      scheduledAt.getTime() - Date.now() < MIN_SCHEDULE_LEAD_MS
    ) {
      throw new BadRequestException('scheduledAt must be at least one minute in the future');
    }
    const updated = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { status: 'SCHEDULED', scheduledAt, sendAttempts: 0 },
    });
    await this.auditService.log({
      coopId,
      entity: 'Conversation',
      entityId: conversationId,
      action: 'UPDATE',
      changes: [
        { field: 'status', oldValue: 'DRAFT', newValue: 'SCHEDULED' },
        { field: 'scheduledAt', oldValue: null, newValue: scheduledAt.toISOString() },
      ],
      actorId: userId,
    });
    return updated;
  }

  async cancelSchedule(conversationId: string, coopId: string, userId: string) {
    const conv = await this.loadForAdmin(conversationId, coopId);
    if (conv.status !== 'SCHEDULED') throw new ConflictException('Conversation is not scheduled');
    const updated = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { status: 'DRAFT', scheduledAt: null },
    });
    await this.auditService.log({
      coopId,
      entity: 'Conversation',
      entityId: conversationId,
      action: 'UPDATE',
      changes: [{ field: 'status', oldValue: 'SCHEDULED', newValue: 'DRAFT' }],
      actorId: userId,
    });
    return updated;
  }

  async addAdminReply(
    conversationId: string,
    coopId: string,
    dto: CreateMessageDto,
    userId: string,
  ) {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
    });
    if (!conversation || conversation.coopId !== coopId) {
      throw new NotFoundException('Conversation not found');
    }
    if (conversation.status !== 'SENT') {
      throw new BadRequestException(
        'Only sent conversations can be replied to; edit the draft instead',
      );
    }
    await this.assertDocumentsInCoop(coopId, dto.existingDocumentIds);

    const message = await this.prisma.$transaction(async (tx) => {
      const msg = await tx.message.create({
        data: {
          conversationId,
          senderType: 'ADMIN',
          senderId: userId,
          body: dto.body,
          format: 'TEXT',
        },
      });

      if (dto.existingDocumentIds?.length) {
        await tx.messageAttachment.createMany({
          data: dto.existingDocumentIds.map((docId) => ({
            messageId: msg.id,
            type: 'EXISTING_DOCUMENT',
            shareholderDocumentId: docId,
            fileName: '',
          })),
        });
      }

      await tx.conversation.update({
        where: { id: conversationId },
        data: { updatedAt: new Date() },
      });

      return msg;
    });

    if (conversation.audienceType === 'VOLUNTEERS') {
      const delivery = await this.audienceService.resolveVolunteerDelivery(coopId, {
        volunteerIds: conversation.audienceVolunteerIds,
      });
      await this.notifyVolunteerRecipients(conversationId, coopId, delivery.recipients);
    } else {
      await this.notifyParticipants(conversationId, coopId);
    }

    return message;
  }

  // --- Shareholder methods ---

  async findAllForShareholder(shareholderId: string) {
    const participations = await this.prisma.conversationParticipant.findMany({
      where: { shareholderId },
      orderBy: { conversation: { updatedAt: 'desc' } },
      include: {
        conversation: {
          include: {
            messages: {
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: { body: true, createdAt: true, senderType: true },
            },
          },
        },
      },
    });

    return participations.map((p) => ({
      ...p.conversation,
      readAt: p.readAt,
      isUnread: !p.readAt || p.readAt < p.conversation.updatedAt,
    }));
  }

  async findByIdForShareholder(conversationId: string, shareholderId: string) {
    const participant = await this.prisma.conversationParticipant.findUnique({
      where: {
        conversationId_shareholderId: { conversationId, shareholderId },
      },
      include: {
        conversation: {
          include: {
            messages: {
              orderBy: { createdAt: 'asc' },
              include: { attachments: true },
            },
          },
        },
      },
    });
    if (!participant) {
      throw new NotFoundException('Conversation not found');
    }

    // Mark as read
    await this.prisma.conversationParticipant.update({
      where: { id: participant.id },
      data: { readAt: new Date() },
    });

    return participant.conversation;
  }

  async createShareholderConversation(
    shareholderId: string,
    coopId: string,
    subject: string,
    body: string,
    userId: string,
  ) {
    const conversation = await this.prisma.$transaction(async (tx) => {
      const conv = await tx.conversation.create({
        data: {
          coopId,
          subject,
          type: 'DIRECT',
          createdById: userId,
        },
      });

      await tx.message.create({
        data: {
          conversationId: conv.id,
          senderType: 'SHAREHOLDER',
          senderId: shareholderId,
          body,
          format: 'TEXT',
        },
      });

      await tx.conversationParticipant.create({
        data: {
          conversationId: conv.id,
          shareholderId,
          readAt: new Date(),
        },
      });

      return conv;
    });

    await this.notifyAdmins(conversation.id, coopId);

    return conversation;
  }

  async addShareholderReply(conversationId: string, shareholderId: string, body: string) {
    const participant = await this.prisma.conversationParticipant.findUnique({
      where: {
        conversationId_shareholderId: { conversationId, shareholderId },
      },
    });
    if (!participant) {
      throw new NotFoundException('Conversation not found');
    }

    const message = await this.prisma.message.create({
      data: {
        conversationId,
        senderType: 'SHAREHOLDER',
        senderId: shareholderId,
        body,
        format: 'TEXT',
      },
    });

    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { updatedAt: new Date() },
    });

    await this.prisma.conversationParticipant.update({
      where: { id: participant.id },
      data: { readAt: new Date() },
    });

    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
    });
    if (conversation) {
      await this.notifyAdmins(conversationId, conversation.coopId);
    }

    return message;
  }

  async getUnreadCount(shareholderId: string): Promise<number> {
    const participations = await this.prisma.conversationParticipant.findMany({
      where: { shareholderId },
      include: { conversation: { select: { updatedAt: true } } },
    });
    return participations.filter((p) => !p.readAt || p.readAt < p.conversation.updatedAt).length;
  }

  // --- File attachments ---

  async addUploadedAttachment(
    conversationId: string,
    coopId: string,
    messageId: string,
    file: Express.Multer.File,
  ) {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
    });
    if (!conversation || conversation.coopId !== coopId) {
      throw new NotFoundException('Conversation not found');
    }

    const message = await this.prisma.message.findUnique({
      where: { id: messageId },
    });
    if (!message || message.conversationId !== conversationId) {
      throw new NotFoundException('Message not found');
    }

    const uploadDir = path.join(process.env.UPLOAD_DIR || 'uploads', 'messages');
    await fs.promises.mkdir(uploadDir, { recursive: true });
    const filename = `${Date.now()}-${path.basename(file.originalname)}`;
    const filePath = path.join(uploadDir, filename);
    await fs.promises.writeFile(filePath, file.buffer);

    const attachment = await this.prisma.messageAttachment.create({
      data: {
        messageId,
        type: 'UPLOADED_FILE',
        filePath: `messages/${filename}`,
        fileName: file.originalname,
        mimeType: file.mimetype,
      },
    });

    // Create ShareholderDocument for each participant so attachments appear in Documents
    if (conversation.type === 'BROADCAST') {
      const participants = await this.prisma.conversationParticipant.findMany({
        where: { conversationId },
        select: { shareholderId: true },
      });
      if (participants.length > 0) {
        await this.prisma.shareholderDocument.createMany({
          data: participants.map((p) => ({
            shareholderId: p.shareholderId,
            type: 'CORRESPONDENCE' as const,
            filePath: `messages/${filename}`,
            generatedAt: new Date(),
          })),
        });
      }
    } else {
      const participant = await this.prisma.conversationParticipant.findFirst({
        where: { conversationId },
      });
      if (participant) {
        await this.prisma.shareholderDocument.create({
          data: {
            shareholderId: participant.shareholderId,
            type: 'CORRESPONDENCE',
            filePath: `messages/${filename}`,
            generatedAt: new Date(),
          },
        });
      }
    }

    return attachment;
  }

  // --- Email notifications ---

  private async notifyVolunteerRecipients(
    conversationId: string,
    coopId: string,
    recipients: VolunteerRecipient[],
  ) {
    if (recipients.length === 0) return;
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!conversation) return;

    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { name: true, emailEnabled: true },
    });
    if (!coop?.emailEnabled) return;

    const appUrl = this.urls.forCoop({ id: coopId }, { trimTrailingSlash: true });
    const last = conversation.messages[0];
    const messageBody = !last
      ? ''
      : last.format === 'HTML'
        ? last.body
        : textToMessageHtml(last.body);

    for (const recipient of recipients) {
      const locale = ['nl', 'en', 'fr', 'de'].includes(recipient.language)
        ? recipient.language
        : 'nl';
      const withdrawUrl = recipient.withdrawToken
        ? `${appUrl}/${locale}/vrijwilligers/afmelden/${recipient.withdrawToken}`
        : '';
      await this.emailService.send({
        coopId,
        to: recipient.email,
        subject: `${coop.name}: ${conversation.subject}`,
        templateKey: 'volunteer-message',
        templateData: {
          coopName: coop.name,
          volunteerName: recipient.name,
          messageSubject: conversation.subject,
          messageBody,
          withdrawUrl,
          language: locale,
        },
      });
    }
  }

  private async notifyParticipants(conversationId: string, coopId: string) {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        participants: {
          include: {
            shareholder: {
              select: {
                email: true,
                firstName: true,
                user: { select: { preferredLanguage: true, email: true } },
              },
            },
          },
        },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: { attachments: { select: { id: true } } },
        },
      },
    });
    if (!conversation) return;

    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { name: true, slug: true, emailEnabled: true },
    });
    if (!coop?.emailEnabled) return;

    const appUrl = this.urls.forCoop({ id: coopId, slug: coop.slug });
    const last = conversation.messages[0];
    const messageBody = !last
      ? ''
      : last.format === 'HTML'
        ? last.body
        : textToMessageHtml(last.body);
    const hasAttachments = (last?.attachments?.length ?? 0) > 0;

    for (const participant of conversation.participants) {
      const resolvedEmail = resolveShareholderEmail(participant.shareholder);
      if (!resolvedEmail) continue;
      const language = participant.shareholder.user?.preferredLanguage || 'nl';
      await this.emailService.send({
        coopId,
        to: resolvedEmail,
        subject: `${coop.name}: ${conversation.subject}`,
        templateKey: 'message-notification',
        templateData: {
          coopName: coop.name,
          shareholderName: participant.shareholder.firstName || '',
          messageSubject: conversation.subject,
          messageBody,
          hasAttachments,
          inboxUrl: `${appUrl}/${language}/dashboard/inbox/${conversationId}`,
          language,
        },
      });
    }
  }

  private async notifyAdmins(conversationId: string, coopId: string) {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        messages: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    if (!conversation) return;

    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { name: true, emailEnabled: true },
    });
    if (!coop?.emailEnabled) return;

    const admins = await this.prisma.coopAdmin.findMany({
      where: { coopId },
      include: { user: { select: { email: true, name: true } } },
    });

    for (const admin of admins) {
      await this.emailService.send({
        coopId,
        to: admin.user.email,
        subject: `${coop.name}: Nieuw bericht - ${conversation.subject}`,
        templateKey: 'admin-message-notification',
        templateData: {
          coopName: coop.name,
          adminName: admin.user.name || '',
          messageSubject: conversation.subject,
          messagePreview: conversation.messages[0]?.body.slice(0, 150) || '',
        },
      });
    }
  }
}
