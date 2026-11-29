// Mock @react-pdf/renderer before any imports (pulled in via the service import chain)
jest.mock('@react-pdf/renderer', () => ({
  StyleSheet: { create: (s: unknown) => s },
  Document: 'Document',
  Page: 'Page',
  View: 'View',
  Text: 'Text',
  Image: 'Image',
  renderToBuffer: jest.fn(),
}));

import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { PontoController, PONTO_TRANSACTION_JOB_OPTIONS } from './ponto.controller';
import { PontoService } from './ponto.service';
import { PontoWebhookKeysUnavailableError, PontoWebhookVerifier } from './ponto-webhook.verifier';

function webhookBody(type: string, relationships: Record<string, string> = {}) {
  return Buffer.from(
    JSON.stringify({
      data: {
        id: 'evt-123',
        type,
        attributes: { createdAt: '2026-11-29T08:00:00Z', count: 2 },
        relationships: Object.fromEntries(
          Object.entries(relationships).map(([name, id]) => [name, { data: { id, type: name } }]),
        ),
      },
    }),
  );
}

describe('PontoController webhook', () => {
  const verify = jest.fn();
  const releaseReplayMarker = jest.fn();
  const queueAdd = jest.fn();
  const markIntegrationRevoked = jest.fn();
  let controller: PontoController;
  const originalAppId = process.env.PONTO_APPLICATION_ID;

  beforeEach(() => {
    jest.resetAllMocks();
    process.env.PONTO_APPLICATION_ID = 'app-id';
    verify.mockResolvedValue({ ok: true, duplicate: false, jti: 'jti-1' });
    controller = new PontoController(
      { markIntegrationRevoked } as unknown as PontoService,
      { verify, releaseReplayMarker } as unknown as PontoWebhookVerifier,
      { add: queueAdd } as never,
    );
  });

  afterAll(() => {
    if (originalAppId === undefined) delete process.env.PONTO_APPLICATION_ID;
    else process.env.PONTO_APPLICATION_ID = originalAppId;
  });

  const call = (rawBody: Buffer, signature: string | undefined = 'sig') =>
    controller.handleWebhook({ rawBody } as never, signature);

  it('returns 503 and processes nothing without PONTO_APPLICATION_ID', async () => {
    delete process.env.PONTO_APPLICATION_ID;
    await expect(
      call(
        webhookBody('pontoConnect.account.transactionsCreated', {
          account: 'a',
          synchronization: 's',
        }),
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(verify).not.toHaveBeenCalled();
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('returns 401 on an invalid signature and enqueues nothing', async () => {
    verify.mockResolvedValue({ ok: false, reason: 'signature' });
    await expect(
      call(
        webhookBody('pontoConnect.account.transactionsCreated', {
          account: 'a',
          synchronization: 's',
        }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('passes the signature header, raw body and application id to the verifier', async () => {
    const body = webhookBody('pontoConnect.organization.blocked', { organization: 'org-1' });
    await call(body, 'header.jwt.sig');
    expect(verify).toHaveBeenCalledWith('header.jwt.sig', body, 'app-id');
  });

  it('returns 503 when the webhook keys cannot be fetched', async () => {
    verify.mockRejectedValue(new PontoWebhookKeysUnavailableError());
    await expect(
      call(webhookBody('pontoConnect.account.transactionsCreated')),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it.each([
    ['pontoConnect.account.transactionsCreated', 'created'],
    ['pontoConnect.account.transactionsUpdated', 'updated'],
  ])('enqueues %s with the relationship ids', async (type, eventType) => {
    const result = await call(
      webhookBody(type, { account: 'acc-1', synchronization: 'sync-1', organization: 'org-1' }),
    );

    expect(result).toEqual({ received: true });
    expect(queueAdd).toHaveBeenCalledWith(
      'process-transactions',
      { synchronizationId: 'sync-1', accountId: 'acc-1', organizationId: 'org-1', eventType },
      expect.objectContaining({
        attempts: PONTO_TRANSACTION_JOB_OPTIONS.attempts,
        backoff: PONTO_TRANSACTION_JOB_OPTIONS.backoff,
        jobId: 'ponto-webhook:evt-123',
      }),
    );
  });

  it('does not enqueue a replayed event', async () => {
    verify.mockResolvedValue({ ok: true, duplicate: true, jti: 'jti-1' });
    await expect(
      call(
        webhookBody('pontoConnect.account.transactionsCreated', {
          account: 'a',
          synchronization: 's',
        }),
      ),
    ).resolves.toEqual({ received: true });
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it.each(['pontoConnect.integration.accountAdded', 'pontoConnect.integration.accountRevoked'])(
    'enqueues sync-accounts for %s',
    async (type) => {
      await call(webhookBody(type, { organization: 'org-1' }));
      expect(queueAdd).toHaveBeenCalledWith(
        'sync-accounts',
        { organizationId: 'org-1' },
        expect.objectContaining({ attempts: 5 }),
      );
    },
  );

  it('marks the connection revoked on integration.revoked', async () => {
    await call(webhookBody('pontoConnect.integration.revoked', { organization: 'org-1' }));
    expect(markIntegrationRevoked).toHaveBeenCalledWith('org-1');
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('releases the jti and fails when enqueueing fails, so the retry is processed', async () => {
    const failure = new Error('Redis down');
    queueAdd.mockRejectedValue(failure);

    await expect(
      call(
        webhookBody('pontoConnect.account.transactionsCreated', {
          account: 'a',
          synchronization: 's',
        }),
      ),
    ).rejects.toBe(failure);
    expect(releaseReplayMarker).toHaveBeenCalledWith('jti-1');
  });

  it('releases the jti and fails when marking the integration revoked fails', async () => {
    const failure = new Error('db down');
    markIntegrationRevoked.mockRejectedValue(failure);

    await expect(
      call(webhookBody('pontoConnect.integration.revoked', { organization: 'org-1' })),
    ).rejects.toBe(failure);
    expect(releaseReplayMarker).toHaveBeenCalledWith('jti-1');
  });

  it('keeps the jti after successful work', async () => {
    await call(
      webhookBody('pontoConnect.account.transactionsCreated', {
        account: 'a',
        synchronization: 's',
      }),
    );
    expect(releaseReplayMarker).not.toHaveBeenCalled();
  });

  it('answers 200 and ignores other event types', async () => {
    await expect(
      call(webhookBody('pontoConnect.synchronization.succeededWithoutChange', { account: 'a' })),
    ).resolves.toEqual({ received: true });
    expect(queueAdd).not.toHaveBeenCalled();
    expect(markIntegrationRevoked).not.toHaveBeenCalled();
  });
});
