// The controllers import the PDF services; @react-pdf/renderer is ESM that jest cannot load.
jest.mock('@react-pdf/renderer', () => ({ renderToBuffer: jest.fn() }));
jest.mock('@opencoop/pdf-templates', () => ({}));

import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import {
  assertNotDemoAccount,
  DEMO_ACCOUNT_EMAILS,
  DEMO_ACCOUNT_READ_ONLY,
  DEMO_ACCOUNT_READ_ONLY_MESSAGE,
  demoAccountReadOnly,
  isDemoAccountEmail,
} from '../demo/demo-account';
import { DemoAccountGuard } from './demo-account.guard';
import { JwtAuthGuard } from './jwt-auth.guard';
import { AuthController } from '../../modules/auth/auth.controller';
import { ApiKeysController } from '../../modules/api-keys/api-keys.controller';
import { AdminController } from '../../modules/admin/admin.controller';

describe('isDemoAccountEmail', () => {
  it('matches every seeded demo login', () => {
    for (const email of DEMO_ACCOUNT_EMAILS) expect(isDemoAccountEmail(email)).toBe(true);
    expect([...DEMO_ACCOUNT_EMAILS].sort()).toEqual([
      'admin@zonnecooperatie.be',
      'els.devos@email.be',
      'jan.peeters@email.be',
    ]);
  });

  it('ignores case and surrounding spaces', () => {
    expect(isDemoAccountEmail('  Admin@ZonneCooperatie.BE ')).toBe(true);
  });

  it('is false for other, look-alike, empty and missing addresses', () => {
    for (const email of [
      'someone@example.be',
      'admin@zonnecooperatie.be.evil.example',
      'xadmin@zonnecooperatie.be',
      '',
      null,
      undefined,
    ]) {
      expect(isDemoAccountEmail(email)).toBe(false);
    }
    expect(isDemoAccountEmail(42 as unknown as string)).toBe(false);
  });
});

describe('demoAccountReadOnly', () => {
  it('is a 403 with the one code and message', () => {
    const err = demoAccountReadOnly();
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.getStatus()).toBe(403);
    expect(err.getResponse()).toEqual({
      statusCode: 403,
      code: DEMO_ACCOUNT_READ_ONLY,
      message: DEMO_ACCOUNT_READ_ONLY_MESSAGE,
    });
    expect(DEMO_ACCOUNT_READ_ONLY).toBe('DEMO_ACCOUNT_READ_ONLY');
    expect(DEMO_ACCOUNT_READ_ONLY_MESSAGE).toBe('Demo account credentials cannot be modified');
  });

  it('assertNotDemoAccount throws only for a demo login', () => {
    expect(() => assertNotDemoAccount('jan.peeters@email.be')).toThrow(ForbiddenException);
    expect(() => assertNotDemoAccount('someone@example.be')).not.toThrow();
    expect(() => assertNotDemoAccount(null)).not.toThrow();
  });
});

describe('DemoAccountGuard', () => {
  function setup(dbEmail: string | null) {
    const prisma = {
      user: {
        findUnique: jest.fn(async () => (dbEmail === null ? null : { email: dbEmail })),
      },
    };
    const guard = new DemoAccountGuard(prisma as never);
    const ctx = (user: unknown) =>
      ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as unknown as ExecutionContext;
    return { prisma, guard, ctx };
  }

  it('refuses a demo account with DEMO_ACCOUNT_READ_ONLY', async () => {
    const { guard, ctx, prisma } = setup('admin@zonnecooperatie.be');
    await expect(guard.canActivate(ctx({ id: 'u-demo' }))).rejects.toMatchObject({
      status: 403,
      response: { code: DEMO_ACCOUNT_READ_ONLY },
    });
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'u-demo' },
      select: { email: true },
    });
  });

  it('lets a normal account through', async () => {
    const { guard, ctx } = setup('someone@example.be');
    await expect(guard.canActivate(ctx({ id: 'u-1' }))).resolves.toBe(true);
  });

  it('decides on the database e-mail, not the token claim', async () => {
    // A token claiming a non-demo e-mail does not unlock a demo row...
    const demoRow = setup('els.devos@email.be');
    await expect(
      demoRow.guard.canActivate(demoRow.ctx({ id: 'u-demo', email: 'someone@example.be' })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    // ...and a token claiming a demo e-mail does not block a normal row.
    const normalRow = setup('someone@example.be');
    await expect(
      normalRow.guard.canActivate(normalRow.ctx({ id: 'u-1', email: 'els.devos@email.be' })),
    ).resolves.toBe(true);
  });

  it('fails closed without an authenticated user', async () => {
    const { guard, ctx, prisma } = setup('someone@example.be');
    await expect(guard.canActivate(ctx(undefined))).resolves.toBe(false);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});

/**
 * Every credential route carries the guard after JwtAuthGuard. A new credential route has
 * to be added here and to the guard, or this list shows what it lacks.
 */
describe('credential routes carry DemoAccountGuard', () => {
  function guardsOf(handler: object): unknown[] {
    return (Reflect.getMetadata(GUARDS_METADATA, handler) as unknown[] | undefined) ?? [];
  }

  const authRoutes: (keyof AuthController)[] = [
    'changePassword',
    'mfaSetup',
    'mfaEnable',
    'mfaDisable',
    'mfaRegenerateRecoveryCodes',
    'webauthnRegisterOptions',
    'webauthnRegisterVerify',
    'webauthnDeleteCredential',
    'webauthnRenameCredential',
  ];

  it.each(authRoutes)('AuthController.%s: JwtAuthGuard then DemoAccountGuard', (name) => {
    expect(guardsOf(AuthController.prototype[name] as object)).toEqual([
      JwtAuthGuard,
      DemoAccountGuard,
    ]);
  });

  it.each(['create', 'revoke'] as const)('ApiKeysController.%s', (name) => {
    expect(guardsOf(ApiKeysController.prototype[name])).toEqual([DemoAccountGuard]);
    // The class guards (JwtAuthGuard first) run before method guards.
    expect(guardsOf(ApiKeysController)[0]).toBe(JwtAuthGuard);
  });

  it('AdminController.regenerateApiKey (coop external API key)', () => {
    expect(guardsOf(AdminController.prototype.regenerateApiKey)).toEqual([DemoAccountGuard]);
    expect(guardsOf(AdminController)[0]).toBe(JwtAuthGuard);
  });

  it('read-only routes stay open to demo accounts', () => {
    expect(guardsOf(AuthController.prototype.mfaStatus)).toEqual([JwtAuthGuard]);
    expect(guardsOf(AuthController.prototype.webauthnListCredentials)).toEqual([JwtAuthGuard]);
    expect(guardsOf(AuthController.prototype.getProfile)).toEqual([JwtAuthGuard]);
    expect(guardsOf(ApiKeysController.prototype.list)).toEqual([]);
  });
});
