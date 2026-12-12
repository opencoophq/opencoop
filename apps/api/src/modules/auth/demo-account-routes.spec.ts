// The controllers import the PDF services; @react-pdf/renderer is ESM that jest cannot load.
jest.mock('@react-pdf/renderer', () => ({ renderToBuffer: jest.fn() }));
jest.mock('@opencoop/pdf-templates', () => ({}));

jest.mock('bcrypt', () => ({
  compare: jest.fn(async () => true),
  hash: jest.fn(async () => 'hashed-new-password'),
}));

import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { request as httpRequest } from 'http';
import { hashToken } from '../../common/crypto/hash-token';
import { DEMO_ACCOUNT_READ_ONLY } from '../../common/demo/demo-account';
import { CoopGuard } from '../../common/guards/coop.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { SubscriptionGuard } from '../../common/guards/subscription.guard';
import { AppUrlService } from '../../common/urls/app-url.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AdminController } from '../admin/admin.controller';
import { ApiKeysController } from '../api-keys/api-keys.controller';
import { ApiKeysService } from '../api-keys/api-keys.service';
import { AuditService } from '../audit/audit.service';
import { CoopAdminsService } from '../coop-admins/coop-admins.service';
import { CoopsService } from '../coops/coops.service';
import { HostResolverService } from '../hosts/host-resolver.service';
import { RequestHostService } from '../hosts/request-host.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { EmancipationService } from './emancipation.service';
import { HostSessionScopeService } from './host-session-scope';
import { MagicLinkService } from './magic-link.service';
import { MfaService } from './mfa.service';
import { OAuthRelayService } from './oauth-relay.service';
import { OAuthService } from './oauth.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { TokenService } from './token.service';
import { WebAuthnService } from './webauthn.service';

/**
 * TE-32: the shared demo logins cannot change their credentials. Through a real Nest HTTP
 * app with the REAL AuthController, ApiKeysController and AdminController (real route
 * paths and guard metadata), the real DemoAccountGuard, JwtAuthGuard, JwtStrategy,
 * TokenService and AuthService (its prisma is an in-memory fake). The MFA, passkey, API-key
 * and coop services behind the routes are jest.fn fakes. The coop-level guards (roles,
 * coop, subscription, permission) are overridden to allow: they are not what is tested.
 *
 * Each route is called twice: by a demo account (403 DEMO_ACCOUNT_READ_ONLY, nothing
 * called) and by a normal account (2xx, the service called).
 */

const JWT_SECRET = 'test-only-secret';
const COOP_ID = 'coop-a-id';
const DEMO_EMAIL = 'admin@zonnecooperatie.be';

type UserRow = {
  id: string;
  email: string;
  name: string | null;
  role: string;
  preferredLanguage: string;
  emailVerified: Date | null;
  mfaEnabled: boolean;
  sessionVersion: number;
  passwordHash: string | null;
  passwordResetToken: string | null;
  passwordResetExpires: Date | null;
  coopAdminOf: unknown[];
};

function userRow(id: string, email: string): UserRow {
  return {
    id,
    email,
    name: null,
    role: 'COOP_ADMIN',
    preferredLanguage: 'nl',
    emailVerified: new Date(),
    mfaEnabled: false,
    sessionVersion: 0,
    passwordHash: 'stored-hash',
    passwordResetToken: null,
    passwordResetExpires: null,
    coopAdminOf: [
      {
        coopId: COOP_ID,
        permissionOverrides: null,
        roles: [{ role: { permissions: { canManageSettings: true } } }],
      },
    ],
  };
}

function pick(user: UserRow, select?: Record<string, boolean>) {
  if (!select) return { ...user };
  return Object.fromEntries(Object.keys(select).map((k) => [k, user[k as keyof UserRow]]));
}

/** In-memory stand-in for the Prisma calls of the token, strategy, guard and reset paths. */
function fakePrisma() {
  const users = new Map<string, UserRow>();
  const prisma = {
    users,
    user: {
      findUnique: jest.fn(
        async (args: {
          where: { id?: string; email?: string };
          select?: Record<string, boolean>;
        }) => {
          const user = args.where.id
            ? users.get(args.where.id)
            : [...users.values()].find((u) => u.email === args.where.email);
          return user ? pick(user, args.select) : null;
        },
      ),
      findFirst: jest.fn(
        async (args: {
          where: { passwordResetToken?: string; passwordResetExpires?: { gt: Date } };
        }) => {
          const user = [...users.values()].find(
            (u) =>
              u.passwordResetToken === args.where.passwordResetToken &&
              !!u.passwordResetExpires &&
              u.passwordResetExpires > (args.where.passwordResetExpires?.gt ?? new Date(0)),
          );
          return user ? { ...user } : null;
        },
      ),
      update: jest.fn(async (args: { where: { id: string }; data: Record<string, unknown> }) => {
        const user = users.get(args.where.id);
        if (!user) throw new Error('P2025: record not found');
        for (const [key, value] of Object.entries(args.data)) {
          if (value && typeof value === 'object' && 'increment' in value) {
            (user as Record<string, unknown>)[key] =
              (user[key as keyof UserRow] as number) + (value as { increment: number }).increment;
          } else {
            (user as Record<string, unknown>)[key] = value;
          }
        }
        return { ...user };
      }),
    },
    refreshToken: {
      create: jest.fn(async (args: { data: Record<string, unknown> }) => ({
        id: `sess-${Math.random()}`,
        revokedAt: null,
        ...args.data,
      })),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    shareholder: { findUnique: jest.fn(async () => null), findFirst: jest.fn(async () => null) },
    coopAdmin: { findUnique: jest.fn(async () => null) },
    coop: { findUnique: jest.fn(async () => null) },
    async $queryRaw(_sql: TemplateStringsArray, userId: string) {
      const user = users.get(userId);
      return user ? [{ sessionVersion: user.sessionVersion }] : [];
    },
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn(prisma);
    },
  };
  return prisma;
}

type Res = { status: number; body: Record<string, unknown> };

const ENV_KEYS = ['FRONTEND_URL', 'CUSTOM_DOMAINS_ENABLED'] as const;

describe('demo accounts: credential routes are read-only (TE-32)', () => {
  let app: INestApplication;
  let port: number;
  let prisma: ReturnType<typeof fakePrisma>;
  let tokens: TokenService;
  const saved: Record<string, string | undefined> = {};

  const allow = { canActivate: () => true };
  const mfaService = {
    mfaSetup: jest.fn(async () => ({ ok: true })),
    mfaEnable: jest.fn(async () => ({ ok: true })),
    mfaDisable: jest.fn(async () => ({ ok: true })),
    mfaRegenerateRecoveryCodes: jest.fn(async () => ({ ok: true })),
    mfaStatus: jest.fn(async () => ({ mfaEnabled: false })),
  };
  const webAuthnService = {
    generateRegistrationOptions: jest.fn(async () => ({ ok: true })),
    verifyRegistration: jest.fn(async () => ({ ok: true })),
    listCredentials: jest.fn(async () => []),
    deleteCredential: jest.fn(async () => ({ ok: true })),
    renameCredential: jest.fn(async () => ({ ok: true })),
  };
  const apiKeysService = {
    findByUser: jest.fn(async () => []),
    create: jest.fn(async () => ({ id: 'k-new', rawKey: 'oc_x' })),
    revoke: jest.fn(async () => undefined),
  };
  const coopsService = { regenerateApiKey: jest.fn(async () => ({ apiKey: 'new' })) };
  const emailService = { sendPlatformEmail: jest.fn(async () => undefined) };
  const authEmail = {
    getPasswordResetContent: jest.fn(() => ({
      subject: 's',
      heading: 'h',
      body: 'b',
      ignore: 'i',
      expiry: 'e',
      footer: 'f',
    })),
  };
  const auditService = { log: jest.fn(async () => undefined) };
  let changePasswordSpy: jest.SpyInstance;

  beforeAll(async () => {
    prisma = fakePrisma();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true, load: [() => ({ JWT_SECRET })] }),
        PassportModule,
        JwtModule.register({ secret: JWT_SECRET }),
      ],
      controllers: [AuthController, ApiKeysController, AdminController],
      providers: [
        JwtStrategy,
        TokenService,
        HostSessionScopeService,
        RequestHostService,
        AppUrlService,
        { provide: OAuthRelayService, useValue: { isEnabled: () => false } },
        { provide: HostResolverService, useValue: { resolve: jest.fn(async () => null) } },
        { provide: PrismaService, useValue: prisma },
        {
          provide: AuthService,
          inject: [JwtService, TokenService, AppUrlService],
          useFactory: (jwt: JwtService, tokenService: TokenService, urls: AppUrlService) =>
            new AuthService(
              prisma as never,
              {} as never,
              jwt,
              emailService as never,
              authEmail as never,
              {} as never,
              auditService as never,
              tokenService,
              urls,
            ),
        },
        { provide: MfaService, useValue: mfaService },
        { provide: OAuthService, useValue: {} },
        { provide: MagicLinkService, useValue: {} },
        { provide: EmancipationService, useValue: {} },
        { provide: WebAuthnService, useValue: webAuthnService },
        { provide: CoopAdminsService, useValue: {} },
        { provide: AuditService, useValue: auditService },
        { provide: ApiKeysService, useValue: apiKeysService },
        { provide: CoopsService, useValue: coopsService },
      ],
    })
      // AdminController's many other services are never called here.
      .useMocker(() => ({}))
      .overrideGuard(RolesGuard)
      .useValue(allow)
      .overrideGuard(CoopGuard)
      .useValue(allow)
      .overrideGuard(SubscriptionGuard)
      .useValue(allow)
      .overrideGuard(PermissionGuard)
      .useValue(allow)
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as { port: number }).port;
    tokens = moduleRef.get(TokenService);
    changePasswordSpy = jest
      .spyOn(moduleRef.get(AuthService), 'changePassword')
      .mockResolvedValue({ message: 'ok' } as never);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    process.env.FRONTEND_URL = 'https://opencoop.be';
    delete process.env.CUSTOM_DOMAINS_ENABLED;
    prisma.users.clear();
    prisma.users.set('u-demo', userRow('u-demo', DEMO_EMAIL));
    prisma.users.set('u-normal', userRow('u-normal', 'someone@example.be'));
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    jest.clearAllMocks();
  });

  async function accessToken(id: string): Promise<string> {
    const session = await tokens.issueJwtForUser(prisma.users.get(id)! as never, false);
    return session.accessToken!;
  }

  function send(
    method: string,
    path: string,
    token: string | null,
    body?: Record<string, unknown>,
  ): Promise<Res> {
    const payload = body ? JSON.stringify(body) : undefined;
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path,
          method,
          headers: {
            host: 'opencoop.be',
            ...(token && { authorization: `Bearer ${token}` }),
            ...(payload && {
              'content-type': 'application/json',
              'content-length': Buffer.byteLength(payload),
            }),
          },
        },
        (res) => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => (data += chunk));
          res.on('end', () => {
            let parsed: Record<string, unknown> = {};
            try {
              parsed = data ? JSON.parse(data) : {};
            } catch {
              parsed = { raw: data };
            }
            resolve({ status: res.statusCode ?? 0, body: parsed });
          });
        },
      );
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  function expectDemoRefusal(res: Res) {
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({
      statusCode: 403,
      code: DEMO_ACCOUNT_READ_ONLY,
      message: 'Demo account credentials cannot be modified',
    });
  }

  type Route = {
    name: string;
    method: string;
    path: string;
    body?: Record<string, unknown>;
    spy: () => jest.Mock | jest.SpyInstance;
  };

  const ROUTES: Route[] = [
    {
      name: 'change password',
      method: 'POST',
      path: '/auth/change-password',
      body: { currentPassword: 'demo1234', newPassword: 'new-password-1' },
      spy: () => changePasswordSpy,
    },
    { name: 'MFA setup', method: 'POST', path: '/auth/mfa/setup', spy: () => mfaService.mfaSetup },
    {
      name: 'MFA enable',
      method: 'POST',
      path: '/auth/mfa/enable',
      body: { code: '123456' },
      spy: () => mfaService.mfaEnable,
    },
    {
      name: 'MFA disable',
      method: 'POST',
      path: '/auth/mfa/disable',
      body: { password: 'demo1234' },
      spy: () => mfaService.mfaDisable,
    },
    {
      name: 'MFA recovery codes',
      method: 'POST',
      path: '/auth/mfa/recovery-codes',
      spy: () => mfaService.mfaRegenerateRecoveryCodes,
    },
    {
      name: 'passkey register options',
      method: 'POST',
      path: '/auth/webauthn/register-options',
      spy: () => webAuthnService.generateRegistrationOptions,
    },
    {
      name: 'passkey register verify',
      method: 'POST',
      path: '/auth/webauthn/register-verify',
      body: { response: {}, friendlyName: 'Laptop' },
      spy: () => webAuthnService.verifyRegistration,
    },
    {
      name: 'passkey delete',
      method: 'DELETE',
      path: '/auth/webauthn/credentials/cred-1',
      spy: () => webAuthnService.deleteCredential,
    },
    {
      name: 'passkey rename',
      method: 'PUT',
      path: '/auth/webauthn/credentials/cred-1',
      body: { friendlyName: 'Renamed' },
      spy: () => webAuthnService.renameCredential,
    },
    {
      name: 'API key create',
      method: 'POST',
      path: `/admin/coops/${COOP_ID}/api-keys`,
      body: { name: 'mine', scope: 'READ_ONLY' },
      spy: () => apiKeysService.create,
    },
    {
      name: 'API key revoke',
      method: 'DELETE',
      path: `/admin/coops/${COOP_ID}/api-keys/key-1`,
      spy: () => apiKeysService.revoke,
    },
    {
      name: 'coop API key regenerate',
      method: 'POST',
      path: `/admin/coops/${COOP_ID}/api-key/regenerate`,
      spy: () => coopsService.regenerateApiKey,
    },
  ];

  describe.each(ROUTES)('$method $path ($name)', (route) => {
    it('refuses a demo account with 403 DEMO_ACCOUNT_READ_ONLY', async () => {
      const res = await send(route.method, route.path, await accessToken('u-demo'), route.body);
      expectDemoRefusal(res);
      expect(route.spy()).not.toHaveBeenCalled();
    });

    it('still works for a normal account', async () => {
      const res = await send(route.method, route.path, await accessToken('u-normal'), route.body);
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(300);
      expect(route.spy()).toHaveBeenCalledTimes(1);
    });
  });

  it('read-only credential views stay open to a demo account', async () => {
    const token = await accessToken('u-demo');
    expect((await send('GET', '/auth/mfa/status', token)).status).toBe(200);
    expect((await send('GET', '/auth/webauthn/credentials', token)).status).toBe(200);
    expect((await send('GET', `/admin/coops/${COOP_ID}/api-keys`, token)).status).toBe(200);
  });

  describe('POST /auth/forgot-password', () => {
    it('refuses a demo account and writes no reset token', async () => {
      const res = await send('POST', '/auth/forgot-password', null, { email: DEMO_EMAIL });
      expectDemoRefusal(res);
      expect(prisma.users.get('u-demo')!.passwordResetToken).toBeNull();
      expect(emailService.sendPlatformEmail).not.toHaveBeenCalled();
    });

    it('still sends a reset link to a normal account', async () => {
      const res = await send('POST', '/auth/forgot-password', null, {
        email: 'someone@example.be',
      });
      expect(res.status).toBeLessThan(300);
      expect(prisma.users.get('u-normal')!.passwordResetToken).not.toBeNull();
      expect(emailService.sendPlatformEmail).toHaveBeenCalledTimes(1);
    });
  });

  describe('POST /auth/reset-password', () => {
    function arm(id: string, token: string) {
      const user = prisma.users.get(id)!;
      user.passwordResetToken = hashToken(token);
      user.passwordResetExpires = new Date(Date.now() + 60_000);
    }

    it('refuses a reset token that belongs to a demo account', async () => {
      // A token planted before this change shipped must not work either.
      arm('u-demo', 'demo-reset-token');
      const res = await send('POST', '/auth/reset-password', null, {
        token: 'demo-reset-token',
        password: 'Taken-over-1',
      });
      expectDemoRefusal(res);
      expect(prisma.users.get('u-demo')!.passwordHash).toBe('stored-hash');
      expect(prisma.users.get('u-demo')!.sessionVersion).toBe(0);
    });

    it('still resets a normal account', async () => {
      arm('u-normal', 'normal-reset-token');
      const res = await send('POST', '/auth/reset-password', null, {
        token: 'normal-reset-token',
        password: 'New-password-1',
      });
      expect(res.status).toBeLessThan(300);
      expect(prisma.users.get('u-normal')!.passwordHash).toBe('hashed-new-password');
    });
  });
});
