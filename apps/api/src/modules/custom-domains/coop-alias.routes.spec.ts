import 'reflect-metadata';
import { CanActivate, ExecutionContext, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CoopGuard } from '../../common/guards/coop.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { SubscriptionGuard } from '../../common/guards/subscription.guard';
import { CoopAliasController } from './coop-alias.controller';
import { CoopAliasService } from './coop-alias.service';
import { BillingService } from '../billing/billing.service';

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

describe('CoopAliasController routes', () => {
  let app: INestApplication;
  let baseUrl: string;
  const alias = { get: jest.fn(), set: jest.fn() };
  const billing = { isReadOnly: jest.fn() };
  const state = {
    aliasHost: 'bronsgroen.opencoop.be',
    cnameTarget: 'bronsgroen.opencoop.be',
    enabled: true,
    requested: true,
    eligible: true,
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [CoopAliasController],
      providers: [
        RolesGuard,
        CoopGuard,
        PermissionGuard,
        SubscriptionGuard,
        { provide: CoopAliasService, useValue: alias },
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
    alias.get.mockResolvedValue(state);
    alias.set.mockResolvedValue(state);
    billing.isReadOnly.mockResolvedValue(false);
  });

  function call(method: string, path: string, body?: unknown) {
    return fetch(`${baseUrl}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  it('reads and sets the alias for an admin of that coop with canManageSettings', async () => {
    const got = await call('GET', '/admin/coops/coop-1/alias');
    expect(got.status).toBe(200);
    expect(await got.json()).toEqual(state);
    expect(alias.get).toHaveBeenCalledWith('coop-1');

    const put = await call('PUT', '/admin/coops/coop-1/alias', { enabled: true });
    expect(put.status).toBe(200);
    expect(alias.set).toHaveBeenCalledWith(
      'coop-1',
      true,
      expect.objectContaining({ actorId: 'user-1' }),
    );
  });

  it('refuses an admin of another coop', async () => {
    expect((await call('GET', '/admin/coops/coop-2/alias')).status).toBe(403);
    expect((await call('PUT', '/admin/coops/coop-2/alias', { enabled: false })).status).toBe(403);
    expect(alias.get).not.toHaveBeenCalled();
    expect(alias.set).not.toHaveBeenCalled();
  });

  it('refuses a coop admin without canManageSettings', async () => {
    session.user!.coopPermissions = { 'coop-1': { canManageSettings: false } };
    expect((await call('GET', '/admin/coops/coop-1/alias')).status).toBe(403);
    expect((await call('PUT', '/admin/coops/coop-1/alias', { enabled: true })).status).toBe(403);
    expect(alias.set).not.toHaveBeenCalled();
  });

  it('refuses a shareholder', async () => {
    session.user = { id: 'u2', email: 's@example.be', role: 'SHAREHOLDER', coopIds: ['coop-1'] };
    expect((await call('GET', '/admin/coops/coop-1/alias')).status).toBe(403);
    expect(alias.get).not.toHaveBeenCalled();
  });

  it('refuses an anonymous caller', async () => {
    session.user = null;
    expect((await call('GET', '/admin/coops/coop-1/alias')).status).toBe(403);
  });

  it('rejects a body without a boolean enabled, or with other fields', async () => {
    expect((await call('PUT', '/admin/coops/coop-1/alias', {})).status).toBe(400);
    expect((await call('PUT', '/admin/coops/coop-1/alias', { enabled: 'yes' })).status).toBe(400);
    expect(
      (await call('PUT', '/admin/coops/coop-1/alias', { enabled: true, slug: 'other' })).status,
    ).toBe(400);
    expect(alias.set).not.toHaveBeenCalled();
  });

  it('lets a read-only (expired) coop switch the alias off, but not on', async () => {
    billing.isReadOnly.mockResolvedValue(true);

    const off = await call('PUT', '/admin/coops/coop-1/alias', { enabled: false });
    expect(off.status).toBe(200);
    expect(alias.set).toHaveBeenCalledWith('coop-1', false, expect.anything());

    alias.set.mockClear();
    const on = await call('PUT', '/admin/coops/coop-1/alias', { enabled: true });
    expect(on.status).toBe(403);
    expect(await on.json()).toEqual(expect.objectContaining({ code: 'SUBSCRIPTION_REQUIRED' }));
    expect(alias.set).not.toHaveBeenCalled();
  });
});
