import { Module } from '@nestjs/common';
import { HoldingsAsOfService } from './holdings-as-of.service';
import { RegisterSyncService } from './register-sync.service';

@Module({
  providers: [HoldingsAsOfService, RegisterSyncService],
  exports: [HoldingsAsOfService, RegisterSyncService],
})
export class RegisterModule {}
