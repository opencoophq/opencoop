jest.mock('@sentry/nestjs', () => ({ captureException: jest.fn() }));

import { ArgumentsHost, Controller, Get, Logger, UseFilters } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as Sentry from '@sentry/nestjs';
import { OAuthCallbackExceptionFilter } from './oauth-callback.filter';
import { AppleLoginDisabledError } from '../guards/apple-auth.guard';
import { OAuthRelayError } from '../oauth-relay.service';
import { AppUrlService } from '../../../common/urls/app-url.service';
import { AppUrlModule } from '../../../common/urls/app-url.module';

function host(res: any, req: any = { method: 'POST', url: '/auth/apple/callback' }): ArgumentsHost {
  return {
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => res,
    }),
  } as unknown as ArgumentsHost;
}

describe('OAuthCallbackExceptionFilter', () => {
  const OLD = process.env.FRONTEND_URL;
  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://opencoop.test';
    (Sentry.captureException as jest.Mock).mockClear();
  });
  afterAll(() => {
    process.env.FRONTEND_URL = OLD;
  });

  it('redirects to /login?error=oauth and reports the error when the token exchange fails', () => {
    const res = { headersSent: false, redirect: jest.fn() };
    const err = Object.assign(new Error('Failed to obtain access token'), {
      name: 'InternalOAuthError',
    });

    new OAuthCallbackExceptionFilter(new AppUrlService()).catch(err, host(res));

    expect(res.redirect).toHaveBeenCalledWith('https://opencoop.test/login?error=oauth');
    expect(Sentry.captureException).toHaveBeenCalledWith(err);
  });

  it('sends a relayed login (verified state on the request) back to its coop host', () => {
    const res = { headersSent: false, redirect: jest.fn() };
    const req = {
      method: 'GET',
      url: '/auth/google/callback?code=c&state=s',
      oauthRelay: { host: 'leden.alpha.be' },
    };
    new OAuthCallbackExceptionFilter(new AppUrlService()).catch(new Error('x'), host(res, req));
    expect(res.redirect).toHaveBeenCalledWith('https://leden.alpha.be/login?error=oauth');
  });

  it('logs the path only, never the provider code or the state', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const res = { headersSent: false, redirect: jest.fn() };
    const req = { method: 'GET', url: '/auth/google/callback?code=PROVIDERCODE&state=STATE' };
    new OAuthCallbackExceptionFilter(new AppUrlService()).catch(new Error('x'), host(res, req));
    expect(warn).toHaveBeenCalledWith('OAuth login failed on GET /auth/google/callback: x');
    warn.mockRestore();
  });

  it('logs a relay refusal at info with its reason only, and sends nothing to GlitchTip', () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const res = { headersSent: false, redirect: jest.fn() };
    const req = { method: 'GET', url: '/auth/google/callback?code=C&state=S' };
    new OAuthCallbackExceptionFilter(new AppUrlService()).catch(
      new OAuthRelayError('replayed'),
      host(res, req),
    );
    expect(log).toHaveBeenCalledWith('OAuth relay refused on GET /auth/google/callback: replayed');
    expect(warn).not.toHaveBeenCalled();
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(res.redirect).toHaveBeenCalledWith('https://opencoop.test/login?error=oauth');
    log.mockRestore();
    warn.mockRestore();
  });

  it('does not try to redirect when a response was already sent', () => {
    const res = { headersSent: true, redirect: jest.fn() };
    new OAuthCallbackExceptionFilter(new AppUrlService()).catch(new Error('late'), host(res));
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it('redirects without a GlitchTip event per click when Apple login is disabled', () => {
    const res = { headersSent: false, redirect: jest.fn() };
    new OAuthCallbackExceptionFilter(new AppUrlService()).catch(
      new AppleLoginDisabledError(),
      host(res),
    );
    expect(res.redirect).toHaveBeenCalledWith('https://opencoop.test/login?error=oauth');
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  // @UseFilters(Class) makes Nest build the filter itself, so its AppUrlService must
  // resolve from the global AppUrlModule, the same way it does in AppModule.
  it('gets AppUrlService from the global module when bound with @UseFilters', async () => {
    @Controller('oauth-test')
    class ThrowingController {
      @Get('callback')
      @UseFilters(OAuthCallbackExceptionFilter)
      callback() {
        throw new Error('Failed to obtain access token');
      }
    }

    const moduleRef = await Test.createTestingModule({
      imports: [AppUrlModule],
      controllers: [ThrowingController],
    }).compile();
    const app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');
    try {
      const res = await fetch(`${await app.getUrl()}/oauth-test/callback`, { redirect: 'manual' });
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('https://opencoop.test/login?error=oauth');
    } finally {
      await app.close();
    }
  });
});
