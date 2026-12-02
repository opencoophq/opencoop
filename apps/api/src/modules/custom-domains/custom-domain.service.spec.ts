import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CloudflareSaasConflictError,
  CloudflareSaasNetworkError,
  CloudflareSaasNotFoundError,
  CloudflareSaasServerError,
} from './cloudflare-saas.errors';
import type { CustomHostname } from './cloudflare-saas.types';
import { CUSTOM_DOMAIN_RELEASE_AFTER_MS, CustomDomainService } from './custom-domain.service';
import type { ProEntitlementCoop } from './pro-entitlement';
import { ENTITLEMENT } from '../../test-utils/pro-entitlement';

// No test here reaches Cloudflare or DNS: the client and the proof checker are mocks.

const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date('2026-12-02T10:00:00.000Z');
const HOST = 'leden.bronsgroen.be';

interface Row extends ProEntitlementCoop {
  id: string;
  slug: string;
  name: string;
  country: string;
  aliasEnabled: boolean;
  customDomain: string | null;
  customDomainStatus: string;
  customDomainCheckedAt: Date | null;
  customDomainProofToken: string | null;
  customDomainCfId: string | null;
  customDomainFailureReason: string | null;
  customDomainRevision: number;
  customDomainPendingSince: Date | null;
}

function coopRow(overrides: Partial<Row> = {}): Row {
  return {
    id: 'coop-1',
    slug: 'bronsgroen',
    name: 'Bronsgroen',
    country: 'BE',
    ...ENTITLEMENT.pro,
    aliasEnabled: true,
    customDomain: null,
    customDomainStatus: 'NONE',
    customDomainCheckedAt: null,
    customDomainProofToken: null,
    customDomainCfId: null,
    customDomainFailureReason: null,
    customDomainRevision: 0,
    customDomainPendingSince: null,
    ...overrides,
  };
}

function claimed(overrides: Partial<Row> = {}): Row {
  return coopRow({
    customDomain: HOST,
    customDomainStatus: 'PENDING_DNS',
    customDomainFailureReason: 'cname_pending',
    customDomainProofToken: 'tok-1',
    customDomainCfId: 'cf-1',
    customDomainRevision: 3,
    customDomainPendingSince: T0,
    ...overrides,
  });
}

function cfHostname(
  status: string,
  ssl: string | null,
  id = 'cf-1',
  host = HOST,
  customOriginServer: string | null = 'acc.opencoop.be',
): CustomHostname {
  return {
    id,
    hostname: host,
    status,
    ssl: ssl
      ? {
          id: 'ssl',
          status: ssl,
          method: 'http',
          type: 'dv',
          validationRecords: [],
          validationErrors: [],
        }
      : null,
    verificationErrors: [],
    ownershipVerification: null,
    ownershipVerificationHttp: null,
    customOriginServer,
    createdAt: null,
  };
}

function p2002() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

/** An in-memory coops table with the same compare-and-swap semantics as updateMany. */
function fakePrisma(initial: Row[]) {
  const rows = new Map(initial.map((r) => [r.id, { ...r }]));
  const hooks: { beforeUpdate?: (id: string) => void; failUpdate?: () => Error | null } = {};
  const pick = (r: Row | undefined) => (r ? { ...r } : null);
  const coop = {
    findUnique: jest.fn(async ({ where }: { where: { id: string } }) => pick(rows.get(where.id))),
    findFirst: jest.fn(
      async ({ where }: { where: { customDomain: string; id: { not: string } } }) =>
        pick(
          [...rows.values()].find(
            (r) => r.customDomain === where.customDomain && r.id !== where.id.not,
          ),
        ),
    ),
    findMany: jest.fn(async ({ where, take }: { where: Record<string, any>; take: number }) => {
      const list = [...rows.values()].filter((r) => {
        if (where.customDomainStatus?.in)
          return where.customDomainStatus.in.includes(r.customDomainStatus);
        if (where.customDomain?.not === null) return r.customDomain !== null;
        return true;
      });
      return list.slice(0, take).map((r) => ({ ...r }));
    }),
    updateMany: jest.fn(
      async ({
        where,
        data,
      }: {
        where: { id: string; customDomainRevision: number };
        data: any;
      }) => {
        hooks.beforeUpdate?.(where.id);
        const failure = hooks.failUpdate?.();
        if (failure) throw failure;
        const row = rows.get(where.id);
        if (!row || row.customDomainRevision !== where.customDomainRevision) return { count: 0 };
        const next: any = { ...row };
        for (const [key, value] of Object.entries(data)) {
          next[key] =
            value && typeof value === 'object' && 'increment' in (value as object)
              ? next[key] + (value as { increment: number }).increment
              : value;
        }
        if (
          next.customDomain &&
          [...rows.values()].some((r) => r.id !== row.id && r.customDomain === next.customDomain)
        ) {
          throw p2002();
        }
        rows.set(row.id, next);
        return { count: 1 };
      },
    ),
  };
  return { prisma: { coop }, rows, hooks };
}

const ENV_KEYS = [
  'CUSTOM_DOMAINS_ENABLED',
  'CLOUDFLARE_SAAS_ENABLED',
  'CLOUDFLARE_SAAS_ZONE_ID',
  'CLOUDFLARE_SAAS_API_TOKEN',
  'CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER',
] as const;
const savedEnv: Record<string, string | undefined> = {};

function enableFlags() {
  process.env.CUSTOM_DOMAINS_ENABLED = 'true';
  process.env.CLOUDFLARE_SAAS_ENABLED = 'true';
  process.env.CLOUDFLARE_SAAS_ZONE_ID = 'zonetest123';
  // A placeholder of the right shape, not a real token.
  process.env.CLOUDFLARE_SAAS_API_TOKEN = 'test-placeholder-token-0000000000000000';
  process.env.CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER = 'acc.opencoop.be';
}

beforeAll(() => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
});
afterAll(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

function setup(rows: Row[] = [coopRow()]) {
  const db = fakePrisma(rows);
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const cf = {
    createCustomHostname: jest
      .fn()
      .mockResolvedValue(cfHostname('pending', 'initializing', 'cf-new')),
    getCustomHostname: jest.fn().mockResolvedValue(cfHostname('pending', 'pending_validation')),
    listCustomHostnames: jest
      .fn()
      .mockResolvedValue({ items: [], page: 1, perPage: 50, totalCount: 0, totalPages: 1 }),
    deleteCustomHostname: jest.fn().mockResolvedValue({ id: 'cf-1', alreadyGone: false }),
  };
  const proofs = { check: jest.fn().mockResolvedValue('ok') };
  const hostResolver = {
    invalidateHost: jest.fn().mockResolvedValue(undefined),
    invalidateCoop: jest.fn().mockResolvedValue(undefined),
  };
  const clock = { at: T0, now: () => clock.at };
  const service = new CustomDomainService(
    db.prisma as never,
    audit as never,
    cf as never,
    proofs as never,
    hostResolver as never,
    clock,
  );
  return { service, ...db, audit, cf, proofs, hostResolver, clock };
}

const actor = { actorId: 'user-1', ipAddress: '127.0.0.1', userAgent: 'jest' };

function bodyOf(error: unknown): Record<string, unknown> {
  return (error as HttpException).getResponse() as Record<string, unknown>;
}

const FORBIDDEN_VIEW_KEYS = [
  'customDomainCfId',
  'cfId',
  'customDomainRevision',
  'revision',
  'customDomainPendingSince',
  'pendingSince',
  'customDomainProofToken',
  // Read only to decide the entitlement.
  'plan',
  'billingMode',
  'trialEndsAt',
  'subscription',
];

function expectCleanView(view: object) {
  for (const key of FORBIDDEN_VIEW_KEYS) expect(view).not.toHaveProperty(key);
  expect(JSON.stringify(view)).not.toContain('cf-1');
  expect(JSON.stringify(view)).not.toContain('cf-new');
}

describe('CustomDomainService', () => {
  beforeEach(() => enableFlags());

  describe('flags', () => {
    it.each([
      ['CUSTOM_DOMAINS_ENABLED unset', { CUSTOM_DOMAINS_ENABLED: undefined }],
      ['CUSTOM_DOMAINS_ENABLED=1', { CUSTOM_DOMAINS_ENABLED: '1' }],
      ['CLOUDFLARE_SAAS_ENABLED off', { CLOUDFLARE_SAAS_ENABLED: 'false' }],
    ])('answers 404 with %s, before any DB read or Cloudflare call', async (_label, env) => {
      for (const [key, value] of Object.entries(env)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      const { service, prisma, cf, proofs } = setup([claimed()]);

      for (const call of [
        () => service.get('coop-1'),
        () => service.register('coop-1', HOST, actor),
        () => service.check('coop-1', actor),
        () => service.remove('coop-1', actor),
      ]) {
        await expect(call()).rejects.toBeInstanceOf(NotFoundException);
      }
      await service.recheckPending();
      await service.recheckAll();

      for (const fn of Object.values(prisma.coop)) expect(fn).not.toHaveBeenCalled();
      for (const fn of Object.values(cf)) expect(fn).not.toHaveBeenCalled();
      expect(proofs.check).not.toHaveBeenCalled();
    });

    it.each([
      ['the API token', 'CLOUDFLARE_SAAS_API_TOKEN'],
      ['the custom origin server', 'CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER'],
    ])('answers 503 CUSTOM_DOMAINS_UNAVAILABLE without %s', async (_label, key) => {
      // No origin must never reach ensureHostname: the host would land on the prod fallback.
      delete process.env[key];
      const { service, prisma, cf } = setup([claimed()]);

      for (const call of [
        () => service.get('coop-1'),
        () => service.register('coop-1', HOST, actor),
        () => service.check('coop-1', actor),
        () => service.remove('coop-1', actor),
      ]) {
        const err = await call().catch((e) => e);
        expect(err).toBeInstanceOf(ServiceUnavailableException);
        expect(bodyOf(err)).toEqual(
          expect.objectContaining({ code: 'CUSTOM_DOMAINS_UNAVAILABLE' }),
        );
      }
      await service.recheckAll();
      for (const fn of Object.values(prisma.coop)) expect(fn).not.toHaveBeenCalled();
      for (const fn of Object.values(cf)) expect(fn).not.toHaveBeenCalled();
    });
  });

  describe('get', () => {
    it('returns the view without internal fields', async () => {
      const { service } = setup([claimed()]);

      const view = await service.get('coop-1');

      expect(view).toEqual({
        host: HOST,
        status: 'PENDING_DNS',
        reason: 'cname_pending',
        checkedAt: null,
        releaseAt: new Date(T0.getTime() + CUSTOM_DOMAIN_RELEASE_AFTER_MS).toISOString(),
        cnameTarget: 'bronsgroen.opencoop.be',
        proofTxt: {
          name: `_opencoop-challenge.${HOST}`,
          value: 'opencoop-domain-verification=tok-1',
        },
        aliasEnabled: true,
        eligible: true,
      });
      expectCleanView(view);
    });

    it.each(['proLapsed', 'proTrialExpired'] as const)(
      'reports a coop on %s as not eligible, with the alias off',
      async (state) => {
        const { service } = setup([claimed({ ...ENTITLEMENT[state] })]);
        const view = await service.get('coop-1');
        expect(view).toEqual(expect.objectContaining({ eligible: false, aliasEnabled: false }));
        expectCleanView(view);
      },
    );

    it('shows no host, no proof and no release date before a claim', async () => {
      const { service } = setup([coopRow({ country: 'NL' })]);
      const view = await service.get('coop-1');
      expect(view).toEqual(
        expect.objectContaining({
          host: null,
          status: 'NONE',
          reason: null,
          releaseAt: null,
          proofTxt: null,
          cnameTarget: 'bronsgroen.opencoop.eu',
        }),
      );
    });

    it('never passes on a stored reason that is not one of its codes', async () => {
      const { service } = setup([claimed({ customDomainFailureReason: 'raw Cloudflare text' })]);
      expect((await service.get('coop-1')).reason).toBeNull();
    });

    it('answers 404 for an unknown coop', async () => {
      const { service } = setup([]);
      await expect(service.get('coop-1')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('register', () => {
    it('claims the host, creates the Cloudflare hostname, audits REGISTER and invalidates', async () => {
      const { service, rows, cf, audit, hostResolver } = setup();

      const view = await service.register('coop-1', 'Leden.Bronsgroen.be.', actor);

      const row = rows.get('coop-1')!;
      expect(row).toEqual(
        expect.objectContaining({
          customDomain: HOST,
          customDomainStatus: 'PENDING_DNS',
          customDomainFailureReason: 'cname_pending',
          customDomainCfId: 'cf-new',
          customDomainPendingSince: T0,
          customDomainCheckedAt: null,
        }),
      );
      expect(row.customDomainProofToken).toMatch(/^[0-9a-f]{32}$/);
      expect(cf.createCustomHostname).toHaveBeenCalledWith(HOST);
      expect(view.host).toBe(HOST);
      expect(view.proofTxt?.value).toBe(
        `opencoop-domain-verification=${row.customDomainProofToken}`,
      );
      expectCleanView(view);

      expect(audit.log).toHaveBeenCalledTimes(1);
      const entry = audit.log.mock.calls[0][0];
      expect(entry).toEqual(
        expect.objectContaining({
          coopId: 'coop-1',
          entity: 'CustomDomain',
          action: 'REGISTER',
          actorId: 'user-1',
        }),
      );
      expect(entry.changes).toEqual(
        expect.arrayContaining([
          { field: 'customDomain', oldValue: null, newValue: HOST },
          { field: 'customDomainStatus', oldValue: 'NONE', newValue: 'PENDING_DNS' },
          { field: 'customDomainProofToken', oldValue: null, newValue: '[set]' },
        ]),
      );
      expect(JSON.stringify(entry)).not.toContain(row.customDomainProofToken!);
      expect(JSON.stringify(entry)).not.toContain('cf-new');
      expect(hostResolver.invalidateCoop).toHaveBeenCalledWith('coop-1');
    });

    it.each(['ESSENTIALS', 'FREE'])('refuses a %s coop with 403 PRO_REQUIRED', async (plan) => {
      const { service, prisma, cf } = setup([coopRow({ plan })]);
      const err = await service.register('coop-1', HOST, actor).catch((e) => e);
      expect(err).toBeInstanceOf(ForbiddenException);
      expect(bodyOf(err)).toEqual(
        expect.objectContaining({ statusCode: 403, code: 'PRO_REQUIRED' }),
      );
      expect(prisma.coop.updateMany).not.toHaveBeenCalled();
      expect(cf.createCustomHostname).not.toHaveBeenCalled();
    });

    it.each(['proLapsed', 'proCanceled', 'proTrialExpired', 'essentialsTrial'] as const)(
      'refuses a coop on %s with 403 PRO_REQUIRED',
      async (state) => {
        const { service, prisma, cf } = setup([coopRow({ ...ENTITLEMENT[state] })]);
        const err = await service.register('coop-1', HOST, actor).catch((e) => e);
        expect(err).toBeInstanceOf(ForbiddenException);
        expect(bodyOf(err)).toEqual(
          expect.objectContaining({ statusCode: 403, code: 'PRO_REQUIRED' }),
        );
        expect(prisma.coop.updateMany).not.toHaveBeenCalled();
        expect(cf.createCustomHostname).not.toHaveBeenCalled();
      },
    );

    it('refuses with 409 ALIAS_REQUIRED while the alias is off', async () => {
      const { service, prisma } = setup([coopRow({ aliasEnabled: false })]);
      const err = await service.register('coop-1', HOST, actor).catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect(bodyOf(err)).toEqual(expect.objectContaining({ code: 'ALIAS_REQUIRED' }));
      expect(prisma.coop.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      ['not a host', 'invalid'],
      ['192.168.1.1', 'ip_address'],
      ['x.opencoop.be', 'platform_domain'],
      ['co.uk', 'public_suffix'],
      ['bronsgroen.be', 'apex_domain'],
    ])('refuses %s with 400 INVALID_DOMAIN reason %s', async (input, reason) => {
      const { service, prisma } = setup();
      const err = await service.register('coop-1', input, actor).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(bodyOf(err)).toEqual(expect.objectContaining({ code: 'INVALID_DOMAIN', reason }));
      expect(prisma.coop.updateMany).not.toHaveBeenCalled();
    });

    it('returns the current view for the same host, without writes', async () => {
      const { service, prisma, cf, audit } = setup([claimed()]);
      const view = await service.register('coop-1', HOST.toUpperCase(), actor);
      expect(view.host).toBe(HOST);
      expect(prisma.coop.updateMany).not.toHaveBeenCalled();
      expect(cf.createCustomHostname).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('refuses a second host with 409 REMOVE_FIRST', async () => {
      const { service, prisma } = setup([claimed()]);
      const err = await service.register('coop-1', 'www.bronsgroen.be', actor).catch((e) => e);
      expect(bodyOf(err)).toEqual(
        expect.objectContaining({ statusCode: 409, code: 'REMOVE_FIRST' }),
      );
      expect(prisma.coop.updateMany).not.toHaveBeenCalled();
    });

    it('answers the same DOMAIN_UNAVAILABLE body for a host another coop holds and for a lost race', async () => {
      const other = claimed({
        id: 'coop-other',
        slug: 'secret-slug',
        name: 'Secret Coop',
        customDomainStatus: 'ACTIVE',
        customDomainFailureReason: null,
        customDomainPendingSince: null,
      });
      const held = setup([coopRow(), other]);
      const heldErr = await held.service.register('coop-1', HOST, actor).catch((e) => e);
      expect(held.prisma.coop.updateMany).not.toHaveBeenCalled();
      expect(held.cf.deleteCustomHostname).not.toHaveBeenCalled();

      const race = setup([coopRow()]);
      race.hooks.failUpdate = () => p2002();
      const raceErr = await race.service.register('coop-1', HOST, actor).catch((e) => e);

      for (const err of [heldErr, raceErr]) {
        expect(err).toBeInstanceOf(ConflictException);
        const text = JSON.stringify(bodyOf(err));
        expect(text).not.toMatch(/coop-other|secret-slug|Secret Coop/);
      }
      expect(bodyOf(heldErr)).toEqual({
        statusCode: 409,
        message: 'This domain is not available.',
        error: 'Conflict',
        code: 'DOMAIN_UNAVAILABLE',
      });
      expect(bodyOf(raceErr)).toEqual(bodyOf(heldErr));
      expect(race.cf.createCustomHostname).not.toHaveBeenCalled();
    });

    it('keeps a pending claim of another coop younger than 7 days', async () => {
      const other = claimed({
        id: 'coop-other',
        customDomainPendingSince: new Date(T0.getTime() - 6 * DAY),
      });
      const { service, cf, rows } = setup([coopRow(), other]);
      const err = await service.register('coop-1', HOST, actor).catch((e) => e);
      expect(bodyOf(err).code).toBe('DOMAIN_UNAVAILABLE');
      expect(cf.deleteCustomHostname).not.toHaveBeenCalled();
      expect(rows.get('coop-other')!.customDomain).toBe(HOST);
    });

    it('releases an expired claim of another coop, then claims the host', async () => {
      const other = claimed({
        id: 'coop-other',
        customDomainCfId: 'cf-old',
        customDomainPendingSince: new Date(T0.getTime() - 7 * DAY),
      });
      const { service, cf, rows, audit, hostResolver } = setup([coopRow(), other]);

      const view = await service.register('coop-1', HOST, actor);

      expect(cf.deleteCustomHostname).toHaveBeenCalledWith('cf-old');
      expect(rows.get('coop-other')).toEqual(
        expect.objectContaining({
          customDomain: null,
          customDomainStatus: 'NONE',
          customDomainCfId: null,
          customDomainProofToken: null,
          customDomainPendingSince: null,
        }),
      );
      expect(view.host).toBe(HOST);
      expect(rows.get('coop-1')!.customDomain).toBe(HOST);

      const release = audit.log.mock.calls.find((c) => c[0].coopId === 'coop-other')![0];
      expect(release.action).toBe('REMOVE');
      expect(release.actorId).toBeUndefined();
      expect(release.changes).toContainEqual({
        field: 'releaseReason',
        oldValue: null,
        newValue: 'expired',
      });
      expect(hostResolver.invalidateHost).toHaveBeenCalledWith(HOST);
      expect(hostResolver.invalidateCoop).toHaveBeenCalledWith('coop-other');
    });

    it('does not release a holder that went ACTIVE after it was read', async () => {
      const other = claimed({
        id: 'coop-other',
        customDomainCfId: 'cf-old',
        customDomainPendingSince: new Date(T0.getTime() - 8 * DAY),
      });
      const { service, cf, rows, prisma } = setup([coopRow(), other]);
      const findFirst = prisma.coop.findFirst;
      // The holder is read while expired; it goes ACTIVE before the release.
      findFirst.mockImplementationOnce(async () => {
        const stale = { ...rows.get('coop-other')! };
        Object.assign(rows.get('coop-other')!, {
          customDomainStatus: 'ACTIVE',
          customDomainPendingSince: null,
          customDomainRevision: stale.customDomainRevision + 1,
        });
        return stale;
      });

      const err = await service.register('coop-1', HOST, actor).catch((e) => e);

      expect(bodyOf(err).code).toBe('DOMAIN_UNAVAILABLE');
      expect(cf.deleteCustomHostname).not.toHaveBeenCalled();
      expect(rows.get('coop-other')!.customDomainStatus).toBe('ACTIVE');
      expect(rows.get('coop-1')!.customDomain).toBeNull();
    });

    it('keeps an expired claim when Cloudflare cannot delete its hostname', async () => {
      const other = claimed({
        id: 'coop-other',
        customDomainPendingSince: new Date(T0.getTime() - 8 * DAY),
      });
      const { service, cf, rows } = setup([coopRow(), other]);
      cf.deleteCustomHostname.mockRejectedValue(new CloudflareSaasServerError('down', 502));

      const err = await service.register('coop-1', HOST, actor).catch((e) => e);

      expect(bodyOf(err).code).toBe('DOMAIN_UNAVAILABLE');
      expect(rows.get('coop-other')!.customDomain).toBe(HOST);
      expect(rows.get('coop-1')!.customDomain).toBeNull();
    });

    it('keeps the claim when the Cloudflare create fails', async () => {
      const { service, cf, rows } = setup();
      cf.createCustomHostname.mockRejectedValue(new CloudflareSaasNetworkError('timeout', true));

      const view = await service.register('coop-1', HOST, actor);

      expect(view.host).toBe(HOST);
      expect(view.status).toBe('PENDING_DNS');
      expect(rows.get('coop-1')!.customDomain).toBe(HOST);
      expect(rows.get('coop-1')!.customDomainCfId).toBeNull();
    });

    it('adopts the exact match on a Cloudflare conflict', async () => {
      const { service, cf, rows } = setup();
      cf.createCustomHostname.mockRejectedValue(
        new CloudflareSaasConflictError('exists', [{ code: 1406, message: 'dup' }]),
      );
      cf.listCustomHostnames.mockResolvedValue({
        items: [
          cfHostname('pending', null, 'cf-other', `x.${HOST}`),
          cfHostname('pending', null, 'cf-adopt'),
        ],
        page: 1,
        perPage: 50,
        totalCount: 2,
        totalPages: 1,
      });

      await service.register('coop-1', HOST, actor);

      expect(cf.listCustomHostnames).toHaveBeenCalledWith({ hostname: HOST });
      expect(rows.get('coop-1')!.customDomainCfId).toBe('cf-adopt');
    });

    it.each([
      ['no origin (zone fallback, prod)', null],
      ['another environment origin', 'opencoop.be'],
    ])('does not adopt an exact match with %s', async (_label, origin) => {
      const { service, cf, rows } = setup();
      cf.createCustomHostname.mockRejectedValue(new CloudflareSaasConflictError('exists'));
      cf.listCustomHostnames.mockResolvedValue({
        items: [cfHostname('pending', null, 'cf-foreign', HOST, origin)],
        page: 1,
        perPage: 50,
        totalCount: 1,
        totalPages: 1,
      });

      const view = await service.register('coop-1', HOST, actor);

      expect(view.host).toBe(HOST);
      expect(rows.get('coop-1')!.customDomainCfId).toBeNull();
      expect(cf.deleteCustomHostname).not.toHaveBeenCalled();
    });

    it('leaves the id empty on a conflict without an exact match', async () => {
      const { service, cf, rows } = setup();
      cf.createCustomHostname.mockRejectedValue(new CloudflareSaasConflictError('exists'));
      cf.listCustomHostnames.mockResolvedValue({
        items: [cfHostname('pending', null, 'cf-other', `x.${HOST}`)],
        page: 1,
        perPage: 50,
        totalCount: 1,
        totalPages: 1,
      });

      const view = await service.register('coop-1', HOST, actor);

      expect(view.host).toBe(HOST);
      expect(rows.get('coop-1')!.customDomainCfId).toBeNull();
    });

    it('answers 409 CONCURRENT_UPDATE when the row changed before the claim', async () => {
      const { service, rows, hooks, cf, audit } = setup();
      hooks.beforeUpdate = (id) => {
        rows.get(id)!.customDomainRevision += 1;
        hooks.beforeUpdate = undefined;
      };
      const err = await service.register('coop-1', HOST, actor).catch((e) => e);
      expect(bodyOf(err)).toEqual(expect.objectContaining({ code: 'CONCURRENT_UPDATE' }));
      expect(cf.createCustomHostname).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('deletes a hostname it just created when the claim was removed meanwhile', async () => {
      const { service, rows, cf } = setup();
      cf.createCustomHostname.mockImplementation(async () => {
        // A remove lands while Cloudflare creates the hostname.
        Object.assign(rows.get('coop-1')!, {
          customDomain: null,
          customDomainStatus: 'NONE',
          customDomainRevision: rows.get('coop-1')!.customDomainRevision + 1,
        });
        return cfHostname('pending', null, 'cf-new');
      });

      const view = await service.register('coop-1', HOST, actor);

      expect(cf.deleteCustomHostname).toHaveBeenCalledWith('cf-new');
      expect(view.host).toBeNull();
    });
  });

  describe('check', () => {
    it('moves PENDING_DNS -> PENDING_CERT -> ACTIVE, with an audit and invalidation each time', async () => {
      const { service, rows, cf, audit, hostResolver, clock } = setup([claimed()]);

      cf.getCustomHostname.mockResolvedValue(cfHostname('active', 'pending_validation'));
      let view = await service.check('coop-1', actor);
      expect(view.status).toBe('PENDING_CERT');
      expect(view.reason).toBe('certificate_pending');
      expect(rows.get('coop-1')!.customDomainPendingSince).toEqual(T0);

      clock.at = new Date(T0.getTime() + DAY);
      cf.getCustomHostname.mockResolvedValue(cfHostname('active', 'active'));
      view = await service.check('coop-1', actor);
      expect(view).toEqual(
        expect.objectContaining({ status: 'ACTIVE', reason: null, releaseAt: null }),
      );
      expect(view.checkedAt).toBe(clock.at.toISOString());
      expect(rows.get('coop-1')!.customDomainPendingSince).toBeNull();

      expect(audit.log).toHaveBeenCalledTimes(2);
      expect(audit.log.mock.calls.map((c) => c[0].action)).toEqual([
        'STATUS_CHANGE',
        'STATUS_CHANGE',
      ]);
      expect(audit.log.mock.calls[1][0].changes).toContainEqual({
        field: 'customDomainStatus',
        oldValue: 'PENDING_CERT',
        newValue: 'ACTIVE',
      });
      expect(audit.log.mock.calls[1][0].actorId).toBe('user-1');
      expect(hostResolver.invalidateCoop).toHaveBeenCalledTimes(2);
      expect(hostResolver.invalidateHost).toHaveBeenCalledWith(HOST);
      expectCleanView(view);
    });

    it('writes only checkedAt when nothing changed: no audit, no invalidation', async () => {
      const { service, rows, audit, hostResolver, clock } = setup([claimed()]);
      clock.at = new Date(T0.getTime() + 60_000);

      await service.check('coop-1', actor);

      expect(rows.get('coop-1')!.customDomainCheckedAt).toEqual(clock.at);
      expect(audit.log).not.toHaveBeenCalled();
      expect(hostResolver.invalidateCoop).not.toHaveBeenCalled();
    });

    it('demotes ACTIVE to PENDING_DNS when the proof is gone, and starts the window now', async () => {
      const { service, rows, cf, proofs, audit, clock } = setup([
        claimed({
          customDomainStatus: 'ACTIVE',
          customDomainFailureReason: null,
          customDomainPendingSince: null,
        }),
      ]);
      clock.at = new Date(T0.getTime() + 30 * DAY);
      cf.getCustomHostname.mockResolvedValue(cfHostname('active', 'active'));
      proofs.check.mockResolvedValue('absent');

      const view = await service.check('coop-1', actor);

      expect(view.status).toBe('PENDING_DNS');
      expect(view.reason).toBe('proof_missing');
      expect(rows.get('coop-1')!.customDomainPendingSince).toEqual(clock.at);
      expect(view.releaseAt).toBe(new Date(clock.at.getTime() + 7 * DAY).toISOString());
      expect(audit.log.mock.calls[0][0].action).toBe('STATUS_CHANGE');
    });

    it('keeps the status on a DNS error and writes checkedAt only', async () => {
      const { service, rows, cf, proofs, audit, clock } = setup([
        claimed({
          customDomainStatus: 'ACTIVE',
          customDomainFailureReason: null,
          customDomainPendingSince: null,
        }),
      ]);
      clock.at = new Date(T0.getTime() + DAY);
      cf.getCustomHostname.mockResolvedValue(cfHostname('active', 'active'));
      proofs.check.mockResolvedValue('error');

      const view = await service.check('coop-1', actor);

      expect(view.status).toBe('ACTIVE');
      expect(rows.get('coop-1')!.customDomainCheckedAt).toEqual(clock.at);
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('returns the current row and writes nothing when another writer won the CAS', async () => {
      const { service, rows, hooks, cf, audit, hostResolver } = setup([claimed()]);
      cf.getCustomHostname.mockResolvedValue(cfHostname('active', 'active'));
      hooks.beforeUpdate = (id) => {
        Object.assign(rows.get(id)!, {
          customDomainStatus: 'FAILED',
          customDomainFailureReason: 'hostname_blocked',
          customDomainRevision: rows.get(id)!.customDomainRevision + 1,
        });
        hooks.beforeUpdate = undefined;
      };

      const view = await service.check('coop-1', actor);

      expect(view.status).toBe('FAILED');
      expect(view.reason).toBe('hostname_blocked');
      expect(rows.get('coop-1')!.customDomainStatus).toBe('FAILED');
      expect(audit.log).not.toHaveBeenCalled();
      expect(hostResolver.invalidateCoop).not.toHaveBeenCalled();
    });

    it('recreates the hostname once when Cloudflare no longer has it', async () => {
      const { service, rows, cf } = setup([claimed()]);
      cf.getCustomHostname
        .mockRejectedValueOnce(new CloudflareSaasNotFoundError('gone'))
        .mockResolvedValueOnce(cfHostname('pending', null, 'cf-new'));

      const view = await service.check('coop-1', actor);

      expect(cf.createCustomHostname).toHaveBeenCalledTimes(1);
      expect(cf.getCustomHostname).toHaveBeenLastCalledWith('cf-new');
      expect(rows.get('coop-1')!.customDomainCfId).toBe('cf-new');
      expect(view.status).toBe('PENDING_DNS');
    });

    it('answers 503 on another Cloudflare error and changes nothing', async () => {
      const { service, rows, cf } = setup([claimed()]);
      const before = { ...rows.get('coop-1')! };
      cf.getCustomHostname.mockRejectedValue(new CloudflareSaasServerError('down', 502));

      const err = await service.check('coop-1', actor).catch((e) => e);

      expect(err).toBeInstanceOf(ServiceUnavailableException);
      expect(bodyOf(err).code).toBe('CUSTOM_DOMAINS_UNAVAILABLE');
      expect(rows.get('coop-1')).toEqual(before);
    });

    it('creates the hostname first when the register create had failed', async () => {
      const { service, rows, cf } = setup([claimed({ customDomainCfId: null })]);
      await service.check('coop-1', actor);
      expect(cf.createCustomHostname).toHaveBeenCalledWith(HOST);
      expect(rows.get('coop-1')!.customDomainCfId).toBe('cf-new');
    });

    it('returns the view for a coop without a host, without Cloudflare', async () => {
      const { service, cf, proofs } = setup();
      const view = await service.check('coop-1', actor);
      expect(view.host).toBeNull();
      expect(cf.getCustomHostname).not.toHaveBeenCalled();
      expect(proofs.check).not.toHaveBeenCalled();
    });

    it('releases a claim still not ACTIVE 7 days after it went pending', async () => {
      const { service, rows, cf, audit, hostResolver, clock } = setup([claimed()]);
      clock.at = new Date(T0.getTime() + 7 * DAY);

      const view = await service.check('coop-1', actor);

      expect(view.host).toBeNull();
      expect(view.status).toBe('NONE');
      expect(cf.deleteCustomHostname).toHaveBeenCalledWith('cf-1');
      expect(rows.get('coop-1')).toEqual(
        expect.objectContaining({
          customDomain: null,
          customDomainCfId: null,
          customDomainProofToken: null,
        }),
      );
      const remove = audit.log.mock.calls.find((c) => c[0].action === 'REMOVE')![0];
      expect(remove.changes).toContainEqual({
        field: 'releaseReason',
        oldValue: null,
        newValue: 'expired',
      });
      expect(hostResolver.invalidateHost).toHaveBeenCalledWith(HOST);
    });

    it('does not release a claim before the 7 days are over', async () => {
      const { service, rows, cf, clock } = setup([claimed()]);
      clock.at = new Date(T0.getTime() + 7 * DAY - 1);

      const view = await service.check('coop-1', actor);

      expect(view.host).toBe(HOST);
      expect(cf.deleteCustomHostname).not.toHaveBeenCalled();
      expect(rows.get('coop-1')!.customDomain).toBe(HOST);
    });

    it('never releases an ACTIVE claim', async () => {
      const { service, cf, clock } = setup([
        claimed({
          customDomainStatus: 'ACTIVE',
          customDomainFailureReason: null,
          customDomainPendingSince: null,
        }),
      ]);
      clock.at = new Date(T0.getTime() + 90 * DAY);
      cf.getCustomHostname.mockResolvedValue(cfHostname('active', 'active'));
      const view = await service.check('coop-1', actor);
      expect(view.status).toBe('ACTIVE');
      expect(cf.deleteCustomHostname).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('returns the committed result when the host cache invalidation throws', async () => {
      const { service, rows, hostResolver } = setup([claimed()]);
      hostResolver.invalidateCoop.mockRejectedValue(new Error('redis down'));

      const view = await service.remove('coop-1', actor);

      expect(view.host).toBeNull();
      expect(rows.get('coop-1')!.customDomain).toBeNull();
    });

    it('clears the row on the fresh revision when a recheck bumped it after the Cloudflare delete', async () => {
      const { service, rows, hooks, cf, audit } = setup([claimed()]);
      hooks.beforeUpdate = (id) => {
        rows.get(id)!.customDomainRevision += 1;
        hooks.beforeUpdate = undefined;
      };

      const view = await service.remove('coop-1', actor);

      expect(view.host).toBeNull();
      expect(rows.get('coop-1')!.customDomain).toBeNull();
      expect(cf.deleteCustomHostname).toHaveBeenCalledTimes(1);
      expect(audit.log).toHaveBeenCalledTimes(1);
    });

    it('deletes at Cloudflare, clears every column, audits REMOVE and invalidates the old host', async () => {
      const { service, rows, cf, audit, hostResolver } = setup([claimed()]);

      const view = await service.remove('coop-1', actor);

      expect(cf.deleteCustomHostname).toHaveBeenCalledWith('cf-1');
      expect(rows.get('coop-1')).toEqual(
        expect.objectContaining({
          customDomain: null,
          customDomainStatus: 'NONE',
          customDomainFailureReason: null,
          customDomainProofToken: null,
          customDomainCfId: null,
          customDomainCheckedAt: null,
          customDomainPendingSince: null,
          customDomainRevision: 4,
        }),
      );
      expect(view).toEqual(expect.objectContaining({ host: null, status: 'NONE', proofTxt: null }));
      const entry = audit.log.mock.calls[0][0];
      expect(entry).toEqual(expect.objectContaining({ action: 'REMOVE', actorId: 'user-1' }));
      expect(entry.changes).toContainEqual({
        field: 'customDomainProofToken',
        oldValue: '[set]',
        newValue: '[cleared]',
      });
      expect(JSON.stringify(entry)).not.toContain('tok-1');
      expect(JSON.stringify(entry)).not.toContain('cf-1');
      expect(hostResolver.invalidateCoop).toHaveBeenCalledWith('coop-1');
      expect(hostResolver.invalidateHost).toHaveBeenCalledWith(HOST);
    });

    it('is a no-op without a host: no Cloudflare call, no write, no audit', async () => {
      const { service, prisma, cf, audit } = setup();
      const view = await service.remove('coop-1', actor);
      expect(view.host).toBeNull();
      expect(cf.deleteCustomHostname).not.toHaveBeenCalled();
      expect(prisma.coop.updateMany).not.toHaveBeenCalled();
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('accepts a hostname Cloudflare already deleted', async () => {
      const { service, rows, cf } = setup([claimed()]);
      cf.deleteCustomHostname.mockResolvedValue({ id: 'cf-1', alreadyGone: true });
      await service.remove('coop-1', actor);
      expect(rows.get('coop-1')!.customDomain).toBeNull();
    });

    it('answers 503 on a Cloudflare error and leaves the row unchanged', async () => {
      const { service, rows, cf, audit } = setup([claimed()]);
      const before = { ...rows.get('coop-1')! };
      cf.deleteCustomHostname.mockRejectedValue(new CloudflareSaasServerError('down', 500));

      const err = await service.remove('coop-1', actor).catch((e) => e);

      expect(err).toBeInstanceOf(ServiceUnavailableException);
      expect(bodyOf(err).code).toBe('CUSTOM_DOMAINS_UNAVAILABLE');
      expect(rows.get('coop-1')).toEqual(before);
      expect(audit.log).not.toHaveBeenCalled();
    });

    it('answers 409 CONCURRENT_UPDATE when the row changed meanwhile', async () => {
      const { service, rows, hooks } = setup([claimed()]);
      hooks.beforeUpdate = (id) => {
        rows.get(id)!.customDomainRevision += 1;
      };
      const err = await service.remove('coop-1', actor).catch((e) => e);
      expect(bodyOf(err).code).toBe('CONCURRENT_UPDATE');
    });

    it('skips the Cloudflare call for a claim without a hostname id', async () => {
      const { service, rows, cf } = setup([claimed({ customDomainCfId: null })]);
      await service.remove('coop-1', actor);
      expect(cf.deleteCustomHostname).not.toHaveBeenCalled();
      expect(rows.get('coop-1')!.customDomain).toBeNull();
    });
  });

  describe('schedulers', () => {
    it('rechecks pending claims oldest first, 50 at most, and survives one failing coop', async () => {
      const { service, prisma, cf, rows } = setup([
        claimed({ id: 'coop-a', customDomain: 'a.example.be', customDomainCfId: 'cf-a' }),
        claimed({ id: 'coop-b', customDomain: 'b.example.be', customDomainCfId: 'cf-b' }),
      ]);
      cf.getCustomHostname.mockImplementation(async (id: string) => {
        if (id === 'cf-a') throw new CloudflareSaasServerError('down', 502);
        return cfHostname('active', 'pending_validation', id, 'b.example.be');
      });

      await service.recheckPending();

      expect(prisma.coop.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { customDomainStatus: { in: ['PENDING_DNS', 'PENDING_CERT'] } },
          orderBy: { customDomainCheckedAt: { sort: 'asc', nulls: 'first' } },
          take: 50,
        }),
      );
      expect(rows.get('coop-a')!.customDomainStatus).toBe('PENDING_DNS');
      expect(rows.get('coop-b')!.customDomainStatus).toBe('PENDING_CERT');
    });

    it('rechecks every claim nightly', async () => {
      const { service, prisma } = setup([claimed()]);
      await service.recheckAll();
      expect(prisma.coop.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { customDomain: { not: null } }, take: 50 }),
      );
    });

    it('stamps the check when the Cloudflare create fails, so the row leaves the head of the batch', async () => {
      const { service, rows, cf, clock } = setup([
        claimed({ customDomainCfId: null, customDomainCheckedAt: null }),
      ]);
      cf.createCustomHostname.mockRejectedValue(new CloudflareSaasServerError('down', 502));
      clock.at = new Date(T0.getTime() + DAY);

      await service.recheckPending();

      expect(rows.get('coop-1')!.customDomainCheckedAt).toEqual(clock.at);
      expect(rows.get('coop-1')!.customDomain).toBe(HOST);
    });

    it('stamps the check when a Cloudflare 409 has no exact match', async () => {
      const { service, rows, cf, clock } = setup([
        claimed({ customDomainCfId: null, customDomainCheckedAt: null }),
      ]);
      cf.createCustomHostname.mockRejectedValue(new CloudflareSaasConflictError('exists'));
      cf.listCustomHostnames.mockResolvedValue({
        items: [],
        page: 1,
        perPage: 50,
        totalCount: 0,
        totalPages: 0,
      });
      clock.at = new Date(T0.getTime() + DAY);

      await service.recheckPending();

      expect(rows.get('coop-1')!.customDomainCheckedAt).toEqual(clock.at);
      expect(rows.get('coop-1')!.customDomainCfId).toBeNull();
    });

    it('releases an expired claim even while the Cloudflare create keeps failing', async () => {
      const { service, rows, cf, clock } = setup([claimed({ customDomainCfId: null })]);
      cf.createCustomHostname.mockRejectedValue(new CloudflareSaasServerError('down', 502));
      clock.at = new Date(T0.getTime() + 8 * DAY);

      await service.recheckPending();

      expect(cf.createCustomHostname).not.toHaveBeenCalled();
      expect(rows.get('coop-1')!.customDomain).toBeNull();
      expect(rows.get('coop-1')!.customDomainStatus).toBe('NONE');
    });

    it('forgets the deleted Cloudflare id when a release loses the compare-and-swap', async () => {
      const { service, rows, hooks, cf, clock } = setup([claimed()]);
      clock.at = new Date(T0.getTime() + 8 * DAY);
      // Another writer bumps the revision between the Cloudflare delete and the clear.
      hooks.beforeUpdate = (id) => {
        rows.get(id)!.customDomainRevision += 1;
        hooks.beforeUpdate = undefined;
      };

      await service.recheckAll();

      expect(cf.deleteCustomHostname).toHaveBeenCalledWith('cf-1');
      expect(rows.get('coop-1')!.customDomain).toBe(HOST);
      expect(rows.get('coop-1')!.customDomainCfId).toBeNull();
    });

    it('releases an expired claim from the scheduler, without an actor', async () => {
      const { service, rows, audit, clock } = setup([claimed()]);
      clock.at = new Date(T0.getTime() + 8 * DAY);
      await service.recheckAll();
      expect(rows.get('coop-1')!.customDomain).toBeNull();
      const remove = audit.log.mock.calls.find((c) => c[0].action === 'REMOVE')![0];
      expect(remove.actorId).toBeUndefined();
    });
  });
});
