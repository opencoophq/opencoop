import { Module } from '@nestjs/common';
import { SystemController } from './system.controller';
import { RetentionService } from './retention.service';
import { CoopsModule } from '../coops/coops.module';
import { BillingModule } from '../billing/billing.module';
import { AuditModule } from '../audit/audit.module';
import { ApiKeysModule } from '../api-keys/api-keys.module';
import { PlatformStatsService } from './platform-stats.service';
import { HostsModule } from '../hosts/hosts.module';

@Module({
  imports: [CoopsModule, BillingModule, AuditModule, ApiKeysModule, HostsModule],
  controllers: [SystemController],
  providers: [RetentionService, PlatformStatsService],
  exports: [PlatformStatsService],
})
export class SystemModule {}
