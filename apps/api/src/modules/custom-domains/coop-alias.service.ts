import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { coopAliasState, type CoopAliasState } from './coop-alias';
import { customDomainAuditEntry } from './custom-domain-audit';
import { isProEntitled } from './pro-entitlement';

const ALIAS_SELECT = { slug: true, country: true, plan: true, aliasEnabled: true } as const;

export interface AliasActor {
  actorId?: string;
  ipAddress?: string;
  userAgent?: string;
}

/** The `<slug>.opencoop.be` alias switch (CD-13, #328). Pro only to switch on. */
@Injectable()
export class CoopAliasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(coopId: string): Promise<CoopAliasState> {
    const coop = await this.prisma.coop.findUnique({ where: { id: coopId }, select: ALIAS_SELECT });
    if (!coop) throw new NotFoundException('Cooperative not found');
    return coopAliasState(coop);
  }

  /**
   * Switching on needs the Professional entitlement. Switching off is always
   * allowed. An unchanged value writes nothing and logs nothing.
   */
  async set(coopId: string, enabled: boolean, actor: AliasActor = {}): Promise<CoopAliasState> {
    return this.prisma.$transaction(async (tx) => {
      const coop = await tx.coop.findUnique({ where: { id: coopId }, select: ALIAS_SELECT });
      if (!coop) throw new NotFoundException('Cooperative not found');

      if (enabled && !isProEntitled(coop)) {
        throw new ForbiddenException(
          'The coop alias host requires the Professional plan. Upgrade to switch it on.',
        );
      }
      if (coop.aliasEnabled === enabled) return coopAliasState(coop);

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
      return coopAliasState(updated);
    });
  }
}
