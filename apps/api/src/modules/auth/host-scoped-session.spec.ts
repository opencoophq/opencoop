import 'reflect-metadata';
import {
  Controller,
  ForbiddenException,
  Get,
  INestApplication,
  Param,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { request as httpRequest } from 'http';
import { hashToken } from '../../common/crypto/hash-token';
import { Roles } from '../../common/decorators/roles.decorator';
import { CoopGuard } from '../../common/guards/coop.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AppUrlService } from '../../common/urls/app-url.service';
import { PrismaService } from '../../prisma/prisma.service';
import { HostResolverService } from '../hosts/host-resolver.service';
import type { HostResolution } from '../hosts/host-resolver.types';
import { RequestHostService } from '../hosts/request-host.service';
import {
  HOST_SCOPED_SESSION_FORBIDDEN,
  HostSessionScope,
  HostSessionScopeService,
  PLATFORM_ROLE_ON_TENANT_HOST,
} from './host-session-scope';
import { JwtStrategy } from './strategies/jwt.strategy';
import { TokenService } from './token.service';

/**
 * Host-scoped sessions (CD-6) end to end through a real Nest HTTP app: real JwtService,
 * TokenService, JwtStrategy, JwtAuthGuard, RolesGuard, CoopGuard, HostSessionScopeService,
 * RequestHostService and AppUrlService. Only the resolver and Prisma are fakes.
 */

const JWT_SECRET = 'test-only-secret';
const HOUR = 60 * 60 * 1000;

const TENANT_A = 'leden-a.example.be';
const TENANT_B = 'coop-b.opencoop.be';
const PLATFORM = 'opencoop.be';

const SCOPE_A: HostSessionScope = { coopId: 'coop-a-id', host: TENANT_A };
const SCOPE_B: HostSessionScope = { coopId: 'coop-b-id', host: TENANT_B };

const HOST_MAP: Record<string, HostResolution> = {
  [TENANT_A]: { coopSlug: 'coop-a', kind: 'custom' },
  [TENANT_B]: { coopSlug: 'coop-b', kind: 'alias' },
};

const COOPS = [
  { id: 'coop-a-id', slug: 'coop-a' },
  { id: 'coop-b-id', slug: 'coop-b' },
];

const SHAREHOLDERS = [
  { id: 'sh-a', coopId: 'coop-a-id' },
  { id: 'sh-b', coopId: 'coop-b-id' },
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

function adminOf(coopId: string, permissions: Record<string, boolean>): CoopAdminOf {
  return { coopId, permissionOverrides: null, roles: [{ role: { permissions } }] };
}

function userRow(id: string, role: string, extra: Partial<UserRow> = {}): UserRow {
  return {
    id,
    email: `${id}@example.be`,
    name: null,
    role,
    preferredLanguage: 'nl',
    emailVerified: new Date(),
    mfaEnabled: false,
    sessionVersion: 0,
    coopAdminOf: [],
    ...extra,
  };
}

/** In-memory stand-in for the Prisma calls of the token, strategy and scope paths. */
function fakePrisma() {
  const users = new Map<string, UserRow>();
  const refreshRows: RefreshRow[] = [];
  let seq = 0;

  const prisma = {
    users,
    refreshRows,
    user: {
      async findUnique(args: { where: { id: string }; select?: Record<string, boolean> }) {
        const user = users.get(args.where.id);
        if (!user) return null;
        if (args.select) {
          return Object.fromEntries(
            Object.keys(args.select).map((k) => [k, user[k as keyof UserRow]]),
          );
        }
        return { ...user };
      },
      async update(args: { where: { id: string }; data: Record<string, unknown> }) {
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
      },
    },
    refreshToken: {
      async findUnique(args: { where: { tokenHash?: string; id?: string }; include?: unknown }) {
        const row = refreshRows.find((r) =>
          args.where.tokenHash ? r.tokenHash === args.where.tokenHash : r.id === args.where.id,
        );
        if (!row) return null;
        const user = users.get(row.userId);
        return args.include && user ? { ...row, user: { ...user } } : { ...row };
      },
      async create(args: { data: Omit<RefreshRow, 'id' | 'revokedAt'> }) {
        const row: RefreshRow = { id: `sess-${++seq}`, revokedAt: null, ...args.data };
        refreshRows.push(row);
        return { ...row };
      },
      async updateMany(args: {
        where: { id?: string; userId?: string; revokedAt?: null };
        data: { revokedAt: Date };
      }) {
        const matches = refreshRows.filter(
          (r) =>
            (!args.where.id || r.id === args.where.id) &&
            (!args.where.userId || r.userId === args.where.userId) &&
            (args.where.revokedAt !== null || r.revokedAt === null),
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
      findUnique: jest.fn(async (args: { where: { id: string } }) => {
        const row = SHAREHOLDERS.find((s) => s.id === args.where.id);
        return row ? { coopId: row.coopId } : null;
      }),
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
// Dummy controllers with the route shapes of the real API
// ---------------------------------------------------------------------------

@Controller('admin/coops/:coopId')
@UseGuards(JwtAuthGuard, RolesGuard, CoopGuard)
@Roles('COOP_ADMIN')
class AdminPingController {
  @Get('ping')
  ping(@Param('coopId') coopId: string) {
    return { ok: true, coopId };
  }
}

@Controller('system')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SYSTEM_ADMIN')
class SystemPingController {
  @Get('ping')
  ping() {
    return { ok: true };
  }
}

@Controller()
@UseGuards(JwtAuthGuard)
class MemberPingController {
  @Get('shareholders/:shareholderId/ping')
  shareholder(@Param('shareholderId') id: string) {
    return { ok: true, id };
  }

  @Get('coops/:slug/ping')
  coop(@Param('slug') slug: string) {
    return { ok: true, slug };
  }

  @Get('me')
  me(@Req() req: { user: unknown }) {
    return req.user;
  }
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const ENV_KEYS = ['FRONTEND_URL', 'CUSTOM_DOMAINS_ENABLED'] as const;

describe('host-scoped sessions (CD-6)', () => {
  let app: INestApplication;
  let port: number;
  let prisma: ReturnType<typeof fakePrisma>;
  let tokens: TokenService;
  let jwt: JwtService;
  let scopes: HostSessionScopeService;
  const resolver = {
    resolve: jest.fn(async (host: unknown) =>
      typeof host === 'string' ? (HOST_MAP[host] ?? null) : null,
    ),
  };
  const saved: Record<string, string | undefined> = {};

  beforeAll(async () => {
    prisma = fakePrisma();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true, load: [() => ({ JWT_SECRET })] }),
        PassportModule,
        JwtModule.register({ secret: JWT_SECRET }),
      ],
      controllers: [AdminPingController, SystemPingController, MemberPingController],
      providers: [
        JwtStrategy,
        TokenService,
        HostSessionScopeService,
        RequestHostService,
        AppUrlService,
        { provide: HostResolverService, useValue: resolver },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address() as { port: number };
    port = address.port;
    tokens = moduleRef.get(TokenService);
    jwt = moduleRef.get(JwtService);
    scopes = moduleRef.get(HostSessionScopeService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    process.env.FRONTEND_URL = 'https://opencoop.be';
    process.env.CUSTOM_DOMAINS_ENABLED = 'true';
    resolver.resolve.mockClear();

    prisma.users.clear();
    prisma.refreshRows.length = 0;
    const perms = { canViewShareholders: true };
    prisma.users.set(
      'admin-ab',
      userRow('admin-ab', 'COOP_ADMIN', {
        coopAdminOf: [adminOf('coop-a-id', perms), adminOf('coop-b-id', perms)],
      }),
    );
    prisma.users.set(
      'admin-mfa',
      userRow('admin-mfa', 'COOP_ADMIN', {
        mfaEnabled: true,
        coopAdminOf: [adminOf('coop-a-id', perms), adminOf('coop-b-id', perms)],
      }),
    );
    prisma.users.set('sys-1', userRow('sys-1', 'SYSTEM_ADMIN'));
    prisma.users.set('sys-mfa', userRow('sys-mfa', 'SYSTEM_ADMIN', { mfaEnabled: true }));
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  function user(id: string) {
    return prisma.users.get(id)!;
  }

  async function issue(id: string, scope: HostSessionScope | null, now = new Date()) {
    return tokens.issueJwtForUser(user(id), false, now, scope);
  }

  function decode(token: string): Record<string, unknown> {
    return jwt.decode(token) as Record<string, unknown>;
  }

  function rowFor(raw: string): RefreshRow {
    const row = prisma.refreshRows.find((r) => r.tokenHash === hashToken(raw));
    if (!row) throw new Error('refresh row not found');
    return row;
  }

  type Res = { status: number; body: Record<string, unknown> };

  function get(
    path: string,
    host: string,
    token: string,
    extraHeaders: Record<string, string> = {},
  ): Promise<Res> {
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path,
          method: 'GET',
          headers: { host, authorization: `Bearer ${token}`, ...extraHeaders },
        },
        (res) => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => (data += chunk));
          res.on('end', () => {
            let body: Record<string, unknown> = {};
            try {
              body = data ? JSON.parse(data) : {};
            } catch {
              body = { raw: data };
            }
            resolve({ status: res.statusCode ?? 0, body });
          });
        },
      );
      req.on('error', reject);
      req.end();
    });
  }

  async function expectForbiddenScope(res: Promise<Res>) {
    const { status, body } = await res;
    expect(status).toBe(403);
    expect(body.code).toBe(HOST_SCOPED_SESSION_FORBIDDEN);
  }

  // -------------------------------------------------------------------------
  // 1. Claim shape
  // -------------------------------------------------------------------------

  describe('claim shape', () => {
    it('a scoped access token carries the scope and lists only the scope coop', async () => {
      const session = await issue('admin-ab', SCOPE_A);
      const claims = decode(session.accessToken!);

      expect(claims.scopeCoopId).toBe('coop-a-id');
      expect(claims.scopeHost).toBe(TENANT_A);
      expect(claims.role).toBe('COOP_ADMIN');
      expect(claims.coopIds).toEqual(['coop-a-id']);
      expect(Object.keys(claims.coopPermissions as object)).toEqual(['coop-a-id']);
      expect(claims.coopPermissions).toEqual({
        'coop-a-id': expect.objectContaining({ canViewShareholders: true }),
      });
    });

    it('a scoped token for a coop the user does not admin lists no coops', async () => {
      prisma.users.set(
        'admin-a',
        userRow('admin-a', 'COOP_ADMIN', {
          coopAdminOf: [adminOf('coop-a-id', { canViewShareholders: true })],
        }),
      );
      const claims = decode((await issue('admin-a', SCOPE_B)).accessToken!);

      expect(claims.scopeCoopId).toBe('coop-b-id');
      expect(claims).not.toHaveProperty('coopIds');
      expect(claims).not.toHaveProperty('coopPermissions');
    });

    it.each([
      ['on', 'true'],
      ['off', undefined],
    ])('flag %s: an unscoped token has no scope claims and both coops', async (_l, flag) => {
      if (flag === undefined) delete process.env.CUSTOM_DOMAINS_ENABLED;
      else process.env.CUSTOM_DOMAINS_ENABLED = flag;

      const claims = decode((await issue('admin-ab', null)).accessToken!);

      expect(claims).not.toHaveProperty('scopeCoopId');
      expect(claims).not.toHaveProperty('scopeHost');
      expect(claims.coopIds).toEqual(['coop-a-id', 'coop-b-id']);
      expect(Object.keys(claims.coopPermissions as object).sort()).toEqual([
        'coop-a-id',
        'coop-b-id',
      ]);
    });

    it('an MFA-pending token carries the scope claims', async () => {
      const session = await tokens.issueJwtForUser(user('admin-mfa'), false, new Date(), SCOPE_A);

      expect(session.requiresMfa).toBe(true);
      const claims = decode(session.mfaToken!);
      expect(claims).toEqual(
        expect.objectContaining({
          sub: 'admin-mfa',
          type: 'mfa-pending',
          scopeCoopId: 'coop-a-id',
          scopeHost: TENANT_A,
        }),
      );
      expect(prisma.refreshRows).toHaveLength(0);
    });

    it('an unscoped MFA-pending token has no scope claims', async () => {
      const session = await tokens.issueJwtForUser(user('admin-mfa'), false, new Date(), null);
      const claims = decode(session.mfaToken!);
      expect(claims).not.toHaveProperty('scopeCoopId');
      expect(claims).not.toHaveProperty('scopeHost');
    });

    it('the refresh-token row stores the scope; an unscoped row stores none', async () => {
      const scoped = await issue('admin-ab', SCOPE_A);
      const unscoped = await issue('admin-ab', null);

      expect(rowFor(scoped.refreshToken!)).toEqual(
        expect.objectContaining({ scopeCoopId: 'coop-a-id', scopeHost: TENANT_A }),
      );
      const plain = rowFor(unscoped.refreshToken!);
      expect(plain.scopeCoopId ?? null).toBeNull();
      expect(plain.scopeHost ?? null).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // 2. Cross-coop routes for a scoped token on its own host
  // -------------------------------------------------------------------------

  describe('scoped token on its own host', () => {
    let token: string;
    beforeEach(async () => {
      token = (await issue('admin-ab', SCOPE_A)).accessToken!;
    });

    it('reaches its own coop admin route', async () => {
      const res = await get('/admin/coops/coop-a-id/ping', TENANT_A, token);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true, coopId: 'coop-a-id' });
    });

    it('is refused on another coop admin route although the user admins it', async () => {
      await expectForbiddenScope(get('/admin/coops/coop-b-id/ping', TENANT_A, token));
    });

    it('is refused on a /system route', async () => {
      await expectForbiddenScope(get('/system/ping', TENANT_A, token));
    });

    it('is refused on a shareholder of another coop', async () => {
      await expectForbiddenScope(get('/shareholders/sh-b/ping', TENANT_A, token));
    });

    it('is refused on an unknown shareholder id', async () => {
      await expectForbiddenScope(get('/shareholders/sh-missing/ping', TENANT_A, token));
    });

    it('is refused on another coop slug', async () => {
      await expectForbiddenScope(get('/coops/coop-b/ping', TENANT_A, token));
    });

    it('reaches its own shareholder and its own coop slug', async () => {
      expect((await get('/shareholders/sh-a/ping', TENANT_A, token)).status).toBe(200);
      expect((await get('/coops/coop-a/ping', TENANT_A, token)).status).toBe(200);
    });

    it('/me shows the scope and only the scope coop', async () => {
      const res = await get('/me', TENANT_A, token);
      expect(res.status).toBe(200);
      expect(res.body).toEqual(
        expect.objectContaining({
          id: 'admin-ab',
          role: 'COOP_ADMIN',
          scopeCoopId: 'coop-a-id',
          scopeHost: TENANT_A,
          coopIds: ['coop-a-id'],
        }),
      );
      expect(Object.keys(res.body.coopPermissions as object)).toEqual(['coop-a-id']);
    });

    it('a forged scoped token that lists coop-b is narrowed to coop-a by the strategy', async () => {
      const forged = jwt.sign(
        {
          sub: 'admin-ab',
          email: 'admin-ab@example.be',
          role: 'COOP_ADMIN',
          coopIds: ['coop-a-id', 'coop-b-id'],
          coopPermissions: { 'coop-a-id': {}, 'coop-b-id': {} },
          scopeCoopId: 'coop-a-id',
          scopeHost: TENANT_A,
          sv: 0,
        },
        { expiresIn: '15m' },
      );
      const res = await get('/me', TENANT_A, forged);
      expect(res.status).toBe(200);
      expect(res.body.coopIds).toEqual(['coop-a-id']);
      expect(Object.keys(res.body.coopPermissions as object)).toEqual(['coop-a-id']);
    });
  });

  // -------------------------------------------------------------------------
  // 3. Host mismatch
  // -------------------------------------------------------------------------

  describe('host mismatch', () => {
    it.each([
      ['the platform host', PLATFORM, {}],
      ['another coop host', TENANT_B, {}],
      ['an unknown host', 'unknown.example.be', {}],
      ['the platform host with X-Forwarded-Host spoof', PLATFORM, { 'x-forwarded-host': TENANT_A }],
    ])('a coop-a token on %s is 401', async (_label, host, extra) => {
      const token = (await issue('admin-ab', SCOPE_A)).accessToken!;
      expect((await get('/me', host, token, extra)).status).toBe(401);
      expect((await get('/admin/coops/coop-a-id/ping', host, token, extra)).status).toBe(401);
    });

    it('an unscoped (platform) token on a coop host is 401', async () => {
      const token = (await issue('admin-ab', null)).accessToken!;
      expect((await get('/me', TENANT_A, token)).status).toBe(401);
      expect((await get('/admin/coops/coop-a-id/ping', TENANT_A, token)).status).toBe(401);
    });

    it('an unscoped token on the platform host works as today, both coops', async () => {
      const token = (await issue('admin-ab', null)).accessToken!;
      expect((await get('/admin/coops/coop-a-id/ping', PLATFORM, token)).status).toBe(200);
      expect((await get('/admin/coops/coop-b-id/ping', PLATFORM, token)).status).toBe(200);
      expect((await get('/shareholders/sh-b/ping', PLATFORM, token)).status).toBe(200);
      const me = await get('/me', PLATFORM, token);
      expect(me.status).toBe(200);
      expect(me.body).not.toHaveProperty('scopeCoopId');
      expect(me.body.coopIds).toEqual(['coop-a-id', 'coop-b-id']);
    });

    it('a platform SYSTEM_ADMIN token works on /system on the platform host', async () => {
      const token = (await issue('sys-1', null)).accessToken!;
      expect((await get('/system/ping', PLATFORM, token)).status).toBe(200);
    });
  });

  // -------------------------------------------------------------------------
  // 4. Platform role refused on a coop host
  // -------------------------------------------------------------------------

  describe('platform role on a coop host', () => {
    async function expectPlatformRoleRefused(promise: Promise<unknown>) {
      const err = await promise.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(ForbiddenException);
      expect((err as ForbiddenException).getResponse()).toEqual(
        expect.objectContaining({ code: PLATFORM_ROLE_ON_TENANT_HOST }),
      );
    }

    it('issueJwtForUser refuses SYSTEM_ADMIN with a scope and stores no session', async () => {
      await expectPlatformRoleRefused(issue('sys-1', SCOPE_A));
      expect(prisma.refreshRows).toHaveLength(0);
    });

    it('issueJwtForUser refuses SYSTEM_ADMIN with a scope on the MFA-pending path', async () => {
      await expectPlatformRoleRefused(
        tokens.issueJwtForUser(user('sys-mfa'), false, new Date(), SCOPE_A),
      );
    });

    it('issueJwtForUser allows SYSTEM_ADMIN without a scope', async () => {
      const session = await issue('sys-1', null);
      expect(decode(session.accessToken!).role).toBe('SYSTEM_ADMIN');
      const pending = await tokens.issueJwtForUser(user('sys-mfa'), false, new Date(), null);
      expect(pending.requiresMfa).toBe(true);
    });

    it('the strategy rejects a forged scoped SYSTEM_ADMIN token', async () => {
      const forged = jwt.sign(
        {
          sub: 'sys-1',
          email: 'sys-1@example.be',
          role: 'SYSTEM_ADMIN',
          scopeCoopId: 'coop-a-id',
          scopeHost: TENANT_A,
          sv: 0,
        },
        { expiresIn: '15m' },
      );
      expect((await get('/me', TENANT_A, forged)).status).toBe(401);
      expect((await get('/admin/coops/coop-a-id/ping', TENANT_A, forged)).status).toBe(401);
    });

    it('the strategy rejects a token with only one scope claim', async () => {
      const malformed = jwt.sign(
        { sub: 'admin-ab', email: 'x', role: 'COOP_ADMIN', scopeCoopId: 'coop-a-id', sv: 0 },
        { expiresIn: '15m' },
      );
      expect((await get('/me', TENANT_A, malformed)).status).toBe(401);
      expect((await get('/me', PLATFORM, malformed)).status).toBe(401);
    });
  });

  // -------------------------------------------------------------------------
  // 5. Refresh
  // -------------------------------------------------------------------------

  describe('refresh', () => {
    async function expectRefreshRefused(promise: Promise<unknown>) {
      await expect(promise).rejects.toBeInstanceOf(UnauthorizedException);
    }

    it('a scoped refresh with the same scope keeps the scope claims', async () => {
      const { refreshToken } = await issue('admin-ab', SCOPE_A);
      const refreshed = await tokens.refreshAccessToken(refreshToken!, { scope: SCOPE_A });
      const claims = decode(refreshed.accessToken);

      expect(claims.scopeCoopId).toBe('coop-a-id');
      expect(claims.scopeHost).toBe(TENANT_A);
      expect(claims.coopIds).toEqual(['coop-a-id']);
      expect(refreshed).not.toHaveProperty('refreshToken');
      expect((await get('/me', TENANT_A, refreshed.accessToken)).status).toBe(200);
    });

    it('a scoped refresh on the platform (scope null) is refused', async () => {
      const { refreshToken } = await issue('admin-ab', SCOPE_A);
      await expectRefreshRefused(tokens.refreshAccessToken(refreshToken!, { scope: null }));
      await expectRefreshRefused(tokens.refreshAccessToken(refreshToken!));
    });

    it.each([
      ['another coop', SCOPE_B],
      ['the same coop on another host', { coopId: 'coop-a-id', host: 'coop-a.opencoop.be' }],
    ])('a scoped refresh with %s is refused', async (_label, scope) => {
      const { refreshToken } = await issue('admin-ab', SCOPE_A);
      await expectRefreshRefused(tokens.refreshAccessToken(refreshToken!, { scope }));
    });

    it('an unscoped refresh token cannot be narrowed onto a coop host', async () => {
      const { refreshToken } = await issue('admin-ab', null);
      await expectRefreshRefused(tokens.refreshAccessToken(refreshToken!, { scope: SCOPE_A }));
      // The platform refresh still works.
      const ok = await tokens.refreshAccessToken(refreshToken!, { scope: null });
      expect(decode(ok.accessToken)).not.toHaveProperty('scopeCoopId');
    });

    it('rotation keeps the scope on the successor row', async () => {
      const t0 = new Date('2026-12-01T10:00:00Z');
      const { refreshToken } = await issue('admin-ab', SCOPE_A, t0);
      const first = rowFor(refreshToken!);

      const later = new Date(t0.getTime() + 25 * HOUR);
      const rotated = await tokens.refreshAccessToken(refreshToken!, {
        rotate: true,
        now: later,
        scope: SCOPE_A,
      });

      expect(rotated.refreshToken).toBeDefined();
      expect(first.revokedAt).toEqual(later);
      const successor = rowFor(rotated.refreshToken!);
      expect(successor).toEqual(
        expect.objectContaining({
          scopeCoopId: 'coop-a-id',
          scopeHost: TENANT_A,
          expiresAt: first.expiresAt,
          revokedAt: null,
        }),
      );
      expect(decode(rotated.accessToken)).toEqual(
        expect.objectContaining({ scopeCoopId: 'coop-a-id', scopeHost: TENANT_A }),
      );

      // The successor is still bound to the scope.
      await expectRefreshRefused(
        tokens.refreshAccessToken(rotated.refreshToken!, { now: later, scope: null }),
      );
      const again = await tokens.refreshAccessToken(rotated.refreshToken!, {
        now: later,
        scope: SCOPE_A,
      });
      expect(decode(again.accessToken).scopeCoopId).toBe('coop-a-id');
    });

    it('rotateIfDue keeps the scope on the successor row', async () => {
      const t0 = new Date('2026-12-01T10:00:00Z');
      const { accessToken } = await issue('admin-ab', SCOPE_A, t0);
      const sid = decode(accessToken!).sid as string;

      const raw = await tokens.rotateIfDue(sid, new Date(t0.getTime() + 25 * HOUR));
      expect(raw).toEqual(expect.any(String));
      expect(rowFor(raw!)).toEqual(
        expect.objectContaining({ scopeCoopId: 'coop-a-id', scopeHost: TENANT_A }),
      );
    });

    it('refresh refuses a scoped row whose user became SYSTEM_ADMIN', async () => {
      const { refreshToken } = await issue('admin-ab', SCOPE_A);
      user('admin-ab').role = 'SYSTEM_ADMIN';
      await expect(
        tokens.refreshAccessToken(refreshToken!, { scope: SCOPE_A }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  // -------------------------------------------------------------------------
  // 6. Flag off
  // -------------------------------------------------------------------------

  describe('flag off', () => {
    beforeEach(() => {
      delete process.env.CUSTOM_DOMAINS_ENABLED;
    });

    it('a coop host has no scope, so the minted token has no scope claims', async () => {
      const scope = await scopes.forRequestHost(TENANT_A);
      expect(scope).toBeNull();

      const claims = decode((await issue('admin-ab', scope)).accessToken!);
      expect(claims).not.toHaveProperty('scopeCoopId');
      expect(claims).not.toHaveProperty('scopeHost');
      expect(resolver.resolve).not.toHaveBeenCalled();
    });

    it.each([TENANT_A, TENANT_B, PLATFORM, 'unknown.example.be'])(
      'an unscoped token works on Host %s as before, without the resolver',
      async (host) => {
        const token = (await issue('admin-ab', null)).accessToken!;
        expect((await get('/admin/coops/coop-a-id/ping', host, token)).status).toBe(200);
        expect((await get('/admin/coops/coop-b-id/ping', host, token)).status).toBe(200);
        expect((await get('/shareholders/sh-b/ping', host, token)).status).toBe(200);
        expect((await get('/coops/coop-b/ping', host, token)).status).toBe(200);
        expect(resolver.resolve).not.toHaveBeenCalled();
        expect(prisma.coop.findUnique).not.toHaveBeenCalled();
      },
    );

    it('a token that carries scope claims is rejected on every host', async () => {
      process.env.CUSTOM_DOMAINS_ENABLED = 'true';
      const token = (await issue('admin-ab', SCOPE_A)).accessToken!;
      delete process.env.CUSTOM_DOMAINS_ENABLED;

      expect((await get('/me', TENANT_A, token)).status).toBe(401);
      expect((await get('/me', PLATFORM, token)).status).toBe(401);
      expect(resolver.resolve).not.toHaveBeenCalled();
    });

    it('a scoped refresh row is refused with scope null', async () => {
      const { refreshToken } = await issue('admin-ab', SCOPE_A);
      await expect(
        tokens.refreshAccessToken(refreshToken!, { scope: null }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  // -------------------------------------------------------------------------
  // 7. Revocation
  // -------------------------------------------------------------------------

  describe('revocation', () => {
    it('revokeAllSessions kills a scoped access token and its refresh token', async () => {
      const { accessToken, refreshToken } = await issue('admin-ab', SCOPE_A);
      expect((await get('/me', TENANT_A, accessToken!)).status).toBe(200);

      await tokens.revokeAllSessions('admin-ab');

      expect(user('admin-ab').sessionVersion).toBe(1);
      expect((await get('/me', TENANT_A, accessToken!)).status).toBe(401);
      expect((await get('/admin/coops/coop-a-id/ping', TENANT_A, accessToken!)).status).toBe(401);
      await expect(
        tokens.refreshAccessToken(refreshToken!, { scope: SCOPE_A }),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      const fresh = await issue('admin-ab', SCOPE_A);
      expect((await get('/me', TENANT_A, fresh.accessToken!)).status).toBe(200);
    });
  });
});

// Keep `jest.fn` mock state on the prisma fake clean between tests.
afterEach(() => {
  jest.clearAllMocks();
});
