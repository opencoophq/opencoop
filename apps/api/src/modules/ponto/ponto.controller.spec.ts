// ponto.service pulls in documents.service, which imports ESM-only @react-pdf/renderer.
jest.mock('../documents/documents.service', () => ({
  DocumentsService: class DocumentsServiceMock {},
}));

import { PontoController } from './ponto.controller';
import { AppUrlService } from '../../common/urls/app-url.service';

describe('PontoController OAuth callback redirects', () => {
  const OLD = process.env.FRONTEND_URL;
  const pontoService = { handleCallbackByState: jest.fn() };
  const controller = new PontoController(pontoService as never, {} as never, new AppUrlService());
  const settings = 'https://opencoop.be/dashboard/admin/settings';

  function res() {
    return { redirect: jest.fn() };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.FRONTEND_URL = 'https://opencoop.be';
  });

  afterAll(() => {
    if (OLD === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = OLD;
  });

  it('redirects to settings with ponto=connected after a good callback', async () => {
    pontoService.handleCallbackByState.mockResolvedValue(undefined);
    const r = res();
    await controller.handleCallback('code-1', 'state-1', undefined as never, r as never);
    expect(pontoService.handleCallbackByState).toHaveBeenCalledWith('code-1', 'state-1');
    expect(r.redirect).toHaveBeenCalledWith(`${settings}?ponto=connected`);
  });

  it('passes the provider error on, url-encoded', async () => {
    const r = res();
    await controller.handleCallback(
      undefined as never,
      undefined as never,
      'access denied',
      r as never,
    );
    expect(r.redirect).toHaveBeenCalledWith(`${settings}?ponto=error&reason=access%20denied`);
  });

  it('reports missing params', async () => {
    const r = res();
    await controller.handleCallback('code-1', undefined as never, undefined as never, r as never);
    expect(r.redirect).toHaveBeenCalledWith(`${settings}?ponto=error&reason=missing_params`);
  });

  it('reports a failed code exchange', async () => {
    pontoService.handleCallbackByState.mockRejectedValue(new Error('boom'));
    const r = res();
    await controller.handleCallback('code-1', 'state-1', undefined as never, r as never);
    expect(r.redirect).toHaveBeenCalledWith(`${settings}?ponto=error`);
  });

  it('falls back to http://localhost:3002 when FRONTEND_URL is unset', async () => {
    delete process.env.FRONTEND_URL;
    pontoService.handleCallbackByState.mockResolvedValue(undefined);
    const r = res();
    await controller.handleCallback('code-1', 'state-1', undefined as never, r as never);
    expect(r.redirect).toHaveBeenCalledWith(
      'http://localhost:3002/dashboard/admin/settings?ponto=connected',
    );
  });
});
