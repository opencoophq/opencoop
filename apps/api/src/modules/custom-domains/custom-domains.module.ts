import { Module } from '@nestjs/common';
import { CloudflareSaasClient } from './cloudflare-saas.client';

/** Not imported anywhere yet: the client stays inert until CD-9 (#327) wires it. */
@Module({
  providers: [CloudflareSaasClient],
  exports: [CloudflareSaasClient],
})
export class CustomDomainsModule {}
