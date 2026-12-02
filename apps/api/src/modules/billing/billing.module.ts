import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { EmailModule } from '../email/email.module';
import { BillingService } from './billing.service';
import { BillingController } from './billing.controller';
import { BillingWebhookController } from './billing-webhook.controller';
import { StripeProvider } from './stripe.provider';
import { PlanLimitsService } from './plan-limits.service';
import { ViesService } from './vies.service';
import { TrialReminderService } from './trial-reminder.service';
import { TrialReminderScheduler } from './trial-reminder.scheduler';

@Module({
  imports: [PrismaModule, EmailModule],
  controllers: [BillingController, BillingWebhookController],
  providers: [
    BillingService,
    StripeProvider,
    PlanLimitsService,
    ViesService,
    TrialReminderService,
    TrialReminderScheduler,
  ],
  exports: [BillingService, PlanLimitsService],
})
export class BillingModule {}
