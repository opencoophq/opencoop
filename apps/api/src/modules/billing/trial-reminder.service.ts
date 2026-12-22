import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@opencoop/database';
import * as Sentry from '@sentry/nestjs';
import { PrismaService } from '../../prisma/prisma.service';
import { AppUrlService, type CoopUrlRef } from '../../common/urls/app-url.service';
import { EmailService } from '../email/email.service';
import { DEMO_COOP_SLUG } from './plan-entitlements';
import {
  dueTrialReminder,
  hasLiveStripeSubscription,
  TRIAL_ENDED_CATCH_UP_MS,
  TRIAL_REMINDER_SLACK_MS,
} from './billing-status';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Trial reminder emails to coop admins (#353): 7 days before the trial ends,
 * 1 day before, and on the day it ends.
 *
 * Only paid-plan Stripe coops on a trial get them. FREE, invoiced
 * (billingMode INVOICE) and demo coops never do, nor does a coop that already
 * has a subscription.
 *
 * Each (coop, kind) goes out at most once: the `TrialReminder` row is written
 * first and its unique key refuses a second one, so a repeat run sends nothing.
 */
@Injectable()
export class TrialReminderService {
  private readonly logger = new Logger(TrialReminderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    private readonly urls: AppUrlService,
  ) {}

  /** Send every reminder due at `now`. Returns how many reminders (coop, kind) were claimed. */
  async sendDueReminders(now: Date = new Date()): Promise<number> {
    const coops = await this.prisma.coop.findMany({
      where: {
        plan: { not: 'FREE' },
        billingMode: 'STRIPE',
        active: true,
        slug: { not: DEMO_COOP_SLUG },
        trialEndsAt: {
          gt: new Date(now.getTime() - TRIAL_ENDED_CATCH_UP_MS),
          lte: new Date(now.getTime() + 7 * DAY_MS + TRIAL_REMINDER_SLACK_MS),
        },
      },
      select: {
        id: true,
        name: true,
        slug: true,
        plan: true,
        billingMode: true,
        active: true,
        customDomain: true,
        customDomainStatus: true,
        trialEndsAt: true,
        subscription: { select: { status: true, lapsedAt: true, stripeSubscriptionId: true } },
      },
    });

    let claimed = 0;
    for (const coop of coops) {
      if (!coop.trialEndsAt) continue;
      if (hasLiveStripeSubscription(coop.subscription)) continue;
      if (coop.subscription?.status === 'ACTIVE') continue;
      const kind = dueTrialReminder(coop.trialEndsAt, now);
      if (!kind) continue;

      try {
        if (!(await this.claim(coop.id, kind))) continue;
        claimed++;
        await this.sendToAdmins(coop, kind, coop.trialEndsAt);
      } catch (error) {
        Sentry.captureException(error);
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`Trial reminder ${kind} for coop ${coop.id} failed: ${message}`);
      }
    }
    return claimed;
  }

  /** Write the TrialReminder row. False when this (coop, kind) was already sent. */
  private async claim(coopId: string, kind: 'DAYS_7' | 'DAYS_1' | 'ENDED'): Promise<boolean> {
    try {
      await this.prisma.trialReminder.create({ data: { coopId, kind } });
      return true;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return false;
      }
      throw error;
    }
  }

  private async sendToAdmins(
    // Every column `forCoop` needs to pick the coop's own host (CoopUrlRef).
    coop: CoopUrlRef & { id: string; name: string },
    kind: 'DAYS_7' | 'DAYS_1' | 'ENDED',
    trialEndsAt: Date,
  ): Promise<void> {
    const admins = await this.prisma.coopAdmin.findMany({
      where: { coopId: coop.id },
      select: { user: { select: { email: true, preferredLanguage: true } } },
    });
    const baseUrl = this.urls.forCoop(coop, { trimTrailingSlash: true });

    for (const admin of admins) {
      const email = admin.user?.email;
      if (!email) continue;
      const language = admin.user.preferredLanguage || 'nl';
      await this.emailService.sendTrialReminder(coop.id, email, {
        language,
        kind,
        coopName: coop.name,
        billingUrl: `${baseUrl}/${language}/dashboard/admin/billing`,
        trialEndsAt,
      });
    }
  }
}
