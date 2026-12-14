import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { EmailModule } from '../email/email.module';
import { OgmModule } from '../ogm/ogm.module';
import { ChargeCardsController } from './charge-cards.controller';
import { ChargeCardsService } from './charge-cards.service';
import { ChargeCardsAdminController } from './charge-cards-admin.controller';
import { ChargeCardsAdminService } from './charge-cards-admin.service';
import { ChargeCardsPublicController } from './charge-cards-public.controller';
import { ChargeCardNotificationRecipientsController } from './charge-card-notification-recipients.controller';
import { ChargeCardNotificationRecipientsService } from './charge-card-notification-recipients.service';
import { ChargeCardRequestNotifier } from './charge-card-request-notifier';

@Module({
  imports: [EmailModule, OgmModule, BillingModule],
  controllers: [
    ChargeCardsController,
    ChargeCardsAdminController,
    ChargeCardsPublicController,
    ChargeCardNotificationRecipientsController,
  ],
  providers: [
    ChargeCardsService,
    ChargeCardsAdminService,
    ChargeCardNotificationRecipientsService,
    ChargeCardRequestNotifier,
  ],
  exports: [ChargeCardsAdminService],
})
export class ChargeCardsModule {}
