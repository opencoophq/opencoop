import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { HostResolverService } from '../hosts/host-resolver.service';
import { coopAliasState, type CoopAliasState } from './coop-alias';
import { customDomainAuditEntry } from './custom-domain-audit';
import { invalidateCustomDomainHosts } from './custom-domain-host-cache';
import { isProEntitled, PRO_ENTITLEMENT_SELECT } from './pro-entitlement';

const ALIAS_SELECT = {
  slug: true,
  country: true,
  ...PRO_ENTITLEMENT_SELECT,
  aliasEnabled: true,
} as const;

export interface AliasActor {
  actorId?: string;
  ipAddress?: string;
  userAgent?: string;
}

/** The `<slug>.opencoop.be` alias switch (CD-13, #328). Pro only to switch on. */
@Injectable()
export class CoopAliasService {
  private readonly logger = new Logger(CoopAliasService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hosts: HostResolverService,
  ) {}

  async get(coopId: string): Promise<CoopAliasState> {
    const coop = await this.prisma.coop.findUnique({ where: { id: coopId }, select: ALIAS_SELECT });
    if (!coop) throw new NotFoundException('Cooperative not found');
    return coopAliasState(coop);
  }

  /**
   * Switching on needs the Professional entitlement. Switching off is always
   * allowed. An unchanged value writes nothing, logs nothing and leaves the
   * host resolver cache alone. A change clears the coop's cached host results
   * after the transaction commits, so the next lookup reads the new value
   * (CD-5, #323).
   */
  async set(coopId: string, enabled: boolean, actor: AliasActor = {}): Promise<CoopAliasState> {
    const { state, changed } = await this.prisma.$transaction(async (tx) => {
      const coop = await tx.coop.findUnique({ where: { id: coopId }, select: ALIAS_SELECT });
      if (!coop) throw new NotFoundException('Cooperative not found');

      if (enabled && !isProEntitled(coop)) {
        throw new ForbiddenException(
          'The coop alias host requires the Professional plan. Upgrade to switch it on.',
        );
      }
      if (coop.aliasEnabled === enabled) return { state: coopAliasState(coop), changed: false };

      const updated = await tx.coop.update({
        where: { id: coopId },
        data: { aliasEnabled: enabled },
        select: ALIAS_SELECT,
      });
      await this.audit.log(
        {
          ...customDomainAuditEntry(coopId, enabled ? 'ALIAS_ENABLE' : 'ALIAS_DISABLE', [
            { field: 'aliasEnabled', oldValue: coop.aliasEnabled, newValue: enabled },
          ]),
          ...actor,
        },
        tx,
      );
      return { state: coopAliasState(updated), changed: true };
    });
    if (changed) {
      // The switch is committed. A cache failure must not turn that into a 500; the
      // cached result expires on its own short TTL.
      try {
        await invalidateCustomDomainHosts(this.hosts, coopId);
      } catch (error) {
        this.logger.warn(
          `Host cache invalidation failed after alias change for coop ${coopId}: ${
            error instanceof Error ? error.name : typeof error
          }`,
        );
      }
    }
    return state;
  }
}
