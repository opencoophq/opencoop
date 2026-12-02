import { Module } from '@nestjs/common';
import { HostResolverSecretGuard } from './host-resolver-secret.guard';
import { HostResolverCache } from './host-resolver.cache';
import { HostResolverService } from './host-resolver.service';
import { HostsController } from './hosts.controller';

/** Host-to-coop resolution (CD-5, #323). PrismaService comes from the global PrismaModule. */
@Module({
  controllers: [HostsController],
  providers: [HostResolverCache, HostResolverService, HostResolverSecretGuard],
  exports: [HostResolverService],
})
export class HostsModule {}
