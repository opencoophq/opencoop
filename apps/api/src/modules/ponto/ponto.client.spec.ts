import { Test, TestingModule } from '@nestjs/testing';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import {
  PontoApiError,
  PontoClient,
  PontoRefreshTokenInvalidError,
  PontoTokens,
} from './ponto.client';
import { PrismaService } from '../../prisma/prisma.service';
import { PONTO_REDIS_STORE } from './ponto-redis.store';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

jest.mock('../../common/crypto/field-encryption', () => ({
  encryptField: jest.fn((v: string) => `encrypted:${v}`),
  decryptField: jest.fn((v: string) => v.replace('encrypted:', '')),
}));

process.env.PONTO_CLIENT_ID = 'test-client-id';
process.env.PONTO_CLIENT_SECRET = 'test-client-secret';
process.env.PONTO_SANDBOX = 'true';

const TEST_IBAN = 'BE68539007547034';
const TEST_NAME = 'Jan Peeters';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function txnResource(id: string, date: string) {
  return {
    id,
    type: 'transaction',
    attributes: {
      amount: 25,
      currency: 'EUR',
      remittanceInformation: '+++090/9337/55493+++',
      remittanceInformationType: 'structured',
      counterpartName: TEST_NAME,
      counterpartReference: TEST_IBAN,
      valueDate: date,
      executionDate: date,
      description: 'Aankoop aandelen',
    },
  };
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

describe('PontoClient', () => {
  let client: PontoClient;
  let fetchMock: jest.SpyInstance;

  const mockPrisma = {
    pontoConnection: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
  };
  const mockRedis = {
    setIfAbsent: jest.fn(),
    deleteIfEquals: jest.fn(),
  };

  async function build(): Promise<PontoClient> {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PontoClient,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: PONTO_REDIS_STORE, useValue: mockRedis },
      ],
    }).compile();
    return module.get<PontoClient>(PontoClient);
  }

  beforeEach(async () => {
    client = await build();
    // Pretend mTLS is configured; fetch is mocked.
    (client as unknown as { dispatcher: object }).dispatcher = {};
    jest.clearAllMocks();
    mockRedis.setIfAbsent.mockResolvedValue(true);
    mockRedis.deleteIfEquals.mockResolvedValue(undefined);
    jest.spyOn(client as unknown as { sleep: () => Promise<void> }, 'sleep').mockResolvedValue();
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  // -----------------------------------------------------------------------
  // generateAuthorizationUrl
  // -----------------------------------------------------------------------

  describe('generateAuthorizationUrl', () => {
    it('should include all required OAuth params', () => {
      const url = client.generateAuthorizationUrl(
        'https://example.com/callback',
        'test-code-challenge',
        'test-state-123',
      );

      expect(url).toContain('client_id=test-client-id');
      expect(url).toContain('redirect_uri=' + encodeURIComponent('https://example.com/callback'));
      expect(url).toContain('response_type=code');
      expect(url).toContain('scope=ai+offline_access');
      expect(url).toContain('code_challenge=test-code-challenge');
      expect(url).toContain('code_challenge_method=S256');
      expect(url).toContain('state=test-state-123');
    });

    it('should use sandbox auth base when PONTO_SANDBOX is true', () => {
      const url = client.generateAuthorizationUrl('http://cb', 'ch', 'st');
      expect(url).toContain('sandbox-authorization.myponto.com');
    });
  });

  describe('PONTO_CLIENT_ID configuration', () => {
    let originalClientId: string | undefined;

    beforeEach(() => {
      originalClientId = process.env.PONTO_CLIENT_ID;
    });

    afterEach(() => {
      if (originalClientId === undefined) {
        delete process.env.PONTO_CLIENT_ID;
      } else {
        process.env.PONTO_CLIENT_ID = originalClientId;
      }
    });

    it('should throw instead of generating a URL when PONTO_CLIENT_ID is unset', () => {
      delete process.env.PONTO_CLIENT_ID;

      expect(() => client.generateAuthorizationUrl('http://cb', 'challenge', 'state')).toThrow(
        ServiceUnavailableException,
      );
      expect(() => client.generateAuthorizationUrl('http://cb', 'challenge', 'state')).toThrow(
        'PONTO_CLIENT_ID',
      );
      expect(client.isConfigured()).toBe(false);
    });

    it('should never generate the literal client_id=undefined value', () => {
      process.env.PONTO_CLIENT_ID = 'configured-client-id';

      const url = client.generateAuthorizationUrl('http://cb', 'challenge', 'state');

      expect(url).not.toContain('client_id=undefined');
    });
  });

  describe('construction without Ponto configuration', () => {
    const envNames = [
      'PONTO_CLIENT_ID',
      'PONTO_CLIENT_SECRET',
      'PONTO_CERT_PATH',
      'PONTO_KEY_PATH',
    ] as const;
    let originalEnv: Record<(typeof envNames)[number], string | undefined>;

    beforeEach(() => {
      originalEnv = Object.fromEntries(envNames.map((name) => [name, process.env[name]])) as Record<
        (typeof envNames)[number],
        string | undefined
      >;
      envNames.forEach((name) => delete process.env[name]);
    });

    afterEach(() => {
      envNames.forEach((name) => {
        const value = originalEnv[name];
        if (value === undefined) {
          delete process.env[name];
        } else {
          process.env[name] = value;
        }
      });
    });

    it('should instantiate without throwing and fail fast only on an API call', async () => {
      const unconfiguredClient = await build();

      expect(unconfiguredClient).toBeInstanceOf(PontoClient);
      await expect(unconfiguredClient.listAccounts('access-token')).rejects.toThrow(
        /PONTO_CERT_PATH.*PONTO_KEY_PATH/,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  // -----------------------------------------------------------------------
  // Token endpoint
  // -----------------------------------------------------------------------

  describe('exchangeAuthorizationCode', () => {
    it('should return PontoTokens from postTokenRequest', async () => {
      const expectedTokens: PontoTokens = {
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
        expiresIn: 1800,
      };

      jest.spyOn(client as any, 'postTokenRequest').mockResolvedValue(expectedTokens);

      const result = await client.exchangeAuthorizationCode(
        'auth-code',
        'code-verifier',
        'https://example.com/callback',
      );

      expect(result).toEqual(expectedTokens);
      expect((client as any).postTokenRequest).toHaveBeenCalledWith({
        grant_type: 'authorization_code',
        code: 'auth-code',
        code_verifier: 'code-verifier',
        redirect_uri: 'https://example.com/callback',
      });
    });
  });

  describe('refreshAccessToken', () => {
    it('should POST grant_type=refresh_token and map the response', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ access_token: 'a2', refresh_token: 'r2', expires_in: 1800 }),
      );

      const result = await client.refreshAccessToken('old-refresh-token');

      expect(result).toEqual({ accessToken: 'a2', refreshToken: 'r2', expiresIn: 1800 });
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://api.ibanity.com/ponto-connect/oauth2/token');
      expect(init.body).toContain('grant_type=refresh_token');
      expect(init.headers.Authorization).toMatch(/^Basic /);
    });
  });

  describe('getClientAccessToken', () => {
    it('should use grant_type=client_credentials', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ access_token: 'client-token', expires_in: 1800 }));

      await expect(client.getClientAccessToken()).resolves.toBe('client-token');
      expect(fetchMock.mock.calls[0][1].body).toBe('grant_type=client_credentials');
    });
  });

  describe('deleteIntegration', () => {
    it('should DELETE the integration with a client token', async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse({ access_token: 'client-token' }))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));

      await expect(client.deleteIntegration('org-1')).resolves.toEqual({ alreadyGone: false });
      const [url, init] = fetchMock.mock.calls[1];
      expect(url).toBe('https://api.ibanity.com/ponto-connect/organizations/org-1/integration');
      expect(init.method).toBe('DELETE');
      expect(init.headers.Authorization).toBe('Bearer client-token');
    });

    it('should treat 404 as already gone', async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse({ access_token: 'client-token' }))
        .mockResolvedValueOnce(jsonResponse({ errors: [{ code: 'resourceNotFound' }] }, 404));

      await expect(client.deleteIntegration('org-1')).resolves.toEqual({ alreadyGone: true });
    });

    it('should throw on other errors', async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse({ access_token: 'client-token' }))
        .mockResolvedValueOnce(jsonResponse({ errors: [{ code: 'internalError' }] }, 500));

      await expect(client.deleteIntegration('org-1')).rejects.toMatchObject({
        status: 500,
        codes: ['internalError'],
      });
    });
  });

  describe('getUserInfo', () => {
    it('should return sub as the organisation id', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ sub: 'org-123', name: 'ignored' }));

      await expect(client.getUserInfo('access')).resolves.toEqual({ organizationId: 'org-123' });
      expect(fetchMock.mock.calls[0][0]).toBe('https://api.ibanity.com/ponto-connect/userinfo');
    });

    it('should fail without sub', async () => {
      fetchMock.mockResolvedValue(jsonResponse({}));
      await expect(client.getUserInfo('access')).rejects.toBeInstanceOf(PontoApiError);
    });
  });

  describe('getWebhookKeys', () => {
    it('should return the keys array', async () => {
      const key = {
        kid: 'k1',
        kty: 'RSA',
        n: 'abc',
        e: 'AQAB',
        alg: 'RS512',
        use: 'sig',
        status: 'ACTIVE',
      };
      fetchMock.mockResolvedValue(jsonResponse({ keys: [key, { kid: 'broken' }] }));

      await expect(client.getWebhookKeys()).resolves.toEqual([key]);
      expect(fetchMock.mock.calls[0][0]).toBe('https://api.ibanity.com/webhooks/keys');
    });
  });

  // -----------------------------------------------------------------------
  // Accounts and transactions
  // -----------------------------------------------------------------------

  describe('listAccounts', () => {
    it('should follow links.next and map the IBAN from reference', async () => {
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse({
            data: [
              {
                id: 'acc-1',
                type: 'account',
                attributes: {
                  reference: TEST_IBAN,
                  referenceType: 'IBAN',
                  currency: 'EUR',
                  description: 'Current',
                },
              },
            ],
            links: { next: 'https://api.ibanity.com/ponto-connect/accounts?page[after]=acc-1' },
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            data: [
              {
                id: 'acc-2',
                type: 'account',
                attributes: {
                  reference: '1234',
                  referenceType: 'BBAN',
                  currency: 'EUR',
                  description: 'Other',
                },
              },
            ],
            links: {},
          }),
        );

      const accounts = await client.listAccounts('access');

      expect(accounts).toEqual([
        { id: 'acc-1', iban: TEST_IBAN, currency: 'EUR', description: 'Current' },
        { id: 'acc-2', iban: null, currency: 'EUR', description: 'Other' },
      ]);
      expect(fetchMock.mock.calls[0][0]).toBe(
        'https://api.ibanity.com/ponto-connect/accounts?page[limit]=100',
      );
      expect(fetchMock.mock.calls[1][0]).toBe(
        'https://api.ibanity.com/ponto-connect/accounts?page[after]=acc-1',
      );
    });

    it('should refuse a next link outside api.ibanity.com', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ data: [], links: { next: 'https://evil.example.com/accounts?page=2' } }),
      );

      await expect(client.listAccounts('access-token-secret')).rejects.toThrow(/outside/);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('listTransactions', () => {
    it('should stop paginating once a page is older than since', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          data: [txnResource('tx-new', '2026-11-28'), txnResource('tx-old', '2026-11-10')],
          links: {
            next: 'https://api.ibanity.com/ponto-connect/accounts/acc-1/transactions?page[after]=tx-old',
          },
        }),
      );

      const txns = await client.listTransactions('access', 'acc-1', {
        since: new Date('2026-11-22'),
        maxPages: 20,
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(txns.map((t) => t.id)).toEqual(['tx-new', 'tx-old']);
      expect(txns[0]).toEqual({
        id: 'tx-new',
        amount: 25,
        currency: 'EUR',
        remittanceInformation: '+++090/9337/55493+++',
        remittanceInformationType: 'structured',
        counterpartName: TEST_NAME,
        counterpartReference: TEST_IBAN,
        valueDate: '2026-11-28',
        executionDate: '2026-11-28',
        description: 'Aankoop aandelen',
      });
    });

    it('should follow next while pages are recent, up to maxPages', async () => {
      const page = (id: string) =>
        jsonResponse({
          data: [txnResource(id, '2026-11-28')],
          links: {
            next: `https://api.ibanity.com/ponto-connect/accounts/acc-1/transactions?page[after]=${id}`,
          },
        });
      fetchMock.mockImplementation(async () => page(`tx-${fetchMock.mock.calls.length}`));

      const txns = await client.listTransactions('access', 'acc-1', {
        since: new Date('2026-11-01'),
        maxPages: 3,
      });

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(txns).toHaveLength(3);
    });
  });

  describe('getUpdatedTransactions', () => {
    it('should read every page of the synchronization', async () => {
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse({
            data: [txnResource('tx-1', '2026-11-28')],
            links: {
              next: 'https://api.ibanity.com/ponto-connect/synchronizations/s1/updated-transactions?page[after]=tx-1',
            },
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({ data: [txnResource('tx-2', '2026-11-28')], links: {} }),
        );

      const txns = await client.getUpdatedTransactions('access', 's1');

      expect(txns.map((t) => t.id)).toEqual(['tx-1', 'tx-2']);
      expect(fetchMock.mock.calls[0][0]).toBe(
        'https://api.ibanity.com/ponto-connect/synchronizations/s1/updated-transactions?page[limit]=100',
      );
    });
  });

  // -----------------------------------------------------------------------
  // Error hygiene
  // -----------------------------------------------------------------------

  describe('errors', () => {
    it('should carry status, path template and codes, but never the body', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      fetchMock.mockResolvedValue(
        jsonResponse(
          {
            errors: [
              { code: 'invalidAccount', detail: `Account ${TEST_IBAN} of ${TEST_NAME} is closed` },
              { code: `contains ${TEST_IBAN} spaces` },
            ],
          },
          422,
        ),
      );

      let thrown: unknown;
      try {
        await client.listTransactions('access-token-secret', 'acc-1', {
          since: new Date(),
          maxPages: 1,
        });
      } catch (err) {
        thrown = err;
      }

      expect(thrown).toBeInstanceOf(PontoApiError);
      const apiError = thrown as PontoApiError;
      expect(apiError.status).toBe(422);
      expect(apiError.codes).toEqual(['invalidAccount']);
      expect(apiError.message).toBe(
        'Ponto API GET /accounts/{id}/transactions failed: 422 [invalidAccount]',
      );
      const logged = JSON.stringify([
        warn.mock.calls,
        error.mock.calls,
        apiError.message,
        { ...apiError },
      ]);
      expect(logged).not.toContain(TEST_IBAN);
      expect(logged).not.toContain(TEST_NAME);
      expect(logged).not.toContain('access-token-secret');
      warn.mockRestore();
      error.mockRestore();
    });

    it('should pass a 20 s timeout signal to every request', async () => {
      const timeoutSpy = jest.spyOn(AbortSignal, 'timeout');
      fetchMock.mockResolvedValue(jsonResponse({ sub: 'org-1' }));

      await client.getUserInfo('access');

      expect(timeoutSpy).toHaveBeenCalledWith(20_000);
      expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
      timeoutSpy.mockRestore();
    });

    it('should fetch webhook keys with a 4 s timeout', async () => {
      const timeoutSpy = jest.spyOn(AbortSignal, 'timeout');
      fetchMock.mockResolvedValue(jsonResponse({ keys: [] }));

      await client.getWebhookKeys();

      expect(timeoutSpy).toHaveBeenCalledWith(4_000);
      timeoutSpy.mockRestore();
    });

    it('should surface a timeout as a PontoApiError without body text', async () => {
      const abort = new DOMException(`The operation was aborted for ${TEST_IBAN}`, 'TimeoutError');
      fetchMock.mockRejectedValue(abort);

      let thrown: unknown;
      try {
        await client.getUserInfo('access-token-secret');
      } catch (err) {
        thrown = err;
      }

      expect(thrown).toBeInstanceOf(PontoApiError);
      expect((thrown as PontoApiError).message).toBe('Ponto API GET /userinfo failed: 0 [timeout]');
      expect(JSON.stringify([(thrown as Error).message, { ...(thrown as object) }])).not.toContain(
        TEST_IBAN,
      );
    });

    it('should surface a network error as a PontoApiError', async () => {
      fetchMock.mockRejectedValue(new TypeError('fetch failed'));

      await expect(client.getUserInfo('access')).rejects.toMatchObject({
        status: 0,
        codes: ['network_error'],
      });
    });

    it('should cope with a non-JSON error body', async () => {
      fetchMock.mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 502 }));

      await expect(client.getUserInfo('access')).rejects.toMatchObject({
        status: 502,
        codes: [],
        message: 'Ponto API GET /userinfo failed: 502',
      });
    });
  });

  // -----------------------------------------------------------------------
  // getValidAccessToken
  // -----------------------------------------------------------------------

  describe('getValidAccessToken', () => {
    const future = () => new Date(Date.now() + 10 * 60 * 1000);
    const past = () => new Date(Date.now() - 10 * 60 * 1000);

    it('should return decrypted access token when token is still valid', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue({
        id: 'conn-1',
        accessToken: 'encrypted:my-access-token',
        refreshToken: 'encrypted:my-refresh-token',
        tokenExpiresAt: future(),
      });
      const refreshSpy = jest.spyOn(client, 'refreshAccessToken');

      const result = await client.getValidAccessToken('conn-1');

      expect(result).toBe('my-access-token');
      expect(refreshSpy).not.toHaveBeenCalled();
      expect(mockRedis.setIfAbsent).not.toHaveBeenCalled();
      expect(mockPrisma.pontoConnection.update).not.toHaveBeenCalled();
    });

    it('should refresh under a lock, persist the rotated token and move authExpiresAt', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue({
        id: 'conn-1',
        accessToken: 'encrypted:old-access',
        refreshToken: 'encrypted:old-refresh',
        tokenExpiresAt: past(),
      });
      const refreshSpy = jest.spyOn(client, 'refreshAccessToken').mockResolvedValue({
        accessToken: 'new-access-token',
        refreshToken: 'new-refresh-token',
        expiresIn: 1800,
      });
      mockPrisma.pontoConnection.update.mockResolvedValue({});

      const before = Date.now();
      const result = await client.getValidAccessToken('conn-1');

      expect(result).toBe('new-access-token');
      expect(refreshSpy).toHaveBeenCalledWith('old-refresh');
      expect(mockRedis.setIfAbsent).toHaveBeenCalledWith(
        'ponto:refresh:conn-1',
        expect.any(String),
        30000,
      );
      const lockValue = mockRedis.setIfAbsent.mock.calls[0][1];
      expect(mockRedis.deleteIfEquals).toHaveBeenCalledWith('ponto:refresh:conn-1', lockValue);

      const data = mockPrisma.pontoConnection.update.mock.calls[0][0].data;
      expect(mockPrisma.pontoConnection.update.mock.calls[0][0].where).toEqual({ id: 'conn-1' });
      expect(data.accessToken).toBe('encrypted:new-access-token');
      expect(data.refreshToken).toBe('encrypted:new-refresh-token');
      expect(data.expiryNotifiedAt).toBeNull();
      expect(data.lastRefreshAt.getTime()).toBeGreaterThanOrEqual(before);
      const ninetyDays = 90 * 24 * 60 * 60 * 1000;
      expect(data.authExpiresAt.getTime() - data.lastRefreshAt.getTime()).toBe(ninetyDays);
    });

    it('should reuse a token another worker refreshed while it waited for the lock', async () => {
      mockPrisma.pontoConnection.findUnique
        .mockResolvedValueOnce({
          id: 'conn-1',
          accessToken: 'encrypted:old',
          refreshToken: 'encrypted:r1',
          tokenExpiresAt: past(),
        })
        .mockResolvedValueOnce({
          id: 'conn-1',
          accessToken: 'encrypted:fresh-from-other-worker',
          refreshToken: 'encrypted:r2',
          tokenExpiresAt: future(),
        });
      const refreshSpy = jest.spyOn(client, 'refreshAccessToken');

      await expect(client.getValidAccessToken('conn-1')).resolves.toBe('fresh-from-other-worker');
      expect(refreshSpy).not.toHaveBeenCalled();
    });

    it('should wait for a held lock and use the token the holder stored', async () => {
      mockRedis.setIfAbsent.mockResolvedValue(false);
      mockPrisma.pontoConnection.findUnique
        .mockResolvedValueOnce({
          id: 'conn-1',
          accessToken: 'encrypted:old',
          refreshToken: 'encrypted:r1',
          tokenExpiresAt: past(),
        })
        .mockResolvedValueOnce({
          id: 'conn-1',
          accessToken: 'encrypted:old',
          refreshToken: 'encrypted:r1',
          tokenExpiresAt: past(),
        })
        .mockResolvedValueOnce({
          id: 'conn-1',
          accessToken: 'encrypted:new',
          refreshToken: 'encrypted:r2',
          tokenExpiresAt: future(),
        });
      const refreshSpy = jest.spyOn(client, 'refreshAccessToken');

      await expect(client.getValidAccessToken('conn-1')).resolves.toBe('new');
      expect(refreshSpy).not.toHaveBeenCalled();
    });

    it('should retry once with the stored token when invalid_grant follows a concurrent rotation', async () => {
      mockPrisma.pontoConnection.findUnique
        .mockResolvedValueOnce({
          id: 'conn-1',
          accessToken: 'encrypted:a',
          refreshToken: 'encrypted:r1',
          tokenExpiresAt: past(),
        })
        .mockResolvedValueOnce({
          id: 'conn-1',
          accessToken: 'encrypted:a',
          refreshToken: 'encrypted:r1',
          tokenExpiresAt: past(),
        })
        .mockResolvedValueOnce({
          id: 'conn-1',
          accessToken: 'encrypted:a',
          refreshToken: 'encrypted:r2',
          tokenExpiresAt: past(),
        });
      const refreshSpy = jest
        .spyOn(client, 'refreshAccessToken')
        .mockRejectedValueOnce(new PontoApiError('POST', '/oauth2/token', 400, ['invalid_grant']))
        .mockResolvedValueOnce({ accessToken: 'a3', refreshToken: 'r3', expiresIn: 1800 });
      mockPrisma.pontoConnection.update.mockResolvedValue({});

      await expect(client.getValidAccessToken('conn-1')).resolves.toBe('a3');
      expect(refreshSpy.mock.calls.map((c) => c[0])).toEqual(['r1', 'r2']);
    });

    it('should report an invalid refresh token when the stored token did not change', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue({
        id: 'conn-1',
        accessToken: 'encrypted:a',
        refreshToken: 'encrypted:r1',
        tokenExpiresAt: past(),
      });
      jest
        .spyOn(client, 'refreshAccessToken')
        .mockRejectedValue(new PontoApiError('POST', '/oauth2/token', 400, ['invalid_grant']));

      await expect(client.getValidAccessToken('conn-1')).rejects.toBeInstanceOf(
        PontoRefreshTokenInvalidError,
      );
      expect(mockPrisma.pontoConnection.update).not.toHaveBeenCalled();
      expect(mockRedis.deleteIfEquals).toHaveBeenCalled();
    });

    it.each([
      ['invalid_client (wrong PONTO_CLIENT_SECRET)', 401, ['invalid_client']],
      ['a 400 without invalid_grant', 400, ['invalid_request']],
      ['a 401 without any code', 401, []],
    ])(
      'should rethrow %s as a normal error, not an invalid refresh token',
      async (_label, status, codes) => {
        mockPrisma.pontoConnection.findUnique.mockResolvedValue({
          id: 'conn-1',
          accessToken: 'encrypted:a',
          refreshToken: 'encrypted:r1',
          tokenExpiresAt: past(),
        });
        jest
          .spyOn(client, 'refreshAccessToken')
          .mockRejectedValue(new PontoApiError('POST', '/oauth2/token', status, codes));

        const result = client.getValidAccessToken('conn-1');
        await expect(result).rejects.toBeInstanceOf(PontoApiError);
        await expect(result).rejects.not.toBeInstanceOf(PontoRefreshTokenInvalidError);
        expect(mockPrisma.pontoConnection.update).not.toHaveBeenCalled();
      },
    );

    it('should rethrow non-auth errors without expiring', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue({
        id: 'conn-1',
        accessToken: 'encrypted:a',
        refreshToken: 'encrypted:r1',
        tokenExpiresAt: past(),
      });
      jest
        .spyOn(client, 'refreshAccessToken')
        .mockRejectedValue(new PontoApiError('POST', '/oauth2/token', 503, []));

      await expect(client.getValidAccessToken('conn-1')).rejects.toMatchObject({ status: 503 });
    });

    it('should refresh without the lock when Redis is down', async () => {
      mockRedis.setIfAbsent.mockRejectedValue(new Error('ECONNREFUSED'));
      mockPrisma.pontoConnection.findUnique.mockResolvedValue({
        id: 'conn-1',
        accessToken: 'encrypted:a',
        refreshToken: 'encrypted:r1',
        tokenExpiresAt: past(),
      });
      jest
        .spyOn(client, 'refreshAccessToken')
        .mockResolvedValue({ accessToken: 'a2', refreshToken: 'r2', expiresIn: 1800 });
      mockPrisma.pontoConnection.update.mockResolvedValue({});

      await expect(client.getValidAccessToken('conn-1')).resolves.toBe('a2');
    });
  });
});
