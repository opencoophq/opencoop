import 'reflect-metadata';
import {
  CanActivate,
  ExecutionContext,
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CoopGuard } from '../../common/guards/coop.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { SubscriptionGuard } from '../../common/guards/subscription.guard';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { SKIP_SUBSCRIPTION_CHECK_KEY } from '../../common/decorators/skip-subscription-check.decorator';
import { BillingService } from '../billing/billing.service';
import { CustomDomainsEnabledGuard } from './custom-domains-enabled.guard';
import { CustomDomainController } from './custom-domain.controller';
import { CustomDomainService } from './custom-domain.service';

interface SessionUser {
  id: string;
  email: string;
  role: string;
  coopIds?: string[];
  coopPermissions?: Record<string, Record<string, boolean>>;
}

const session: { user: SessionUser | null } = { user: null };

class TestJwtGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    context.switchToHttp().getRequest().user = session.user;
    return session.user !== null;
  }
}

describe('CustomDomainController routes', () => {
  let app: INestApplication;
  let baseUrl: string;
  const domains = {
    get: jest.fn(),
    register: jest.fn(),
    check: jest.fn(),
    remove: jest.fn(),
  };
  const billing = { isReadOnly: jest.fn() };
  const view = {
    host: 'leden.bronsgroen.be',
    status: 'PENDING_DNS',
    reason: 'cname_pending',
    checkedAt: null,
    releaseAt: null,
    cnameTarget: 'bronsgroen.opencoop.be',
    proofTxt: null,
    aliasEnabled: true,
    eligible: true,
  };

  const savedEnv = { ...process.env };

  beforeAll(async () => {
    process.env.CUSTOM_DOMAINS_ENABLED = 'true';
    process.env.CLOUDFLARE_SAAS_ENABLED = 'true';
    process.env.CLOUDFLARE_SAAS_ZONE_ID = 'zone123';
    process.env.CLOUDFLARE_SAAS_API_TOKEN = 'test-token-not-real-0123456789';
    process.env.CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER = 'acc.opencoop.be';
    const moduleRef = await Test.createTestingModule({
      controllers: [CustomDomainController],
      providers: [
        RolesGuard,
        CoopGuard,
        PermissionGuard,
        SubscriptionGuard,
        { provide: CustomDomainService, useValue: domains },
        { provide: BillingService, useValue: billing },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(TestJwtGuard)
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    process.env = savedEnv;
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    session.user = {
      id: 'user-1',
      email: 'admin@example.be',
      role: 'COOP_ADMIN',
      coopIds: ['coop-1'],
      coopPermissions: { 'coop-1': { canManageSettings: true } },
    };
    for (const fn of Object.values(domains)) fn.mockResolvedValue(view);
    billing.isReadOnly.mockResolvedValue(false);
  });

  function call(method: string, path: string, body?: unknown) {
    return fetch(`${baseUrl}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  const base = '/admin/coops/coop-1/custom-domain';

  it('serves GET, PUT, POST check and DELETE for an admin with canManageSettings', async () => {
    const got = await call('GET', base);
    expect(got.status).toBe(200);
    expect(await got.json()).toEqual(view);
    expect(domains.get).toHaveBeenCalledWith('coop-1');

    expect((await call('PUT', base, { host: 'leden.bronsgroen.be' })).status).toBe(200);
    expect(domains.register).toHaveBeenCalledWith(
      'coop-1',
      'leden.bronsgroen.be',
      expect.objectContaining({ actorId: 'user-1' }),
    );

    expect((await call('POST', `${base}/check`)).status).toBe(201);
    expect(domains.check).toHaveBeenCalledWith(
      'coop-1',
      expect.objectContaining({ actorId: 'user-1' }),
    );

    expect((await call('DELETE', base)).status).toBe(200);
    expect(domains.remove).toHaveBeenCalledWith(
      'coop-1',
      expect.objectContaining({ actorId: 'user-1' }),
    );
  });

  it('passes the 404 through while the feature is off', async () => {
    domains.get.mockRejectedValue(new NotFoundException());
    expect((await call('GET', base)).status).toBe(404);
  });

  it('refuses an admin of another coop, one without canManageSettings, and a shareholder', async () => {
    expect((await call('GET', '/admin/coops/coop-2/custom-domain')).status).toBe(403);

    session.user!.coopPermissions = { 'coop-1': { canManageSettings: false } };
    expect((await call('PUT', base, { host: 'leden.bronsgroen.be' })).status).toBe(403);

    session.user = { id: 'u2', email: 's@example.be', role: 'SHAREHOLDER', coopIds: ['coop-1'] };
    expect((await call('DELETE', base)).status).toBe(403);

    session.user = null;
    expect((await call('GET', base)).status).toBe(403);

    for (const fn of Object.values(domains)) expect(fn).not.toHaveBeenCalled();
  });

  it('rejects a body without a string host, a host over 253 characters, or extra fields', async () => {
    expect((await call('PUT', base, {})).status).toBe(400);
    expect((await call('PUT', base, { host: 42 })).status).toBe(400);
    expect((await call('PUT', base, { host: `${'a'.repeat(251)}.be` })).status).toBe(400);
    expect((await call('PUT', base, { host: 'leden.bronsgroen.be', coopId: 'x' })).status).toBe(
      400,
    );
    expect(domains.register).not.toHaveBeenCalled();
  });

  it('lets a read-only (expired) coop remove, but not register or check', async () => {
    billing.isReadOnly.mockResolvedValue(true);

    expect((await call('DELETE', base)).status).toBe(200);
    expect(domains.remove).toHaveBeenCalled();

    const put = await call('PUT', base, { host: 'leden.bronsgroen.be' });
    expect(put.status).toBe(403);
    expect((await call('POST', `${base}/check`)).status).toBe(403);
    expect(domains.register).not.toHaveBeenCalled();
    expect(domains.check).not.toHaveBeenCalled();
  });

  it('answers 404 with either flag off, before authentication, billing or the service', async () => {
    for (const flag of ['CUSTOM_DOMAINS_ENABLED', 'CLOUDFLARE_SAAS_ENABLED']) {
      const before = process.env[flag];
      process.env[flag] = 'false';
      session.user = null;
      try {
        for (const [method, path] of [
          ['GET', base],
          ['PUT', base],
          ['POST', `${base}/check`],
          ['DELETE', base],
        ] as const) {
          const res = await call(
            method,
            path,
            method === 'PUT' ? { host: 'leden.x.be' } : undefined,
          );
          expect(res.status).toBe(404);
        }
      } finally {
        process.env[flag] = before;
      }
    }
    expect(billing.isReadOnly).not.toHaveBeenCalled();
    for (const fn of Object.values(domains)) expect(fn).not.toHaveBeenCalled();
  });

  describe('metadata', () => {
    const proto = CustomDomainController.prototype;
    const reflect = (key: string, target: object) => Reflect.getMetadata(key, target);

    it('guards the class with the same guards, roles and permission as the alias', () => {
      expect(reflect('__guards__', CustomDomainController)).toEqual([
        CustomDomainsEnabledGuard,
        JwtAuthGuard,
        RolesGuard,
        CoopGuard,
        SubscriptionGuard,
        PermissionGuard,
      ]);
      expect(reflect(ROLES_KEY, CustomDomainController)).toEqual(['SYSTEM_ADMIN', 'COOP_ADMIN']);
      expect(reflect(PERMISSIONS_KEY, CustomDomainController)).toEqual(['canManageSettings']);
      expect(reflect('path', CustomDomainController)).toBe('admin/coops/:coopId/custom-domain');
    });

    it('skips the subscription check on DELETE only', () => {
      expect(reflect(SKIP_SUBSCRIPTION_CHECK_KEY, proto.remove)).toBe(true);
      for (const handler of [proto.get, proto.register, proto.check]) {
        expect(reflect(SKIP_SUBSCRIPTION_CHECK_KEY, handler)).toBeUndefined();
      }
    });

    it('throttles register and remove to 5 and check to 10 per minute', () => {
      expect(reflect('THROTTLER:LIMITdefault', proto.register)).toBe(5);
      expect(reflect('THROTTLER:TTLdefault', proto.register)).toBe(60000);
      expect(reflect('THROTTLER:LIMITdefault', proto.check)).toBe(10);
      expect(reflect('THROTTLER:TTLdefault', proto.check)).toBe(60000);
      expect(reflect('THROTTLER:LIMITdefault', proto.remove)).toBe(5);
      expect(reflect('THROTTLER:TTLdefault', proto.remove)).toBe(60000);
      expect(reflect('THROTTLER:LIMITdefault', proto.get)).toBeUndefined();
    });
  });
});
