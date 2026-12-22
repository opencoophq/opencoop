import { Controller, Get, NotFoundException, Query, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { HostResolverSecretGuard } from './host-resolver-secret.guard';
import { HostResolution, HostResolverService } from './host-resolver.service';

/**
 * Host-to-coop lookup for the web middleware (CD-5, #323).
 *
 * - The web middleware passes, in `?host=`, the Host it received from the edge
 *   (Cloudflare and Caddy keep the original Host). This endpoint reads only that query
 *   value. It ignores the request's own Host, X-Forwarded-Host and every other header.
 * - The endpoint is not public: it needs the shared secret (HostResolverSecretGuard) and
 *   returns 404 otherwise, and also while CUSTOM_DOMAINS_ENABLED is off.
 * - A spoofed Host can only show what that host already shows (public coop pages). The
 *   API authorises by token, never by host.
 * - No throttling: the web container calls it on every tenant page request, from one IP.
 */
@ApiExcludeController()
@SkipThrottle()
@Controller('hosts')
export class HostsController {
  constructor(private readonly resolver: HostResolverService) {}

  @Get('resolve')
  @UseGuards(HostResolverSecretGuard)
  async resolve(@Query('host') host: unknown): Promise<HostResolution> {
    if (typeof host !== 'string' || host.length === 0) throw new NotFoundException();
    const result = await this.resolver.resolve(host);
    if (!result) throw new NotFoundException();
    return { coopSlug: result.coopSlug, kind: result.kind };
  }
}
