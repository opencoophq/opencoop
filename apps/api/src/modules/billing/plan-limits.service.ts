import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { entitlementsFor, PlanFeature, PlanLimitException } from './plan-entitlements';

/** Enforces `PLAN_ENTITLEMENTS`. Call it from services, so REST and MCP share the check. */
@Injectable()
export class PlanLimitsService {
  constructor(private prisma: PrismaService) {}

  private async loadCoop(coopId: string) {
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { plan: true, slug: true, billingMode: true, planLimitsEnforced: true },
    });
    if (!coop) throw new NotFoundException('Cooperative not found');
    return coop;
  }

  async assertFeature(coopId: string, feature: PlanFeature): Promise<void> {
    const entitlements = entitlementsFor(await this.loadCoop(coopId));
    if (!entitlements[feature]) throw new PlanLimitException(feature);
  }

  /**
   * Refuses new share classes past the plan limit. Existing classes are never
   * removed or blocked (grandfathered, also after a downgrade).
   */
  async assertCanAddShareClasses(coopId: string, adding = 1): Promise<void> {
    const { maxShareClasses } = entitlementsFor(await this.loadCoop(coopId));
    if (maxShareClasses === null) return;
    const existing = await this.prisma.shareClass.count({ where: { coopId } });
    if (existing + adding > maxShareClasses) {
      throw new PlanLimitException('shareClasses', maxShareClasses);
    }
  }
}
