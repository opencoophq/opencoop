import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { EmailModule } from '../email/email.module';
import { AuditModule } from '../audit/audit.module';
import { HostsModule } from '../hosts/hosts.module';
import { BillingService } from './billing.service';
import { BillingController } from './billing.controller';
import { BillingWebhookController } from './billing-webhook.controller';
import { StripeProvider } from './stripe.provider';
import { PlanLimitsService } from './plan-limits.service';
import { ViesService } from './vies.service';
import { TrialReminderService } from './trial-reminder.service';
import { TrialReminderScheduler } from './trial-reminder.scheduler';
import { RedisStripeEventDedup, STRIPE_EVENT_DEDUP } from './stripe-event-dedup';

@Module({
  imports: [PrismaModule, EmailModule, AuditModule, HostsModule],
  controllers: [BillingController, BillingWebhookController],
  providers: [
    BillingService,
    StripeProvider,
    PlanLimitsService,
    ViesService,
    TrialReminderService,
    TrialReminderScheduler,
    { provide: STRIPE_EVENT_DEDUP, useClass: RedisStripeEventDedup },
  ],
  exports: [BillingService, PlanLimitsService],
})
export class BillingModule {}
