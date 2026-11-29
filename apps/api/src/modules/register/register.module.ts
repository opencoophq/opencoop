import { Module } from '@nestjs/common';
import { HoldingsAsOfService } from './holdings-as-of.service';
import { RegisterSyncScheduler } from './register-sync.scheduler';
import { RegisterSyncService } from './register-sync.service';

@Module({
  providers: [HoldingsAsOfService, RegisterSyncService, RegisterSyncScheduler],
  exports: [HoldingsAsOfService, RegisterSyncService],
})
export class RegisterModule {}
