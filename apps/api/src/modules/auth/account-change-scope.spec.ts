jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

jest.mock('bcrypt', () => ({
  compare: jest.fn(),
  hash: jest.fn(async () => 'hashed-new-password'),
}));

import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { hashRecoveryCode } from '../../common/crypto';
import { AppUrlService } from '../../common/urls/app-url.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import {
  ACCOUNT_CHANGE_ON_PLATFORM_ONLY,
  HostSessionScope,
  scopedRouteKey,
  scopedSessionRouteRefusal,
} from './host-session-scope';
import { TokenService } from './token.service';

/**
 * Account-credential changes from a host-scoped session (CD-6): the AuthService and
 * controller checks behind the JwtStrategy route check, and the route-key helpers.
 */

const SCOPE_A: HostSessionScope = { coopId: 'coop-a-id', host: 'leden-a.example.be' };
const SCOPE_B: HostSessionScope = { coopId: 'coop-b-id', host: 'coop-b.opencoop.be' };

async function caught(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => null,
    (e: unknown) => e,
  );
}

function expectAccountChangeRefusal(err: unknown) {
  expect(err).toBeInstanceOf(ForbiddenException);
  expect((err as ForbiddenException).getResponse()).toEqual(
    expect.objectContaining({ statusCode: 403, code: ACCOUNT_CHANGE_ON_PLATFORM_ONLY }),
  );
}

function build() {
  const jwt = new JwtService({ secret: 'test-only-secret' });
  const prisma = {
    user: {
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const auditService = { log: jest.fn().mockResolvedValue(undefined) };
  const tokenService = {
    revokeAllSessions: jest.fn().mockResolvedValue(undefined),
    issueJwtForUser: jest
      .fn()
      .mockResolvedValue({ accessToken: 'new-access', refreshToken: 'new-refresh' }),
  };
  const service = new AuthService(
    prisma as never,
    {} as never,
    jwt,
    {} as never,
    {} as never,
    {} as never,
    auditService as never,
    tokenService as never,
    new AppUrlService(),
  );
  // Mints MFA-pending tokens the way a real login does. Its prisma is never reached on
  // the MFA-pending path.
  const minter = new TokenService({} as never, jwt);
  return { service, prisma, tokenService, auditService, jwt, minter };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('AuthService.changePassword with a host scope', () => {
  it.each([
    ['a user with a password', 'stored-hash'],
    ['a passwordless user', null],
  ])('refuses %s before any read or write', async (_label, passwordHash) => {
    const { service, prisma, tokenService, auditService } = build();
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1', passwordHash, coopAdminOf: [] });
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);

    const err = await caught(
      service.changePassword('user-1', 'old', 'new-password-1', '1.2.3.4', 'ua', SCOPE_A),
    );

    expectAccountChangeRefusal(err);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(bcrypt.compare).not.toHaveBeenCalled();
    expect(bcrypt.hash).not.toHaveBeenCalled();
    expect(tokenService.revokeAllSessions).not.toHaveBeenCalled();
    expect(tokenService.issueJwtForUser).not.toHaveBeenCalled();
    expect(auditService.log).not.toHaveBeenCalled();
  });

  it('with scope null changes the password and opens an unscoped session, as before', async () => {
    const { service, prisma, tokenService } = build();
    const user = { id: 'user-1', passwordHash: 'stored-hash', coopAdminOf: [] };
    prisma.user.findUnique.mockResolvedValue(user);
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);

    const result = await service.changePassword(
      'user-1',
      'old',
      'new-password-1',
      'ip',
      'ua',
      null,
    );

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-1' },
        data: expect.objectContaining({ passwordHash: 'hashed-new-password' }),
      }),
    );
    expect(tokenService.revokeAllSessions).toHaveBeenCalledWith('user-1');
    expect(tokenService.issueJwtForUser).toHaveBeenCalledWith(user, true, undefined, null);
    expect(result).toEqual(
      expect.objectContaining({ accessToken: 'new-access', refreshToken: 'new-refresh' }),
    );
  });

  it('with scope null sets a first password for a passwordless user, as before', async () => {
    const { service, prisma } = build();
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1', passwordHash: null, coopAdminOf: [] });

    await service.changePassword('user-1', '', 'new-password-1');

    expect(bcrypt.compare).not.toHaveBeenCalled();
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ passwordHash: 'hashed-new-password' }),
      }),
    );
  });
});

describe('AuthService.mfaVerify binds the MFA step to the first-factor scope', () => {
  const RECOVERY = 'abcde12345';

  function mfaUser() {
    return {
      id: 'user-mfa',
      role: 'COOP_ADMIN',
      mfaEnabled: true,
      mfaSecret: 'encrypted-secret-not-read-on-the-recovery-path',
      mfaRecoveryCodes: [hashRecoveryCode(RECOVERY), hashRecoveryCode('other-code')],
      coopAdminOf: [],
    };
  }

  async function pendingToken(minter: TokenService, scope: HostSessionScope | null) {
    const session = await minter.issueJwtForUser(
      { id: 'user-mfa', role: 'COOP_ADMIN', mfaEnabled: true } as never,
      false,
      new Date(),
      scope,
    );
    expect(session.requiresMfa).toBe(true);
    return session.mfaToken!;
  }

  it.each([
    ['scope null', null],
    ['another coop', SCOPE_B],
    ['the same coop on another host', { coopId: 'coop-a-id', host: 'coop-a.opencoop.be' }],
  ])('refuses a scope-A token verified with %s, before the user lookup', async (_l, scope) => {
    const { service, prisma, tokenService } = build();
    prisma.user.findUnique.mockResolvedValue(mfaUser());
    const token = await pendingToken(build().minter, SCOPE_A);

    const err = await caught(service.mfaVerify(token, undefined, RECOVERY, 'ip', 'ua', scope));

    expect(err).toBeInstanceOf(UnauthorizedException);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(tokenService.issueJwtForUser).not.toHaveBeenCalled();
  });

  it('refuses an unscoped token verified with scope A, before the user lookup', async () => {
    const { service, prisma, tokenService, minter } = build();
    prisma.user.findUnique.mockResolvedValue(mfaUser());
    const token = await pendingToken(minter, null);

    const err = await caught(service.mfaVerify(token, undefined, RECOVERY, 'ip', 'ua', SCOPE_A));

    expect(err).toBeInstanceOf(UnauthorizedException);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(tokenService.issueJwtForUser).not.toHaveBeenCalled();
  });

  it('accepts a scope-A token verified with scope A and keeps the scope', async () => {
    const { service, prisma, tokenService, minter } = build();
    const user = mfaUser();
    prisma.user.findUnique.mockResolvedValue(user);
    const token = await pendingToken(minter, SCOPE_A);

    const result = await service.mfaVerify(token, undefined, RECOVERY, 'ip', 'ua', {
      ...SCOPE_A,
    });

    expect(result).toEqual(expect.objectContaining({ accessToken: 'new-access' }));
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-mfa' },
      data: { mfaRecoveryCodes: [hashRecoveryCode('other-code')] },
    });
    expect(tokenService.issueJwtForUser).toHaveBeenCalledWith(user, true, undefined, {
      ...SCOPE_A,
    });
  });

  it('accepts an unscoped token verified with scope null', async () => {
    const { service, prisma, tokenService, minter } = build();
    prisma.user.findUnique.mockResolvedValue(mfaUser());
    const token = await pendingToken(minter, null);

    await service.mfaVerify(token, undefined, RECOVERY, 'ip', 'ua', null);

    expect(tokenService.issueJwtForUser).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-mfa' }),
      true,
      undefined,
      null,
    );
  });
});

describe('AuthController.acceptInvitation with a scoped session', () => {
  function controller(coopAdminsService: { acceptInvitation: jest.Mock }) {
    return new AuthController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      coopAdminsService as never,
      {} as never,
      new AppUrlService(),
      {} as never,
      {} as never,
    );
  }

  it('refuses a scoped user without accepting the invitation', async () => {
    const coopAdmins = { acceptInvitation: jest.fn().mockResolvedValue({ ok: true }) };
    const err = await caught(
      controller(coopAdmins).acceptInvitation('inv-token', {
        id: 'user-1',
        scopeCoopId: 'coop-a-id',
        scopeHost: 'leden-a.example.be',
      } as never),
    );
    expectAccountChangeRefusal(err);
    expect(coopAdmins.acceptInvitation).not.toHaveBeenCalled();
  });

  it('accepts for an unscoped user', async () => {
    const coopAdmins = { acceptInvitation: jest.fn().mockResolvedValue({ ok: true }) };
    await expect(
      controller(coopAdmins).acceptInvitation('inv-token', { id: 'user-1' } as never),
    ).resolves.toEqual({ ok: true });
    expect(coopAdmins.acceptInvitation).toHaveBeenCalledWith('inv-token', 'user-1');
  });
});

describe('scopedRouteKey', () => {
  it('prefers the registered route path over the request path', () => {
    expect(
      scopedRouteKey({
        method: 'delete',
        route: { path: '/auth/webauthn/credentials/:id' },
        path: '/auth/webauthn/credentials/x',
      }),
    ).toBe('DELETE /auth/webauthn/credentials/:id');
  });

  it('falls back to the request path when there is no route path string', () => {
    expect(scopedRouteKey({ method: 'GET', path: '/Auth/Me/' })).toBe('GET /auth/me');
    expect(scopedRouteKey({ method: 'GET', route: { path: /regex/ }, path: '/auth/me' })).toBe(
      'GET /auth/me',
    );
  });

  it('lower-cases the path and strips trailing slashes', () => {
    expect(scopedRouteKey({ method: 'post', path: '/AUTH/CHANGE-PASSWORD//' })).toBe(
      'POST /auth/change-password',
    );
    expect(scopedRouteKey({ method: 'GET', path: '/' })).toBe('GET /');
    expect(scopedRouteKey({})).toBe(' /');
  });
});

describe('scopedSessionRouteRefusal', () => {
  it.each([
    ['GET', '/system'],
    ['GET', '/system/'],
    ['GET', '/system/x'],
    ['POST', '/SYSTEM/api-keys'],
  ])('%s %s -> system', (method, path) => {
    expect(scopedSessionRouteRefusal({ method, path })).toBe('system');
  });

  it.each([
    ['GET', '/systemx'],
    ['GET', '/systems/x'],
    ['GET', '/admin/coops/coop-a-id/system'],
  ])('%s %s -> null (not a /system route)', (method, path) => {
    expect(scopedSessionRouteRefusal({ method, path })).toBeNull();
  });

  it.each([
    ['GET', '/auth/me'],
    ['PUT', '/auth/me'],
    ['POST', '/auth/logout'],
    ['POST', '/auth/resend-verification'],
    ['GET', '/auth/mfa/status'],
    ['POST', '/auth/webauthn/register-options'],
    ['POST', '/auth/webauthn/register-verify'],
    ['GET', '/AUTH/ME/'],
  ])('allowlisted %s %s -> null', (method, path) => {
    expect(scopedSessionRouteRefusal({ method, path })).toBeNull();
  });

  it.each([
    ['POST', '/auth/change-password'],
    ['POST', '/AUTH/CHANGE-PASSWORD'],
    ['POST', '/auth/change-password/'],
    ['POST', '/auth/mfa/setup'],
    ['POST', '/auth/mfa/enable'],
    ['POST', '/auth/mfa/disable'],
    ['POST', '/auth/mfa/recovery-codes'],
    ['GET', '/auth/webauthn/credentials'],
    ['DELETE', '/auth/webauthn/credentials/x'],
    ['PUT', '/auth/webauthn/credentials/x'],
    ['POST', '/auth/accept-invitation'],
    ['POST', '/auth/foo'],
    ['GET', '/auth'],
    ['DELETE', '/auth/me'],
    ['POST', '/auth/me'],
    ['GET', '/auth/logout'],
    ['GET', '/auth/me/extra'],
  ])('%s %s -> account', (method, path) => {
    expect(scopedSessionRouteRefusal({ method, path })).toBe('account');
  });

  it('uses the registered route path for parameterised /auth routes', () => {
    expect(
      scopedSessionRouteRefusal({
        method: 'PUT',
        route: { path: '/auth/webauthn/credentials/:id' },
        path: '/auth/webauthn/credentials/abc',
      }),
    ).toBe('account');
  });

  it.each([
    ['POST', '/admin/coops/coop-a-id/api-keys'],
    ['POST', '/admin/coops/coop-a-id/api-keys/'],
    ['POST', '/ADMIN/COOPS/coop-a-id/API-KEYS'],
    ['DELETE', '/admin/coops/coop-a-id/api-keys/k1'],
    ['POST', '/admin/coops/coop-a-id/api-key/regenerate'],
    ['PATCH', '/admin/coops/coop-a-id/team/a1/user'],
  ])('denied non-auth %s %s via the request path -> account', (method, path) => {
    expect(scopedSessionRouteRefusal({ method, path })).toBe('account');
  });

  it('denied non-auth routes match on the registered route path too', () => {
    expect(
      scopedSessionRouteRefusal({
        method: 'PATCH',
        route: { path: '/admin/coops/:coopId/team/:adminId/user' },
        path: '/admin/coops/coop-a-id/team/a1/user',
      }),
    ).toBe('account');
  });

  it.each([
    ['GET', '/admin/coops/coop-a-id/api-keys'],
    ['GET', '/admin/coops/coop-a-id/api-keys/k1'],
    ['DELETE', '/admin/coops/coop-a-id/api-keys'],
    ['DELETE', '/admin/coops/coop-a-id/api-keys/k1/extra'],
    ['GET', '/admin/coops/coop-a-id/team'],
    ['PATCH', '/admin/coops/coop-a-id/team/a1'],
    ['GET', '/admin/coops/coop-a-id/team/a1/user'],
    ['GET', '/admin/coops/coop-a-id/shareholders'],
    ['POST', '/admin/coops/coop-a-id/shareholders'],
    ['GET', '/me'],
  ])('other route %s %s -> null', (method, path) => {
    expect(scopedSessionRouteRefusal({ method, path })).toBeNull();
  });
});
