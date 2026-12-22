import { Module } from '@nestjs/common';
import { HostResolverSecretGuard } from './host-resolver-secret.guard';
import { HostResolverCache } from './host-resolver.cache';
import { HostResolverService } from './host-resolver.service';
import { HostsController } from './hosts.controller';
import { RequestHostService } from './request-host.service';

/**
 * Host-to-coop resolution (CD-5, #323) and the host-based trust decisions built on it:
 * WebAuthn relying party and CORS origins (CD-6, #326). PrismaService and AppUrlService
 * come from global modules.
 */
@Module({
  controllers: [HostsController],
  providers: [HostResolverCache, HostResolverService, HostResolverSecretGuard, RequestHostService],
  exports: [HostResolverService, RequestHostService],
})
export class HostsModule {}
