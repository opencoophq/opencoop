import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AppUrlService } from '../../common/urls/app-url.service';
import { EmailService } from '../email/email.service';
import { CHARGE_CARD_REQUEST_NOTICE_PATH } from '../email/charge-card-request-notice';

export interface RequestedCard {
  id: string;
  coopId: string;
  label: string | null;
  requestedAt: Date;
}

/**
 * Emails a coop's external charge-card notification recipients when a charge
 * card is requested (status REQUESTED). Only `ChargeCardsService.request` calls
 * it, after the card is committed.
 *
 * - Once per (card, recipient): a charge_card_notification_deliveries row is
 *   claimed before the mail is queued; its unique index makes a second run a
 *   no-op. If queueing fails the claim is released, so a later run can retry.
 * - Never throws: a mail problem must not fail or block the request.
 * - The mail carries no shareholder data (see charge-card-request-notice.ts).
 */
@Injectable()
export class ChargeCardRequestNotifier {
  private readonly logger = new Logger(ChargeCardRequestNotifier.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly urls: AppUrlService,
  ) {}

  /** Returns how many notices were queued by this call. */
  async notifyRequested(card: RequestedCard): Promise<number> {
    try {
      return await this.notify(card);
    } catch (err) {
      this.logger.error(
        `Charge card request notice for card ${card.id} failed: ${(err as Error).message}`,
      );
      return 0;
    }
  }

  private async notify(card: RequestedCard): Promise<number> {
    const coop = await this.prisma.coop.findUnique({
      where: { id: card.coopId },
      select: {
        id: true,
        name: true,
        active: true,
        plan: true,
        billingMode: true,
        trialEndsAt: true,
        customDomain: true,
        customDomainStatus: true,
        subscription: { select: { status: true, lapsedAt: true } },
        chargeCardRequestNotificationsEnabled: true,
        channels: { where: { isDefault: true }, select: { logoUrl: true }, take: 1 },
      },
    });
    if (!coop || !coop.chargeCardRequestNotificationsEnabled) return 0;

    const recipients = await this.prisma.chargeCardNotificationRecipient.findMany({
      where: { coopId: card.coopId, enabled: true },
      select: { id: true, email: true },
      orderBy: { createdAt: 'asc' },
    });
    if (recipients.length === 0) return 0;

    const baseUrl = this.urls.forCoop(coop).replace(/\/$/, '');
    const logoPath = coop.channels[0]?.logoUrl ?? null;
    const logoUrl = !logoPath
      ? null
      : /^https?:\/\//i.test(logoPath)
        ? logoPath
        : `${baseUrl}${logoPath.startsWith('/') ? '' : '/'}${logoPath}`;
    const data = {
      coopName: coop.name,
      cardLabel: card.label,
      requestedAt: card.requestedAt.toISOString(),
      dashboardUrl: `${baseUrl}${CHARGE_CARD_REQUEST_NOTICE_PATH}`,
      logoUrl,
    };

    let queued = 0;
    for (const recipient of recipients) {
      // Each recipient on its own: one failure does not stop the others.
      try {
        if (await this.sendOnce(card, recipient, data)) queued += 1;
      } catch (err) {
        this.logger.error(
          `Charge card request notice for card ${card.id} to recipient ${recipient.id} failed: ${
            (err as Error).message
          }`,
        );
      }
    }
    return queued;
  }

  private async sendOnce(
    card: RequestedCard,
    recipient: { id: string; email: string },
    data: Parameters<EmailService['sendChargeCardRequestNotice']>[2],
  ): Promise<boolean> {
    const claim = await this.prisma.chargeCardNotificationDelivery.createMany({
      data: [{ coopId: card.coopId, chargeCardId: card.id, recipientId: recipient.id }],
      skipDuplicates: true,
    });
    if (claim.count === 0) return false; // already sent for this request

    const key = { chargeCardId: card.id, recipientId: recipient.id };
    try {
      const log = await this.email.sendChargeCardRequestNotice(card.coopId, recipient.email, data);
      await this.prisma.chargeCardNotificationDelivery.update({
        where: { chargeCardId_recipientId: key },
        data: { emailLogId: log.id },
      });
      return true;
    } catch (err) {
      // Nothing was queued (or we cannot tell): release the claim so a retry can send.
      await this.prisma.chargeCardNotificationDelivery
        .deleteMany({ where: { ...key, emailLogId: null } })
        .catch(() => undefined);
      throw err;
    }
  }
}
