import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { BillingService } from './billing.service';
import { BillingController } from './billing.controller';
import { BillingWebhookController } from './billing-webhook.controller';
import { StripeProvider } from './stripe.provider';
import { PlanLimitsService } from './plan-limits.service';
import { ViesService } from './vies.service';

@Module({
  imports: [PrismaModule],
  controllers: [BillingController, BillingWebhookController],
  providers: [BillingService, StripeProvider, PlanLimitsService, ViesService],
  exports: [BillingService, PlanLimitsService],
})
export class BillingModule {}
