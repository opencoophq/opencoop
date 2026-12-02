jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

jest.mock('bcrypt', () => ({
  compare: jest.fn(async () => true),
  hash: jest.fn(async () => 'hashed-new-password'),
}));

import 'reflect-metadata';
import {
  Controller,
  Delete,
  Get,
  INestApplication,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { request as httpRequest } from 'http';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AppUrlService } from '../../common/urls/app-url.service';
import { OAuthRelayService } from './oauth-relay.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CoopAdminsService } from '../coop-admins/coop-admins.service';
import { HostResolverService } from '../hosts/host-resolver.service';
import type { HostResolution } from '../hosts/host-resolver.types';
import { RequestHostService } from '../hosts/request-host.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { EmancipationService } from './emancipation.service';
import {
  ACCOUNT_CHANGE_ON_PLATFORM_ONLY,
  HostSessionScope,
  HostSessionScopeService,
} from './host-session-scope';
import { MagicLinkService } from './magic-link.service';
import { MfaService } from './mfa.service';
import { OAuthService } from './oauth.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { TokenService } from './token.service';
import { WebAuthnService } from './webauthn.service';

/**
 * Account-credential and identity routes for a host-scoped session (CD-6), through a real
 * Nest HTTP app with the REAL AuthController (real route paths), a real AuthService (its
 * prisma is the in-memory fake), real JwtService, TokenService, JwtStrategy, JwtAuthGuard,
 * HostSessionScopeService and RequestHostService. The other AuthController dependencies
 * are jest.fn fakes. Dummy controllers stand in for the API-key and team-identity routes.
 */

const JWT_SECRET = 'test-only-secret';

const TENANT_A = 'leden-a.example.be';
const TENANT_B = 'coop-b.opencoop.be';
const PLATFORM = 'opencoop.be';

const SCOPE_A: HostSessionScope = { coopId: 'coop-a-id', host: TENANT_A };

const HOST_MAP: Record<string, HostResolution> = {
  [TENANT_A]: { coopSlug: 'coop-a', kind: 'custom' },
  [TENANT_B]: { coopSlug: 'coop-b', kind: 'alias' },
};

const COOPS = [
  { id: 'coop-a-id', slug: 'coop-a' },
  { id: 'coop-b-id', slug: 'coop-b' },
];

type CoopAdminOf = {
  coopId: string;
  permissionOverrides: null;
  roles: { role: { permissions: Record<string, boolean> } }[];
};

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
  coopAdminOf: CoopAdminOf[];
};

type RefreshRow = {
  id: string;
  tokenHash: string;
  userId: string;
  expiresAt: Date;
  createdAt: Date;
  revokedAt: Date | null;
  scopeCoopId?: string | null;
  scopeHost?: string | null;
};

function userRow(id: string, extra: Partial<UserRow> = {}): UserRow {
  const perms = { canViewShareholders: true, canManageSettings: true };
  return {
    id,
    email: `${id}@example.be`,
    name: null,
    role: 'COOP_ADMIN',
    preferredLanguage: 'nl',
    emailVerified: new Date(),
    mfaEnabled: false,
    sessionVersion: 0,
    passwordHash: 'stored-hash',
    coopAdminOf: [
      { coopId: 'coop-a-id', permissionOverrides: null, roles: [{ role: { permissions: perms } }] },
    ],
    ...extra,
  };
}

/** In-memory stand-in for the Prisma calls of the token, strategy, scope and password paths. */
function fakePrisma() {
  const users = new Map<string, UserRow>();
  const refreshRows: RefreshRow[] = [];
  let seq = 0;

  const prisma = {
    users,
    refreshRows,
    user: {
      findUnique: jest.fn(
        async (args: { where: { id: string }; select?: Record<string, boolean> }) => {
          const user = users.get(args.where.id);
          if (!user) return null;
          if (args.select) {
            return Object.fromEntries(
              Object.keys(args.select).map((k) => [k, user[k as keyof UserRow]]),
            );
          }
          return { ...user };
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
      async create(args: { data: Omit<RefreshRow, 'id' | 'revokedAt'> }) {
        const row: RefreshRow = { id: `sess-${++seq}`, revokedAt: null, ...args.data };
        refreshRows.push(row);
        return { ...row };
      },
      async updateMany(args: {
        where: { userId?: string; revokedAt?: null };
        data: { revokedAt: Date };
      }) {
        const matches = refreshRows.filter(
          (r) => (!args.where.userId || r.userId === args.where.userId) && r.revokedAt === null,
        );
        for (const r of matches) r.revokedAt = args.data.revokedAt;
        return { count: matches.length };
      },
    },
    coop: {
      findUnique: jest.fn(
        async (args: { where: { slug: string } }) =>
          COOPS.find((c) => c.slug === args.where.slug) ?? null,
      ),
    },
    shareholder: {
      findUnique: jest.fn(async () => null),
      findFirst: jest.fn(async () => null),
    },
    coopAdmin: { findUnique: jest.fn(async () => null) },
    /** lockSessionVersion's SELECT ... FOR SHARE; the only value is the user id. */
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

// ---------------------------------------------------------------------------
// Dummy controllers for the denied routes outside /auth (same paths and methods)
// ---------------------------------------------------------------------------

const sideEffects = {
  createApiKey: jest.fn(),
  deleteApiKey: jest.fn(),
  listApiKeys: jest.fn(),
  regenerateCoopApiKey: jest.fn(),
  updateTeamMemberUser: jest.fn(),
};

@Controller('admin/coops/:coopId/api-keys')
@UseGuards(JwtAuthGuard)
class ApiKeysDummyController {
  @Post()
  create(@Param('coopId') coopId: string) {
    sideEffects.createApiKey(coopId);
    return { ok: true };
  }

  @Delete(':id')
  remove(@Param('coopId') coopId: string, @Param('id') id: string) {
    sideEffects.deleteApiKey(coopId, id);
    return { ok: true };
  }

  @Get()
  list(@Param('coopId') coopId: string) {
    sideEffects.listApiKeys(coopId);
    return { ok: true };
  }
}

@Controller('admin/coops/:coopId')
@UseGuards(JwtAuthGuard)
class CoopIdentityDummyController {
  @Post('api-key/regenerate')
  regenerate(@Param('coopId') coopId: string) {
    sideEffects.regenerateCoopApiKey(coopId);
    return { ok: true };
  }

  @Patch('team/:adminId/user')
  updateUser(@Param('coopId') coopId: string, @Param('adminId') adminId: string) {
    sideEffects.updateTeamMemberUser(coopId, adminId);
    return { ok: true };
  }
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const ENV_KEYS = ['FRONTEND_URL', 'CUSTOM_DOMAINS_ENABLED'] as const;

type Res = { status: number; body: Record<string, unknown> };

describe('host-scoped sessions: account-credential and identity routes (CD-6)', () => {
  let app: INestApplication;
  let port: number;
  let prisma: ReturnType<typeof fakePrisma>;
  let tokens: TokenService;
  let authService: AuthService;
  const saved: Record<string, string | undefined> = {};

  const resolver = {
    resolve: jest.fn(async (host: unknown) =>
      typeof host === 'string' ? (HOST_MAP[host] ?? null) : null,
    ),
  };
  const mfaService = {
    mfaSetup: jest.fn(async () => ({ ok: true })),
    mfaEnable: jest.fn(async () => ({ ok: true })),
    mfaDisable: jest.fn(async () => ({ ok: true })),
    mfaRegenerateRecoveryCodes: jest.fn(async () => ({ ok: true })),
    mfaStatus: jest.fn(async () => ({ enabled: false })),
  };
  const webAuthnService = {
    generateRegistrationOptions: jest.fn(async () => ({ ok: true })),
    verifyRegistration: jest.fn(async () => ({ ok: true })),
    listCredentials: jest.fn(async () => []),
    deleteCredential: jest.fn(async () => ({ ok: true })),
    renameCredential: jest.fn(async () => ({ ok: true })),
  };
  const coopAdminsService = { acceptInvitation: jest.fn(async () => ({ ok: true })) };
  const auditService = { log: jest.fn(async () => undefined) };

  let spies: {
    changePassword: jest.SpyInstance;
    getProfile: jest.SpyInstance;
    updateProfile: jest.SpyInstance;
    resendVerificationEmail: jest.SpyInstance;
    revokeAllSessions: jest.SpyInstance;
  };

  beforeAll(async () => {
    prisma = fakePrisma();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true, load: [() => ({ JWT_SECRET })] }),
        PassportModule,
        JwtModule.register({ secret: JWT_SECRET }),
      ],
      controllers: [AuthController, ApiKeysDummyController, CoopIdentityDummyController],
      providers: [
        JwtStrategy,
        TokenService,
        HostSessionScopeService,
        RequestHostService,
        AppUrlService,
        { provide: OAuthRelayService, useValue: { isEnabled: () => false } },
        { provide: HostResolverService, useValue: resolver },
        { provide: PrismaService, useValue: prisma },
        {
          provide: AuthService,
          inject: [JwtService, TokenService, AppUrlService],
          useFactory: (jwt: JwtService, tokenService: TokenService, urls: AppUrlService) =>
            new AuthService(
              prisma as never,
              {} as never,
              jwt,
              {} as never,
              {} as never,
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
        { provide: CoopAdminsService, useValue: coopAdminsService },
        { provide: AuditService, useValue: auditService },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as { port: number }).port;
    tokens = moduleRef.get(TokenService);
    authService = moduleRef.get(AuthService);

    spies = {
      // Calls through to the real password change.
      changePassword: jest.spyOn(authService, 'changePassword'),
      getProfile: jest.spyOn(authService, 'getProfile').mockResolvedValue({ id: 'x' } as never),
      updateProfile: jest
        .spyOn(authService, 'updateProfile')
        .mockResolvedValue({ id: 'x' } as never),
      resendVerificationEmail: jest
        .spyOn(authService, 'resendVerificationEmail')
        .mockResolvedValue({ message: 'sent' } as never),
      // Calls through: logout really revokes.
      revokeAllSessions: jest.spyOn(tokens, 'revokeAllSessions'),
    };
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    process.env.FRONTEND_URL = 'https://opencoop.be';
    process.env.CUSTOM_DOMAINS_ENABLED = 'true';

    prisma.users.clear();
    prisma.refreshRows.length = 0;
    prisma.users.set('admin-a', userRow('admin-a'));
    prisma.users.set('admin-nopw', userRow('admin-nopw', { passwordHash: null }));
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    jest.clearAllMocks();
  });

  async function accessToken(id: string, scope: HostSessionScope | null): Promise<string> {
    const session = await tokens.issueJwtForUser(prisma.users.get(id)!, false, new Date(), scope);
    return session.accessToken!;
  }

  function send(
    method: string,
    path: string,
    host: string,
    token: string,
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
            host,
            authorization: `Bearer ${token}`,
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

  // Each denied route, its request body, and the handler or service spy behind it.
  type Route = {
    method: string;
    path: string;
    body?: Record<string, unknown>;
    spy: () => jest.Mock | jest.SpyInstance;
  };

  const PASSWORD_BODY = { currentPassword: 'old-password', newPassword: 'new-password-1' };

  const DENIED: Route[] = [
    {
      method: 'POST',
      path: '/auth/change-password',
      body: PASSWORD_BODY,
      spy: () => spies.changePassword,
    },
    { method: 'POST', path: '/auth/mfa/setup', spy: () => mfaService.mfaSetup },
    {
      method: 'POST',
      path: '/auth/mfa/enable',
      body: { code: '123456' },
      spy: () => mfaService.mfaEnable,
    },
    {
      method: 'POST',
      path: '/auth/mfa/disable',
      body: { password: 'pw' },
      spy: () => mfaService.mfaDisable,
    },
    {
      method: 'POST',
      path: '/auth/mfa/recovery-codes',
      spy: () => mfaService.mfaRegenerateRecoveryCodes,
    },
    {
      method: 'GET',
      path: '/auth/webauthn/credentials',
      spy: () => webAuthnService.listCredentials,
    },
    {
      method: 'DELETE',
      path: '/auth/webauthn/credentials/x',
      spy: () => webAuthnService.deleteCredential,
    },
    {
      method: 'PUT',
      path: '/auth/webauthn/credentials/x',
      body: { friendlyName: 'renamed' },
      spy: () => webAuthnService.renameCredential,
    },
    {
      method: 'POST',
      path: '/auth/accept-invitation',
      body: { token: 'inv-token' },
      spy: () => coopAdminsService.acceptInvitation,
    },
    {
      method: 'POST',
      path: '/admin/coops/coop-a-id/api-keys',
      body: { name: 'k' },
      spy: () => sideEffects.createApiKey,
    },
    {
      method: 'DELETE',
      path: '/admin/coops/coop-a-id/api-keys/k1',
      spy: () => sideEffects.deleteApiKey,
    },
    {
      method: 'POST',
      path: '/admin/coops/coop-a-id/api-key/regenerate',
      spy: () => sideEffects.regenerateCoopApiKey,
    },
    {
      method: 'PATCH',
      path: '/admin/coops/coop-a-id/team/a1/user',
      body: { email: 'new@example.be' },
      spy: () => sideEffects.updateTeamMemberUser,
    },
  ];

  const ALLOWED: Route[] = [
    { method: 'GET', path: '/auth/me', spy: () => spies.getProfile },
    { method: 'PUT', path: '/auth/me', body: { name: 'Jan' }, spy: () => spies.updateProfile },
    { method: 'POST', path: '/auth/logout', spy: () => spies.revokeAllSessions },
    {
      method: 'POST',
      path: '/auth/resend-verification',
      spy: () => spies.resendVerificationEmail,
    },
    { method: 'GET', path: '/auth/mfa/status', spy: () => mfaService.mfaStatus },
    {
      method: 'POST',
      path: '/auth/webauthn/register-options',
      spy: () => webAuthnService.generateRegistrationOptions,
    },
    {
      method: 'POST',
      path: '/auth/webauthn/register-verify',
      body: { response: { id: 'cred-1' }, friendlyName: 'laptop' },
      spy: () => webAuthnService.verifyRegistration,
    },
    {
      method: 'GET',
      path: '/admin/coops/coop-a-id/api-keys',
      spy: () => sideEffects.listApiKeys,
    },
  ];

  const label = (r: Route) => `${r.method} ${r.path}`;

  function expectAccountRefusal(res: Res) {
    expect(res.status).toBe(403);
    expect(res.body.code).toBe(ACCOUNT_CHANGE_ON_PLATFORM_ONLY);
  }

  function expectNoAccountWrite() {
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.refreshRows).toHaveLength(1); // only the session minted by the test
    expect(auditService.log).not.toHaveBeenCalled();
  }

  // -------------------------------------------------------------------------
  // 1. Scoped token on its own host
  // -------------------------------------------------------------------------

  describe('coop-a scoped token on its own host', () => {
    it.each(DENIED.map((r) => [label(r), r] as const))(
      '%s is 403 ACCOUNT_CHANGE_ON_PLATFORM_ONLY and the handler is not reached',
      async (_l, route) => {
        const token = await accessToken('admin-a', SCOPE_A);
        const res = await send(route.method, route.path, TENANT_A, token, route.body);

        expectAccountRefusal(res);
        expect(route.spy()).not.toHaveBeenCalled();
        expectNoAccountWrite();
      },
    );

    it.each([
      ['POST', '/AUTH/CHANGE-PASSWORD'],
      ['POST', '/auth/change-password/'],
      ['POST', '/Auth/Change-Password/'],
    ])('%s %s (case / trailing slash) is refused the same way', async (method, path) => {
      const token = await accessToken('admin-a', SCOPE_A);
      const res = await send(method, path, TENANT_A, token, PASSWORD_BODY);

      expectAccountRefusal(res);
      expect(spies.changePassword).not.toHaveBeenCalled();
      expectNoAccountWrite();
    });

    it('a passwordless user cannot set a password from the coop host', async () => {
      const token = await accessToken('admin-nopw', SCOPE_A);
      const res = await send('POST', '/auth/change-password', TENANT_A, token, {
        currentPassword: '',
        newPassword: 'new-password-1',
      });

      expectAccountRefusal(res);
      expect(spies.changePassword).not.toHaveBeenCalled();
      expectNoAccountWrite();
      expect(prisma.users.get('admin-nopw')!.passwordHash).toBeNull();
      expect(prisma.users.get('admin-nopw')!.sessionVersion).toBe(0);
    });

    it.each(ALLOWED.map((r) => [label(r), r] as const))(
      '%s is allowed and reaches the handler',
      async (_l, route) => {
        const token = await accessToken('admin-a', SCOPE_A);
        const res = await send(route.method, route.path, TENANT_A, token, route.body);

        expect(res.status).toBeLessThan(300);
        expect(route.spy()).toHaveBeenCalledTimes(1);
      },
    );

    it('GET /auth/me passes the scope coop to getProfile', async () => {
      const token = await accessToken('admin-a', SCOPE_A);
      await send('GET', '/auth/me', TENANT_A, token);
      expect(spies.getProfile).toHaveBeenCalledWith('admin-a', 'coop-a-id');
    });

    it('POST /auth/resend-verification resends for the token user', async () => {
      const token = await accessToken('admin-a', SCOPE_A);
      await send('POST', '/auth/resend-verification', TENANT_A, token);
      expect(spies.resendVerificationEmail).toHaveBeenCalledWith('admin-a');
    });

    it('POST /auth/webauthn/register-verify verifies against the coop host', async () => {
      const token = await accessToken('admin-a', SCOPE_A);
      await send('POST', '/auth/webauthn/register-verify', TENANT_A, token, {
        response: { id: 'cred-1' },
        friendlyName: 'laptop',
      });
      expect(webAuthnService.verifyRegistration).toHaveBeenCalledWith(
        'admin-a',
        { id: 'cred-1' },
        'laptop',
        TENANT_A,
      );
    });
  });

  // -------------------------------------------------------------------------
  // 2. Platform (unscoped) token on the platform host
  // -------------------------------------------------------------------------

  describe('platform token on the platform host', () => {
    it.each(DENIED.map((r) => [label(r), r] as const))(
      '%s reaches the handler as before',
      async (_l, route) => {
        const token = await accessToken('admin-a', null);
        const res = await send(route.method, route.path, PLATFORM, token, route.body);

        expect(res.status).toBeLessThan(300);
        expect(res.body.code).not.toBe(ACCOUNT_CHANGE_ON_PLATFORM_ONLY);
        expect(route.spy()).toHaveBeenCalledTimes(1);
      },
    );

    it('a passwordless user sets a password and gets an unscoped session', async () => {
      const token = await accessToken('admin-nopw', null);
      const res = await send('POST', '/auth/change-password', PLATFORM, token, {
        currentPassword: '',
        newPassword: 'new-password-1',
      });

      expect(res.status).toBe(201);
      expect(spies.changePassword).toHaveBeenCalledWith(
        'admin-nopw',
        '',
        'new-password-1',
        expect.anything(),
        undefined,
        null,
      );
      expect(prisma.users.get('admin-nopw')!.passwordHash).toBe('hashed-new-password');
      expect(prisma.refreshRows.at(-1)).toEqual(
        expect.objectContaining({ userId: 'admin-nopw', revokedAt: null }),
      );
      expect(prisma.refreshRows.at(-1)!.scopeCoopId ?? null).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // 3. Flag off
  // -------------------------------------------------------------------------

  describe('flag off', () => {
    beforeEach(() => {
      delete process.env.CUSTOM_DOMAINS_ENABLED;
    });

    it.each(
      [TENANT_A, TENANT_B, PLATFORM, 'unknown.example.be'].flatMap((host) =>
        DENIED.map((r) => [host, label(r), r] as const),
      ),
    )('Host %s: platform token on %s reaches the handler', async (host, _l, route) => {
      const token = await accessToken('admin-a', null);
      const res = await send(route.method, route.path, host, token, route.body);

      expect(res.status).toBeLessThan(300);
      expect(route.spy()).toHaveBeenCalledTimes(1);
      expect(resolver.resolve).not.toHaveBeenCalled();
    });
  });
});
