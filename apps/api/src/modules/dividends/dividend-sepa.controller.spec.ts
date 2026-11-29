import { ForbiddenException, ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CoopGuard } from '../../common/guards/coop.guard';
import { SubscriptionGuard } from '../../common/guards/subscription.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import type { CurrentUserData } from '../../common/decorators/current-user.decorator';
import { DividendSepaController } from './dividend-sepa.controller';

const COOP = 'coop-1';
const proto = DividendSepaController.prototype as unknown as Record<string, unknown>;
const ROUTES = Object.getOwnPropertyNames(DividendSepaController.prototype).filter(
  (name) => name !== 'constructor' && Reflect.getMetadata(PATH_METADATA, proto[name] as object),
);

function http(user: Partial<CurrentUserData>, handler: string) {
  return {
    switchToHttp: () => ({ getRequest: () => ({ params: { coopId: COOP }, user, method: 'GET' }) }),
    getHandler: () => proto[handler],
    getClass: () => DividendSepaController,
  } as unknown as ExecutionContext;
}

function fakeRes() {
  const headers: Record<string, string> = {};
  return {
    headers,
    setHeader: jest.fn((key: string, value: string) => {
      headers[key.toLowerCase()] = value;
    }),
    send: jest.fn(),
  };
}

function build() {
  const service = {
    getSummary: jest.fn(async () => ({ periodId: 'p-1' })),
    buildFile: jest.fn(async () => ({
      filename: 'dividend-2025-pain.001.001.09.xml',
      xml: '<?xml version="1.0"?><Document/>',
    })),
    buildExcludedCsv: jest.fn(async () => ({
      filename: 'dividend-2025-sepa-excluded.csv',
      csv: 'Member number;Name;Reason;Net amount',
    })),
  };
  return { controller: new DividendSepaController(service as never), service };
}

describe('DividendSepaController routes', () => {
  it('mounts under the dividend period', () => {
    expect(Reflect.getMetadata(PATH_METADATA, DividendSepaController)).toBe(
      'admin/coops/:coopId/dividends/:id/sepa',
    );
  });

  it('exposes exactly the three GET routes', () => {
    const paths = ROUTES.map((name) => Reflect.getMetadata(PATH_METADATA, proto[name] as object));
    expect(paths.sort()).toEqual(['/', 'excluded.csv', 'pain001']);
    for (const name of ROUTES) {
      expect(Reflect.getMetadata(METHOD_METADATA, proto[name] as object)).toBe(0); // GET
    }
  });

  it('uses the admin guard stack on every route', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, DividendSepaController)).toEqual([
      JwtAuthGuard,
      RolesGuard,
      CoopGuard,
      SubscriptionGuard,
      PermissionGuard,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, DividendSepaController)).toEqual([
      'SYSTEM_ADMIN',
      'COOP_ADMIN',
    ]);
    for (const name of ROUTES) {
      expect(Reflect.getMetadata(GUARDS_METADATA, proto[name] as object)).toBeUndefined();
    }
  });

  it('requires canManageDividends everywhere and canViewPII for the two downloads', () => {
    const reflector = new Reflector();
    const perms = Object.fromEntries(
      ROUTES.map((name) => [
        name,
        reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
          proto[name] as () => void,
          DividendSepaController,
        ]),
      ]),
    );
    expect(perms).toEqual({
      summary: ['canManageDividends'],
      pain001: ['canManageDividends', 'canViewPII'],
      excludedCsv: ['canManageDividends', 'canViewPII'],
    });
  });

  it('PermissionGuard refuses the downloads without canViewPII and allows the summary', () => {
    const guard = new PermissionGuard(new Reflector());
    const user = (perms: Record<string, boolean>) =>
      ({
        id: 'u-1',
        role: 'COOP_ADMIN',
        coopIds: [COOP],
        coopPermissions: { [COOP]: perms as never },
      }) as Partial<CurrentUserData>;
    const noPii = user({ canManageDividends: true, canViewPII: false });
    expect(guard.canActivate(http(noPii, 'summary'))).toBe(true);
    expect(() => guard.canActivate(http(noPii, 'pain001'))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(http(noPii, 'excludedCsv'))).toThrow(ForbiddenException);
    const full = user({ canManageDividends: true, canViewPII: true });
    expect(guard.canActivate(http(full, 'pain001'))).toBe(true);
    expect(guard.canActivate(http(full, 'excludedCsv'))).toBe(true);
  });

  it('PermissionGuard refuses an admin without canManageDividends', () => {
    const guard = new PermissionGuard(new Reflector());
    const user = {
      id: 'u-1',
      role: 'COOP_ADMIN',
      coopIds: [COOP],
      coopPermissions: { [COOP]: { canManageDividends: false } as never },
    } as Partial<CurrentUserData>;
    for (const name of ROUTES) {
      expect(() => guard.canActivate(http(user, name))).toThrow(ForbiddenException);
    }
  });
});

describe('DividendSepaController handlers', () => {
  it('returns the summary as JSON with no-store', async () => {
    const { controller, service } = build();
    const res = fakeRes();
    const user = { id: 'u-1', role: 'COOP_ADMIN', coopPermissions: {} } as never;
    await expect(controller.summary(COOP, 'p-1', user, res as never)).resolves.toEqual({
      periodId: 'p-1',
    });
    expect(service.getSummary).toHaveBeenCalledWith(COOP, 'p-1', true);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it.each([
    ['a coop admin without canViewPII', 'COOP_ADMIN', { [COOP]: { canViewPII: false } }, false],
    ['a coop admin with canViewPII', 'COOP_ADMIN', { [COOP]: { canViewPII: true } }, true],
    ['canViewPII on another coop only', 'COOP_ADMIN', { other: { canViewPII: false } }, true],
    ['a system admin', 'SYSTEM_ADMIN', { [COOP]: { canViewPII: false } }, true],
  ])('summary for %s passes canViewPII to the service', async (_l, role, coopPermissions, pii) => {
    const { controller, service } = build();
    const user = { id: 'u-1', role, coopPermissions } as never;
    await controller.summary(COOP, 'p-1', user, fakeRes() as never);
    expect(service.getSummary).toHaveBeenCalledWith(COOP, 'p-1', pii);
  });

  it('sends the pain.001 as an XML attachment with no-store', async () => {
    const { controller, service } = build();
    const res = fakeRes();
    const req = { ip: '10.0.0.1', headers: { 'user-agent': 'jest' } };
    await controller.pain001(
      COOP,
      'p-1',
      { executionDate: '2026-12-01' },
      { id: 'u-1' } as CurrentUserData,
      req as never,
      res as never,
    );
    expect(service.buildFile).toHaveBeenCalledWith(COOP, 'p-1', {
      executionDate: '2026-12-01',
      actorId: 'u-1',
      ipAddress: '10.0.0.1',
      userAgent: 'jest',
    });
    expect(res.headers).toEqual({
      'content-type': 'application/xml; charset=utf-8',
      'content-disposition': 'attachment; filename="dividend-2025-pain.001.001.09.xml"',
      'cache-control': 'no-store',
    });
    expect(res.send).toHaveBeenCalledWith('<?xml version="1.0"?><Document/>');
  });

  it('sends the excluded list as a CSV attachment with no-store', async () => {
    const { controller, service } = build();
    const res = fakeRes();
    await controller.excludedCsv(COOP, 'p-1', res as never);
    expect(service.buildExcludedCsv).toHaveBeenCalledWith(COOP, 'p-1');
    expect(res.headers).toEqual({
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="dividend-2025-sepa-excluded.csv"',
      'cache-control': 'no-store',
    });
    expect(res.send).toHaveBeenCalledWith('Member number;Name;Reason;Net amount');
  });
});
