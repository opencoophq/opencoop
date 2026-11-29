import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { FormalRegisterEnabledGuard } from './formal-register-enabled.guard';
import { HoldingsAsOfService } from './holdings-as-of.service';
import { RegisterSyncScheduler } from './register-sync.scheduler';
import { RegisterSyncService } from './register-sync.service';
import { RegisterController } from './register.controller';
import { RegisterService } from './register.service';

@Module({
  // BillingModule: SubscriptionGuard on RegisterController needs BillingService.
  imports: [BillingModule],
  controllers: [RegisterController],
  providers: [
    RegisterService,
    FormalRegisterEnabledGuard,
    HoldingsAsOfService,
    RegisterSyncService,
    RegisterSyncScheduler,
  ],
  exports: [HoldingsAsOfService, RegisterSyncService],
})
export class RegisterModule {}
