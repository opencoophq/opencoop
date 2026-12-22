jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

jest.mock('bcrypt', () => ({
  compare: jest.fn(async () => true),
  hash: jest.fn(async () => 'hashed-password'),
}));

import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { request as httpRequest } from 'http';
import { AppUrlService } from '../../common/urls/app-url.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CoopAdminsService } from '../coop-admins/coop-admins.service';
import { HostResolverService } from '../hosts/host-resolver.service';
import type { HostResolution } from '../hosts/host-resolver.types';
import { RequestHostService } from '../hosts/request-host.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { EmancipationService } from './emancipation.service';
import { HostSessionScopeService, ONBOARDING_ON_PLATFORM_ONLY } from './host-session-scope';
import { MagicLinkService } from './magic-link.service';
import { MfaService } from './mfa.service';
import { OAuthRelayService } from './oauth-relay.service';
import { OAuthService } from './oauth.service';
import { TokenService } from './token.service';
import { WebAuthnService } from './webauthn.service';

/**
 * `POST /auth/onboarding` on a coop host (#367 item 1). Real Nest HTTP app with the real
 * AuthController, AuthService, HostSessionScopeService and RequestHostService. Prisma,
 * the host resolver, TokenService and the e-mail services are fakes.
 *
 * Onboarding creates a new coop, so a coop host refuses it with 403 before any read or
 * write. The platform host, an unknown host, and the flag off keep today's behaviour.
 */

const JWT_SECRET = 'test-only-secret';

const CUSTOM = 'leden-a.example.be';
const ALIAS = 'coop-b.opencoop.be';
const PLATFORM = 'opencoop.be';
/** Mapped by the resolver, but its coop row is gone. */
const STALE = 'oud.example.be';

const HOST_MAP: Record<string, HostResolution> = {
  [CUSTOM]: { coopSlug: 'coop-a', kind: 'custom' },
  [ALIAS]: { coopSlug: 'coop-b', kind: 'alias' },
  [STALE]: { coopSlug: 'coop-gone', kind: 'custom' },
};

const COOPS = [
  { id: 'coop-a-id', slug: 'coop-a' },
  { id: 'coop-b-id', slug: 'coop-b' },
];

const EXISTING_EMAIL = 'taken@example.be';

const BODY = {
  email: 'Ada@Nieuw.example',
  password: 'Secret123',
  coopName: 'Nieuwe Coop',
  coopSlug: 'nieuwe-coop',
  plan: 'essentials',
  name: 'Ada Admin',
  preferredLanguage: 'nl',
  termsAccepted: true,
  dpaAccepted: true,
};

function fakePrisma() {
  const tx = {
    user: {
      create: jest.fn(async ({ data }: { data: { email: string; name: string } }) => ({
        id: 'user-new',
        email: data.email,
        name: data.name,
        role: 'COOP_ADMIN',
        preferredLanguage: 'nl',
      })),
    },
    coop: {
      create: jest.fn(async ({ data }: { data: { name: string; slug: string } }) => ({
        id: 'coop-new',
        name: data.name,
        slug: data.slug,
        country: 'BE',
        plan: 'ESSENTIALS',
        legalForm: null,
        coopAddress: null,
        createdAt: new Date(),
      })),
    },
    coopRole: {
      create: jest.fn(async ({ data }: { data: { name: string } }) => ({
        id: `role-${data.name}`,
        name: data.name,
      })),
    },
    coopAdmin: { create: jest.fn(async () => ({ id: 'ca-new' })) },
    coopAdminRole: { create: jest.fn(async () => ({})) },
    channel: { create: jest.fn(async () => ({})) },
    coopSlug: {
      findUnique: jest.fn(async () => null),
      create: jest.fn(async ({ data }: { data: object }) => ({ id: 'slug-new', ...data })),
    },
  };
  return {
    tx,
    user: {
      findUnique: jest.fn(async (args: { where: { email?: string } }) =>
        args.where.email === EXISTING_EMAIL ? { id: 'user-taken' } : null,
      ),
    },
    // Used by both the host scope lookup and the onboarding slug check.
    coop: {
      findUnique: jest.fn(
        async (args: { where: { slug: string } }) =>
          COOPS.find((c) => c.slug === args.where.slug) ?? null,
      ),
    },
    $transaction: jest.fn(async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx)),
  };
}

type Res = { status: number; body: Record<string, unknown> };

const ENV_KEYS = ['FRONTEND_URL', 'CUSTOM_DOMAINS_ENABLED'] as const;

describe('POST /auth/onboarding and the request host (#367)', () => {
  let app: INestApplication;
  let port: number;
  let prisma: ReturnType<typeof fakePrisma>;
  const saved: Record<string, string | undefined> = {};

  const resolver = {
    resolve: jest.fn(async (host: unknown) =>
      typeof host === 'string' ? (HOST_MAP[host] ?? null) : null,
    ),
  };
  const tokenService = {
    issueJwtForUser: jest.fn(async () => ({ accessToken: 'access', refreshToken: 'refresh' })),
  };
  const auditService = { log: jest.fn(async () => undefined) };
  const emailService = { notifyCoopCreated: jest.fn() };
  const authEmail = { sendVerificationEmail: jest.fn(async () => undefined) };
  const coopsService = { generateUniqueOgmPrefix: jest.fn(async () => '004') };

  beforeAll(async () => {
    prisma = fakePrisma();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true, load: [() => ({ JWT_SECRET })] }),
        PassportModule,
        JwtModule.register({ secret: JWT_SECRET }),
      ],
      controllers: [AuthController],
      providers: [
        HostSessionScopeService,
        RequestHostService,
        AppUrlService,
        { provide: TokenService, useValue: tokenService },
        { provide: OAuthRelayService, useValue: { isEnabled: () => false } },
        { provide: HostResolverService, useValue: resolver },
        { provide: PrismaService, useValue: prisma },
        {
          provide: AuthService,
          inject: [JwtService, AppUrlService],
          useFactory: (jwt: JwtService, urls: AppUrlService) =>
            new AuthService(
              prisma as never,
              {} as never,
              jwt,
              emailService as never,
              authEmail as never,
              coopsService as never,
              auditService as never,
              tokenService as never,
              urls,
            ),
        },
        { provide: MfaService, useValue: {} },
        { provide: OAuthService, useValue: {} },
        { provide: MagicLinkService, useValue: {} },
        { provide: EmancipationService, useValue: {} },
        { provide: WebAuthnService, useValue: {} },
        { provide: CoopAdminsService, useValue: {} },
        { provide: AuditService, useValue: auditService },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as { port: number }).port;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    process.env.FRONTEND_URL = 'https://opencoop.be';
    process.env.CUSTOM_DOMAINS_ENABLED = 'true';
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    jest.clearAllMocks();
  });

  function onboard(host: string, body: Record<string, unknown> = BODY): Promise<Res> {
    const payload = JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path: '/auth/onboarding',
          method: 'POST',
          headers: {
            host,
            // The scope reads the Host header only; this must not change anything.
            'x-forwarded-host': PLATFORM,
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(payload),
          },
        },
        (res) => {
          let data = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => (data += chunk));
          res.on('end', () => {
            resolve({ status: res.statusCode ?? 0, body: data ? JSON.parse(data) : {} });
          });
        },
      );
      req.on('error', reject);
      req.write(payload);
      req.end();
    });
  }

  function expectNothingWritten() {
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.tx.user.create).not.toHaveBeenCalled();
    expect(prisma.tx.coop.create).not.toHaveBeenCalled();
    expect(prisma.tx.coopAdmin.create).not.toHaveBeenCalled();
    expect(coopsService.generateUniqueOgmPrefix).not.toHaveBeenCalled();
    expect(auditService.log).not.toHaveBeenCalled();
    expect(authEmail.sendVerificationEmail).not.toHaveBeenCalled();
    expect(emailService.notifyCoopCreated).not.toHaveBeenCalled();
    expect(tokenService.issueJwtForUser).not.toHaveBeenCalled();
  }

  function expectCreatedUnscoped(res: Res) {
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      accessToken: 'access',
      refreshToken: 'refresh',
      coop: { id: 'coop-new', name: BODY.coopName, slug: BODY.coopSlug },
    });
    expect(prisma.tx.user.create).toHaveBeenCalledTimes(1);
    expect(prisma.tx.coop.create).toHaveBeenCalledTimes(1);
    expect(prisma.tx.coopAdmin.create).toHaveBeenCalledTimes(1);
    // One argument: no scope, so the session is unscoped as before.
    expect(tokenService.issueJwtForUser).toHaveBeenCalledTimes(1);
    expect(tokenService.issueJwtForUser.mock.calls[0]).toHaveLength(1);
  }

  it('creates the user, the coop and an unscoped session on the platform host', async () => {
    expectCreatedUnscoped(await onboard(PLATFORM));
  });

  it('treats a host that no coop owns like the platform host', async () => {
    expectCreatedUnscoped(await onboard('unknown.example.org'));
  });

  it.each([
    ['custom domain', CUSTOM],
    ['alias', ALIAS],
  ])('refuses onboarding on a coop %s with 403 and writes nothing', async (_kind, host) => {
    const res = await onboard(host);

    expect(res.status).toBe(403);
    expect(res.body.code).toBe(ONBOARDING_ON_PLATFORM_ONLY);
    expect(res.body.message).toMatch(/opencoop\.be/);
    expectNothingWritten();
  });

  it('fails closed with 401 on a coop host whose coop row is gone, and writes nothing', async () => {
    const res = await onboard(STALE);

    expect(res.status).toBe(401);
    expectNothingWritten();
  });

  it.each([
    ['unset', undefined],
    ['"false"', 'false'],
    ['"TRUE"', 'TRUE'],
  ])('with CUSTOM_DOMAINS_ENABLED %s, a coop host onboards as today', async (_l, value) => {
    if (value === undefined) delete process.env.CUSTOM_DOMAINS_ENABLED;
    else process.env.CUSTOM_DOMAINS_ENABLED = value;

    expectCreatedUnscoped(await onboard(CUSTOM));
    expect(resolver.resolve).not.toHaveBeenCalled();
  });

  it('keeps 409 for an e-mail that is already registered on the platform host', async () => {
    const res = await onboard(PLATFORM, { ...BODY, email: EXISTING_EMAIL });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe('Email already registered');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('keeps 409 for a slug that is already in use on the platform host', async () => {
    const res = await onboard(PLATFORM, { ...BODY, coopSlug: 'coop-a' });

    expect(res.status).toBe(409);
    expect(res.body.message).toBe('Slug already in use');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
