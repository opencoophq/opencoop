jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@opencoop/database';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { hashToken } from '../../common/crypto/hash-token';
import { AppUrlService } from '../../common/urls/app-url.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  cleanupTestCoops,
  createTestCoop,
  createTestPrisma,
  describeDb,
} from '../../test-utils/test-db';
import { ApiKeysService } from '../api-keys/api-keys.service';
import { AuditService } from '../audit/audit.service';
import { CoopAdminsService } from '../coop-admins/coop-admins.service';
import { RequestHostService } from '../hosts/request-host.service';
import { ShareholderMeetingsController } from '../meetings/shareholder-meetings.controller';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { EmancipationService } from './emancipation.service';
import { HostSessionScopeService } from './host-session-scope';
import { generateCodeSalt, hashLoginCode } from './magic-link-code';
import { MagicLinkService } from './magic-link.service';
import { MfaService } from './mfa.service';
import { OAuthRelayService } from './oauth-relay.service';
import { OAuthService } from './oauth.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { TokenService } from './token.service';
import { WebAuthnService } from './webauthn.service';

const JWT_SECRET = 'db-test-only-secret';
const PLANTED = 'Planted-pass-1';
const CHOSEN = 'Chosen-pass-2';

/**
 * Account recovery against a real database and the real routes. Rule under test: only
 * proof of the current mailbox opens an account, and that proof never activates a
 * password, second factor, passkey, provider link, API key or session from before it.
 *
 * The app has no global prefix or URI version, exactly like main.ts (Caddy strips `/api`),
 * so the paths JwtStrategy allows here are the paths it sees in production.
 */
describeDb('mailbox proof and account recovery (database)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let prisma: PrismaClient;
  let tokens: TokenService;
  let coopId: string;
  let plantedHash: string;
  const authEmail = {
    sendVerificationEmail: jest.fn(),
    getPasswordResetContent: () => ({
      subject: 's',
      heading: 'h',
      body: 'b',
      ignore: 'i',
      expiry: 'e',
      footer: 'f',
    }),
  };
  const emailService = { sendPlatformEmail: jest.fn() };
  const userEmails: string[] = [];
  let seq = 0;

  beforeAll(async () => {
    prisma = createTestPrisma();
    plantedHash = await bcrypt.hash(PLANTED, 4);
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true, load: [() => ({ JWT_SECRET })] }),
        PassportModule,
        JwtModule.register({ secret: JWT_SECRET }),
      ],
      controllers: [AuthController, ShareholderMeetingsController],
      providers: [
        HostSessionScopeService,
        { provide: RequestHostService, useValue: {} },
        AppUrlService,
        { provide: OAuthRelayService, useValue: { isEnabled: () => false } },
        JwtStrategy,
        TokenService,
        OAuthService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: AuthService,
          inject: [TokenService, JwtService],
          useFactory: (tokenService: TokenService, jwt: JwtService) =>
            new AuthService(
              prisma as never,
              {} as never,
              jwt,
              emailService as never,
              authEmail as never,
              {} as never,
              { log: jest.fn() } as never,
              tokenService,
              new AppUrlService(),
            ),
        },
        {
          provide: MagicLinkService,
          inject: [TokenService],
          useFactory: (tokenService: TokenService) =>
            new MagicLinkService(
              prisma as never,
              emailService as never,
              authEmail as never,
              { log: jest.fn() } as never,
              tokenService,
              new AppUrlService(),
            ),
        },
        {
          provide: EmancipationService,
          useFactory: () =>
            new EmancipationService(prisma as never, emailService as never, new AppUrlService()),
        },
        { provide: MfaService, useValue: {} },
        { provide: WebAuthnService, useValue: {} },
        { provide: CoopAdminsService, useValue: {} },
        { provide: AuditService, useValue: { log: jest.fn() } },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
    tokens = moduleRef.get(TokenService);
    coopId = (await createTestCoop(prisma)).id;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    authEmail.sendVerificationEmail.mockResolvedValue(undefined);
    emailService.sendPlatformEmail.mockResolvedValue(undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { in: userEmails } } });
    await cleanupTestCoops(prisma);
    await app.close();
    await prisma.$disconnect();
  });

  const newEmail = () => {
    const email = `proof-${Date.now()}-${++seq}@dbtest.invalid`;
    userEmails.push(email);
    return email;
  };

  type UserData = Partial<Parameters<PrismaClient['user']['create']>[0]['data']>;

  async function createUser(data: UserData = {}) {
    const verifyToken = randomBytes(32).toString('hex');
    const user = await prisma.user.create({
      data: {
        email: newEmail(),
        emailVerifyToken: hashToken(verifyToken),
        emailVerifyExpires: new Date(Date.now() + 3_600_000),
        ...data,
      } as never,
    });
    const shareholder = await prisma.shareholder.create({
      data: { coopId, type: 'INDIVIDUAL', firstName: 'Test', email: user.email.toUpperCase() },
    });
    return { user, verifyToken, shareholderId: shareholder.id };
  }

  /** Everything someone could have attached to the address before its owner showed up. */
  async function plantAccess(userId: string) {
    await prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: plantedHash,
        mfaEnabled: true,
        mfaSecret: 'planted',
        mfaRecoveryCodes: ['planted'],
        googleId: `planted-${userId}`,
      },
    });
    await prisma.webAuthnCredential.create({
      data: {
        userId,
        credentialId: randomBytes(16),
        publicKey: randomBytes(16),
        counter: 0,
        credentialDeviceType: 'singleDevice',
        credentialBackedUp: false,
      },
    });
    const apiKey = await prisma.apiKey.create({
      data: {
        userId,
        coopId,
        name: 'planted',
        prefix: 'oc_planted0',
        keyHash: randomBytes(8).toString('hex'),
      },
    });
    const session = await tokens.issueJwtForUser({
      ...(await prisma.user.findUniqueOrThrow({ where: { id: userId } })),
      mfaEnabled: false,
      coopAdminOf: [],
    });
    return { session, apiKeyId: apiKey.id };
  }

  async function expectPlantedAccessGone(
    user: { id: string; email: string },
    planted: Awaited<ReturnType<typeof plantAccess>>,
  ) {
    const row = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      include: { webAuthnCredentials: true },
    });
    expect(row).toMatchObject({
      mfaEnabled: false,
      mfaSecret: null,
      mfaRecoveryCodes: [],
      webAuthnCredentials: [],
    });
    expect(row.googleId).not.toBe(`planted-${user.id}`);
    expect(row.emailVerified).toBeInstanceOf(Date);
    const key = await prisma.apiKey.findUniqueOrThrow({ where: { id: planted.apiKeyId } });
    expect(key.revokedAt).toBeInstanceOf(Date);
    expect((await post('/auth/login', { email: user.email, password: PLANTED })).status).toBe(401);
    expect((await get('/auth/me', planted.session.accessToken)).status).toBe(401);
    expect(
      (await post('/auth/refresh', { refreshToken: planted.session.refreshToken! })).status,
    ).toBe(401);
  }

  async function magicLink(user: { id: string; email: string }, recipient = user.email) {
    const token = randomBytes(32).toString('hex');
    const codeSalt = generateCodeSalt();
    await prisma.magicLinkToken.create({
      data: {
        token,
        userId: user.id,
        email: recipient,
        codeSalt,
        codeHash: hashLoginCode('482913', codeSalt).toString('hex'),
        expiresAt: new Date(Date.now() + 600_000),
      },
    });
    return token;
  }

  const get = (path: string, accessToken?: string) =>
    fetch(`${baseUrl}${path}`, {
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    });

  const post = (path: string, body: Record<string, unknown>, accessToken?: string) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(body),
    });

  const ownerOf = async (shareholderId: string) =>
    (await prisma.shareholder.findUniqueOrThrow({ where: { id: shareholderId } })).userId;

  const signIn = (via: 'link' | 'code', user: { email: string }, token: string) =>
    via === 'link'
      ? post('/auth/magic-link/verify', { token })
      : post('/auth/magic-link/code', { email: user.email, code: '482913' });

  describe('confirming the address', () => {
    it('drops all access from before the proof and lets the owner choose a password', async () => {
      const { user, verifyToken, shareholderId } = await createUser();
      const planted = await plantAccess(user.id);

      const res = await get(`/auth/verify-email?token=${verifyToken}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const { passwordSetupToken } = await res.json();
      await expectPlantedAccessGone(user, planted);
      expect(await ownerOf(shareholderId)).toBe(user.id);

      const reset = await post('/auth/reset-password', {
        token: passwordSetupToken,
        password: CHOSEN,
      });
      expect(reset.status).toBeLessThan(300);
      expect((await post('/auth/login', { email: user.email, password: PLANTED })).status).toBe(
        401,
      );
      const login = await post('/auth/login', { email: user.email, password: CHOSEN });
      expect(login.status).toBeLessThan(300);
      const { accessToken } = await login.json();
      expect((await get('/meetings/upcoming', accessToken)).status).toBe(200);
      // One use only.
      expect(
        (await post('/auth/reset-password', { token: passwordSetupToken, password: PLANTED }))
          .status,
      ).toBe(400);
    });

    it('lets the owner go on without a password', async () => {
      const { user, verifyToken } = await createUser({ passwordHash: plantedHash });
      expect((await get(`/auth/verify-email?token=${verifyToken}`)).status).toBe(200);
      const res = await signIn('link', user, await magicLink(user));
      expect(res.status).toBeLessThan(300);
      expect((await get('/meetings/upcoming', (await res.json()).accessToken)).status).toBe(200);
    });

    it('accepts the same link once when clicked twice at the same time', async () => {
      const { user, verifyToken } = await createUser();
      const results = await Promise.all(
        [1, 2].map(() => get(`/auth/verify-email?token=${verifyToken}`)),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
      const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(row.sessionVersion).toBe(1);
    });

    it('rolls back completely when linking fails, so the link still works', async () => {
      const { user, verifyToken, shareholderId } = await createUser();
      const planted = await plantAccess(user.id);
      const failLinking = `fail_link_${seq}`;
      await prisma.$executeRawUnsafe(
        `CREATE FUNCTION ${failLinking}() RETURNS trigger AS $$ BEGIN IF NEW.id = '${shareholderId}' THEN RAISE EXCEPTION 'link failed'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`,
      );
      await prisma.$executeRawUnsafe(
        `CREATE TRIGGER ${failLinking} BEFORE UPDATE ON shareholders FOR EACH ROW EXECUTE FUNCTION ${failLinking}()`,
      );
      try {
        expect((await get(`/auth/verify-email?token=${verifyToken}`)).status).toBe(500);
      } finally {
        await prisma.$executeRawUnsafe(`DROP TRIGGER ${failLinking} ON shareholders`);
        await prisma.$executeRawUnsafe(`DROP FUNCTION ${failLinking}()`);
      }
      const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(row).toMatchObject({ emailVerified: null, sessionVersion: 0 });
      expect((await get(`/auth/verify-email?token=${verifyToken}`)).status).toBe(200);
      await expectPlantedAccessGone(user, planted);
    });

    it('links every coop of the owner and leaves another account alone', async () => {
      const { user, verifyToken, shareholderId } = await createUser();
      const other = await createUser({ emailVerified: new Date() });
      const second = await prisma.shareholder.create({
        data: {
          coopId: (await createTestCoop(prisma)).id,
          type: 'INDIVIDUAL',
          email: user.email,
        },
      });
      const taken = await prisma.shareholder.create({
        data: {
          coopId: (await createTestCoop(prisma)).id,
          type: 'INDIVIDUAL',
          email: user.email,
          userId: other.user.id,
        },
      });
      expect((await get(`/auth/verify-email?token=${verifyToken}`)).status).toBe(200);
      expect(await ownerOf(shareholderId)).toBe(user.id);
      expect(await ownerOf(second.id)).toBe(user.id);
      expect(await ownerOf(taken.id)).toBe(other.user.id);
    });

    it('drops old access when an unverified account proves a changed address', async () => {
      const pendingEmail = newEmail();
      const { user, verifyToken } = await createUser({ pendingEmail });
      const planted = await plantAccess(user.id);
      const res = await get(`/auth/verify-email?token=${verifyToken}`);
      expect(res.status).toBe(200);
      expect((await res.json()).passwordSetupToken).toEqual(expect.any(String));
      await expectPlantedAccessGone({ id: user.id, email: pendingEmail }, planted);
    });

    it('keeps the password when a verified account proves a changed address', async () => {
      const pendingEmail = newEmail();
      const { verifyToken } = await createUser({
        pendingEmail,
        emailVerified: new Date(),
        passwordHash: plantedHash,
      });
      const res = await get(`/auth/verify-email?token=${verifyToken}`);
      expect(await res.json()).not.toHaveProperty('passwordSetupToken');
      const login = await post('/auth/login', { email: pendingEmail, password: PLANTED });
      expect(login.status).toBeLessThan(300);
    });
  });

  describe.each(['link', 'code'] as const)('sign-in by %s', (via) => {
    it('keeps the password of a verified account', async () => {
      const { user, shareholderId } = await createUser({
        emailVerified: new Date(),
        passwordHash: plantedHash,
      });
      const res = await signIn(via, user, await magicLink(user));
      expect(res.status).toBeLessThan(300);
      expect((await get('/meetings/upcoming', (await res.json()).accessToken)).status).toBe(200);
      expect(await ownerOf(shareholderId)).toBe(user.id);
      expect(
        (await post('/auth/login', { email: user.email, password: PLANTED })).status,
      ).toBeLessThan(300);
    });

    it('opens a new passwordless account and ends sessions from before it', async () => {
      const { user, shareholderId } = await createUser();
      const old = await tokens.issueJwtForUser({ ...user, coopAdminOf: [] });
      const res = await signIn(via, user, await magicLink(user));
      expect(res.status).toBeLessThan(300);
      const session = await res.json();
      expect(session.user.emailVerified).toBe(true);
      expect((await get('/meetings/upcoming', session.accessToken)).status).toBe(200);
      expect(await ownerOf(shareholderId)).toBe(user.id);
      expect((await get('/auth/me', old.accessToken)).status).toBe(401);
      expect((await post('/auth/refresh', { refreshToken: old.refreshToken! })).status).toBe(401);
    });

    it('recovers an unverified account without activating its password', async () => {
      const { user, shareholderId } = await createUser();
      const planted = await plantAccess(user.id);
      const res = await signIn(via, user, await magicLink(user));
      expect(res.status).toBeLessThan(300);
      const session = await res.json();
      expect((await get('/meetings/upcoming', session.accessToken)).status).toBe(200);
      expect(await ownerOf(shareholderId)).toBe(user.id);
      await expectPlantedAccessGone(user, planted);
    });

    it.each(['passwordless', 'with a password'])(
      'proves the current address while a change is pending (%s)',
      async (kind) => {
        const pendingEmail = newEmail();
        const { user, verifyToken } = await createUser({
          pendingEmail,
          ...(kind === 'with a password' && { passwordHash: plantedHash }),
        });
        const res = await signIn(via, user, await magicLink(user));
        expect(res.status).toBeLessThan(300);
        expect((await get('/meetings/upcoming', (await res.json()).accessToken)).status).toBe(200);
        // The change stays pending and still needs its own proof.
        const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
        expect(row).toMatchObject({
          email: user.email,
          pendingEmail,
          emailVerifyToken: hashToken(verifyToken),
        });
      },
    );
  });

  it('refuses a sign-in link mailed to another address and does not use it up', async () => {
    const { user } = await createUser({ emailVerified: new Date() });
    const token = await magicLink(user, newEmail());
    expect((await signIn('link', user, token)).status).toBe(400);
    const row = await prisma.magicLinkToken.findUniqueOrThrow({ where: { token } });
    expect(row.usedAt).toBeNull();
  });

  describe('a linking failure on a verified account', () => {
    beforeEach(() => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      jest.spyOn(prisma.shareholder, 'updateMany').mockRejectedValue(new Error('db down') as never);
    });

    it('does not block password sign-in', async () => {
      const { user } = await createUser({ emailVerified: new Date(), passwordHash: plantedHash });
      const res = await post('/auth/login', { email: user.email, password: PLANTED });
      expect(res.status).toBeLessThan(300);
      expect(console.error).toHaveBeenCalled();
    });

    it.each(['link', 'code'] as const)('does not block sign-in by %s', async (via) => {
      const { user } = await createUser({ emailVerified: new Date() });
      expect((await signIn(via, user, await magicLink(user))).status).toBeLessThan(300);
      expect(console.error).toHaveBeenCalled();
    });
  });

  describe('password reset', () => {
    it('proves the mailbox: keeps only the new password', async () => {
      const { user, shareholderId } = await createUser();
      const planted = await plantAccess(user.id);
      await post('/auth/forgot-password', { email: user.email });
      const html = emailService.sendPlatformEmail.mock.calls[0][0].html as string;
      const token = html.match(/reset-password\?token=([a-f0-9]+)/)![1];
      expect((await post('/auth/reset-password', { token, password: CHOSEN })).status).toBeLessThan(
        300,
      );
      await expectPlantedAccessGone(user, planted);
      expect(await ownerOf(shareholderId)).toBe(user.id);
      const login = await post('/auth/login', { email: user.email, password: CHOSEN });
      expect((await get('/meetings/upcoming', (await login.json()).accessToken)).status).toBe(200);
    });
  });

  describe('a session without proof', () => {
    async function restricted(data: UserData = {}) {
      const created = await createUser({ passwordHash: plantedHash, ...data });
      const res = await post('/auth/login', { email: created.user.email, password: PLANTED });
      return { ...created, accessToken: (await res.json()).accessToken as string };
    }

    it('reaches only the recovery routes and links nothing', async () => {
      const { user, accessToken, shareholderId } = await restricted();
      expect((await get('/meetings/upcoming', accessToken)).status).toBe(403);
      expect(
        (
          await post(
            '/auth/change-password',
            { currentPassword: PLANTED, newPassword: CHOSEN },
            accessToken,
          )
        ).status,
      ).toBe(403);
      const me = await get('/auth/me', accessToken);
      expect(await me.json()).toEqual({ emailVerified: false, email: user.email });
      expect(await ownerOf(shareholderId)).toBeNull();
      expect((await post('/auth/logout', {}, accessToken)).status).toBeLessThan(300);
      expect((await get('/auth/me', accessToken)).status).toBe(401);
    });

    it('can resend the confirmation, also for a legacy account that never had a token', async () => {
      const { user, accessToken } = await restricted({
        emailVerifyToken: null,
        emailVerifyExpires: null,
      });
      expect((await post('/auth/resend-verification', {}, accessToken)).status).toBeLessThan(300);
      const [to, token] = authEmail.sendVerificationEmail.mock.calls[0];
      expect(to).toBe(user.email);
      expect((await get(`/auth/verify-email?token=${token}`)).status).toBe(200);
    });

    it('mails a recovery link to the current address while a change is pending', async () => {
      const pendingEmail = newEmail();
      const { user, accessToken, verifyToken } = await restricted({ pendingEmail });
      expect((await post('/auth/resend-verification', {}, accessToken)).status).toBeLessThan(300);
      expect(authEmail.sendVerificationEmail).not.toHaveBeenCalled();
      expect(emailService.sendPlatformEmail).toHaveBeenCalledWith(
        expect.objectContaining({ to: user.email, templateKey: 'password-reset' }),
      );
      const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(row).toMatchObject({ pendingEmail, emailVerifyToken: hashToken(verifyToken) });
    });

    it('is refused when the sign-in started before the proof and ends after it', async () => {
      const { user, verifyToken } = await createUser({ passwordHash: plantedHash });
      const loaded = { ...user, coopAdminOf: [] };
      expect((await get(`/auth/verify-email?token=${verifyToken}`)).status).toBe(200);
      await expect(tokens.issueJwtForUser(loaded)).rejects.toThrow();
    });
  });

  describe('OAuth', () => {
    const oauth = (email: string | undefined, providerId = `google-${++seq}`) =>
      app.get(OAuthService).handleOAuthLogin('google', { providerId, email: email as string });

    it('counts as proof for an unverified account with the same address', async () => {
      const { user, shareholderId } = await createUser();
      const planted = await plantAccess(user.id);
      const providerId = `google-${++seq}`;
      const session = await oauth(user.email.toUpperCase(), providerId);
      expect((await get('/meetings/upcoming', session.accessToken)).status).toBe(200);
      await expectPlantedAccessGone(user, planted);
      const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(row.googleId).toBe(providerId);
      expect(await ownerOf(shareholderId)).toBe(user.id);
    });

    it('counts as proof through the provider id when the address still matches', async () => {
      const googleId = `google-${++seq}`;
      const { user } = await createUser({ googleId, passwordHash: plantedHash });
      const session = await oauth(user.email, googleId);
      expect((await get('/meetings/upcoming', session.accessToken)).status).toBe(200);
      expect((await post('/auth/login', { email: user.email, password: PLANTED })).status).toBe(
        401,
      );
    });

    it('stays restricted when the provider reports another address', async () => {
      const googleId = `google-${++seq}`;
      const { user, shareholderId } = await createUser({ googleId });
      const session = await oauth(newEmail(), googleId);
      expect((await get('/meetings/upcoming', session.accessToken)).status).toBe(403);
      expect(await ownerOf(shareholderId)).toBeNull();
      const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(row.emailVerified).toBeNull();
    });

    it('refuses an unknown provider account without a verified address', async () => {
      await expect(oauth(undefined)).rejects.toMatchObject({ status: 401 });
    });
  });

  it('claims a shareholding with a token but keeps the typed address unproven', async () => {
    const { shareholderId } = await createUser();
    const token = randomBytes(16).toString('hex');
    await prisma.shareholderEmancipationToken.create({
      data: {
        token,
        shareholderId,
        reason: 'HOUSEHOLD_SPLIT',
        expiresAt: new Date(Date.now() + 600_000),
      },
    });
    const email = newEmail();
    const res = await post('/auth/emancipate', { token, email, password: PLANTED });
    expect(res.status).toBeLessThan(300);
    const session = await res.json();
    expect(session.user.emailVerified).toBe(false);
    expect((await get('/meetings/upcoming', session.accessToken)).status).toBe(403);
    expect(authEmail.sendVerificationEmail).toHaveBeenCalledWith(
      email,
      expect.any(String),
      expect.any(String),
    );
  });

  it('refuses an API key until its owner has proven the address', async () => {
    const { user } = await createUser({ role: 'COOP_ADMIN' });
    await prisma.coopAdmin.create({ data: { userId: user.id, coopId } });
    const keys = new ApiKeysService(prisma as never);
    const { rawKey } = await keys.create(user.id, coopId, 'test');
    expect(await keys.validate(rawKey)).toBeNull();
    await prisma.user.update({ where: { id: user.id }, data: { emailVerified: new Date() } });
    expect(await keys.validate(rawKey)).toMatchObject({ userId: user.id });
  });
});
