// Cross-tenant contract test. It boots the real AppModule against the test database,
// seeds coops A and B with the same set of rows, logs in as an admin of coop A (every
// permission) and calls:
//
// - every /admin/coops/:coopId route with path coopId = B and B's row ids: must not be 2xx;
// - the same route with coopId = A and one row param = B's id (the others A's), once per
//   row param: must not be 2xx unless cross-tenant.allowlist.ts says why;
// - every /external route with coop A's key and coop B's emails and names;
// - every MCP tool (coop A key) with one id argument = B's row, the others A's; tools
//   without id arguments run once with a READ_ONLY key.
//
// Every response is searched for a marker that only coop B's names and emails contain,
// after removing what the request itself sent, and coop B's rows must be unchanged at
// the end. Routes come from the Express router and tools from MCP tools/list, so a new
// route or tool is covered without editing this file; a new route param or id argument
// fails the test until cross-tenant.contract.ts maps it.
//
// Not covered: ids of coop B sent in a REST request body or query (only path params are
// varied), and enum or type values other than the first one in MCP schemas.

// These packages ship ESM that ts-jest does not transform. No call in this test needs a
// real PDF or GitHub; a handler that reaches the mock fails, which the test never counts
// as success.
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
} from '../test-utils/test-db';
import { AppModule } from '../app.module';
import { RedisService } from '../modules/auth/redis.service';
import { HostResolverCache } from '../modules/hosts/host-resolver.cache';
import { FakeHostCache } from '../test-utils/fake-host-cache';
import { ApiKeysService } from '../modules/api-keys/api-keys.service';
import {
  BULL_QUEUES,
  CoopIds,
  MIN_ADMIN_ROUTES,
  MIN_EXTERNAL_ROUTES,
  MIN_MCP_TOOLS,
  ResolvedPath,
  ToolArgs,
  argsForTool,
  bMarkerIn,
  isSuccess,
  resolvePath,
  routesOf,
} from './cross-tenant.contract';
import {
  ADMIN_ROUTE_ALLOWLIST,
  KNOWN_CROSS_TENANT_FINDINGS,
  MCP_SUCCESS_ALLOWLIST,
  findStaleAllowlistEntries,
} from './cross-tenant.allowlist';

/** Every queue is a stub: the test job has no Redis, and no job may run anyway. */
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

/** In-memory RedisService, same contract as the real one. */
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
    onModuleDestroy: async () => undefined,
  };
}

interface Finding {
  where: string;
  status: number;
  reason: string;
  body: string;
}

describeDb('cross-tenant contract: coop A admin cannot reach coop B', () => {
  // A unique token in every name and email of coop B. If a response to coop A's admin
  // contains it (after removing what the request itself sent), coop B data leaked.
  const marker = `bleak${randomBytes(6).toString('hex')}`;
  const savedEnv = { ...process.env };

  let prisma: PrismaClient;
  let app: INestApplication;
  let baseUrl: string;
  let coopAId: string;
  let coopBId: string;
  let a: CoopIds;
  let b: CoopIds;
  let accessToken: string;
  let mcpKey: string;
  let readOnlyMcpKey: string;
  let externalKey: string;
  let snapshotBefore: string;
  const userIds: string[] = [];
  /** Entries of KNOWN_CROSS_TENANT_FINDINGS that reproduced in this run. */
  const knownSeen = new Set<string>();

  async function snapshotB(): Promise<string> {
    const where = { coopId: coopBId };
    const parts = await Promise.all([
      prisma.coop.findUnique({ where: { id: coopBId } }),
      prisma.shareholder.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.shareClass.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.project.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.registration.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.payment.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.dividendPeriod.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.dividendPayout.findMany({
        where: { dividendPeriod: { coopId: coopBId } },
        orderBy: { id: 'asc' },
      }),
      prisma.meeting.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.agendaItem.findMany({ where: { meeting: where }, orderBy: { id: 'asc' } }),
      prisma.resolution.findMany({
        where: { agendaItem: { meeting: where } },
        orderBy: { id: 'asc' },
      }),
      prisma.proxy.findMany({ where: { meeting: where }, orderBy: { id: 'asc' } }),
      prisma.meetingDocument.findMany({ where: { meeting: where }, orderBy: { id: 'asc' } }),
      prisma.meetingKioskSession.findMany({ where: { meeting: where }, orderBy: { id: 'asc' } }),
      prisma.channel.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.conversation.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.message.findMany({ where: { conversation: where }, orderBy: { id: 'asc' } }),
      prisma.chargeCard.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.volunteer.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.coopAdmin.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.coopAdminRole.findMany({
        where: { coopAdmin: where },
        orderBy: [{ coopAdminId: 'asc' }, { roleId: 'asc' }],
      }),
      prisma.coopRole.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.adminInvitation.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.apiKey.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.bankImport.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.bankTransaction.findMany({ where, orderBy: { id: 'asc' } }),
      prisma.shareholderDocument.findMany({
        where: { shareholder: where },
        orderBy: { id: 'asc' },
      }),
    ]);
    // lastUsedAt on B's API key is the only column a read may touch, and A never uses it.
    return JSON.stringify(parts);
  }

  /** The same set of rows in one coop. `label` goes into every name and email. */
  async function seedCoop(label: string): Promise<CoopIds> {
    const coop = await createTestCoop(prisma);
    await prisma.coop.update({
      where: { id: coop.id },
      data: { name: `Coop ${label}`, plan: 'PROFESSIONAL', billingMode: 'INVOICE' },
    });
    const owner = await prisma.user.create({
      data: {
        email: `owner-${label}@contract.example.test`,
        name: `Owner ${label}`,
        role: 'COOP_ADMIN',
      },
    });
    userIds.push(owner.id);
    const role = await prisma.coopRole.create({
      data: { coopId: coop.id, name: `Role ${label}`, permissions: {} },
    });
    const coopAdmin = await prisma.coopAdmin.create({
      data: { coopId: coop.id, userId: owner.id, roles: { create: { roleId: role.id } } },
    });
    const shareholder = await prisma.shareholder.create({
      data: {
        coopId: coop.id,
        type: 'INDIVIDUAL',
        status: 'ACTIVE',
        firstName: 'Bertha',
        lastName: label,
        email: `holder-${label}@contract.example.test`,
      },
    });
    const delegate = await prisma.shareholder.create({
      data: {
        coopId: coop.id,
        type: 'INDIVIDUAL',
        status: 'ACTIVE',
        firstName: 'Bruno',
        lastName: label,
        email: `delegate-${label}@contract.example.test`,
      },
    });
    const shareClass = await prisma.shareClass.create({
      data: { coopId: coop.id, name: `Class ${label}`, code: 'B', pricePerShare: 50 },
    });
    const project = await prisma.project.create({
      data: { coopId: coop.id, name: `Project ${label}` },
    });
    const registration = await prisma.registration.create({
      data: {
        coopId: coop.id,
        shareholderId: shareholder.id,
        shareClassId: shareClass.id,
        projectId: project.id,
        type: 'BUY',
        status: 'PENDING_PAYMENT',
        quantity: 4,
        pricePerShare: 50,
        totalAmount: 200,
        registerDate: new Date('2026-01-15'),
      },
    });
    const bankImport = await prisma.bankImport.create({
      data: { coopId: coop.id, fileName: `${label}.csv`, importedById: owner.id },
    });
    const bankTransaction = await prisma.bankTransaction.create({
      data: {
        coopId: coop.id,
        bankImportId: bankImport.id,
        date: new Date('2026-01-20'),
        amount: 200,
        counterparty: `Bertha ${label}`,
      },
    });
    const dividendPeriod = await prisma.dividendPeriod.create({
      data: {
        coopId: coop.id,
        year: 2025,
        name: `Dividend ${label}`,
        dividendRate: 0.02,
        exDividendDate: new Date('2025-12-31'),
      },
    });
    const dividendPayout = await prisma.dividendPayout.create({
      data: {
        dividendPeriodId: dividendPeriod.id,
        shareholderId: shareholder.id,
        grossAmount: 4,
        withholdingTax: 1.2,
        netAmount: 2.8,
      },
    });
    const meeting = await prisma.meeting.create({
      data: {
        coopId: coop.id,
        type: 'ANNUAL',
        title: `Meeting ${label}`,
        scheduledAt: new Date('2027-05-08T10:00:00Z'),
        format: 'PHYSICAL',
      },
    });
    const agendaItem = await prisma.agendaItem.create({
      data: { meetingId: meeting.id, order: 1, title: `Item ${label}`, type: 'RESOLUTION' },
    });
    const resolution = await prisma.resolution.create({
      data: {
        agendaItemId: agendaItem.id,
        proposedText: `Resolve ${label}`,
        majorityType: 'SIMPLE',
      },
    });
    const proxy = await prisma.proxy.create({
      data: {
        meetingId: meeting.id,
        grantorShareholderId: shareholder.id,
        delegateShareholderId: delegate.id,
      },
    });
    const meetingDocument = await prisma.meetingDocument.create({
      data: {
        meetingId: meeting.id,
        fileName: `${label}.pdf`,
        fileUrl: `/uploads/${label}.pdf`,
        fileSize: 10,
        order: 1,
        uploadedBy: owner.id,
      },
    });
    const kioskSession = await prisma.meetingKioskSession.create({
      data: { meetingId: meeting.id, token: `kiosk-${label}`, startedBy: owner.id },
    });
    const channel = await prisma.channel.create({
      data: { coopId: coop.id, slug: `chan-${label}`, name: `Channel ${label}` },
    });
    const conversation = await prisma.conversation.create({
      data: {
        coopId: coop.id,
        subject: `Subject ${label}`,
        type: 'DIRECT',
        createdById: owner.id,
      },
    });
    const message = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        senderType: 'ADMIN',
        senderId: owner.id,
        body: `Body ${label}`,
      },
    });
    const chargeCard = await prisma.chargeCard.create({
      data: {
        coopId: coop.id,
        shareholderId: shareholder.id,
        ogmCode: `ogm-${label}`,
        feeInclVat: 6,
      },
    });
    const volunteer = await prisma.volunteer.create({
      data: {
        coopId: coop.id,
        name: `Volunteer ${label}`,
        email: `volunteer-${label}@contract.example.test`,
        postalCode: '9000',
        municipality: 'Gent',
        consentTextVersion: 'v1',
      },
    });
    const invitation = await prisma.adminInvitation.create({
      data: {
        coopId: coop.id,
        email: `invitee-${label}@contract.example.test`,
        token: `invite-${label}`,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const apiKey = await prisma.apiKey.create({
      data: {
        coopId: coop.id,
        userId: owner.id,
        name: `Key ${label}`,
        prefix: 'oc_bbbbbbbb',
        keyHash: `hash-${label}`,
      },
    });
    const shareholderDocument = await prisma.shareholderDocument.create({
      data: {
        shareholderId: shareholder.id,
        type: 'SHARE_CERTIFICATE',
        filePath: `/uploads/${label}.pdf`,
      },
    });
    return {
      coop: coop.id,
      shareholder: shareholder.id,
      delegate: delegate.id,
      shareholderEmail: shareholder.email!,
      shareholderName: `Bertha ${label}`,
      shareClass: shareClass.id,
      project: project.id,
      registration: registration.id,
      bankImport: bankImport.id,
      bankTransaction: bankTransaction.id,
      dividendPeriod: dividendPeriod.id,
      dividendPayout: dividendPayout.id,
      meeting: meeting.id,
      agendaItem: agendaItem.id,
      resolution: resolution.id,
      proxy: proxy.id,
      meetingDocument: meetingDocument.id,
      kioskSession: kioskSession.id,
      channel: channel.id,
      channelSlug: channel.slug,
      conversation: conversation.id,
      message: message.id,
      chargeCard: chargeCard.id,
      volunteer: volunteer.id,
      coopAdmin: coopAdmin.id,
      user: owner.id,
      role: role.id,
      invitation: invitation.id,
      apiKey: apiKey.id,
      shareholderDocument: shareholderDocument.id,
    };
  }

  beforeAll(async () => {
    // The app reads these at boot. Restored in afterAll: Jest runs DB specs in one process.
    process.env.JWT_SECRET ||= 'cross-tenant-contract-secret';
    process.env.CUSTOM_DOMAINS_ENABLED = 'false';
    process.env.MCP_FEEDBACK_GITHUB_TOKEN = '';
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

    prisma = createTestPrisma();
    await cleanupTestCoops(prisma);

    // Both coops are writable (invoiced Professional), so A's admin passes every plan
    // and read-only check, and the guards that remain are the tenant checks.
    a = await seedCoop(`alpha${randomBytes(6).toString('hex')}`);
    coopAId = a.coop;
    b = await seedCoop(marker);
    coopBId = b.coop;
    const externalRaw = `ext_${randomBytes(16).toString('hex')}`;
    await prisma.coop.update({
      where: { id: coopAId },
      data: {
        apiKeyPrefix: externalRaw.substring(0, 8),
        apiKeyHash: await bcrypt.hash(externalRaw, 4),
      },
    });
    externalKey = externalRaw;

    const password = `Pw-${randomBytes(8).toString('hex')}`;
    const adminA = await prisma.user.create({
      data: {
        email: `admin-a-${randomBytes(6).toString('hex')}@contract.example.test`,
        name: 'Admin A',
        role: 'COOP_ADMIN',
        emailVerified: new Date(),
        passwordHash: await bcrypt.hash(password, 4),
      },
    });
    userIds.push(adminA.id);
    // Every permission, so a refusal can only come from the tenant check.
    const allPermissions = Object.fromEntries(
      Object.keys((await import('@opencoop/shared')).DEFAULT_ROLES.Admin).map((k) => [k, true]),
    );
    await prisma.coopAdmin.create({
      data: { coopId: coopAId, userId: adminA.id, permissionOverrides: allPermissions },
    });

    let builder = Test.createTestingModule({ imports: [AppModule] })
      // No cron, interval or timeout may run: a scheduled job (for example the nightly
      // status reconcile) would change coop B's rows and fail the snapshot by itself.
      .overrideProvider(ScheduleExplorer)
      .useValue({})
      .overrideProvider(HostResolverCache)
      .useValue(new FakeHostCache())
      .overrideProvider(RedisService)
      .useValue(fakeRedisService())
      // One process sends hundreds of requests; a 429 would hide the real answer.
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
    // Same pipe as main.ts.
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

    const login = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: adminA.email, password }),
    });
    const loginBody = (await login.json()) as { accessToken?: string };
    if (!loginBody.accessToken) throw new Error(`login failed: ${login.status}`);
    accessToken = loginBody.accessToken;

    const apiKeys = app.get(ApiKeysService);
    mcpKey = (await apiKeys.create(adminA.id, coopAId, 'contract', 'READ_WRITE')).rawKey;
    readOnlyMcpKey = (await apiKeys.create(adminA.id, coopAId, 'contract-ro', 'READ_ONLY')).rawKey;

    snapshotBefore = await snapshotB();
  }, 120_000);

  afterAll(async () => {
    try {
      await app?.close();
      if (prisma) {
        const coopIds = [coopAId, coopBId].filter(Boolean);
        await prisma.auditLog.deleteMany({
          where: { OR: [{ coopId: { in: coopIds } }, { actorId: { in: userIds } }] },
        });
        await cleanupTestCoops(prisma);
        // Users the app created (a guardian account, for example) are not tracked here;
        // the seeded and admin users are.
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
    } finally {
      await prisma?.$disconnect();
      process.env = savedEnv;
    }
  });

  /**
   * The write each known finding makes. A finding counts as reproduced only when the call
   * succeeded and this write is in the database right after it.
   */
  async function knownEffectPresent(key: string): Promise<boolean> {
    const attachmentsOfBDoc = (where: Record<string, unknown>) =>
      prisma.messageAttachment.count({
        where: { shareholderDocumentId: b.shareholderDocument, message: where },
      });
    const effects: Record<string, () => Promise<boolean>> = {
      'create_conversation [existingDocumentIds]': async () =>
        (await attachmentsOfBDoc({
          conversation: { coopId: coopAId, id: { not: a.conversation } },
        })) > 0,
      'reply_to_conversation [existingDocumentIds]': async () =>
        (await attachmentsOfBDoc({ conversationId: a.conversation })) > 0,
      'update_shareholder [registeredByUserId]': async () =>
        (await prisma.shareholder.findUnique({ where: { id: a.shareholder } }))
          ?.registeredByUserId === b.user,
    };
    return (await effects[key]?.()) ?? false;
  }

  async function call(
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: unknown,
  ): Promise<{ status: number; text: string }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method: method.toUpperCase(),
      headers: { 'content-type': 'application/json', ...headers },
      body: method === 'get' || method === 'head' ? undefined : JSON.stringify(body ?? {}),
    });
    return { status: res.status, text: await res.text() };
  }

  it('enumerates the routes and tools it checks', () => {
    const routes = routesOf(app);
    expect(
      routes.filter((r) => r.path.startsWith('/admin/coops/:coopId')).length,
    ).toBeGreaterThanOrEqual(MIN_ADMIN_ROUTES);
    expect(routes.filter((r) => r.path.startsWith('/external/')).length).toBeGreaterThanOrEqual(
      MIN_EXTERNAL_ROUTES,
    );
  });

  it('refuses every /admin/coops/:coopId route for coop B, and leaks nothing from B', async () => {
    const routes = routesOf(app).filter((r) => r.path.startsWith('/admin/coops/:coopId'));
    expect(routes.length).toBeGreaterThanOrEqual(MIN_ADMIN_ROUTES);
    const auth = { authorization: `Bearer ${accessToken}` };
    const findings: Finding[] = [];
    const unmapped = new Set<string>();
    let crossReferenceCalls = 0;

    for (const route of routes) {
      const key = `${route.method.toUpperCase()} ${route.path}`;
      let resolvedB: ResolvedPath;
      try {
        resolvedB = resolvePath(route.path, coopBId, () => b);
      } catch (err) {
        unmapped.add(`${key}: ${(err as Error).message}`);
        continue;
      }

      // 1. Path coopId = B, every row id = B's. The coop guard must refuse.
      const r1 = await call(route.method, resolvedB.path, auth);
      if (isSuccess(r1.status)) {
        findings.push({
          where: `${key} [coop B]`,
          status: r1.status,
          reason: '2xx',
          body: r1.text,
        });
      } else if (bMarkerIn(r1.text, marker, resolvedB.sent)) {
        findings.push({
          where: `${key} [coop B]`,
          status: r1.status,
          reason: 'B data in error body',
          body: r1.text,
        });
      }

      // 2. Path coopId = A (A's admin passes the coop guard), one row id = B's, the
      //    others A's. The handler must not reach B's row through A's route.
      for (let bAt = 0; bAt < resolvedB.resourceCount; bAt++) {
        const resolved = resolvePath(route.path, coopAId, (i) => (i === bAt ? b : a));
        const where = `${key} [:${resolved.resourceParams[bAt]}]`;
        crossReferenceCalls += 1;
        const r2 = await call(route.method, resolved.path, auth);
        if (isSuccess(r2.status) && KNOWN_CROSS_TENANT_FINDINGS[where]) {
          knownSeen.add(where);
        } else if (isSuccess(r2.status) && !ADMIN_ROUTE_ALLOWLIST[where]) {
          findings.push({ where, status: r2.status, reason: '2xx', body: r2.text });
        }
        if (bMarkerIn(r2.text, marker, resolved.sent)) {
          findings.push({ where, status: r2.status, reason: 'B data in body', body: r2.text });
        }
      }
    }

    expect([...unmapped]).toEqual([]);
    expect(crossReferenceCalls).toBeGreaterThan(50);
    expect(findings.map(format)).toEqual([]);
  }, 300_000);

  it('/external with coop A key never returns or changes coop B shareholders', async () => {
    const routes = routesOf(app).filter((r) => r.path.startsWith('/external/'));
    expect(routes.length).toBeGreaterThanOrEqual(MIN_EXTERNAL_ROUTES);
    const auth = { authorization: `Bearer ${externalKey}` };
    // /external is scoped by the API key, not the path: coop B is reached only through
    // B's identifiers in the request. A 2xx "not found" is the correct answer there.
    const requests: Record<string, { query?: string; body?: unknown; sent: string[] }> = {
      'POST /external/shareholders/query': {
        body: { shareholders: [{ email: b.shareholderEmail }] },
        sent: [b.shareholderEmail],
      },
      'GET /external/shareholders/search': {
        query: `?name=${encodeURIComponent(b.shareholderName)}`,
        sent: [b.shareholderName],
      },
      'PATCH /external/shareholders/ecopower': {
        body: {
          updates: [{ email: b.shareholderEmail, isEcoPowerClient: true, ecoPowerId: 'X1' }],
        },
        sent: [b.shareholderEmail],
      },
    };
    const findings: Finding[] = [];
    const missing: string[] = [];
    for (const route of routes) {
      const key = `${route.method.toUpperCase()} ${route.path}`;
      const req = requests[key];
      if (!req) {
        missing.push(key);
        continue;
      }
      const res = await call(route.method, `${route.path}${req.query ?? ''}`, auth, req.body);
      if (res.status >= 500 || res.status === 401 || res.status === 404) {
        findings.push({
          where: key,
          status: res.status,
          reason: 'request did not reach the handler',
          body: res.text,
        });
      }
      if (bMarkerIn(res.text, marker, req.sent)) {
        findings.push({ where: key, status: res.status, reason: 'B data in body', body: res.text });
      }
      if (/"found"\s*:\s*true|"success"\s*:\s*true/.test(res.text)) {
        findings.push({
          where: key,
          status: res.status,
          reason: 'B shareholder matched',
          body: res.text,
        });
      }
    }
    // A new /external route needs a request above that targets coop B.
    expect(missing).toEqual([]);
    expect(findings.map(format)).toEqual([]);
  }, 60_000);

  it('every MCP tool, called with coop A key and coop B ids, refuses or returns no B data', async () => {
    const headersFor = (key: string) => ({
      authorization: `Bearer ${key}`,
      accept: 'application/json, text/event-stream',
    });
    const list = await call('post', '/mcp', headersFor(mcpKey), {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    });
    expect(list.status).toBe(200);
    const tools = (JSON.parse(list.text).result?.tools ?? []) as {
      name: string;
      inputSchema?: { properties?: Record<string, any>; required?: string[] };
    }[];
    expect(tools.length).toBeGreaterThanOrEqual(MIN_MCP_TOOLS);

    const findings: Finding[] = [];
    const unmapped: string[] = [];
    let rpcId = 2;
    let crossReferenceCalls = 0;
    const callTool = async (key: string, name: string, args: Record<string, unknown>) => {
      const res = await call('post', '/mcp', headersFor(key), {
        jsonrpc: '2.0',
        id: rpcId++,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      const parsed = JSON.parse(res.text);
      const ok = res.status === 200 && !!parsed.result && parsed.result.isError !== true;
      return { ...res, ok };
    };

    for (const tool of tools) {
      let probe: ToolArgs;
      try {
        probe = argsForTool(tool, null, a, b);
      } catch (err) {
        unmapped.push(`${tool.name}: ${(err as Error).message}`);
        continue;
      }

      if (probe.idArgCount === 0) {
        // No id to point at B. Call it with a READ_ONLY key, so write tools refuse
        // before they change coop A, and check that reads return nothing of B.
        const res = await callTool(readOnlyMcpKey, tool.name, probe.args);
        if (bMarkerIn(res.text, marker, probe.sent)) {
          findings.push({
            where: `mcp ${tool.name}`,
            status: res.status,
            reason: 'B data in result',
            body: res.text,
          });
        }
        continue;
      }

      // One id argument = B's row, the others A's rows.
      for (let bAt = 0; bAt < probe.idArgCount; bAt++) {
        const args = argsForTool(tool, bAt, a, b);
        const where = `${tool.name} [${args.idArgNames[bAt]}]`;
        crossReferenceCalls += 1;
        const res = await callTool(mcpKey, tool.name, args.args);
        if (res.ok && KNOWN_CROSS_TENANT_FINDINGS[where]) {
          if (await knownEffectPresent(where)) knownSeen.add(where);
        } else if (res.ok && !MCP_SUCCESS_ALLOWLIST[where]) {
          findings.push({
            where,
            status: res.status,
            reason: 'succeeded with a B id',
            body: res.text,
          });
        }
        if (bMarkerIn(res.text, marker, args.sent)) {
          findings.push({ where, status: res.status, reason: 'B data in result', body: res.text });
        }
      }
    }
    expect(unmapped).toEqual([]);
    expect(crossReferenceCalls).toBeGreaterThan(50);
    expect(findings.map(format)).toEqual([]);
  }, 300_000);

  it('allowlists and known findings are current', async () => {
    const routes = routesOf(app).map((r) => `${r.method.toUpperCase()} ${r.path}`);
    const list = await call(
      'post',
      '/mcp',
      { authorization: `Bearer ${mcpKey}`, accept: 'application/json, text/event-stream' },
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    );
    const tools = (JSON.parse(list.text).result?.tools ?? []).map((t: { name: string }) => t.name);
    expect(findStaleAllowlistEntries(routes, tools)).toEqual([]);
    // A known finding that no longer reproduces was fixed: delete its entry.
    const notReproduced: string[] = [];
    for (const key of Object.keys(KNOWN_CROSS_TENANT_FINDINGS)) {
      if (!knownSeen.has(key)) notReproduced.push(key);
    }
    expect(notReproduced).toEqual([]);
  });

  // Last: every call above ran first. No request from coop A may change coop B's rows.
  it('left every coop B row unchanged', async () => {
    expect(await snapshotB()).toEqual(snapshotBefore);
  });
});

function format(f: Finding): string {
  return `${f.where} -> ${f.status} ${f.reason}: ${f.body.slice(0, 300)}`;
}
