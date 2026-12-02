import { ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OAuthService } from './oauth.service';
import { TokenService } from './token.service';
import { PLATFORM_ROLE_ON_TENANT_HOST } from './host-session-scope';

/**
 * The session a redeemed OAuth relay code turns into (CD-7 on CD-6): the real
 * OAuthService, TokenService and JwtService, with Prisma faked.
 */
const SCOPE = { coopId: 'coop-alpha', host: 'leden.alpha.be' };
const jwt = new JwtService({ secret: 'test-secret-0123456789abcdef0123456789' });

function setup(user: Record<string, unknown> | null) {
  const created: Record<string, unknown>[] = [];
  const tx = {
    $queryRaw: jest.fn(async () => [{ sessionVersion: 3 }]),
    refreshToken: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return { id: 'session-1', ...data };
      }),
    },
  };
  const prisma = {
    user: { findUnique: jest.fn(async () => user) },
    $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const tokens = new TokenService(prisma as never, jwt);
  return { service: new OAuthService(prisma as never, {} as never, tokens), created };
}

const member = {
  id: 'u1',
  email: 'j@x.com',
  name: 'Jan',
  role: 'SHAREHOLDER',
  mfaEnabled: false,
  emailVerified: new Date(),
  preferredLanguage: 'nl',
  coopAdminOf: [
    { coopId: 'coop-alpha', permissionOverrides: null, roles: [{ role: { permissions: {} } }] },
    { coopId: 'coop-beta', permissionOverrides: null, roles: [{ role: { permissions: {} } }] },
  ],
};

describe('OAuthService.issueRelaySession', () => {
  it('mints a host-scoped session: scope claims, only the scope coop, scoped refresh token', async () => {
    const { service, created } = setup(member);
    const result = (await service.issueRelaySession({ userId: 'u1' }, SCOPE)) as {
      accessToken: string;
    };
    const claims = jwt.decode(result.accessToken) as Record<string, unknown>;
    expect(claims).toMatchObject({
      sub: 'u1',
      scopeCoopId: 'coop-alpha',
      scopeHost: 'leden.alpha.be',
      coopIds: ['coop-alpha'],
    });
    expect(Object.keys(claims.coopPermissions as object)).toEqual(['coop-alpha']);
    expect(created[0]).toMatchObject({ scopeCoopId: 'coop-alpha', scopeHost: 'leden.alpha.be' });
  });

  it('an MFA step token carries the scope too', async () => {
    const { service } = setup({ ...member, mfaEnabled: true });
    const result = (await service.issueRelaySession({ userId: 'u1' }, SCOPE)) as {
      mfaToken: string;
    };
    expect(jwt.decode(result.mfaToken)).toMatchObject({
      type: 'mfa-pending',
      scopeCoopId: 'coop-alpha',
      scopeHost: 'leden.alpha.be',
    });
  });

  it('refuses a SYSTEM_ADMIN with PLATFORM_ROLE_ON_TENANT_HOST and mints nothing', async () => {
    const { service, created } = setup({ ...member, role: 'SYSTEM_ADMIN' });
    const err = await service.issueRelaySession({ userId: 'u1' }, SCOPE).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect((err as ForbiddenException).getResponse()).toMatchObject({
      code: PLATFORM_ROLE_ON_TENANT_HOST,
    });
    expect(created).toEqual([]);
  });
});
