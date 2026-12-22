jest.mock('@react-pdf/renderer', () => ({ renderToBuffer: jest.fn() }));
jest.mock('@opencoop/pdf-templates', () => ({ RegisterExtract: function RegisterExtract() {} }));

import {
  ConflictException,
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { PERMISSIONS_KEY } from '../../common/decorators/permissions.decorator';
import type { CurrentUserData } from '../../common/decorators/current-user.decorator';
import {
  FORMAL_REGISTER_DISABLED,
  FormalRegisterEnabledGuard,
} from './formal-register-enabled.guard';
import { RegisterController, canViewPII } from './register.controller';

const COOP = 'coop-1';
const proto = RegisterController.prototype as unknown as Record<string, unknown>;
const ROUTES = Object.getOwnPropertyNames(RegisterController.prototype).filter(
  (name) => name !== 'constructor' && Reflect.getMetadata(PATH_METADATA, proto[name] as object),
);

function http(params: Record<string, string>, user?: Partial<CurrentUserData>, handler?: string) {
  return {
    switchToHttp: () => ({ getRequest: () => ({ params, user, method: 'GET' }) }),
    getHandler: () => (handler ? proto[handler] : () => undefined),
    getClass: () => RegisterController,
  } as unknown as ExecutionContext;
}

function admin(perms: Record<string, boolean>): CurrentUserData {
  return {
    id: 'u-1',
    email: 'admin@example.test',
    role: 'COOP_ADMIN',
    coopIds: [COOP],
    coopPermissions: { [COOP]: perms as never },
  };
}

describe('RegisterController routes', () => {
  it('exposes exactly the five register routes', () => {
    const paths = ROUTES.map((name) => Reflect.getMetadata(PATH_METADATA, proto[name] as object));
    expect(paths.sort()).toEqual(['/', 'entries', 'extract', 'extracts/verify', 'reconciliation']);
    for (const name of ROUTES) {
      expect(Reflect.getMetadata(METHOD_METADATA, proto[name] as object)).toBe(0); // GET
    }
  });

  it('puts the flag guard on the class, after the auth and permission guards', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, RegisterController) as unknown[];
    expect(guards[guards.length - 1]).toBe(FormalRegisterEnabledGuard);
    expect(guards.indexOf(PermissionGuard)).toBeGreaterThanOrEqual(0);
    // No route replaces the class guards, so the flag check covers every route.
    for (const name of ROUTES) {
      expect(Reflect.getMetadata(GUARDS_METADATA, proto[name] as object)).toBeUndefined();
    }
  });

  it('requires canViewShareholderRegister on every route and canViewPII for the extract', () => {
    const reflector = new Reflector();
    for (const name of ROUTES) {
      const perms = reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
        proto[name] as () => void,
        RegisterController,
      ]);
      expect(perms).toContain('canViewShareholderRegister');
      expect(perms.includes('canViewPII')).toBe(name === 'extract');
    }
  });

  it('PermissionGuard refuses the extract without canViewPII and allows the reads', () => {
    const guard = new PermissionGuard(new Reflector());
    const viewer = admin({ canViewShareholderRegister: true, canViewPII: false });
    expect(() => guard.canActivate(http({ coopId: COOP }, viewer, 'extract'))).toThrow(
      ForbiddenException,
    );
    expect(guard.canActivate(http({ coopId: COOP }, viewer, 'holdings'))).toBe(true);
    const full = admin({ canViewShareholderRegister: true, canViewPII: true });
    expect(guard.canActivate(http({ coopId: COOP }, full, 'extract'))).toBe(true);
  });
});

describe('FormalRegisterEnabledGuard', () => {
  const guardFor = (row: { formalRegisterEnabled: boolean } | null) => {
    const prisma = { coop: { findUnique: jest.fn(async () => row) } };
    return { guard: new FormalRegisterEnabledGuard(prisma as never), prisma };
  };

  it.each(['holdings', 'entries', 'extract', 'verify', 'reconciliation'])(
    'answers 404 on %s while the flag is off',
    async (handler) => {
      const { guard } = guardFor({ formalRegisterEnabled: false });
      await expect(guard.canActivate(http({ coopId: COOP }, undefined, handler))).rejects.toThrow(
        new NotFoundException(FORMAL_REGISTER_DISABLED),
      );
    },
  );

  it('answers 404 for an unknown coop', async () => {
    const { guard } = guardFor(null);
    await expect(guard.canActivate(http({ coopId: 'nope' }))).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('lets the request through when the flag is on, reading the route coop', async () => {
    const { guard, prisma } = guardFor({ formalRegisterEnabled: true });
    await expect(guard.canActivate(http({ coopId: COOP }))).resolves.toBe(true);
    expect(prisma.coop.findUnique).toHaveBeenCalledWith({
      where: { id: COOP },
      select: { formalRegisterEnabled: true },
    });
  });
});

describe('RegisterController handlers', () => {
  function build() {
    const service = {
      getHoldings: jest.fn(async () => ({ members: [] })),
      getEntries: jest.fn(async () => []),
      generateExtract: jest.fn(async () => ({
        pdf: Buffer.from('%PDF-1.3'),
        extractId: 'ext-1',
        contentHash: 'b'.repeat(64),
        filename: 'register-extract-2025-06-30.pdf',
      })),
      verifyExtract: jest.fn(async () => ({ found: false })),
      reconcile: jest.fn(async () => ({ ok: true })),
    };
    return { controller: new RegisterController(service as never), service };
  }

  it('masks for an admin with canViewPII false, as the shareholder endpoints do', async () => {
    const { controller, service } = build();
    await controller.holdings(COOP, {}, admin({ canViewPII: false }));
    await controller.entries(COOP, {}, admin({ canViewPII: false }));
    expect(service.getHoldings).toHaveBeenCalledWith(COOP, {}, false);
    expect(service.getEntries).toHaveBeenCalledWith(COOP, {}, false);
  });

  it('canViewPII: system admin always, coop admin unless explicitly false', () => {
    expect(canViewPII({ ...admin({ canViewPII: false }), role: 'SYSTEM_ADMIN' }, COOP)).toBe(true);
    expect(canViewPII(admin({ canViewPII: true }), COOP)).toBe(true);
    expect(canViewPII(admin({ canViewPII: false }), COOP)).toBe(false);
  });

  it('sends the extract as a PDF with its id and fingerprint in headers', async () => {
    const { controller, service } = build();
    const headers: Record<string, string> = {};
    const res = {
      setHeader: jest.fn((k: string, v: string) => (headers[k] = v)),
      send: jest.fn(),
    };
    await controller.extract(COOP, { asOf: '2025-06-30' }, admin({}), res as never);
    expect(service.generateExtract).toHaveBeenCalledWith(COOP, { asOf: '2025-06-30' }, 'u-1');
    expect(headers).toMatchObject({
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="register-extract-2025-06-30.pdf"',
      'X-Register-Extract-Id': 'ext-1',
      'X-Register-Extract-Hash': 'b'.repeat(64),
    });
    expect((res.send.mock.calls[0] as unknown[])[0]).toEqual(Buffer.from('%PDF-1.3'));
  });

  it('answers 409 and sends nothing for a coop whose register was never backfilled', async () => {
    const { controller, service } = build();
    service.generateExtract.mockRejectedValueOnce(
      new ConflictException('Register not initialised for this coop; run the backfill first'),
    );
    const res = { setHeader: jest.fn(), send: jest.fn() };
    await expect(controller.extract(COOP, {}, admin({}), res as never)).rejects.toMatchObject({
      status: 409,
    });
    expect(res.setHeader).not.toHaveBeenCalled();
    expect(res.send).not.toHaveBeenCalled();
  });
});
