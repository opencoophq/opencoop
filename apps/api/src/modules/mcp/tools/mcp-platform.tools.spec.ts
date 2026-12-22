import { McpError } from '@modelcontextprotocol/sdk/types.js';
import { BillingService } from '../../billing/billing.service';
import { CoopPermissionsService } from '../../../common/utils/coop-permissions';
import { PrismaService } from '../../../prisma/prisma.service';
import { PlatformStatsService } from '../../system/platform-stats.service';
import { McpAuthStore } from '../mcp-auth.store';
import { McpToolkit } from '../mcp-toolkit';
import { McpPlatformTools, resolveActivityRange } from './mcp-platform.tools';

const COOP_A = { id: 'coop-a', slug: 'alpha', name: 'Alpha Energie' };
const COOP_B = { id: 'coop-b', slug: 'beta', name: 'Beta Wind' };
const T0 = new Date('2026-11-01T00:00:00Z');

// Rows carry fields the service must never pass on, as if Prisma returned more than asked.
const OVERVIEW_ROWS = [
  {
    ...COOP_A,
    plan: 'PROFESSIONAL',
    trialEndsAt: null,
    createdAt: T0,
    stripeCustomerId: 'cus_leak',
    coopEmail: 'info@alpha.be',
    subscription: {
      status: 'ACTIVE',
      billingPeriod: 'YEARLY',
      currentPeriodEnd: new Date('2027-11-01T00:00:00Z'),
      cancelAtPeriodEnd: false,
      lapsedAt: null,
      stripeCustomerId: 'cus_leak',
      stripeSubscriptionId: 'sub_leak',
      stripePriceId: 'price_leak',
    },
    _count: { shareholders: 120 },
  },
  {
    ...COOP_B,
    plan: 'FREE',
    trialEndsAt: new Date('2026-12-15T00:00:00Z'),
    createdAt: new Date('2026-11-20T00:00:00Z'),
    subscription: null,
    _count: { shareholders: 3 },
  },
];

function allKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => allKeys(item, keys));
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      keys.add(key);
      allKeys(item, keys);
    }
  }
  return keys;
}

const FORBIDDEN_KEY =
  /^stripe|email|^(first|last|company|full|shareholder)Name$|nationalId|iban|bic|phone|address/i;

function expectNoPersonalOrStripeKeys(output: unknown) {
  const leaked = [...allKeys(output)].filter((key) => FORBIDDEN_KEY.test(key));
  expect(leaked).toEqual([]);
  expect(JSON.stringify(output)).not.toMatch(/cus_|sub_|price_|@/);
}

describe('McpPlatformTools', () => {
  const auth = {
    getUserId: jest.fn(() => 'admin1'),
    getCoopId: jest.fn((): string | null => null),
    getApiKeyId: jest.fn(() => 'pkey1'),
    getScope: jest.fn(() => 'READ_ONLY'),
  };
  const permissions = {
    userRole: jest.fn(async () => 'SYSTEM_ADMIN'),
    permissionsWithRole: jest.fn(),
  };
  const prisma = {
    coop: {
      count: jest.fn(async () => 2),
      findMany: jest.fn(),
      groupBy: jest.fn(async () => [
        { plan: 'PROFESSIONAL', _count: { _all: 1 } },
        { plan: 'FREE', _count: { _all: 1 } },
      ]),
    },
    subscription: {
      groupBy: jest.fn(async () => [{ status: 'ACTIVE', _count: { _all: 1 } }]),
    },
    shareholder: {
      count: jest.fn(async () => 123),
      groupBy: jest.fn(),
    },
    payment: {
      aggregate: jest.fn(async () => ({ _sum: { amount: 45250.5 } })),
    },
    registration: { groupBy: jest.fn() },
    waitlistEntry: { count: jest.fn(async () => 4) },
    migrationRequest: { count: jest.fn(async () => 2) },
  };

  let tools: McpPlatformTools;

  beforeEach(() => {
    jest.clearAllMocks();
    auth.getCoopId.mockReturnValue(null);
    permissions.userRole.mockResolvedValue('SYSTEM_ADMIN');
    const toolkit = new McpToolkit(
      auth as unknown as McpAuthStore,
      permissions as unknown as CoopPermissionsService,
      { isReadOnly: jest.fn() } as unknown as BillingService,
    );
    tools = new McpPlatformTools(
      new PlatformStatsService(prisma as unknown as PrismaService),
      toolkit,
    );
  });

  describe('list_coops_overview', () => {
    beforeEach(() => prisma.coop.findMany.mockResolvedValue(OVERVIEW_ROWS));

    it('returns plan and subscription per coop across two coops', async () => {
      const result = await tools.listCoopsOverview({});

      expect(result).toEqual([
        {
          slug: 'alpha',
          name: 'Alpha Energie',
          plan: 'PROFESSIONAL',
          trialEndsAt: null,
          createdAt: '2026-11-01T00:00:00.000Z',
          activeShareholders: 120,
          subscriptionStatus: 'ACTIVE',
          billingPeriod: 'YEARLY',
          currentPeriodEnd: '2027-11-01T00:00:00.000Z',
          cancelAtPeriodEnd: false,
          lapsedAt: null,
        },
        {
          slug: 'beta',
          name: 'Beta Wind',
          plan: 'FREE',
          trialEndsAt: '2026-12-15T00:00:00.000Z',
          createdAt: '2026-11-20T00:00:00.000Z',
          activeShareholders: 3,
          subscriptionStatus: 'NONE',
          billingPeriod: null,
          currentPeriodEnd: null,
          cancelAtPeriodEnd: null,
          lapsedAt: null,
        },
      ]);
    });

    it('never selects or returns Stripe ids or e-mail addresses', async () => {
      const result = await tools.listCoopsOverview({});

      expectNoPersonalOrStripeKeys(result);
      expectNoPersonalOrStripeKeys(prisma.coop.findMany.mock.calls[0][0].select);
    });

    it('is refused for a coop key', async () => {
      auth.getCoopId.mockReturnValue('coop-a');

      await expect(tools.listCoopsOverview({})).rejects.toBeInstanceOf(McpError);
      expect(prisma.coop.findMany).not.toHaveBeenCalled();
    });
  });

  it('get_platform_stats counts coops per plan and per subscription status', async () => {
    const result = await tools.getPlatformStats({});

    expect(result).toEqual({
      totalCoops: 2,
      totalShareholders: 123,
      totalCapital: 45250.5,
      coopsByPlan: { PROFESSIONAL: 1, FREE: 1 },
      coopsBySubscriptionStatus: { ACTIVE: 1, NONE: 1 },
    });
    expectNoPersonalOrStripeKeys(result);
  });

  describe('get_registration_activity', () => {
    beforeEach(() => {
      prisma.coop.findMany.mockResolvedValue([COOP_A, COOP_B]);
      prisma.registration.groupBy.mockImplementation(async (args: { by: string[] }) =>
        args.by.length === 1
          ? [{ coopId: 'coop-a', _max: { createdAt: new Date('2026-11-28T10:00:00Z') } }]
          : [
              { coopId: 'coop-a', type: 'BUY', status: 'COMPLETED', _count: { _all: 5 } },
              { coopId: 'coop-a', type: 'BUY', status: 'PENDING_PAYMENT', _count: { _all: 2 } },
              { coopId: 'coop-a', type: 'SELL', status: 'COMPLETED', _count: { _all: 1 } },
              { coopId: 'coop-b', type: 'BUY', status: 'PENDING', _count: { _all: 1 } },
            ],
      );
      prisma.shareholder.groupBy.mockImplementation(async (args: { _max?: unknown }) =>
        args._max
          ? [
              { coopId: 'coop-a', _max: { createdAt: new Date('2026-11-27T10:00:00Z') } },
              { coopId: 'coop-b', _max: { createdAt: new Date('2026-11-21T10:00:00Z') } },
            ]
          : [
              { coopId: 'coop-a', _count: { _all: 4 } },
              { coopId: 'coop-b', _count: { _all: 1 } },
            ],
      );
    });

    it('aggregates registrations, new shareholders and sign-ups per coop', async () => {
      const result = await tools.getRegistrationActivity({
        from: '2026-11-01',
        to: '2026-11-30',
      });

      expect(result).toEqual({
        from: '2026-11-01T00:00:00.000Z',
        to: '2026-12-01T00:00:00.000Z',
        coops: [
          {
            slug: 'alpha',
            name: 'Alpha Energie',
            registrations: {
              total: 8,
              byType: { BUY: 7, SELL: 1 },
              byStatus: { COMPLETED: 6, PENDING_PAYMENT: 2 },
            },
            newShareholders: 4,
            lastActivityAt: '2026-11-28T10:00:00.000Z',
          },
          {
            slug: 'beta',
            name: 'Beta Wind',
            registrations: { total: 1, byType: { BUY: 1 }, byStatus: { PENDING: 1 } },
            newShareholders: 1,
            lastActivityAt: '2026-11-21T10:00:00.000Z',
          },
        ],
        platformSignups: { waitlistEntries: 4, migrationRequests: 2 },
      });
      expectNoPersonalOrStripeKeys(result);

      const range = { createdAt: { gte: new Date('2026-11-01'), lt: new Date('2026-12-01') } };
      expect(prisma.waitlistEntry.count).toHaveBeenCalledWith({ where: range });
      expect(prisma.migrationRequest.count).toHaveBeenCalledWith({ where: range });
    });

    it('refuses a range that ends before it starts', async () => {
      await expect(
        tools.getRegistrationActivity({ from: '2026-12-01', to: '2026-11-01' }),
      ).rejects.toMatchObject({ message: '"from" must be before "to"' });
    });
  });

  describe('resolveActivityRange', () => {
    const now = new Date('2026-12-02T12:00:00Z');

    it('defaults to the 30 days before now', () => {
      expect(resolveActivityRange({}, now)).toEqual({
        from: new Date('2026-11-02T12:00:00Z'),
        to: now,
      });
    });

    it('keeps a "to" with a time exclusive', () => {
      expect(
        resolveActivityRange({ from: '2026-11-01', to: '2026-11-30T08:00:00Z' }, now).to,
      ).toEqual(new Date('2026-11-30T08:00:00Z'));
    });
  });
});
