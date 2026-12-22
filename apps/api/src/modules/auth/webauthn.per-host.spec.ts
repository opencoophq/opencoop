import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/server/script/types';
import { AppUrlService } from '../../common/urls/app-url.service';
import { PrismaService } from '../../prisma/prisma.service';
import { HostResolverService } from '../hosts/host-resolver.service';
import type { HostResolution } from '../hosts/host-resolver.types';
import { RequestHostService, requestHostHeader } from '../hosts/request-host.service';
import { RedisService } from './redis.service';
import { WebAuthnService } from './webauthn.service';
import { HostSessionScopeService, PLATFORM_ROLE_ON_TENANT_HOST } from './host-session-scope';

jest.mock('@simplewebauthn/server', () => ({
  generateRegistrationOptions: jest.fn(),
  verifyRegistrationResponse: jest.fn(),
  generateAuthenticationOptions: jest.fn(),
  verifyAuthenticationResponse: jest.fn(),
}));

const genReg = jest.mocked(generateRegistrationOptions);
const verifyReg = jest.mocked(verifyRegistrationResponse);
const genAuth = jest.mocked(generateAuthenticationOptions);
const verifyAuth = jest.mocked(verifyAuthenticationResponse);

const CHALLENGE = 'chal-xyz';
const PLATFORM_RP = { rpId: 'opencoop.be', origin: 'https://opencoop.be' };

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

type UserRow = { id: string; email: string; name: string; role: string };
type CredentialRow = {
  id: string;
  userId: string;
  credentialId: Buffer;
  publicKey: Buffer;
  counter: bigint;
  transports: string[];
};

const COOPS = [
  { id: 'coop-a-id', slug: 'coop-a' },
  { id: 'coop-b-id', slug: 'coop-b' },
];

const USERS: UserRow[] = [
  { id: 'member-1', email: 'member@example.be', name: 'Member', role: 'SHAREHOLDER' },
  { id: 'guardian-1', email: 'guardian@example.be', name: 'Guardian', role: 'SHAREHOLDER' },
  { id: 'admin-1', email: 'admin@example.be', name: 'Admin', role: 'COOP_ADMIN' },
  { id: 'outsider-1', email: 'outsider@example.be', name: 'Outsider', role: 'SHAREHOLDER' },
  // A platform admin who is also a coop admin and a shareholder of coop-a: membership
  // would pass, so only the platform-role check can refuse them on a coop host.
  { id: 'sysadmin-1', email: 'sysadmin@example.be', name: 'Sysadmin', role: 'SYSTEM_ADMIN' },
  { id: 'inactive-1', email: 'inactive@example.be', name: 'Inactive', role: 'SHAREHOLDER' },
  { id: 'pending-1', email: 'pending@example.be', name: 'Pending', role: 'SHAREHOLDER' },
  { id: 'deceased-1', email: 'deceased@example.be', name: 'Deceased', role: 'SHAREHOLDER' },
  { id: 'dguardian-1', email: 'dguardian@example.be', name: 'DGuardian', role: 'SHAREHOLDER' },
];

type ShareholderRow = {
  id: string;
  coopId: string;
  userId: string | null;
  registeredByUserId: string | null;
  status: 'ACTIVE' | 'PENDING' | 'INACTIVE';
  deceasedAt: Date | null;
};

const ALIVE = { status: 'ACTIVE', deceasedAt: null } as const;

const SHAREHOLDERS: ShareholderRow[] = [
  { id: 'sh-1', coopId: 'coop-a-id', userId: 'member-1', registeredByUserId: null, ...ALIVE },
  {
    id: 'sh-minor',
    coopId: 'coop-a-id',
    userId: null,
    registeredByUserId: 'guardian-1',
    ...ALIVE,
  },
  { id: 'sh-b', coopId: 'coop-b-id', userId: 'outsider-1', registeredByUserId: null, ...ALIVE },
  { id: 'sh-sys', coopId: 'coop-a-id', userId: 'sysadmin-1', registeredByUserId: null, ...ALIVE },
  {
    id: 'sh-inactive',
    coopId: 'coop-a-id',
    userId: 'inactive-1',
    registeredByUserId: null,
    status: 'INACTIVE',
    deceasedAt: null,
  },
  {
    id: 'sh-pending',
    coopId: 'coop-a-id',
    userId: 'pending-1',
    registeredByUserId: null,
    status: 'PENDING',
    deceasedAt: null,
  },
  {
    id: 'sh-deceased',
    coopId: 'coop-a-id',
    userId: 'deceased-1',
    registeredByUserId: null,
    status: 'ACTIVE',
    deceasedAt: new Date('2026-01-01T00:00:00Z'),
  },
  {
    id: 'sh-deceased-minor',
    coopId: 'coop-a-id',
    userId: null,
    registeredByUserId: 'dguardian-1',
    status: 'ACTIVE',
    deceasedAt: new Date('2026-01-01T00:00:00Z'),
  },
];

const COOP_ADMINS = [
  { id: 'ca-1', userId: 'admin-1', coopId: 'coop-a-id' },
  { id: 'ca-sys', userId: 'sysadmin-1', coopId: 'coop-a-id' },
];

function credentialFor(userId: string): CredentialRow {
  return {
    id: `row-${userId}`,
    userId,
    credentialId: Buffer.from(`cred-${userId}`),
    publicKey: Buffer.from('public-key'),
    counter: BigInt(1),
    transports: ['internal'],
  };
}

const CREDENTIALS = USERS.map((u) => credentialFor(u.id));

/** Hosts the fake resolver maps (keys are normalised hosts). Everything else: null. */
const HOST_MAP: Record<string, HostResolution> = {
  'leden.example.be': { coopSlug: 'coop-a', kind: 'custom' },
  'coop-a.opencoop.be': { coopSlug: 'coop-a', kind: 'alias' },
  'leden.coop-b.be': { coopSlug: 'coop-b', kind: 'custom' },
  'ghost.example.be': { coopSlug: 'deleted-coop', kind: 'custom' },
};

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

/** Redis fake with GETDEL semantics on getChallenge. */
class FakeRedis {
  readonly store = new Map<string, string>();
  setChallenge = jest.fn(async (key: string, value: string) => {
    this.store.set(key, value);
  });
  getChallenge = jest.fn(async (key: string) => {
    const value = this.store.get(key) ?? null;
    this.store.delete(key);
    return value;
  });
}

type ShareholderWhere = {
  coopId: string;
  status?: string;
  deceasedAt?: null;
  OR: Array<{ userId?: string; registeredByUserId?: string }>;
};

function makePrisma() {
  const withCreds = (user: UserRow | undefined) =>
    user ? { ...user, webAuthnCredentials: CREDENTIALS.filter((c) => c.userId === user.id) } : null;
  return {
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id?: string; email?: string } }) =>
        withCreds(USERS.find((u) => (where.id ? u.id === where.id : u.email === where.email))),
      ),
    },
    webAuthnCredential: {
      findUnique: jest.fn(async ({ where }: { where: { credentialId: Buffer } }) => {
        const cred = CREDENTIALS.find((c) => c.credentialId.equals(where.credentialId));
        return cred ? { ...cred, user: USERS.find((u) => u.id === cred.userId) } : null;
      }),
      create: jest.fn(async () => ({ id: 'new-row' })),
      update: jest.fn(async () => ({})),
    },
    coop: {
      findUnique: jest.fn(
        async ({ where }: { where: { slug: string } }) =>
          COOPS.find((c) => c.slug === where.slug) ?? null,
      ),
    },
    coopAdmin: {
      findUnique: jest.fn(
        async ({ where }: { where: { userId_coopId: { userId: string; coopId: string } } }) =>
          COOP_ADMINS.find(
            (a) =>
              a.userId === where.userId_coopId.userId && a.coopId === where.userId_coopId.coopId,
          ) ?? null,
      ),
    },
    shareholder: {
      findFirst: jest.fn(
        async ({ where }: { where: ShareholderWhere }) =>
          SHAREHOLDERS.find(
            (s) =>
              s.coopId === where.coopId &&
              // Honour the status / deceasedAt filters the way Prisma does: a key that is
              // present must match; `deceasedAt: null` means IS NULL.
              (where.status === undefined || s.status === where.status) &&
              (!('deceasedAt' in where) || s.deceasedAt === where.deceasedAt) &&
              where.OR.some(
                (cond) =>
                  (cond.userId !== undefined && s.userId === cond.userId) ||
                  (cond.registeredByUserId !== undefined &&
                    s.registeredByUserId === cond.registeredByUserId),
              ),
          ) ?? null,
      ),
    },
  };
}

type FakePrisma = ReturnType<typeof makePrisma>;

interface Harness {
  service: WebAuthnService;
  redis: FakeRedis;
  prisma: FakePrisma;
  resolver: { resolve: jest.Mock<Promise<HostResolution | null>, [unknown]> };
}

async function buildHarness(): Promise<Harness> {
  const redis = new FakeRedis();
  const prisma = makePrisma();
  const resolver = {
    resolve: jest.fn(async (host: unknown) =>
      typeof host === 'string' ? (HOST_MAP[host] ?? null) : null,
    ),
  };
  const module = await Test.createTestingModule({
    providers: [
      HostSessionScopeService,
      WebAuthnService,
      AppUrlService,
      RequestHostService,
      { provide: HostResolverService, useValue: resolver },
      { provide: PrismaService, useValue: prisma },
      { provide: RedisService, useValue: redis },
      {
        provide: ConfigService,
        useValue: { get: (_key: string, fallback?: string) => fallback },
      },
    ],
  }).compile();
  return { service: module.get(WebAuthnService), redis, prisma, resolver };
}

// ---------------------------------------------------------------------------
// Response builders
// ---------------------------------------------------------------------------

function authResponse(userId: string, challenge = CHALLENGE): AuthenticationResponseJSON {
  const id = credentialFor(userId).credentialId.toString('base64url');
  const clientData = JSON.stringify({ type: 'webauthn.get', challenge, origin: 'ignored' });
  return {
    id,
    rawId: id,
    type: 'public-key',
    clientExtensionResults: {},
    response: {
      clientDataJSON: Buffer.from(clientData).toString('base64url'),
      authenticatorData: 'auth-data',
      signature: 'sig',
    },
  } as AuthenticationResponseJSON;
}

const REG_RESPONSE = { id: 'new-cred', rawId: 'new-cred' } as unknown as RegistrationResponseJSON;

// ---------------------------------------------------------------------------
// Env + mocks lifecycle
// ---------------------------------------------------------------------------

const ENV_KEYS = ['FRONTEND_URL', 'CUSTOM_DOMAINS_ENABLED'] as const;
let savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

function setFlag(value: string | undefined) {
  if (value === undefined) delete process.env.CUSTOM_DOMAINS_ENABLED;
  else process.env.CUSTOM_DOMAINS_ENABLED = value;
}

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.FRONTEND_URL = 'https://opencoop.be';
  delete process.env.CUSTOM_DOMAINS_ENABLED;

  jest.clearAllMocks();
  genReg.mockResolvedValue({ challenge: CHALLENGE } as Awaited<
    ReturnType<typeof generateRegistrationOptions>
  >);
  genAuth.mockResolvedValue({ challenge: CHALLENGE } as Awaited<
    ReturnType<typeof generateAuthenticationOptions>
  >);
  verifyReg.mockResolvedValue({
    verified: true,
    registrationInfo: {
      credential: {
        id: 'bmV3LWNyZWQ',
        publicKey: new Uint8Array([1, 2, 3]),
        counter: 0,
        transports: ['internal'],
      },
      credentialDeviceType: 'singleDevice',
      credentialBackedUp: false,
    },
  } as unknown as Awaited<ReturnType<typeof verifyRegistrationResponse>>);
  verifyAuth.mockResolvedValue({
    verified: true,
    authenticationInfo: { newCounter: 7 },
  } as unknown as Awaited<ReturnType<typeof verifyAuthenticationResponse>>);
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function expectNoMembershipLookups(prisma: FakePrisma) {
  expect(prisma.coop.findUnique).not.toHaveBeenCalled();
  expect(prisma.coopAdmin.findUnique).not.toHaveBeenCalled();
  expect(prisma.shareholder.findFirst).not.toHaveBeenCalled();
}

/** Runs registration (options + verify) and login (options + verify) on one host. */
async function fullPlatformFlow(h: Harness, host: string | undefined) {
  const reg = await h.service.generateRegistrationOptions('member-1', host);
  expect(reg.challenge).toBe(CHALLENGE);
  expect(genReg).toHaveBeenCalledWith(expect.objectContaining({ rpID: 'opencoop.be' }));
  expect(h.redis.setChallenge).toHaveBeenLastCalledWith('webauthn:reg:member-1', CHALLENGE, 300);

  await expect(
    h.service.verifyRegistration('member-1', REG_RESPONSE, 'Phone', host),
  ).resolves.toEqual({ verified: true });
  expect(h.redis.getChallenge).toHaveBeenLastCalledWith('webauthn:reg:member-1');
  expect(verifyReg).toHaveBeenCalledWith(
    expect.objectContaining({
      expectedChallenge: CHALLENGE,
      expectedOrigin: PLATFORM_RP.origin,
      expectedRPID: PLATFORM_RP.rpId,
    }),
  );
  expect(h.prisma.webAuthnCredential.create).toHaveBeenCalledTimes(1);

  await h.service.generateAuthenticationOptions('member@example.be', host);
  expect(genAuth).toHaveBeenCalledWith(expect.objectContaining({ rpID: 'opencoop.be' }));
  expect(h.redis.setChallenge).toHaveBeenLastCalledWith(
    `webauthn:auth:${CHALLENGE}`,
    CHALLENGE,
    300,
  );

  // An existing platform passkey authenticates.
  const user = await h.service.verifyAuthentication(authResponse('member-1'), host);
  expect(user).toEqual(expect.objectContaining({ id: 'member-1' }));
  expect(h.redis.getChallenge).toHaveBeenLastCalledWith(`webauthn:auth:${CHALLENGE}`);
  expect(verifyAuth).toHaveBeenCalledWith(
    expect.objectContaining({
      expectedChallenge: CHALLENGE,
      expectedOrigin: PLATFORM_RP.origin,
      expectedRPID: PLATFORM_RP.rpId,
    }),
  );
  expect(h.prisma.webAuthnCredential.update).toHaveBeenCalledTimes(1);
  expect(h.redis.store.size).toBe(0);
}

// ---------------------------------------------------------------------------
// 1. Flag off
// ---------------------------------------------------------------------------

describe.each([
  ['unset', undefined],
  ['TRUE', 'TRUE'],
  ['1', '1'],
])('flag off (CUSTOM_DOMAINS_ENABLED %s)', (_label, flag) => {
  it('a tenant host gets the platform RP and the legacy keys; the resolver is never asked', async () => {
    setFlag(flag);
    const h = await buildHarness();

    await fullPlatformFlow(h, 'leden.example.be');

    expect(h.resolver.resolve).not.toHaveBeenCalled();
    expectNoMembershipLookups(h.prisma);
  });
});

// ---------------------------------------------------------------------------
// 2. Flag on, platform hosts
// ---------------------------------------------------------------------------

describe('flag on, platform host', () => {
  it.each(['opencoop.be', 'acc.opencoop.be', 'api.opencoop.be', undefined, 'localhost:3001'])(
    'host %s behaves exactly like flag off',
    async (host) => {
      setFlag('true');
      const h = await buildHarness();

      await fullPlatformFlow(h, host);

      expectNoMembershipLookups(h.prisma);
    },
  );

  it.each(['opencoop.be', 'acc.opencoop.be', 'api.opencoop.be', undefined])(
    'host %s never reaches the resolver',
    async (host) => {
      setFlag('true');
      const h = await buildHarness();

      await h.service.generateAuthenticationOptions(undefined, host);

      expect(h.resolver.resolve).not.toHaveBeenCalled();
    },
  );
});

// ---------------------------------------------------------------------------
// 3. Flag on, tenant hosts
// ---------------------------------------------------------------------------

describe('flag on, tenant host', () => {
  it.each([
    ['leden.example.be', 'leden.example.be'],
    ['coop-a.opencoop.be', 'coop-a.opencoop.be'],
    ['LEDEN.example.be:443', 'leden.example.be'],
  ])('%s: RP ID and origin are the host, keys carry the host', async (rawHost, host) => {
    setFlag('true');
    const h = await buildHarness();

    await h.service.generateRegistrationOptions('member-1', rawHost);
    expect(h.resolver.resolve).toHaveBeenCalledWith(host);
    expect(genReg).toHaveBeenCalledWith(expect.objectContaining({ rpID: host }));
    expect(h.redis.setChallenge).toHaveBeenLastCalledWith(
      `webauthn:reg:host:${host}:member-1`,
      CHALLENGE,
      300,
    );

    await expect(
      h.service.verifyRegistration('member-1', REG_RESPONSE, 'Phone', rawHost),
    ).resolves.toEqual({ verified: true });
    expect(h.redis.getChallenge).toHaveBeenLastCalledWith(`webauthn:reg:host:${host}:member-1`);
    expect(verifyReg).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedChallenge: CHALLENGE,
        expectedOrigin: `https://${host}`,
        expectedRPID: host,
      }),
    );
    expect(h.prisma.webAuthnCredential.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'member-1', friendlyName: 'Phone' }),
    });

    const options = await h.service.generateAuthenticationOptions('member@example.be', rawHost);
    expect(genAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        rpID: host,
        allowCredentials: [
          {
            id: credentialFor('member-1').credentialId.toString('base64url'),
            transports: ['internal'],
          },
        ],
      }),
    );
    expect(options.challenge).toBe(CHALLENGE);
    expect(h.redis.setChallenge).toHaveBeenLastCalledWith(
      `webauthn:auth:host:${host}:${CHALLENGE}`,
      CHALLENGE,
      300,
    );

    const user = await h.service.verifyAuthentication(authResponse('member-1'), rawHost);
    expect(user).toEqual(expect.objectContaining({ id: 'member-1' }));
    expect(h.redis.getChallenge).toHaveBeenLastCalledWith(
      `webauthn:auth:host:${host}:${CHALLENGE}`,
    );
    expect(verifyAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedChallenge: CHALLENGE,
        expectedOrigin: `https://${host}`,
        expectedRPID: host,
      }),
    );
    expect(h.prisma.webAuthnCredential.update).toHaveBeenCalledWith({
      where: { id: 'row-member-1' },
      data: expect.objectContaining({ counter: BigInt(7) }),
    });
    expect(h.redis.store.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 4. Cross-host replay
// ---------------------------------------------------------------------------

describe('cross-host challenge replay', () => {
  it.each([
    ['leden.example.be', 'opencoop.be'],
    ['opencoop.be', 'leden.example.be'],
    ['leden.example.be', 'coop-a.opencoop.be'],
    ['coop-a.opencoop.be', 'leden.example.be'],
  ])(
    'authentication challenge issued on %s is not found on %s and survives',
    async (issueHost, verifyHost) => {
      setFlag('true');
      const h = await buildHarness();

      await h.service.generateAuthenticationOptions(undefined, issueHost);
      const storedKeys = [...h.redis.store.keys()];
      expect(storedKeys).toHaveLength(1);

      await expect(
        h.service.verifyAuthentication(authResponse('member-1'), verifyHost),
      ).rejects.toThrow(new BadRequestException('Authentication challenge expired'));

      expect(verifyAuth).not.toHaveBeenCalled();
      expect(h.prisma.webAuthnCredential.update).not.toHaveBeenCalled();
      expect([...h.redis.store.keys()]).toEqual(storedKeys);

      // The original challenge still works on the host that issued it.
      await expect(
        h.service.verifyAuthentication(authResponse('member-1'), issueHost),
      ).resolves.toEqual(expect.objectContaining({ id: 'member-1' }));
    },
  );

  it('a challenge issued on one tenant is not found on another tenant', async () => {
    setFlag('true');
    const h = await buildHarness();

    await h.service.generateAuthenticationOptions(undefined, 'leden.example.be');

    // outsider-1 is a member of coop-b, so membership would pass on leden.coop-b.be.
    await expect(
      h.service.verifyAuthentication(authResponse('outsider-1'), 'leden.coop-b.be'),
    ).rejects.toThrow(/challenge expired/);
    expect(verifyAuth).not.toHaveBeenCalled();
    expect(h.redis.store.has(`webauthn:auth:host:leden.example.be:${CHALLENGE}`)).toBe(true);
  });

  it.each([
    ['leden.example.be', 'opencoop.be'],
    ['opencoop.be', 'leden.example.be'],
  ])('registration challenge issued on %s is not found on %s', async (issueHost, verifyHost) => {
    setFlag('true');
    const h = await buildHarness();

    await h.service.generateRegistrationOptions('member-1', issueHost);
    const storedKeys = [...h.redis.store.keys()];

    await expect(
      h.service.verifyRegistration('member-1', REG_RESPONSE, undefined, verifyHost),
    ).rejects.toThrow(new BadRequestException('Registration challenge expired'));

    expect(verifyReg).not.toHaveBeenCalled();
    expect(h.prisma.webAuthnCredential.create).not.toHaveBeenCalled();
    expect([...h.redis.store.keys()]).toEqual(storedKeys);
  });
});

// ---------------------------------------------------------------------------
// 5. Removed / unresolved host
// ---------------------------------------------------------------------------

describe('host the resolver does not map', () => {
  it('uses the platform RP: a tenant assertion is verified against the platform origin', async () => {
    setFlag('true');
    const h = await buildHarness();

    await h.service.generateAuthenticationOptions(undefined, 'old.example.be');
    expect(h.resolver.resolve).toHaveBeenCalledWith('old.example.be');
    expect(genAuth).toHaveBeenCalledWith(expect.objectContaining({ rpID: 'opencoop.be' }));
    expect(h.redis.store.has(`webauthn:auth:${CHALLENGE}`)).toBe(true);

    await h.service.verifyAuthentication(authResponse('member-1'), 'old.example.be');

    expect(verifyAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedOrigin: 'https://opencoop.be',
        expectedRPID: 'opencoop.be',
      }),
    );
    const args = verifyAuth.mock.calls[0][0];
    expect(args.expectedRPID).not.toBe('old.example.be');
    expect(args.expectedOrigin).not.toBe('https://old.example.be');
    expectNoMembershipLookups(h.prisma);
  });
});

// ---------------------------------------------------------------------------
// 6. Cross-coop membership
// ---------------------------------------------------------------------------

describe('cross-coop guard on a tenant host', () => {
  const HOST = 'leden.example.be';

  beforeEach(() => setFlag('true'));

  it('register-options refuses a non-member', async () => {
    const h = await buildHarness();

    await expect(h.service.generateRegistrationOptions('outsider-1', HOST)).rejects.toThrow(
      ForbiddenException,
    );
    expect(genReg).not.toHaveBeenCalled();
    expect(h.redis.setChallenge).not.toHaveBeenCalled();
    expect(h.prisma.coop.findUnique).toHaveBeenCalledWith({
      where: { slug: 'coop-a' },
      select: { id: true, slug: true },
    });
  });

  it('register-verify refuses a non-member and creates no credential', async () => {
    const h = await buildHarness();
    // A challenge that would otherwise match.
    h.redis.store.set(`webauthn:reg:host:${HOST}:outsider-1`, CHALLENGE);

    await expect(
      h.service.verifyRegistration('outsider-1', REG_RESPONSE, undefined, HOST),
    ).rejects.toThrow(ForbiddenException);
    expect(verifyReg).not.toHaveBeenCalled();
    expect(h.prisma.webAuthnCredential.create).not.toHaveBeenCalled();
  });

  it('authentication options for a non-member email look like an unknown email', async () => {
    const h = await buildHarness();

    await h.service.generateAuthenticationOptions('outsider@example.be', HOST);
    await h.service.generateAuthenticationOptions('nobody@example.be', HOST);

    expect(genAuth).toHaveBeenNthCalledWith(1, {
      rpID: HOST,
      userVerification: 'preferred',
      allowCredentials: undefined,
    });
    expect(genAuth.mock.calls[0][0]).toEqual(genAuth.mock.calls[1][0]);
  });

  it('a valid passkey of a non-member fails verification and the counter is not updated', async () => {
    const h = await buildHarness();
    await h.service.generateAuthenticationOptions(undefined, HOST);

    await expect(h.service.verifyAuthentication(authResponse('outsider-1'), HOST)).rejects.toThrow(
      new BadRequestException('Authentication verification failed'),
    );
    expect(verifyAuth).toHaveBeenCalledTimes(1);
    expect(h.prisma.webAuthnCredential.update).not.toHaveBeenCalled();
  });

  it.each([
    ['shareholder.userId', 'member-1', 'member@example.be'],
    ['shareholder.registeredByUserId (guardian)', 'guardian-1', 'guardian@example.be'],
    ['coopAdmin', 'admin-1', 'admin@example.be'],
  ])('a member via %s registers and logs in', async (_via, userId, email) => {
    const h = await buildHarness();

    await h.service.generateRegistrationOptions(userId, HOST);
    await expect(
      h.service.verifyRegistration(userId, REG_RESPONSE, undefined, HOST),
    ).resolves.toEqual({ verified: true });
    expect(h.prisma.webAuthnCredential.create).toHaveBeenCalledTimes(1);

    await h.service.generateAuthenticationOptions(email, HOST);
    expect(genAuth.mock.calls[0][0].allowCredentials).toEqual([
      { id: credentialFor(userId).credentialId.toString('base64url'), transports: ['internal'] },
    ]);

    await expect(h.service.verifyAuthentication(authResponse(userId), HOST)).resolves.toEqual(
      expect.objectContaining({ id: userId }),
    );
    expect(h.prisma.webAuthnCredential.update).toHaveBeenCalledTimes(1);
    expect(h.prisma.shareholder.findFirst).toHaveBeenCalledWith({
      where: {
        coopId: 'coop-a-id',
        status: 'ACTIVE',
        deceasedAt: null,
        OR: [{ userId }, { registeredByUserId: userId }],
      },
      select: { id: true },
    });
  });

  it('a member of coop A is refused on coop B', async () => {
    const h = await buildHarness();

    await expect(
      h.service.generateRegistrationOptions('member-1', 'leden.coop-b.be'),
    ).rejects.toThrow(ForbiddenException);
  });

  describe('the host maps to a coop that does not exist', () => {
    const GHOST = 'ghost.example.be';

    it('register-options is refused', async () => {
      const h = await buildHarness();

      await expect(h.service.generateRegistrationOptions('member-1', GHOST)).rejects.toThrow(
        ForbiddenException,
      );
      expect(h.prisma.coopAdmin.findUnique).not.toHaveBeenCalled();
      expect(h.prisma.shareholder.findFirst).not.toHaveBeenCalled();
    });

    it('authentication options list no credentials and verification fails', async () => {
      const h = await buildHarness();

      await h.service.generateAuthenticationOptions('member@example.be', GHOST);
      expect(genAuth.mock.calls[0][0].allowCredentials).toBeUndefined();

      await expect(h.service.verifyAuthentication(authResponse('member-1'), GHOST)).rejects.toThrow(
        new BadRequestException('Authentication verification failed'),
      );
      expect(h.prisma.webAuthnCredential.update).not.toHaveBeenCalled();
    });
  });
});

// ---------------------------------------------------------------------------
// 6b. Platform role (SYSTEM_ADMIN) on a tenant host
// ---------------------------------------------------------------------------

async function caught(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (err: unknown) => err,
  );
}

function expectPlatformRoleRefused(err: unknown) {
  expect(err).toBeInstanceOf(ForbiddenException);
  expect((err as ForbiddenException).getResponse()).toEqual(
    expect.objectContaining({ code: PLATFORM_ROLE_ON_TENANT_HOST }),
  );
}

describe('SYSTEM_ADMIN on a tenant host', () => {
  const HOST = 'leden.example.be';

  beforeEach(() => setFlag('true'));

  it('register-options is refused with PLATFORM_ROLE_ON_TENANT_HOST', async () => {
    const h = await buildHarness();

    expectPlatformRoleRefused(
      await caught(h.service.generateRegistrationOptions('sysadmin-1', HOST)),
    );
    expect(genReg).not.toHaveBeenCalled();
    expect(h.redis.setChallenge).not.toHaveBeenCalled();
  });

  it('register-verify is refused with PLATFORM_ROLE_ON_TENANT_HOST and creates no credential', async () => {
    const h = await buildHarness();
    h.redis.store.set(`webauthn:reg:host:${HOST}:sysadmin-1`, CHALLENGE);

    expectPlatformRoleRefused(
      await caught(h.service.verifyRegistration('sysadmin-1', REG_RESPONSE, undefined, HOST)),
    );
    expect(verifyReg).not.toHaveBeenCalled();
    expect(h.prisma.webAuthnCredential.create).not.toHaveBeenCalled();
  });

  it('authenticate-verify is refused with PLATFORM_ROLE_ON_TENANT_HOST; the counter is not updated', async () => {
    const h = await buildHarness();
    await h.service.generateAuthenticationOptions(undefined, HOST);

    expectPlatformRoleRefused(
      await caught(h.service.verifyAuthentication(authResponse('sysadmin-1'), HOST)),
    );
    expect(h.prisma.webAuthnCredential.update).not.toHaveBeenCalled();
  });

  it('authentication options for a SYSTEM_ADMIN email list no credentials', async () => {
    const h = await buildHarness();

    await h.service.generateAuthenticationOptions('sysadmin@example.be', HOST);
    expect(genAuth.mock.calls[0][0].allowCredentials).toBeUndefined();
  });

  it('the same SYSTEM_ADMIN registers and logs in on the platform host', async () => {
    const h = await buildHarness();

    await h.service.generateRegistrationOptions('sysadmin-1', 'opencoop.be');
    expect(genReg).toHaveBeenCalledWith(expect.objectContaining({ rpID: 'opencoop.be' }));
    await expect(
      h.service.verifyRegistration('sysadmin-1', REG_RESPONSE, undefined, 'opencoop.be'),
    ).resolves.toEqual({ verified: true });
    expect(h.prisma.webAuthnCredential.create).toHaveBeenCalledTimes(1);

    await h.service.generateAuthenticationOptions('sysadmin@example.be', 'opencoop.be');
    expect(genAuth.mock.calls[0][0].allowCredentials).toHaveLength(1);
    await expect(
      h.service.verifyAuthentication(authResponse('sysadmin-1'), 'opencoop.be'),
    ).resolves.toEqual(expect.objectContaining({ id: 'sysadmin-1', role: 'SYSTEM_ADMIN' }));
    expect(h.prisma.webAuthnCredential.update).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// 6c. Shareholders that are not members: not ACTIVE, or deceased
// ---------------------------------------------------------------------------

describe('a shareholder row that does not count as membership', () => {
  const HOST = 'leden.example.be';

  beforeEach(() => setFlag('true'));

  it.each([
    ['INACTIVE shareholder', 'inactive-1', 'inactive@example.be'],
    ['PENDING shareholder', 'pending-1', 'pending@example.be'],
    ['deceased shareholder', 'deceased-1', 'deceased@example.be'],
    ['guardian of a deceased minor', 'dguardian-1', 'dguardian@example.be'],
  ])('%s is refused on the tenant host', async (_label, userId, email) => {
    const h = await buildHarness();

    const regErr = await caught(h.service.generateRegistrationOptions(userId, HOST));
    expect(regErr).toBeInstanceOf(ForbiddenException);
    expect((regErr as ForbiddenException).getResponse()).not.toEqual(
      expect.objectContaining({ code: PLATFORM_ROLE_ON_TENANT_HOST }),
    );
    expect(genReg).not.toHaveBeenCalled();

    h.redis.store.set(`webauthn:reg:host:${HOST}:${userId}`, CHALLENGE);
    await expect(
      h.service.verifyRegistration(userId, REG_RESPONSE, undefined, HOST),
    ).rejects.toThrow(ForbiddenException);
    expect(h.prisma.webAuthnCredential.create).not.toHaveBeenCalled();

    await h.service.generateAuthenticationOptions(email, HOST);
    expect(genAuth.mock.calls[0][0].allowCredentials).toBeUndefined();

    await expect(h.service.verifyAuthentication(authResponse(userId), HOST)).rejects.toThrow(
      new BadRequestException('Authentication verification failed'),
    );
    expect(h.prisma.webAuthnCredential.update).not.toHaveBeenCalled();
  });

  it.each(['inactive-1', 'pending-1', 'deceased-1', 'dguardian-1'])(
    '%s still uses passkeys on the platform host',
    async (userId) => {
      const h = await buildHarness();

      await h.service.generateRegistrationOptions(userId, 'opencoop.be');
      expect(genReg).toHaveBeenCalledTimes(1);
    },
  );
});

// ---------------------------------------------------------------------------
// 7. requestHostHeader
// ---------------------------------------------------------------------------

describe('requestHostHeader', () => {
  it('returns the Host header', () => {
    expect(requestHostHeader({ headers: { host: 'leden.example.be' } })).toBe('leden.example.be');
  });

  it('ignores X-Forwarded-Host and Origin', () => {
    const req = {
      headers: {
        host: 'opencoop.be',
        'x-forwarded-host': 'leden.example.be',
        origin: 'https://leden.example.be',
      },
    };
    expect(requestHostHeader(req)).toBe('opencoop.be');
  });

  it('returns undefined when Host is missing, even with X-Forwarded-Host set', () => {
    expect(requestHostHeader({ headers: {} })).toBeUndefined();
    const req: { headers: Record<string, string> } = {
      headers: { 'x-forwarded-host': 'leden.example.be', origin: 'https://x.be' },
    };
    expect(requestHostHeader(req)).toBeUndefined();
  });
});
