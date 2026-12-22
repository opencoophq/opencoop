jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

jest.mock('bcrypt', () => ({
  compare: jest.fn(),
  hash: jest.fn(async () => 'hashed-new-password'),
}));

import { BadRequestException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { AppUrlService } from '../../common/urls/app-url.service';
import { AuthEmailService } from './auth-email.service';
import { hashToken } from '../../common/crypto/hash-token';

function authService() {
  const prisma = {
    user: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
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
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    auditService as never,
    tokenService as never,
    new AppUrlService(),
  );
  return { service, prisma, tokenService };
}

describe('password changes revoke every session', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('revokes every session after a password change and opens a new one for the caller', async () => {
    const { service, prisma, tokenService } = authService();
    const user = { id: 'user-1', passwordHash: 'stored', coopAdminOf: [] };
    prisma.user.findUnique.mockResolvedValue(user);
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);

    const result = await service.changePassword('user-1', 'old-password', 'new-password-1');

    expect(tokenService.revokeAllSessions).toHaveBeenCalledWith('user-1');
    expect(tokenService.issueJwtForUser).toHaveBeenCalledWith(user, true, undefined, null);
    // The new session is issued after the revocation, so it survives it.
    expect(tokenService.revokeAllSessions.mock.invocationCallOrder[0]).toBeLessThan(
      tokenService.issueJwtForUser.mock.invocationCallOrder[0],
    );
    expect(result).toEqual(
      expect.objectContaining({ accessToken: 'new-access', refreshToken: 'new-refresh' }),
    );
  });

  it('does not revoke sessions when the current password is wrong', async () => {
    const { service, prisma, tokenService } = authService();
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1', passwordHash: 'stored' });
    (bcrypt.compare as jest.Mock).mockResolvedValue(false);

    await expect(
      service.changePassword('user-1', 'wrong', 'new-password-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tokenService.revokeAllSessions).not.toHaveBeenCalled();
  });

  it('revokes refresh tokens after a password reset', async () => {
    const { service, prisma, tokenService } = authService();
    prisma.user.findFirst.mockResolvedValue({ id: 'user-2', emailVerified: new Date() });

    await service.resetPassword({ token: 'reset-token', password: 'new-password-1' });

    expect(tokenService.revokeAllSessions).toHaveBeenCalledWith('user-2');
  });

  it('does not revoke sessions when the reset token is invalid', async () => {
    const { service, prisma, tokenService } = authService();
    prisma.user.findFirst.mockResolvedValue(null);

    await expect(
      service.resetPassword({ token: 'nope', password: 'new-password-1' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tokenService.revokeAllSessions).not.toHaveBeenCalled();
  });

  it('logout revokes every refresh token for the user', async () => {
    const tokenService = { revokeAllSessions: jest.fn().mockResolvedValue(undefined) };
    const controller = new AuthController(
      {} as never,
      tokenService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      new AppUrlService(),
      {} as never,
      {} as never,
    );

    await expect(controller.logout({ id: 'user-3' } as never)).resolves.toEqual({
      message: 'Logged out successfully',
    });
    expect(tokenService.revokeAllSessions).toHaveBeenCalledWith('user-3');
  });
});

describe('password reset link', () => {
  const OLD = process.env.FRONTEND_URL;
  afterEach(() => {
    if (OLD === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = OLD;
  });

  it('mails FRONTEND_URL/reset-password?token=<token> for the stored token hash', async () => {
    process.env.FRONTEND_URL = 'https://opencoop.be';
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'user-1', email: 'jan@x.com' }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const emailService = { sendPlatformEmail: jest.fn().mockResolvedValue(undefined) };
    const urls = new AppUrlService();
    const service = new AuthService(
      prisma as never,
      {} as never,
      {} as never,
      emailService as never,
      new AuthEmailService({} as never, urls),
      {} as never,
      {} as never,
      {} as never,
      urls,
    );

    await service.forgotPassword({ email: 'jan@x.com' });

    const html: string = emailService.sendPlatformEmail.mock.calls[0][0].html;
    const match = html.match(/<a href="([^"]+)">/);
    expect(match).not.toBeNull();
    const token = match![1].split('token=')[1];
    expect(match![1]).toBe(`https://opencoop.be/reset-password?token=${token}`);
    expect(prisma.user.update.mock.calls[0][0].data.passwordResetToken).toBe(hashToken(token));
  });
});
