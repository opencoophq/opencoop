import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { RegisterModule } from '../register/register.module';
import { DividendSepaController } from './dividend-sepa.controller';
import { DividendSepaService } from './dividend-sepa.service';
import { DividendsService } from './dividends.service';

@Module({
  // RegisterModule: the dividend cap reads paid-in capital from the share register.
  // BillingModule: SubscriptionGuard on DividendSepaController needs BillingService.
  imports: [RegisterModule, BillingModule],
  controllers: [DividendSepaController],
  providers: [DividendsService, DividendSepaService],
  exports: [DividendsService],
})
export class DividendsModule {}
