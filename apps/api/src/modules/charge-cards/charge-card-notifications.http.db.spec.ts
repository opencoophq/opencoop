// HTTP integration test for /admin/coops/:coopId/charge-card-notifications.
// Boots the real AppModule (real JWT, role, coop, subscription and permission guards)
// against the test database, like the cross-tenant contract test. Covers: the admin
// flow, validation codes, the 10-recipient limit, tenant isolation and 401/403 for
// everyone who is not a coop admin with canManageSettings.

// ESM packages ts-jest does not transform; nothing here renders a PDF or calls GitHub.
jest.mock('@react-pdf/renderer', () => ({ renderToBuffer: jest.fn() }));
jest.mock('@opencoop/pdf-templates', () => ({}));
jest.mock('@octokit/rest', () => ({ Octokit: class {} }));

import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bull';
import { getStorageToken } from '@nestjs/throttler';
import { ScheduleExplorer } from '@nestjs/schedule/dist/schedule.explorer';
import { PrismaClient } from '@opencoop/database';
import {
  cleanupTestCoops,
  createTestCoop,
  createTestPrisma,
  describeDb,
} from '../../test-utils/test-db';
import { AppModule } from '../../app.module';
import { RedisService } from '../auth/redis.service';
import { HostResolverCache } from '../hosts/host-resolver.cache';
import { FakeHostCache } from '../../test-utils/fake-host-cache';
import { BULL_QUEUES } from '../../contract/cross-tenant.contract';

function fakeQueue() {
  return new Proxy(
    {},
    {
      get: (target: Record<string | symbol, unknown>, prop) => {
        if (prop === 'then') return undefined;
        target[prop] ??= jest.fn(async () => undefined);
        return target[prop];
      },
    },
  );
}

function fakeRedisService() {
  const store = new Map<string, string>();
  return {
    setChallenge: async (key: string, value: string) => void store.set(key, value),
    getChallenge: async (key: string) => {
      const value = store.get(key) ?? null;
      store.delete(key);
      return value;
    },
    peek: async (key: string) => store.get(key) ?? null,
    claimOnce: async (key: string) => {
      if (store.has(key)) return false;
      store.set(key, '1');
      return true;
    },
  };
}

describeDb('charge card notification recipients over HTTP (database)', () => {
  const savedEnv = { ...process.env };
  let prisma: PrismaClient;
  let app: INestApplication;
  let baseUrl: string;
  let coopA: string;
  let coopB: string;
  const tokens: Record<'admin' | 'noSettings' | 'shareholder' | 'adminB', string> = {
    admin: '',
    noSettings: '',
    shareholder: '',
    adminB: '',
  };
  const userIds: string[] = [];

  async function makeUser(role: 'COOP_ADMIN' | 'SHAREHOLDER', password: string) {
    const user = await prisma.user.create({
      data: {
        email: `ccn-${randomBytes(6).toString('hex')}@dbtest.invalid`,
        role,
        emailVerified: new Date(),
        passwordHash: await bcrypt.hash(password, 4),
      },
    });
    userIds.push(user.id);
    return user;
  }

  async function login(email: string, password: string) {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const body = (await res.json()) as { accessToken?: string };
    if (!body.accessToken) throw new Error(`login failed: ${res.status}`);
    return body.accessToken;
  }

  async function call(
    token: string | null,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: any }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }

  const base = (coopId: string) => `/admin/coops/${coopId}/charge-card-notifications`;

  beforeAll(async () => {
    process.env.JWT_SECRET ||= 'ccn-http-test-secret';
    process.env.CUSTOM_DOMAINS_ENABLED = 'false';
    process.env.MCP_FEEDBACK_GITHUB_TOKEN = '';
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

    prisma = createTestPrisma();
    await cleanupTestCoops(prisma);
    // Invoiced Professional: writable, so only the guards under test can refuse.
    coopA = (await createTestCoop(prisma)).id;
    coopB = (await createTestCoop(prisma)).id;
    await prisma.coop.updateMany({
      where: { id: { in: [coopA, coopB] } },
      data: { plan: 'PROFESSIONAL', billingMode: 'INVOICE' },
    });

    const { DEFAULT_ROLES } = await import('@opencoop/shared');
    const all = Object.fromEntries(Object.keys(DEFAULT_ROLES.Admin).map((k) => [k, true]));
    const password = `Pw-${randomBytes(8).toString('hex')}`;

    const admin = await makeUser('COOP_ADMIN', password);
    await prisma.coopAdmin.create({
      data: { coopId: coopA, userId: admin.id, permissionOverrides: all },
    });
    const noSettings = await makeUser('COOP_ADMIN', password);
    await prisma.coopAdmin.create({
      data: {
        coopId: coopA,
        userId: noSettings.id,
        permissionOverrides: { ...all, canManageSettings: false },
      },
    });
    const shareholderUser = await makeUser('SHAREHOLDER', password);
    await prisma.shareholder.create({
      data: {
        coopId: coopA,
        userId: shareholderUser.id,
        type: 'INDIVIDUAL',
        status: 'ACTIVE',
        firstName: 'Db',
        lastName: 'Test',
      },
    });
    const adminB = await makeUser('COOP_ADMIN', password);
    await prisma.coopAdmin.create({
      data: { coopId: coopB, userId: adminB.id, permissionOverrides: all },
    });

    let builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ScheduleExplorer)
      .useValue({})
      .overrideProvider(HostResolverCache)
      .useValue(new FakeHostCache())
      .overrideProvider(RedisService)
      .useValue(fakeRedisService())
      .overrideProvider(getStorageToken())
      .useValue({
        increment: async () => ({
          totalHits: 1,
          timeToExpire: 60,
          isBlocked: false,
          timeToBlockExpire: 0,
        }),
      });
    for (const queue of BULL_QUEUES) {
      builder = builder.overrideProvider(getQueueToken(queue)).useValue(fakeQueue());
    }
    const moduleRef = await builder.compile();
    app = moduleRef.createNestApplication({ logger: false });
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

    tokens.admin = await login(admin.email, password);
    tokens.noSettings = await login(noSettings.email, password);
    tokens.shareholder = await login(shareholderUser.email, password);
    tokens.adminB = await login(adminB.email, password);
  }, 120_000);

  afterAll(async () => {
    try {
      await app?.close();
      if (prisma) {
        await prisma.auditLog.deleteMany({
          where: { OR: [{ coopId: { in: [coopA, coopB] } }, { actorId: { in: userIds } }] },
        });
        await cleanupTestCoops(prisma);
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
    } finally {
      await prisma?.$disconnect();
      process.env = savedEnv;
    }
  });

  beforeEach(async () => {
    await prisma.chargeCardNotificationRecipient.deleteMany({
      where: { coopId: { in: [coopA, coopB] } },
    });
    await prisma.coop.updateMany({
      where: { id: { in: [coopA, coopB] } },
      data: { chargeCardRequestNotificationsEnabled: true },
    });
  });

  it('lets a coop admin list, add, toggle and remove recipients', async () => {
    const empty = await call(tokens.admin, 'GET', base(coopA));
    expect(empty).toEqual({
      status: 200,
      body: { enabled: true, maxRecipients: 10, recipients: [] },
    });

    const added = await call(tokens.admin, 'POST', `${base(coopA)}/recipients`, {
      email: '  Meldingen@Example.com ',
    });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ email: 'meldingen@example.com', enabled: true });
    const row = await prisma.chargeCardNotificationRecipient.findUniqueOrThrow({
      where: { id: added.body.id },
    });
    expect(row.coopId).toBe(coopA);
    expect(row.createdBy).toBeTruthy();

    const toggled = await call(
      tokens.admin,
      'PATCH',
      `${base(coopA)}/recipients/${added.body.id}`,
      {
        enabled: false,
      },
    );
    expect(toggled).toMatchObject({ status: 200, body: { enabled: false } });

    const off = await call(tokens.admin, 'PATCH', base(coopA), { enabled: false });
    expect(off).toMatchObject({ status: 200, body: { enabled: false } });

    const removed = await call(
      tokens.admin,
      'DELETE',
      `${base(coopA)}/recipients/${added.body.id}`,
    );
    expect(removed.status).toBe(204);
    expect(await prisma.chargeCardNotificationRecipient.count({ where: { coopId: coopA } })).toBe(
      0,
    );
  });

  it('refuses an empty, an invalid and a duplicate (any case) address with a code', async () => {
    expect(
      await call(tokens.admin, 'POST', `${base(coopA)}/recipients`, { email: ' ' }),
    ).toMatchObject({
      status: 400,
      body: { code: 'EMAIL_REQUIRED' },
    });
    expect(
      await call(tokens.admin, 'POST', `${base(coopA)}/recipients`, { email: 'geen-adres' }),
    ).toMatchObject({ status: 400, body: { code: 'INVALID_EMAIL' } });

    await call(tokens.admin, 'POST', `${base(coopA)}/recipients`, { email: 'dup@example.com' });
    expect(
      await call(tokens.admin, 'POST', `${base(coopA)}/recipients`, { email: 'DUP@Example.COM' }),
    ).toMatchObject({ status: 409, body: { code: 'DUPLICATE_RECIPIENT' } });
  });

  it('allows the same address in two coops', async () => {
    expect(
      (
        await call(tokens.admin, 'POST', `${base(coopA)}/recipients`, {
          email: 'shared@example.com',
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await call(tokens.adminB, 'POST', `${base(coopB)}/recipients`, {
          email: 'shared@example.com',
        })
      ).status,
    ).toBe(201);
  });

  it('enforces at most 10 recipients, also when the adds race', async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        call(tokens.admin, 'POST', `${base(coopA)}/recipients`, { email: `r${i}@example.com` }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(10);
    const refused = results.filter((r) => r.status !== 201);
    expect(refused).toHaveLength(2);
    for (const r of refused)
      expect(r).toMatchObject({ status: 400, body: { code: 'RECIPIENT_LIMIT' } });
    expect(await prisma.chargeCardNotificationRecipient.count({ where: { coopId: coopA } })).toBe(
      10,
    );
  });

  it('keeps tenants apart: coop B data is invisible and untouchable from coop A', async () => {
    const bRow = await prisma.chargeCardNotificationRecipient.create({
      data: { coopId: coopB, email: 'b-only@example.com' },
    });

    // Admin of A on B's path: the coop guard refuses.
    expect((await call(tokens.admin, 'GET', base(coopB))).status).toBe(403);
    expect(
      (await call(tokens.admin, 'POST', `${base(coopB)}/recipients`, { email: 'x@example.com' }))
        .status,
    ).toBe(403);
    expect(
      (await call(tokens.admin, 'DELETE', `${base(coopB)}/recipients/${bRow.id}`)).status,
    ).toBe(403);

    // A's path with B's recipient id: not found, and B's row is unchanged.
    expect(
      (
        await call(tokens.admin, 'PATCH', `${base(coopA)}/recipients/${bRow.id}`, {
          enabled: false,
        })
      ).status,
    ).toBe(404);
    expect(
      (await call(tokens.admin, 'DELETE', `${base(coopA)}/recipients/${bRow.id}`)).status,
    ).toBe(404);
    const listA = await call(tokens.admin, 'GET', base(coopA));
    expect(JSON.stringify(listA.body)).not.toContain('b-only@example.com');
    expect(
      await prisma.chargeCardNotificationRecipient.findUniqueOrThrow({ where: { id: bRow.id } }),
    ).toMatchObject({ coopId: coopB, enabled: true });
  });

  it.each([
    ['GET', ''],
    ['PATCH', ''],
    ['POST', '/recipients'],
    ['PATCH', '/recipients/some-id'],
    ['DELETE', '/recipients/some-id'],
  ])(
    'refuses %s %s to a shareholder (403), an admin without canManageSettings (403) and no token (401)',
    async (method, suffix) => {
      const body =
        method === 'POST'
          ? { email: 'x@example.com' }
          : method === 'PATCH'
            ? { enabled: false }
            : undefined;
      expect((await call(tokens.shareholder, method, `${base(coopA)}${suffix}`, body)).status).toBe(
        403,
      );
      expect((await call(tokens.noSettings, method, `${base(coopA)}${suffix}`, body)).status).toBe(
        403,
      );
      expect((await call(null, method, `${base(coopA)}${suffix}`, body)).status).toBe(401);
      expect(await prisma.chargeCardNotificationRecipient.count({ where: { coopId: coopA } })).toBe(
        0,
      );
    },
  );
});
