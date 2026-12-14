import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@opencoop/database';
import { isEmail } from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

/** Most recipients one coop can have (design, Dec 2026). Enforced here, not only in the UI. */
export const MAX_CHARGE_CARD_NOTIFICATION_RECIPIENTS = 10;

export interface ChargeCardNotificationRecipientView {
  id: string;
  email: string;
  enabled: boolean;
  createdAt: string;
}

export interface ChargeCardNotificationSettingsView {
  enabled: boolean;
  maxRecipients: number;
  recipients: ChargeCardNotificationRecipientView[];
}

const RECIPIENT_SELECT = { id: true, email: true, enabled: true, createdAt: true } as const;

function toView(r: {
  id: string;
  email: string;
  enabled: boolean;
  createdAt: Date;
}): ChargeCardNotificationRecipientView {
  return { id: r.id, email: r.email, enabled: r.enabled, createdAt: r.createdAt.toISOString() };
}

function badRequest(code: string, message: string) {
  return new BadRequestException({ statusCode: 400, message, error: 'Bad Request', code });
}

/**
 * Normalises an address for storage: trimmed and lower-cased. The table has a
 * CHECK that email = lower(email), so (coopId, email) is unique per lower(email).
 */
export function normaliseRecipientEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

/**
 * Per-coop list of external addresses that get the "new charge card request"
 * notice. Every query is scoped by coopId; an id from another coop is a 404.
 */
@Injectable()
export class ChargeCardNotificationRecipientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(coopId: string): Promise<ChargeCardNotificationSettingsView> {
    const [coop, recipients] = await Promise.all([
      this.prisma.coop.findUnique({
        where: { id: coopId },
        select: { chargeCardRequestNotificationsEnabled: true },
      }),
      this.prisma.chargeCardNotificationRecipient.findMany({
        where: { coopId },
        select: RECIPIENT_SELECT,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    if (!coop) throw new NotFoundException('Cooperative not found');
    return {
      enabled: coop.chargeCardRequestNotificationsEnabled,
      maxRecipients: MAX_CHARGE_CARD_NOTIFICATION_RECIPIENTS,
      recipients: recipients.map(toView),
    };
  }

  async setEnabled(coopId: string, enabled: boolean, actorId: string) {
    const before = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { chargeCardRequestNotificationsEnabled: true },
    });
    if (!before) throw new NotFoundException('Cooperative not found');
    await this.prisma.coop.update({
      where: { id: coopId },
      data: { chargeCardRequestNotificationsEnabled: enabled },
    });
    await this.audit.log({
      coopId,
      entity: 'Coop',
      entityId: coopId,
      action: 'UPDATE',
      actorId,
      changes:
        before.chargeCardRequestNotificationsEnabled === enabled
          ? []
          : [
              {
                field: 'chargeCardRequestNotificationsEnabled',
                oldValue: before.chargeCardRequestNotificationsEnabled,
                newValue: enabled,
              },
            ],
    });
    return this.get(coopId);
  }

  async add(coopId: string, rawEmail: unknown, actorId: string) {
    const email = normaliseRecipientEmail(rawEmail);
    if (!email) throw badRequest('EMAIL_REQUIRED', 'An email address is required');
    if (email.length > 254 || !isEmail(email)) {
      throw badRequest('INVALID_EMAIL', 'This email address is not valid');
    }

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        // Lock the coop row so two concurrent adds cannot both pass the limit.
        await tx.$queryRaw`SELECT 1 FROM "coops" WHERE "id" = ${coopId} FOR UPDATE`;
        const count = await tx.chargeCardNotificationRecipient.count({ where: { coopId } });
        if (count >= MAX_CHARGE_CARD_NOTIFICATION_RECIPIENTS) {
          throw badRequest(
            'RECIPIENT_LIMIT',
            `At most ${MAX_CHARGE_CARD_NOTIFICATION_RECIPIENTS} recipients per cooperative`,
          );
        }
        const row = await tx.chargeCardNotificationRecipient.create({
          data: { coopId, email, createdBy: actorId },
          select: RECIPIENT_SELECT,
        });
        await this.audit.log(
          {
            coopId,
            entity: 'ChargeCardNotificationRecipient',
            entityId: row.id,
            action: 'CREATE',
            actorId,
            changes: [{ field: 'email', oldValue: null, newValue: email }],
          },
          tx,
        );
        return row;
      });
      return toView(created);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException({
          statusCode: 409,
          message: 'This email address is already in the list',
          error: 'Conflict',
          code: 'DUPLICATE_RECIPIENT',
        });
      }
      throw err;
    }
  }

  async setRecipientEnabled(coopId: string, id: string, enabled: boolean, actorId: string) {
    const existing = await this.prisma.chargeCardNotificationRecipient.findFirst({
      where: { id, coopId },
      select: RECIPIENT_SELECT,
    });
    if (!existing) throw new NotFoundException('Recipient not found');
    const updated = await this.prisma.chargeCardNotificationRecipient.update({
      where: { coopId_id: { coopId, id } },
      data: { enabled },
      select: RECIPIENT_SELECT,
    });
    await this.audit.log({
      coopId,
      entity: 'ChargeCardNotificationRecipient',
      entityId: id,
      action: 'UPDATE',
      actorId,
      changes:
        existing.enabled === enabled
          ? []
          : [{ field: 'enabled', oldValue: existing.enabled, newValue: enabled }],
    });
    return toView(updated);
  }

  async remove(coopId: string, id: string, actorId: string): Promise<void> {
    const existing = await this.prisma.chargeCardNotificationRecipient.findFirst({
      where: { id, coopId },
      select: { email: true },
    });
    if (!existing) throw new NotFoundException('Recipient not found');
    const result = await this.prisma.chargeCardNotificationRecipient.deleteMany({
      where: { id, coopId },
    });
    // A concurrent delete won the race: the row is gone either way.
    if (result.count === 0) throw new NotFoundException('Recipient not found');
    await this.audit.log({
      coopId,
      entity: 'ChargeCardNotificationRecipient',
      entityId: id,
      action: 'DELETE',
      actorId,
      changes: [{ field: 'email', oldValue: existing.email, newValue: null }],
    });
  }
}
