jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

import { AuthController } from './auth.controller';
import { AppUrlService } from '../../common/urls/app-url.service';

describe('AuthController OAuth callback redirects', () => {
  const OLD = process.env.FRONTEND_URL;
  const oauthService = { handleOAuthLogin: jest.fn() };
  const controller = new AuthController(
    {} as never,
    {} as never,
    {} as never,
    oauthService as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    new AppUrlService(),
    {} as never,
    {} as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.FRONTEND_URL = 'https://opencoop.be';
  });

  afterAll(() => {
    if (OLD === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = OLD;
  });

  it('Google: sends the session to FRONTEND_URL/oauth-callback', async () => {
    oauthService.handleOAuthLogin.mockResolvedValue({ accessToken: 'a' });
    const res = { redirect: jest.fn() };
    const req = { query: {}, user: { googleId: 'g1', email: 'j@x.com', name: 'J' }, headers: {} };

    await controller.googleCallback(req, res);

    expect(res.redirect).toHaveBeenCalledWith(
      `https://opencoop.be/oauth-callback?data=${encodeURIComponent('{"accessToken":"a"}')}`,
    );
  });

  it('Google: prefill mode redirects to FRONTEND_URL plus the safe path', async () => {
    const res = { redirect: jest.fn() };
    const req = {
      query: { state: JSON.stringify({ mode: 'prefill', redirect: '/demo/register' }) },
      user: { email: 'j@x.com', name: 'Jan Peeters' },
      headers: {},
    };

    await controller.googleCallback(req, res);

    expect(res.redirect).toHaveBeenCalledWith(
      'https://opencoop.be/demo/register?prefill=1&email=j%40x.com&firstName=Jan&lastName=Peeters',
    );
  });

  it('Apple: sends an MFA challenge to FRONTEND_URL/oauth-callback', async () => {
    oauthService.handleOAuthLogin.mockResolvedValue({ requiresMfa: true, mfaToken: 'm1' });
    const res = { redirect: jest.fn() };
    const req = { body: {}, query: {}, user: { appleId: 'a1', email: 'j@x.com' }, headers: {} };

    await controller.appleCallback(req, res);

    expect(res.redirect).toHaveBeenCalledWith('https://opencoop.be/oauth-callback?mfaToken=m1');
  });
});
