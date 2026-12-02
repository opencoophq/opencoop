import { Module } from '@nestjs/common';
import { SystemController } from './system.controller';
import { RetentionService } from './retention.service';
import { CoopsModule } from '../coops/coops.module';
import { BillingModule } from '../billing/billing.module';
import { AuditModule } from '../audit/audit.module';
import { ApiKeysModule } from '../api-keys/api-keys.module';
import { PlatformStatsService } from './platform-stats.service';

@Module({
  imports: [CoopsModule, BillingModule, AuditModule, ApiKeysModule],
  controllers: [SystemController],
  providers: [RetentionService, PlatformStatsService],
  exports: [PlatformStatsService],
})
export class SystemModule {}
