import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

/** The subscription status of a coop that has no Subscription row. */
export const NO_SUBSCRIPTION = 'NONE';

// Same capital rule as GET /system/stats has always used: payments on live buy registrations.
const CAPITAL_PAYMENT_WHERE = {
  registration: {
    type: 'BUY' as const,
    status: { in: ['PENDING_PAYMENT' as const, 'ACTIVE' as const, 'COMPLETED' as const] },
  },
};

function countBy<K extends string>(rows: Array<{ key: K; count: number }>): Record<string, number> {
  const result: Record<string, number> = {};
  for (const { key, count } of rows) result[key] = (result[key] ?? 0) + count;
  return result;
}

function latest(...dates: Array<Date | null | undefined>): Date | null {
  const times = dates.filter((d): d is Date => d instanceof Date).map((d) => d.getTime());
  return times.length > 0 ? new Date(Math.max(...times)) : null;
}

/**
 * Platform-wide aggregates for system admins: GET /system/stats and the MCP platform
 * tools. Output holds coop-level data and counts only: no Stripe ids, no emails, no
 * person names.
 */
@Injectable()
export class PlatformStatsService {
  constructor(private readonly prisma: PrismaService) {}

  private async totalCapital(): Promise<number> {
    const { _sum } = await this.prisma.payment.aggregate({
      where: CAPITAL_PAYMENT_WHERE,
      _sum: { amount: true },
    });
    return Number(_sum.amount ?? 0);
  }

  /** Response of GET /system/stats. */
  async getSystemStats() {
    const [totalCoops, totalUsers, totalShareholders, totalCapital] = await Promise.all([
      this.prisma.coop.count(),
      this.prisma.user.count(),
      this.prisma.shareholder.count({ where: { status: 'ACTIVE' } }),
      this.totalCapital(),
    ]);

    return {
      totalCoops,
      activeCoops: totalCoops, // All coops are active for now
      totalUsers,
      totalShareholders,
      totalCapital,
    };
  }

  async getPlatformStats() {
    const [totalCoops, totalShareholders, totalCapital, byPlan, bySubscription] = await Promise.all(
      [
        this.prisma.coop.count(),
        this.prisma.shareholder.count({ where: { status: 'ACTIVE' } }),
        this.totalCapital(),
        this.prisma.coop.groupBy({ by: ['plan'], _count: { _all: true } }),
        this.prisma.subscription.groupBy({ by: ['status'], _count: { _all: true } }),
      ],
    );

    const coopsBySubscriptionStatus = countBy(
      bySubscription.map((row) => ({ key: row.status, count: row._count._all })),
    );
    const withSubscription = bySubscription.reduce((sum, row) => sum + row._count._all, 0);
    coopsBySubscriptionStatus[NO_SUBSCRIPTION] = Math.max(totalCoops - withSubscription, 0);

    return {
      totalCoops,
      totalShareholders,
      totalCapital,
      coopsByPlan: countBy(byPlan.map((row) => ({ key: row.plan, count: row._count._all }))),
      coopsBySubscriptionStatus,
    };
  }

  async listCoopsOverview() {
    const coops = await this.prisma.coop.findMany({
      select: {
        slug: true,
        name: true,
        plan: true,
        trialEndsAt: true,
        createdAt: true,
        subscription: {
          select: {
            status: true,
            billingPeriod: true,
            currentPeriodEnd: true,
            cancelAtPeriodEnd: true,
            lapsedAt: true,
          },
        },
        _count: { select: { shareholders: { where: { status: 'ACTIVE' } } } },
      },
      orderBy: { createdAt: 'asc' },
    });

    return coops.map((coop) => ({
      slug: coop.slug,
      name: coop.name,
      plan: coop.plan,
      trialEndsAt: coop.trialEndsAt,
      createdAt: coop.createdAt,
      activeShareholders: coop._count.shareholders,
      subscriptionStatus: coop.subscription?.status ?? NO_SUBSCRIPTION,
      billingPeriod: coop.subscription?.billingPeriod ?? null,
      currentPeriodEnd: coop.subscription?.currentPeriodEnd ?? null,
      cancelAtPeriodEnd: coop.subscription?.cancelAtPeriodEnd ?? null,
      lapsedAt: coop.subscription?.lapsedAt ?? null,
    }));
  }

  /**
   * Activity per coop for rows created in [from, to). Registrations count by type and
   * status. lastActivityAt is the newest registration or shareholder of the coop, at any time.
   */
  async getRegistrationActivity(from: Date, to: Date) {
    const inRange = { createdAt: { gte: from, lt: to } };
    const [
      coops,
      registrations,
      newShareholders,
      lastRegistration,
      lastShareholder,
      waitlist,
      contact,
    ] = await Promise.all([
      this.prisma.coop.findMany({
        select: { id: true, slug: true, name: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.registration.groupBy({
        by: ['coopId', 'type', 'status'],
        where: inRange,
        _count: { _all: true },
      }),
      this.prisma.shareholder.groupBy({
        by: ['coopId'],
        where: inRange,
        _count: { _all: true },
      }),
      this.prisma.registration.groupBy({ by: ['coopId'], _max: { createdAt: true } }),
      this.prisma.shareholder.groupBy({ by: ['coopId'], _max: { createdAt: true } }),
      this.prisma.waitlistEntry.count({ where: inRange }),
      this.prisma.migrationRequest.count({ where: inRange }),
    ]);

    const perCoop = coops.map((coop) => {
      const rows = registrations.filter((row) => row.coopId === coop.id);
      return {
        slug: coop.slug,
        name: coop.name,
        registrations: {
          total: rows.reduce((sum, row) => sum + row._count._all, 0),
          byType: countBy(rows.map((row) => ({ key: row.type, count: row._count._all }))),
          byStatus: countBy(rows.map((row) => ({ key: row.status, count: row._count._all }))),
        },
        newShareholders: newShareholders.find((row) => row.coopId === coop.id)?._count._all ?? 0,
        lastActivityAt: latest(
          lastRegistration.find((row) => row.coopId === coop.id)?._max.createdAt,
          lastShareholder.find((row) => row.coopId === coop.id)?._max.createdAt,
        ),
      };
    });

    return {
      from,
      to,
      coops: perCoop.sort((a, b) => b.registrations.total - a.registrations.total),
      // Counts only: these tables hold the e-mail addresses of people who signed up.
      platformSignups: { waitlistEntries: waitlist, migrationRequests: contact },
    };
  }
}
