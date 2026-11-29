// Mock @react-pdf/renderer before any imports (pulled in via PaymentsService chain)
jest.mock('@react-pdf/renderer', () => ({
  StyleSheet: { create: (s: unknown) => s },
  Document: 'Document',
  Page: 'Page',
  View: 'View',
  Text: 'Text',
  Image: 'Image',
  renderToBuffer: jest.fn(),
}));

import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { Prisma } from '@opencoop/database';
import { PontoService, maskIban } from './ponto.service';
import { PontoApiError, PontoClient, PontoRefreshTokenInvalidError } from './ponto.client';
import { PrismaService } from '../../prisma/prisma.service';
import { BankMatchingService } from '../bank-import/bank-matching.service';
import { EmailService } from '../email/email.service';
import { AuditService } from '../audit/audit.service';
import { decryptField, encryptField } from '../../common/crypto/field-encryption';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

jest.mock('../../common/crypto/field-encryption', () => ({
  encryptField: jest.fn((v: string) => `encrypted:${v}`),
  decryptField: jest.fn((v: string) => v.replace('encrypted:', '')),
}));

process.env.PONTO_CLIENT_ID = 'test-client-id';
process.env.PONTO_CLIENT_SECRET = 'test-client-secret';
process.env.PONTO_REDIRECT_URI = 'https://example.com/callback';
process.env.FIELD_ENCRYPTION_KEY = 'a'.repeat(64);

const DAY = 24 * 60 * 60 * 1000;
const TEST_IBAN = 'BE68539007547034';
const TEST_NAME = 'Jan Peeters';
const TEST_REMITTANCE = 'Aandelen Jan Peeters +++090/9337/55493+++';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

function p2002(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

function txn(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tx-1',
    amount: 250,
    currency: 'EUR',
    remittanceInformation: '+++090/9337/55493+++',
    remittanceInformationType: 'structured',
    counterpartName: TEST_NAME,
    counterpartReference: TEST_IBAN,
    valueDate: '2026-11-28',
    executionDate: '2026-11-28',
    description: 'Share purchase',
    ...overrides,
  };
}

const accountCtx = {
  id: 'pa-1',
  coopId: 'coop-1',
  pontoAccountId: 'acc-1',
  autoMatchPayments: true,
  autoMatchRule: 'EXACT_REMAINING' as const,
};

function activeConnection(overrides: Record<string, unknown> = {}) {
  return {
    id: 'conn-1',
    coopId: 'coop-1',
    status: 'ACTIVE',
    pontoOrganizationId: 'org-1',
    accessToken: 'encrypted:access',
    refreshToken: 'encrypted:refresh',
    tokenExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
    authExpiresAt: new Date(Date.now() + 80 * DAY),
    expiryNotifiedAt: null,
    lastSyncAt: new Date(),
    bankName: null,
    createdAt: new Date(Date.now() - 100 * DAY),
    ...overrides,
  };
}

function pontoAccountRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pa-1',
    coopId: 'coop-1',
    connectionId: 'conn-1',
    pontoAccountId: 'acc-1',
    iban: TEST_IBAN,
    syncEnabled: true,
    revokedAt: null,
    connection: activeConnection(),
    coop: { pontoEnabled: true, autoMatchPayments: true, pontoAutoMatchRule: 'EXACT_REMAINING' },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

describe('PontoService', () => {
  let service: PontoService;
  let logSpies: jest.SpyInstance[];

  const mockPrisma = {
    coop: { findUnique: jest.fn(), update: jest.fn() },
    pontoConnection: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
    },
    pontoAccount: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    bankTransaction: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  };

  const mockPontoClient = {
    assertOAuthConfigured: jest.fn(),
    isConfigured: jest.fn(),
    generateAuthorizationUrl: jest.fn(),
    exchangeAuthorizationCode: jest.fn(),
    getUserInfo: jest.fn(),
    revokeRefreshToken: jest.fn(),
    deleteIntegration: jest.fn(),
    listAccounts: jest.fn(),
    getValidAccessToken: jest.fn(),
    getUpdatedTransactions: jest.fn(),
    listTransactions: jest.fn(),
  };

  const mockBankMatchingService = { matchTransaction: jest.fn() };
  const mockEmailService = { send: jest.fn() };
  const mockAuditService = {
    log: jest.fn(),
    diff: jest.fn((a: Record<string, unknown>, b: Record<string, unknown>) =>
      new AuditService(null as never).diff(a, b),
    ),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PontoService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: PontoClient, useValue: mockPontoClient },
        { provide: EmailService, useValue: mockEmailService },
        { provide: BankMatchingService, useValue: mockBankMatchingService },
        { provide: AuditService, useValue: mockAuditService },
      ],
    }).compile();

    service = module.get<PontoService>(PontoService);

    jest.resetAllMocks();
    (encryptField as jest.Mock).mockImplementation((v: string) => `encrypted:${v}`);
    (decryptField as jest.Mock).mockImplementation((v: string) => v.replace('encrypted:', ''));
    mockAuditService.diff.mockImplementation((a, b) => new AuditService(null as never).diff(a, b));
    mockPontoClient.isConfigured.mockReturnValue(true);
    mockPontoClient.getValidAccessToken.mockResolvedValue('valid-token');
    mockPontoClient.listAccounts.mockResolvedValue([]);
    mockPrisma.pontoAccount.updateMany.mockResolvedValue({ count: 0 });
    mockPrisma.pontoConnection.updateMany.mockResolvedValue({ count: 1 });
    mockBankMatchingService.matchTransaction.mockImplementation(
      (
        _coopId: string,
        transaction: { ogmCode: string | null },
        options: { allowCreate?: boolean },
      ) =>
        Promise.resolve(
          transaction.ogmCode && options?.allowCreate !== false
            ? {
                status: 'AUTO_MATCHED',
                linkedExisting: false,
                createdPayment: true,
                paymentId: 'pay-1',
                targetKind: 'registration',
                targetId: 'reg-1',
              }
            : {
                status: 'UNMATCHED',
                linkedExisting: false,
                createdPayment: false,
                unmatchedReason: 'NO_OGM',
              },
        ),
    );

    logSpies = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );
  });

  afterEach(() => {
    // No log line may carry the IBAN, the counterparty name or the remittance text.
    const logged = JSON.stringify(logSpies.map((spy) => spy.mock.calls));
    expect(logged).not.toContain(TEST_IBAN);
    expect(logged).not.toContain(TEST_NAME);
    expect(logged).not.toContain(TEST_REMITTANCE);
    logSpies.forEach((spy) => spy.mockRestore());
  });

  // -----------------------------------------------------------------------
  // initiateConnection / reauthorize
  // -----------------------------------------------------------------------

  describe('initiateConnection', () => {
    it('should throw NotFoundException if coop does not exist', async () => {
      mockPrisma.coop.findUnique.mockResolvedValue(null);
      await expect(service.initiateConnection('coop-1')).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if pontoEnabled is false', async () => {
      mockPrisma.coop.findUnique.mockResolvedValue({ id: 'coop-1', pontoEnabled: false });
      await expect(service.initiateConnection('coop-1')).rejects.toThrow(BadRequestException);
    });

    it('should throw if ACTIVE connection already exists', async () => {
      mockPrisma.coop.findUnique.mockResolvedValue({ id: 'coop-1', pontoEnabled: true });
      mockPrisma.pontoConnection.findUnique.mockResolvedValue({ id: 'conn-1', status: 'ACTIVE' });
      await expect(service.initiateConnection('coop-1')).rejects.toThrow(BadRequestException);
    });

    it('should refuse while a disconnect is pending', async () => {
      mockPrisma.coop.findUnique.mockResolvedValue({ id: 'coop-1', pontoEnabled: true });
      mockPrisma.pontoConnection.findUnique.mockResolvedValue({
        id: 'conn-1',
        status: 'DISCONNECT_PENDING',
      });
      await expect(service.initiateConnection('coop-1')).rejects.toThrow(BadRequestException);
      expect(mockPrisma.pontoConnection.update).not.toHaveBeenCalled();
    });

    it('should reuse an existing non-active row and store a hashed state', async () => {
      mockPrisma.coop.findUnique.mockResolvedValue({ id: 'coop-1', pontoEnabled: true });
      mockPrisma.pontoConnection.findUnique.mockResolvedValue({
        id: 'conn-old',
        status: 'EXPIRED',
      });
      mockPontoClient.generateAuthorizationUrl.mockReturnValue(
        'https://ponto.example.com/auth?state=test',
      );

      const result = await service.initiateConnection('coop-1');

      expect(mockPrisma.pontoConnection.delete).not.toHaveBeenCalled();
      expect(mockPrisma.pontoConnection.create).not.toHaveBeenCalled();
      const update = mockPrisma.pontoConnection.update.mock.calls[0][0];
      expect(update.where).toEqual({ id: 'conn-old' });
      const state = mockPontoClient.generateAuthorizationUrl.mock.calls[0][2];
      expect(update.data.oauthStateHash).toBe(sha256(state));
      expect(update.data.oauthCodeVerifier).toMatch(/^encrypted:/);
      expect(update.data.oauthStartedAt).toBeInstanceOf(Date);
      expect(update.data.status).toBeUndefined();
      expect(result).toEqual({ authorizationUrl: 'https://ponto.example.com/auth?state=test' });
    });

    it('should create a PENDING connection and return authorizationUrl', async () => {
      mockPrisma.coop.findUnique.mockResolvedValue({ id: 'coop-1', pontoEnabled: true });
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(null);
      mockPontoClient.generateAuthorizationUrl.mockReturnValue(
        'https://ponto.example.com/auth?state=abc',
      );

      const result = await service.initiateConnection('coop-1');

      expect(result.authorizationUrl).toBe('https://ponto.example.com/auth?state=abc');
      const data = mockPrisma.pontoConnection.create.mock.calls[0][0].data;
      expect(data).toEqual(
        expect.objectContaining({
          coopId: 'coop-1',
          status: 'PENDING',
          oauthStateHash: expect.any(String),
        }),
      );
      // No placeholder tokens any more.
      expect(data.accessToken).toBeUndefined();
      expect(data.refreshToken).toBeUndefined();
    });
  });

  describe('reauthorize', () => {
    it('should keep the row and its accounts, only changing the OAuth state', async () => {
      mockPrisma.coop.findUnique.mockResolvedValue({ id: 'coop-1', pontoEnabled: true });
      mockPrisma.pontoConnection.findUnique.mockResolvedValue({ id: 'conn-1', status: 'ACTIVE' });
      mockPontoClient.generateAuthorizationUrl.mockReturnValue(
        'https://ponto.example.com/auth?state=reauth',
      );

      const result = await service.reauthorize('coop-1');

      expect(result).toEqual({ authorizationUrl: 'https://ponto.example.com/auth?state=reauth' });
      expect(mockPrisma.pontoConnection.delete).not.toHaveBeenCalled();
      expect(mockPontoClient.revokeRefreshToken).not.toHaveBeenCalled();
      expect(mockPontoClient.deleteIntegration).not.toHaveBeenCalled();
      expect(Object.keys(mockPrisma.pontoConnection.update.mock.calls[0][0].data).sort()).toEqual([
        'oauthCodeVerifier',
        'oauthStartedAt',
        'oauthStateHash',
      ]);
    });
  });

  describe('PONTO_REDIRECT_URI configuration', () => {
    let originalRedirectUri: string | undefined;

    beforeEach(() => {
      originalRedirectUri = process.env.PONTO_REDIRECT_URI;
    });

    afterEach(() => {
      if (originalRedirectUri === undefined) delete process.env.PONTO_REDIRECT_URI;
      else process.env.PONTO_REDIRECT_URI = originalRedirectUri;
    });

    it('should fail loudly when PONTO_REDIRECT_URI is empty', async () => {
      process.env.PONTO_REDIRECT_URI = '';
      mockPrisma.coop.findUnique.mockResolvedValue({ id: 'coop-1', pontoEnabled: true });
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(null);

      await expect(service.initiateConnection('coop-1')).rejects.toThrow(
        ServiceUnavailableException,
      );
      await expect(service.initiateConnection('coop-1')).rejects.toThrow('PONTO_REDIRECT_URI');
    });

    // A server that cannot finish the handshake must not start it.
    it('should not touch the database when the redirect URI is missing', async () => {
      process.env.PONTO_REDIRECT_URI = '';
      mockPrisma.coop.findUnique.mockResolvedValue({ id: 'coop-1', pontoEnabled: true });
      mockPrisma.pontoConnection.findUnique.mockResolvedValue({
        id: 'conn-stale',
        status: 'PENDING',
      });

      await expect(service.initiateConnection('coop-1')).rejects.toThrow(
        ServiceUnavailableException,
      );

      expect(mockPrisma.pontoConnection.update).not.toHaveBeenCalled();
      expect(mockPrisma.pontoConnection.create).not.toHaveBeenCalled();
    });

    it('should not touch the database when the client credentials are missing', async () => {
      process.env.PONTO_REDIRECT_URI = 'https://opencoop.be/api/ponto/callback';
      mockPontoClient.assertOAuthConfigured.mockImplementationOnce(() => {
        throw new ServiceUnavailableException(
          'Ponto is not configured on this server: PONTO_CLIENT_ID is not set.',
        );
      });
      mockPrisma.coop.findUnique.mockResolvedValue({ id: 'coop-1', pontoEnabled: true });
      mockPrisma.pontoConnection.findUnique.mockResolvedValue({
        id: 'conn-stale',
        status: 'PENDING',
      });

      await expect(service.initiateConnection('coop-1')).rejects.toThrow('PONTO_CLIENT_ID');

      expect(mockPrisma.pontoConnection.update).not.toHaveBeenCalled();
      expect(mockPrisma.pontoConnection.create).not.toHaveBeenCalled();
    });

    it('should pass PONTO_REDIRECT_URI through unchanged', async () => {
      const redirectUri = 'https://opencoop.be/api/ponto/callback';
      process.env.PONTO_REDIRECT_URI = redirectUri;
      mockPrisma.coop.findUnique.mockResolvedValue({ id: 'coop-1', pontoEnabled: true });
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(null);
      mockPontoClient.generateAuthorizationUrl.mockReturnValue('https://ponto.example.com/auth');

      await service.initiateConnection('coop-1');

      expect(mockPontoClient.generateAuthorizationUrl.mock.calls[0][0]).toBe(redirectUri);
    });
  });

  // -----------------------------------------------------------------------
  // OAuth callback
  // -----------------------------------------------------------------------

  describe('handleCallbackByState', () => {
    const pending = (overrides: Record<string, unknown> = {}) => ({
      id: 'conn-match',
      coopId: 'coop-1',
      status: 'PENDING',
      pontoOrganizationId: null,
      oauthStateHash: sha256('matching-state'),
      oauthCodeVerifier: 'encrypted:verifier-correct',
      oauthStartedAt: new Date(),
      ...overrides,
    });

    beforeEach(() => {
      mockPontoClient.exchangeAuthorizationCode.mockResolvedValue({
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
        expiresIn: 1800,
      });
      mockPontoClient.getUserInfo.mockResolvedValue({ organizationId: 'org-1' });
      mockPrisma.pontoConnection.updateMany.mockResolvedValue({ count: 1 });
    });

    it('should look up the connection by state hash, store the org id and activate it', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(pending());

      const coopId = await service.handleCallbackByState('auth-code', 'matching-state');

      expect(coopId).toBe('coop-1');
      expect(mockPrisma.pontoConnection.findUnique).toHaveBeenCalledWith({
        where: { oauthStateHash: sha256('matching-state') },
      });
      expect(mockPrisma.pontoConnection.updateMany).toHaveBeenCalledWith({
        where: { id: 'conn-match', oauthStateHash: sha256('matching-state') },
        data: { oauthStateHash: null, oauthCodeVerifier: null, oauthStartedAt: null },
      });
      expect(mockPontoClient.exchangeAuthorizationCode).toHaveBeenCalledWith(
        'auth-code',
        'verifier-correct',
        'https://example.com/callback',
      );
      expect(mockPontoClient.getUserInfo).toHaveBeenCalledWith('new-access');
      const update = mockPrisma.pontoConnection.update.mock.calls[0][0];
      expect(update.where).toEqual({ id: 'conn-match' });
      expect(update.data).toEqual(
        expect.objectContaining({
          accessToken: 'encrypted:new-access',
          refreshToken: 'encrypted:new-refresh',
          pontoOrganizationId: 'org-1',
          status: 'ACTIVE',
          lastRefreshAt: expect.any(Date),
          authExpiresAt: expect.any(Date),
        }),
      );
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PONTO_CONNECT',
          entityId: 'conn-match',
          coopId: 'coop-1',
        }),
      );
    });

    it('should throw when no connection has this state', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(null);
      await expect(service.handleCallbackByState('auth-code', 'unknown')).rejects.toThrow(
        BadRequestException,
      );
      expect(mockPontoClient.exchangeAuthorizationCode).not.toHaveBeenCalled();
    });

    it('should reject a state older than one hour', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(
        pending({ oauthStartedAt: new Date(Date.now() - 2 * 60 * 60 * 1000) }),
      );
      await expect(service.handleCallbackByState('auth-code', 'matching-state')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should reject a state consumed by a concurrent callback', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(pending());
      mockPrisma.pontoConnection.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.handleCallbackByState('auth-code', 'matching-state')).rejects.toThrow(
        BadRequestException,
      );
      expect(mockPontoClient.exchangeAuthorizationCode).not.toHaveBeenCalled();
    });

    it('should revoke the fresh refresh token and fail when userinfo fails', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(pending());
      mockPontoClient.getUserInfo.mockRejectedValue(new PontoApiError('GET', '/userinfo', 500, []));

      await expect(service.handleCallbackByState('auth-code', 'matching-state')).rejects.toThrow();

      expect(mockPontoClient.revokeRefreshToken).toHaveBeenCalledWith('new-refresh');
      expect(mockPrisma.pontoConnection.update).not.toHaveBeenCalled();
    });

    it('should store all accounts and refuse one attached to another coop', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(pending());
      mockPontoClient.listAccounts.mockResolvedValue([
        { id: 'acc-1', iban: TEST_IBAN, currency: 'EUR', description: 'Current' },
        { id: 'acc-2', iban: null, currency: 'EUR', description: 'Savings' },
        { id: 'acc-foreign', iban: null, currency: 'EUR', description: 'Other' },
      ]);
      mockPrisma.pontoAccount.findUnique.mockImplementation(({ where }) =>
        Promise.resolve(
          where.pontoAccountId === 'acc-foreign'
            ? { id: 'pa-x', coopId: 'coop-2', pontoAccountId: 'acc-foreign' }
            : null,
        ),
      );

      await service.handleCallbackByState('auth-code', 'matching-state');

      const created = mockPrisma.pontoAccount.create.mock.calls.map((c) => c[0].data);
      expect(created).toEqual([
        expect.objectContaining({
          coopId: 'coop-1',
          connectionId: 'conn-match',
          pontoAccountId: 'acc-1',
          iban: TEST_IBAN,
        }),
        expect.objectContaining({
          coopId: 'coop-1',
          connectionId: 'conn-match',
          pontoAccountId: 'acc-2',
        }),
      ]);
      expect(mockPrisma.pontoAccount.update).not.toHaveBeenCalled();
      expect(mockPrisma.pontoAccount.updateMany).toHaveBeenCalledWith({
        where: {
          connectionId: 'conn-match',
          revokedAt: null,
          pontoAccountId: { notIn: ['acc-1', 'acc-2'] },
        },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it('should revoke the old integration when a different organisation consents', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(
        pending({ status: 'EXPIRED', pontoOrganizationId: 'org-old' }),
      );
      mockPontoClient.getUserInfo.mockResolvedValue({ organizationId: 'org-new' });
      mockPontoClient.deleteIntegration.mockResolvedValue({ alreadyGone: false });

      await service.handleCallbackByState('auth-code', 'matching-state');

      expect(mockPontoClient.deleteIntegration).toHaveBeenCalledWith('org-old');
      expect(mockPrisma.pontoConnection.update.mock.calls[0][0].data.pontoOrganizationId).toBe(
        'org-new',
      );
    });

    it('should keep the old organisation for retry when its integration delete fails', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(
        pending({ status: 'ACTIVE', pontoOrganizationId: 'org-old' }),
      );
      mockPontoClient.getUserInfo.mockResolvedValue({ organizationId: 'org-new' });
      mockPontoClient.deleteIntegration.mockRejectedValue(new Error('down'));

      await service.handleCallbackByState('auth-code', 'matching-state');

      const data = mockPrisma.pontoConnection.update.mock.calls[0][0].data;
      expect(data.pontoOrganizationId).toBe('org-new');
      expect(data.pendingRevokeOrganizationId).toBe('org-old');
      expect(data.status).toBe('ACTIVE');
    });

    it('should clear a pending previous organisation that consents again, without deleting it', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(
        pending({
          status: 'ACTIVE',
          pontoOrganizationId: 'org-new',
          pendingRevokeOrganizationId: 'org-old',
        }),
      );
      mockPontoClient.getUserInfo.mockResolvedValue({ organizationId: 'org-old' });
      mockPontoClient.deleteIntegration.mockResolvedValue({ alreadyGone: false });

      await service.handleCallbackByState('auth-code', 'matching-state');

      expect(mockPontoClient.deleteIntegration).toHaveBeenCalledTimes(1);
      expect(mockPontoClient.deleteIntegration).toHaveBeenCalledWith('org-new');
      const data = mockPrisma.pontoConnection.update.mock.calls[0][0].data;
      expect(data.pontoOrganizationId).toBe('org-old');
      expect(data.pendingRevokeOrganizationId).toBeNull();
    });

    it('should refuse an organisation already connected to another coop, revoking nothing', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(pending());
      mockPrisma.pontoConnection.findFirst.mockResolvedValue({ id: 'conn-other-coop' });

      await expect(service.handleCallbackByState('auth-code', 'matching-state')).rejects.toThrow(
        'already connected to another cooperative',
      );

      expect(mockPrisma.pontoConnection.findFirst).toHaveBeenCalledWith({
        where: { pontoOrganizationId: 'org-1', coopId: { not: 'coop-1' } },
        select: { id: true },
      });
      expect(mockPrisma.pontoConnection.delete).toHaveBeenCalledWith({
        where: { id: 'conn-match' },
      });
      expect(mockPrisma.pontoConnection.update).not.toHaveBeenCalled();
      expect(mockPontoClient.revokeRefreshToken).not.toHaveBeenCalled();
      expect(mockPontoClient.deleteIntegration).not.toHaveBeenCalled();
      expect(mockPontoClient.listAccounts).not.toHaveBeenCalled();
    });

    it("should keep an existing row unchanged when its reauth picks another coop's organisation", async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(
        pending({ status: 'EXPIRED', pontoOrganizationId: 'org-old' }),
      );
      mockPrisma.pontoConnection.findFirst.mockResolvedValue({ id: 'conn-other-coop' });

      await expect(service.handleCallbackByState('auth-code', 'matching-state')).rejects.toThrow(
        BadRequestException,
      );
      expect(mockPrisma.pontoConnection.delete).not.toHaveBeenCalled();
      expect(mockPrisma.pontoConnection.update).not.toHaveBeenCalled();
      expect(mockPontoClient.deleteIntegration).not.toHaveBeenCalled();
    });

    it('should keep the fresh refresh token as DISCONNECT_PENDING when userinfo and its revoke both fail', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(pending());
      mockPontoClient.getUserInfo.mockRejectedValue(new PontoApiError('GET', '/userinfo', 500, []));
      mockPontoClient.revokeRefreshToken.mockRejectedValue(
        new PontoApiError('POST', '/oauth2/revoke', 503, []),
      );

      await expect(service.handleCallbackByState('auth-code', 'matching-state')).rejects.toThrow();

      expect(mockPrisma.pontoConnection.update).toHaveBeenCalledWith({
        where: { id: 'conn-match' },
        data: {
          status: 'DISCONNECT_PENDING',
          refreshToken: 'encrypted:new-refresh',
          accessToken: null,
          tokenExpiresAt: null,
          revokeAttemptedAt: expect.any(Date),
        },
      });
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'PONTO_DISCONNECT_PENDING', entityId: 'conn-match' }),
      );
    });

    it('should not break a connection that serves an organisation when userinfo and revoke fail', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(
        pending({ status: 'ACTIVE', pontoOrganizationId: 'org-1' }),
      );
      mockPontoClient.getUserInfo.mockRejectedValue(new PontoApiError('GET', '/userinfo', 500, []));
      mockPontoClient.revokeRefreshToken.mockRejectedValue(
        new PontoApiError('POST', '/oauth2/revoke', 503, []),
      );

      await expect(service.handleCallbackByState('auth-code', 'matching-state')).rejects.toThrow();
      expect(mockPrisma.pontoConnection.update).not.toHaveBeenCalled();
    });
  });

  // -----------------------------------------------------------------------
  // disconnect
  // -----------------------------------------------------------------------

  describe('disconnect', () => {
    it('should delete the integration by organisation id and delete the row', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(activeConnection());
      mockPontoClient.deleteIntegration.mockResolvedValue({ alreadyGone: false });

      await expect(service.disconnect('coop-1', 'user-1')).resolves.toEqual({
        pendingRevoke: false,
      });

      expect(mockPontoClient.deleteIntegration).toHaveBeenCalledWith('org-1');
      expect(mockPontoClient.revokeRefreshToken).not.toHaveBeenCalled();
      expect(mockPrisma.pontoConnection.delete).toHaveBeenCalledWith({ where: { id: 'conn-1' } });
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'PONTO_DISCONNECT', actorId: 'user-1' }),
      );
    });

    it('should count a 404 (already gone) as success', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(activeConnection());
      mockPontoClient.deleteIntegration.mockResolvedValue({ alreadyGone: true });

      await expect(service.disconnect('coop-1')).resolves.toEqual({ pendingRevoke: false });
      expect(mockPrisma.pontoConnection.delete).toHaveBeenCalled();
    });

    it('should keep the row as DISCONNECT_PENDING when the revoke fails', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(activeConnection());
      mockPontoClient.deleteIntegration.mockRejectedValue(
        new PontoApiError('DELETE', '/organizations/{organizationId}/integration', 503, []),
      );

      await expect(service.disconnect('coop-1', 'user-1')).resolves.toEqual({
        pendingRevoke: true,
      });

      expect(mockPrisma.pontoConnection.delete).not.toHaveBeenCalled();
      expect(mockPrisma.pontoConnection.update).toHaveBeenCalledWith({
        where: { id: 'conn-1' },
        data: expect.objectContaining({
          status: 'DISCONNECT_PENDING',
          revokeAttemptedAt: expect.any(Date),
        }),
      });
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'PONTO_DISCONNECT_PENDING', actorId: 'user-1' }),
      );
    });

    it('should revoke the refresh token of a legacy row without an organisation id', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(
        activeConnection({ pontoOrganizationId: null, refreshToken: 'encrypted:legacy-refresh' }),
      );
      mockPontoClient.revokeRefreshToken.mockResolvedValue(undefined);

      await expect(service.disconnect('coop-1')).resolves.toEqual({ pendingRevoke: false });

      expect(mockPontoClient.revokeRefreshToken).toHaveBeenCalledWith('legacy-refresh');
      expect(mockPontoClient.deleteIntegration).not.toHaveBeenCalled();
      expect(mockPrisma.pontoConnection.delete).toHaveBeenCalled();
    });

    it('should delete a PENDING row without calling Ponto', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue({
        id: 'conn-1',
        coopId: 'coop-1',
        status: 'PENDING',
        pontoOrganizationId: null,
        refreshToken: 'encrypted:legacy-state',
      });

      await expect(service.disconnect('coop-1')).resolves.toEqual({ pendingRevoke: false });
      expect(mockPontoClient.revokeRefreshToken).not.toHaveBeenCalled();
      expect(mockPontoClient.deleteIntegration).not.toHaveBeenCalled();
      expect(mockPrisma.pontoConnection.delete).toHaveBeenCalled();
    });

    it('should also revoke a previous organisation kept for retry', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(
        activeConnection({ pendingRevokeOrganizationId: 'org-old' }),
      );
      mockPontoClient.deleteIntegration.mockResolvedValue({ alreadyGone: false });

      await expect(service.disconnect('coop-1')).resolves.toEqual({ pendingRevoke: false });

      expect(mockPontoClient.deleteIntegration.mock.calls.map((c) => c[0])).toEqual([
        'org-old',
        'org-1',
      ]);
      expect(mockPrisma.pontoConnection.delete).toHaveBeenCalled();
    });

    it('should stay pending when only the previous organisation delete fails', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(
        activeConnection({ pendingRevokeOrganizationId: 'org-old' }),
      );
      mockPontoClient.deleteIntegration.mockImplementation(async (org: string) => {
        if (org === 'org-old') throw new Error('down');
        return { alreadyGone: false };
      });

      await expect(service.disconnect('coop-1')).resolves.toEqual({ pendingRevoke: true });
      expect(mockPrisma.pontoConnection.delete).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException if no connection exists', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(null);
      await expect(service.disconnect('coop-1')).rejects.toThrow(NotFoundException);
    });
  });

  describe('markIntegrationRevoked', () => {
    it('should mark ACTIVE connections of the organisation REVOKED with an audit entry', async () => {
      mockPrisma.pontoConnection.findMany.mockResolvedValue([activeConnection()]);

      await service.markIntegrationRevoked('org-1');

      expect(mockPrisma.pontoConnection.findMany).toHaveBeenCalledWith({
        where: { pontoOrganizationId: 'org-1' },
      });
      expect(mockPrisma.pontoConnection.update).toHaveBeenCalledWith({
        where: { id: 'conn-1' },
        data: { status: 'REVOKED' },
      });
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'PONTO_REVOKED' }),
      );
    });

    it('should finish a pending disconnect', async () => {
      mockPrisma.pontoConnection.findMany.mockResolvedValue([
        activeConnection({ status: 'DISCONNECT_PENDING' }),
      ]);

      await service.markIntegrationRevoked('org-1');

      expect(mockPrisma.pontoConnection.delete).toHaveBeenCalledWith({ where: { id: 'conn-1' } });
    });
  });

  // -----------------------------------------------------------------------
  // processTransaction
  // -----------------------------------------------------------------------

  describe('processTransaction', () => {
    const run = (
      t: Record<string, unknown>,
      event: 'created' | 'updated' = 'created',
      ctx = accountCtx,
    ) => (service as any).processTransaction(t, ctx, event);

    it('should skip a transaction already stored (lookup path)', async () => {
      mockPrisma.bankTransaction.findUnique.mockResolvedValue({
        id: 'bt-existing',
        coopId: 'coop-1',
        matchStatus: 'AUTO_MATCHED',
        matchedPayment: { id: 'pay-1' },
      });

      await expect(run(txn())).resolves.toBe('duplicate');
      expect(mockPrisma.bankTransaction.create).not.toHaveBeenCalled();
      expect(mockBankMatchingService.matchTransaction).not.toHaveBeenCalled();
    });

    it('should create the row with the account and match it with the coop rule', async () => {
      mockPrisma.bankTransaction.findUnique.mockResolvedValue(null);
      mockPrisma.bankTransaction.create.mockResolvedValue({ id: 'bt-1' });

      await expect(run(txn())).resolves.toBe('created');

      expect(mockPrisma.bankTransaction.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          coopId: 'coop-1',
          pontoAccountRowId: 'pa-1',
          pontoTransactionId: 'tx-1',
          amount: 250,
          ogmCode: '+++090/9337/55493+++',
          matchStatus: 'UNMATCHED',
        }),
        select: { id: true },
      });
      expect(mockBankMatchingService.matchTransaction).toHaveBeenCalledWith(
        'coop-1',
        expect.objectContaining({ id: 'bt-1', amount: 250, ogmCode: '+++090/9337/55493+++' }),
        { allowCreate: true, rule: 'EXACT_REMAINING' },
      );
    });

    it('should store outgoing amounts IGNORED without matching', async () => {
      mockPrisma.bankTransaction.findUnique.mockResolvedValue(null);
      mockPrisma.bankTransaction.create.mockResolvedValue({ id: 'bt-out' });

      await run(txn({ id: 'tx-out', amount: -50 }));

      expect(mockPrisma.bankTransaction.create.mock.calls[0][0].data.matchStatus).toBe('IGNORED');
      expect(mockBankMatchingService.matchTransaction).not.toHaveBeenCalled();
    });

    it('should pass null OGM for unstructured text without a code', async () => {
      mockPrisma.bankTransaction.findUnique.mockResolvedValue(null);
      mockPrisma.bankTransaction.create.mockResolvedValue({ id: 'bt-2' });

      await run(txn({ id: 'tx-2', remittanceInformation: 'Random payment' }));

      expect(mockPrisma.bankTransaction.create.mock.calls[0][0].data.ogmCode).toBeNull();
      expect(mockBankMatchingService.matchTransaction).toHaveBeenCalledWith(
        'coop-1',
        expect.objectContaining({ ogmCode: null }),
        expect.anything(),
      );
    });

    it('should accept the ***…*** OGM notation in unstructured remittance text', async () => {
      mockPrisma.bankTransaction.findUnique.mockResolvedValue(null);
      mockPrisma.bankTransaction.create.mockResolvedValue({ id: 'bt-stars' });

      await run(txn({ remittanceInformation: 'aandelen ***090/9337/55493***' }));

      expect(mockBankMatchingService.matchTransaction).toHaveBeenCalledWith(
        'coop-1',
        expect.objectContaining({ ogmCode: '+++090/9337/55493+++' }),
        expect.anything(),
      );
    });

    it('should reject an OGM with an invalid check digit', async () => {
      mockPrisma.bankTransaction.findUnique.mockResolvedValue(null);
      mockPrisma.bankTransaction.create.mockResolvedValue({ id: 'bt-invalid' });

      await run(txn({ remittanceInformation: '+++090/9337/55494+++' }));

      expect(mockPrisma.bankTransaction.create.mock.calls[0][0].data.ogmCode).toBeNull();
    });

    it('should pass allowCreate=false and the ANY_AMOUNT rule from the coop', async () => {
      mockPrisma.bankTransaction.findUnique.mockResolvedValue(null);
      mockPrisma.bankTransaction.create.mockResolvedValue({ id: 'bt-3' });

      await run(txn(), 'created', {
        ...accountCtx,
        autoMatchPayments: false,
        autoMatchRule: 'ANY_AMOUNT' as never,
      });

      expect(mockBankMatchingService.matchTransaction).toHaveBeenCalledWith(
        'coop-1',
        expect.anything(),
        { allowCreate: false, rule: 'ANY_AMOUNT' },
      );
      expect(mockAuditService.log).not.toHaveBeenCalled();
    });

    it('should treat a P2002 on insert as a duplicate (race with the poll)', async () => {
      mockPrisma.bankTransaction.findUnique.mockResolvedValue(null);
      mockPrisma.bankTransaction.create.mockRejectedValue(p2002());

      await expect(run(txn())).resolves.toBe('duplicate');
      expect(mockBankMatchingService.matchTransaction).not.toHaveBeenCalled();
    });

    it('should never touch a row stored for another coop', async () => {
      mockPrisma.bankTransaction.findUnique.mockResolvedValue({
        id: 'bt-other',
        coopId: 'coop-2',
        matchStatus: 'UNMATCHED',
        matchedPayment: null,
      });

      await expect(run(txn(), 'updated')).resolves.toBe('skipped');
      expect(mockPrisma.bankTransaction.update).not.toHaveBeenCalled();
      expect(mockBankMatchingService.matchTransaction).not.toHaveBeenCalled();
    });

    it('should refresh and rematch an UNMATCHED row without payment on transactionsUpdated', async () => {
      mockPrisma.bankTransaction.findUnique.mockResolvedValue({
        id: 'bt-1',
        coopId: 'coop-1',
        matchStatus: 'UNMATCHED',
        matchedPayment: null,
      });

      mockPrisma.bankTransaction.updateMany.mockResolvedValue({ count: 1 });

      await expect(run(txn({ amount: 300 }), 'updated')).resolves.toBe('refreshed');

      expect(mockPrisma.bankTransaction.updateMany).toHaveBeenCalledWith({
        where: { id: 'bt-1', matchStatus: 'UNMATCHED', matchedPayment: { is: null } },
        data: expect.objectContaining({ amount: 300, ogmCode: '+++090/9337/55493+++' }),
      });
      expect(mockPrisma.bankTransaction.update).not.toHaveBeenCalled();
      expect(mockBankMatchingService.matchTransaction).toHaveBeenCalledTimes(1);
    });

    it('should skip the rematch when the row was matched between read and refresh', async () => {
      mockPrisma.bankTransaction.findUnique.mockResolvedValue({
        id: 'bt-1',
        coopId: 'coop-1',
        matchStatus: 'UNMATCHED',
        matchedPayment: null,
      });
      mockPrisma.bankTransaction.updateMany.mockResolvedValue({ count: 0 });

      await expect(run(txn({ amount: 300 }), 'updated')).resolves.toBe('duplicate');
      expect(mockBankMatchingService.matchTransaction).not.toHaveBeenCalled();
    });

    it.each([
      ['AUTO_MATCHED', null],
      ['IGNORED', null],
      ['UNMATCHED', { id: 'pay-1' }],
    ])(
      'should not touch a %s row (payment %j) on transactionsUpdated',
      async (matchStatus, matchedPayment) => {
        mockPrisma.bankTransaction.findUnique.mockResolvedValue({
          id: 'bt-1',
          coopId: 'coop-1',
          matchStatus,
          matchedPayment,
        });

        await expect(run(txn(), 'updated')).resolves.toBe('duplicate');
        expect(mockPrisma.bankTransaction.update).not.toHaveBeenCalled();
        expect(mockPrisma.bankTransaction.updateMany).not.toHaveBeenCalled();
        expect(mockBankMatchingService.matchTransaction).not.toHaveBeenCalled();
      },
    );

    it('should audit an auto-match with ids and amount only', async () => {
      mockPrisma.bankTransaction.findUnique.mockResolvedValue(null);
      mockPrisma.bankTransaction.create.mockResolvedValue({ id: 'bt-1' });

      await run(txn({ remittanceInformation: TEST_REMITTANCE }));

      expect(mockAuditService.log).toHaveBeenCalledTimes(1);
      const entry = mockAuditService.log.mock.calls[0][0];
      expect(entry).toEqual(
        expect.objectContaining({
          coopId: 'coop-1',
          entity: 'BankTransaction',
          entityId: 'bt-1',
          action: 'PONTO_AUTO_MATCH',
        }),
      );
      expect(entry.actorId).toBeUndefined();
      expect(entry.changes).toEqual(
        expect.arrayContaining([
          { field: 'matchStatus', oldValue: 'UNMATCHED', newValue: 'AUTO_MATCHED' },
          { field: 'paymentId', oldValue: null, newValue: 'pay-1' },
          { field: 'amount', oldValue: null, newValue: 250 },
          { field: 'rule', oldValue: null, newValue: 'EXACT_REMAINING' },
          { field: 'targetKind', oldValue: null, newValue: 'registration' },
          { field: 'targetId', oldValue: null, newValue: 'reg-1' },
          { field: 'source', oldValue: null, newValue: 'PONTO' },
          { field: 'linkedExisting', oldValue: null, newValue: false },
        ]),
      );
      const serialized = JSON.stringify(mockAuditService.log.mock.calls);
      expect(serialized).not.toContain(TEST_IBAN);
      expect(serialized).not.toContain(TEST_NAME);
      expect(serialized).not.toContain(TEST_REMITTANCE);
    });
  });

  // -----------------------------------------------------------------------
  // processNewTransactions (webhook job)
  // -----------------------------------------------------------------------

  describe('processNewTransactions', () => {
    it('should list the account transactions for transactionsCreated and store them in its coop', async () => {
      mockPrisma.pontoAccount.findUnique.mockResolvedValue(pontoAccountRow());
      mockPontoClient.listTransactions.mockResolvedValue([
        txn({ id: 'tx-in' }),
        txn({ id: 'tx-out', amount: -50 }),
      ]);
      mockPrisma.bankTransaction.findUnique.mockResolvedValue(null);
      mockPrisma.bankTransaction.create.mockResolvedValue({ id: 'bt-new' });

      await service.processNewTransactions('sync-1', 'acc-1', 'org-1', 'created');

      expect(mockPrisma.pontoAccount.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { pontoAccountId: 'acc-1' } }),
      );
      expect(mockPontoClient.getValidAccessToken).toHaveBeenCalledWith('conn-1');
      expect(mockPontoClient.listTransactions).toHaveBeenCalledWith('valid-token', 'acc-1', {
        since: expect.any(Date),
        maxPages: 20,
      });
      const coops = mockPrisma.bankTransaction.create.mock.calls.map((c) => c[0].data.coopId);
      expect(coops).toEqual(['coop-1', 'coop-1']);
      expect(mockPrisma.pontoAccount.update).toHaveBeenCalledWith({
        where: { id: 'pa-1' },
        data: { lastSyncAt: expect.any(Date) },
      });
      expect(mockPrisma.pontoConnection.update).toHaveBeenCalledWith({
        where: { id: 'conn-1' },
        data: { lastSyncAt: expect.any(Date) },
      });
    });

    it('should read updated-transactions for transactionsUpdated', async () => {
      mockPrisma.pontoAccount.findUnique.mockResolvedValue(pontoAccountRow());
      mockPontoClient.getUpdatedTransactions.mockResolvedValue([]);

      await service.processNewTransactions('sync-9', 'acc-1', 'org-1', 'updated');

      expect(mockPontoClient.getUpdatedTransactions).toHaveBeenCalledWith('valid-token', 'sync-9');
      expect(mockPontoClient.listTransactions).not.toHaveBeenCalled();
    });

    it('should process nothing for an organisation id that does not match', async () => {
      mockPrisma.pontoAccount.findUnique.mockResolvedValue(pontoAccountRow());

      await service.processNewTransactions('sync-1', 'acc-1', 'org-attacker', 'created');

      expect(mockPontoClient.getValidAccessToken).not.toHaveBeenCalled();
      expect(mockPrisma.bankTransaction.create).not.toHaveBeenCalled();
    });

    it.each([
      ['an unknown account', null],
      [
        'an inactive connection',
        pontoAccountRow({ connection: activeConnection({ status: 'EXPIRED' }) }),
      ],
      [
        'a coop without Ponto',
        pontoAccountRow({
          coop: {
            pontoEnabled: false,
            autoMatchPayments: true,
            pontoAutoMatchRule: 'EXACT_REMAINING',
          },
        }),
      ],
      ['a sync-disabled account', pontoAccountRow({ syncEnabled: false })],
      ['a revoked account', pontoAccountRow({ revokedAt: new Date() })],
    ])('should stop without processing for %s', async (_label, row) => {
      mockPrisma.pontoAccount.findUnique.mockResolvedValue(row);

      await expect(
        service.processNewTransactions('sync-1', 'acc-1', 'org-1'),
      ).resolves.toBeUndefined();

      expect(mockPontoClient.getValidAccessToken).not.toHaveBeenCalled();
      expect(mockPrisma.bankTransaction.create).not.toHaveBeenCalled();
    });

    it('should mark the connection EXPIRED when the refresh token is rejected', async () => {
      mockPrisma.pontoAccount.findUnique.mockResolvedValue(pontoAccountRow());
      mockPontoClient.getValidAccessToken.mockRejectedValue(
        new PontoRefreshTokenInvalidError('conn-1'),
      );
      mockPrisma.pontoConnection.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.pontoConnection.findUnique.mockResolvedValue({
        ...activeConnection({ status: 'EXPIRED' }),
        coop: { name: 'Coop', admins: [{ id: 'adm-1', user: { email: 'admin@test.example' } }] },
        accounts: [{ iban: TEST_IBAN }],
      });

      await service.processNewTransactions('sync-1', 'acc-1', 'org-1');

      expect(mockPrisma.pontoConnection.updateMany).toHaveBeenCalledWith({
        where: { id: 'conn-1', status: 'ACTIVE' },
        data: { status: 'EXPIRED' },
      });
      expect(mockEmailService.send).toHaveBeenCalledTimes(1);
      expect(mockEmailService.send.mock.calls[0][0].templateData.daysRemaining).toBe(0);
      expect(mockPontoClient.listTransactions).not.toHaveBeenCalled();
    });
  });

  // -----------------------------------------------------------------------
  // pollTransactions
  // -----------------------------------------------------------------------

  describe('pollTransactions', () => {
    it('should be idle when Ponto is not configured', async () => {
      mockPontoClient.isConfigured.mockReturnValue(false);

      await service.pollTransactions();

      expect(mockPrisma.pontoAccount.findMany).not.toHaveBeenCalled();
      expect(mockPontoClient.getValidAccessToken).not.toHaveBeenCalled();
    });

    it('should only select synced accounts of ACTIVE connections on pontoEnabled coops, and be idle without any', async () => {
      mockPrisma.pontoAccount.findMany.mockResolvedValue([]);

      await service.pollTransactions();

      expect(mockPrisma.pontoAccount.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            syncEnabled: true,
            revokedAt: null,
            connection: { status: 'ACTIVE' },
            coop: { pontoEnabled: true },
          },
        }),
      );
      expect(mockPontoClient.getValidAccessToken).not.toHaveBeenCalled();
      expect(mockPontoClient.listTransactions).not.toHaveBeenCalled();
    });

    it('should list each account with the lookback window and process its transactions', async () => {
      process.env.PONTO_POLL_LOOKBACK_DAYS = '3';
      mockPrisma.pontoAccount.findMany.mockResolvedValue([
        pontoAccountRow(),
        pontoAccountRow({ id: 'pa-2', pontoAccountId: 'acc-2' }),
      ]);
      mockPontoClient.listTransactions.mockResolvedValue([]);

      const before = Date.now();
      await service.pollTransactions();
      delete process.env.PONTO_POLL_LOOKBACK_DAYS;

      expect(mockPontoClient.getValidAccessToken).toHaveBeenCalledTimes(1);
      expect(mockPontoClient.listTransactions).toHaveBeenCalledTimes(2);
      const since: Date = mockPontoClient.listTransactions.mock.calls[0][2].since;
      expect(before - since.getTime()).toBeGreaterThanOrEqual(3 * DAY - 1000);
      expect(before - since.getTime()).toBeLessThan(3 * DAY + 1000);
      expect(mockPontoClient.listTransactions.mock.calls[0][2].maxPages).toBe(20);
    });

    it('should process a transaction seen by the webhook and the poll only once', async () => {
      // Webhook first: inserted and matched.
      mockPrisma.pontoAccount.findUnique.mockResolvedValue(pontoAccountRow());
      mockPontoClient.listTransactions.mockResolvedValue([txn({ id: 'tx-shared' })]);
      mockPrisma.bankTransaction.findUnique.mockResolvedValueOnce(null);
      mockPrisma.bankTransaction.create.mockResolvedValueOnce({ id: 'bt-shared' });
      await service.processNewTransactions('sync-1', 'acc-1', 'org-1', 'created');

      // Poll: the lookup now finds the row.
      mockPrisma.pontoAccount.findMany.mockResolvedValue([pontoAccountRow()]);
      mockPrisma.bankTransaction.findUnique.mockResolvedValueOnce({
        id: 'bt-shared',
        coopId: 'coop-1',
        matchStatus: 'AUTO_MATCHED',
        matchedPayment: { id: 'pay-1' },
      });
      await service.pollTransactions();

      // A concurrent copy passes the lookup but loses the insert race.
      mockPrisma.bankTransaction.findUnique.mockResolvedValueOnce(null);
      mockPrisma.bankTransaction.create.mockRejectedValueOnce(p2002());
      await service.pollTransactions();

      expect(mockPrisma.bankTransaction.create).toHaveBeenCalledTimes(2);
      expect(mockBankMatchingService.matchTransaction).toHaveBeenCalledTimes(1);
    });

    it('should continue with other accounts when one fails', async () => {
      mockPrisma.pontoAccount.findMany.mockResolvedValue([
        pontoAccountRow(),
        pontoAccountRow({ id: 'pa-2', pontoAccountId: 'acc-2' }),
      ]);
      mockPontoClient.listTransactions
        .mockRejectedValueOnce(new PontoApiError('GET', '/accounts/{id}/transactions', 500, []))
        .mockResolvedValueOnce([]);

      await expect(service.pollTransactions()).resolves.toBeUndefined();
      expect(mockPontoClient.listTransactions).toHaveBeenCalledTimes(2);
    });
  });

  // -----------------------------------------------------------------------
  // Settings, accounts, status
  // -----------------------------------------------------------------------

  describe('setAccountSyncEnabled', () => {
    it('should 404 for an account of another coop', async () => {
      mockPrisma.pontoAccount.findFirst.mockResolvedValue(null);

      await expect(
        service.setAccountSyncEnabled('coop-1', 'pa-other', false, 'user-1'),
      ).rejects.toThrow(NotFoundException);
      expect(mockPrisma.pontoAccount.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'pa-other', coopId: 'coop-1' } }),
      );
      expect(mockPrisma.pontoAccount.update).not.toHaveBeenCalled();
    });

    it('should update and audit the toggle', async () => {
      mockPrisma.pontoAccount.findFirst.mockResolvedValue({ id: 'pa-1', syncEnabled: true });
      mockPrisma.pontoAccount.update.mockResolvedValue({ id: 'pa-1', syncEnabled: false });

      await expect(
        service.setAccountSyncEnabled('coop-1', 'pa-1', false, 'user-1'),
      ).resolves.toEqual({
        id: 'pa-1',
        syncEnabled: false,
      });
      expect(mockAuditService.log).toHaveBeenCalledWith({
        coopId: 'coop-1',
        entity: 'PontoAccount',
        entityId: 'pa-1',
        action: 'UPDATE',
        changes: [{ field: 'syncEnabled', oldValue: true, newValue: false }],
        actorId: 'user-1',
      });
    });
  });

  describe('updateSettings', () => {
    it('should update the rule and audit the change with the acting user', async () => {
      mockPrisma.coop.findUnique.mockResolvedValue({
        autoMatchPayments: true,
        pontoAutoMatchRule: 'EXACT_REMAINING',
      });
      mockPrisma.coop.update.mockResolvedValue({
        autoMatchPayments: true,
        pontoAutoMatchRule: 'ANY_AMOUNT',
      });

      await expect(
        service.updateSettings('coop-1', { autoMatchRule: 'ANY_AMOUNT' as never }, 'user-1'),
      ).resolves.toEqual({ autoMatchPayments: true, autoMatchRule: 'ANY_AMOUNT' });

      expect(mockPrisma.coop.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { autoMatchPayments: undefined, pontoAutoMatchRule: 'ANY_AMOUNT' },
        }),
      );
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          entity: 'Coop',
          action: 'UPDATE',
          actorId: 'user-1',
          changes: [
            { field: 'pontoAutoMatchRule', oldValue: 'EXACT_REMAINING', newValue: 'ANY_AMOUNT' },
          ],
        }),
      );
    });
  });

  describe('getConnectionStatus', () => {
    it('should return connection info with accounts and the first active IBAN', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue({
        ...activeConnection(),
        lastRefreshAt: new Date('2026-11-28'),
        accounts: [
          { id: 'pa-0', iban: 'BE00REVOKED', revokedAt: new Date(), syncEnabled: true },
          { id: 'pa-1', iban: TEST_IBAN, revokedAt: null, syncEnabled: true },
        ],
      });

      const result = await service.getConnectionStatus('coop-1');

      expect(result).toEqual(
        expect.objectContaining({
          status: 'ACTIVE',
          iban: TEST_IBAN,
          lastRefreshAt: new Date('2026-11-28'),
          accounts: expect.arrayContaining([expect.objectContaining({ id: 'pa-1' })]),
        }),
      );
    });

    it('should return null when no connection exists', async () => {
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(null);
      await expect(service.getConnectionStatus('coop-1')).resolves.toBeNull();
    });
  });

  // -----------------------------------------------------------------------
  // checkConnectionHealth
  // -----------------------------------------------------------------------

  describe('checkConnectionHealth', () => {
    const withNotify = (conn: Record<string, unknown>) => ({
      ...conn,
      coop: {
        id: 'coop-1',
        name: 'Test Coop',
        admins: [{ id: 'adm-1', user: { email: 'admin@test.example' } }],
      },
      accounts: [{ iban: TEST_IBAN }],
    });

    function setup(conn: Record<string, unknown>, pending: unknown[] = []) {
      mockPrisma.pontoConnection.findMany.mockImplementation(({ where }) =>
        Promise.resolve(where.status === 'DISCONNECT_PENDING' ? pending : [conn]),
      );
      mockPrisma.pontoConnection.findUnique.mockResolvedValue(withNotify(conn));
    }

    it('should be idle when Ponto is not configured', async () => {
      mockPontoClient.isConfigured.mockReturnValue(false);
      await service.checkConnectionHealth();
      expect(mockPrisma.pontoConnection.findMany).not.toHaveBeenCalled();
    });

    it('should not expire a healthy connection older than 90 days that refreshed recently', async () => {
      setup(
        activeConnection({
          createdAt: new Date(Date.now() - 120 * DAY),
          lastRefreshAt: new Date(Date.now() - 1 * DAY),
          authExpiresAt: new Date(Date.now() + 89 * DAY),
        }),
      );

      await service.checkConnectionHealth();

      expect(mockPontoClient.getValidAccessToken).toHaveBeenCalledWith('conn-1');
      expect(mockPrisma.pontoConnection.updateMany).not.toHaveBeenCalled();
      expect(mockEmailService.send).not.toHaveBeenCalled();
      expect(mockPrisma.pontoConnection.findMany).toHaveBeenCalledWith({
        where: { status: 'ACTIVE', coop: { pontoEnabled: true } },
      });
    });

    it('should mark EXPIRED and email once when authExpiresAt passed', async () => {
      const conn = activeConnection({ authExpiresAt: new Date(Date.now() - DAY) });
      setup(conn);
      mockPontoClient.getValidAccessToken.mockRejectedValue(
        new PontoApiError('POST', '/oauth2/token', 503, []),
      );
      mockPrisma.pontoConnection.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValue({ count: 0 });

      await service.checkConnectionHealth();
      await service.checkConnectionHealth();

      expect(mockPrisma.pontoConnection.updateMany).toHaveBeenCalledWith({
        where: { id: 'conn-1', status: 'ACTIVE' },
        data: { status: 'EXPIRED' },
      });
      expect(mockEmailService.send).toHaveBeenCalledTimes(1);
      const email = mockEmailService.send.mock.calls[0][0];
      expect(email).toEqual(
        expect.objectContaining({
          coopId: 'coop-1',
          to: 'admin@test.example',
          templateKey: 'ponto-expiry-warning',
        }),
      );
      expect(email.templateData.daysRemaining).toBe(0);
      expect(email.templateData.iban).toBe('BE** **** **** 7034');
      expect(JSON.stringify(email)).not.toContain(TEST_IBAN);
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'PONTO_EXPIRED' }),
      );
    });

    it('should mark EXPIRED when the refresh token is rejected', async () => {
      setup(activeConnection());
      mockPontoClient.getValidAccessToken.mockRejectedValue(
        new PontoRefreshTokenInvalidError('conn-1'),
      );

      await service.checkConnectionHealth();

      expect(mockPrisma.pontoConnection.updateMany).toHaveBeenCalledWith({
        where: { id: 'conn-1', status: 'ACTIVE' },
        data: { status: 'EXPIRED' },
      });
      expect(mockPontoClient.listAccounts).not.toHaveBeenCalled();
    });

    it('should warn admins when refreshes keep failing and expiry is within 7 days', async () => {
      setup(activeConnection({ authExpiresAt: new Date(Date.now() + 5 * DAY) }));
      mockPontoClient.getValidAccessToken.mockRejectedValue(
        new PontoApiError('POST', '/oauth2/token', 503, []),
      );

      await service.checkConnectionHealth();

      expect(mockEmailService.send).toHaveBeenCalledWith(
        expect.objectContaining({
          coopId: 'coop-1',
          to: 'admin@test.example',
          templateKey: 'ponto-expiry-warning',
          templateData: expect.objectContaining({ daysRemaining: 5, iban: 'BE** **** **** 7034' }),
        }),
      );
      expect(mockPrisma.pontoConnection.update).toHaveBeenCalledWith({
        where: { id: 'conn-1' },
        data: { expiryNotifiedAt: expect.any(Date) },
      });
      expect(mockPrisma.pontoConnection.updateMany).not.toHaveBeenCalled();
    });

    it('should retry pending revokes and delete the row on success', async () => {
      const pending = activeConnection({ id: 'conn-p', status: 'DISCONNECT_PENDING' });
      mockPrisma.pontoConnection.findMany.mockImplementation(({ where }) =>
        Promise.resolve(where.status === 'DISCONNECT_PENDING' ? [pending] : []),
      );
      mockPontoClient.deleteIntegration.mockResolvedValue({ alreadyGone: true });

      await service.checkConnectionHealth();

      expect(mockPontoClient.deleteIntegration).toHaveBeenCalledWith('org-1');
      expect(mockPrisma.pontoConnection.delete).toHaveBeenCalledWith({ where: { id: 'conn-p' } });
      expect(mockAuditService.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'PONTO_DISCONNECT' }),
      );
    });

    it('should keep a pending revoke that fails again', async () => {
      const pending = activeConnection({ id: 'conn-p', status: 'DISCONNECT_PENDING' });
      mockPrisma.pontoConnection.findMany.mockImplementation(({ where }) =>
        Promise.resolve(where.status === 'DISCONNECT_PENDING' ? [pending] : []),
      );
      mockPontoClient.deleteIntegration.mockRejectedValue(new Error('down'));

      await service.checkConnectionHealth();

      expect(mockPrisma.pontoConnection.delete).not.toHaveBeenCalled();
      expect(mockPrisma.pontoConnection.update).toHaveBeenCalledWith({
        where: { id: 'conn-p' },
        data: { revokeAttemptedAt: expect.any(Date) },
      });
    });
  });

  describe('checkConnectionHealth: revokes kept for retry', () => {
    it('should retry a previous organisation and clear it on success', async () => {
      const conn = activeConnection({ pendingRevokeOrganizationId: 'org-old' });
      mockPrisma.pontoConnection.findMany.mockImplementation(({ where }) =>
        Promise.resolve(where.pendingRevokeOrganizationId ? [conn] : []),
      );
      mockPontoClient.deleteIntegration.mockResolvedValue({ alreadyGone: true });

      await service.checkConnectionHealth();

      expect(mockPrisma.pontoConnection.findMany).toHaveBeenCalledWith({
        where: {
          pendingRevokeOrganizationId: { not: null },
          status: { not: 'DISCONNECT_PENDING' },
        },
      });
      expect(mockPontoClient.deleteIntegration).toHaveBeenCalledWith('org-old');
      expect(mockPontoClient.deleteIntegration).not.toHaveBeenCalledWith('org-1');
      expect(mockPrisma.pontoConnection.updateMany).toHaveBeenCalledWith({
        where: { id: 'conn-1', pendingRevokeOrganizationId: 'org-old' },
        data: { pendingRevokeOrganizationId: null },
      });
      expect(mockPrisma.pontoConnection.delete).not.toHaveBeenCalled();
    });

    it('should keep the previous organisation when the retry fails again', async () => {
      const conn = activeConnection({ pendingRevokeOrganizationId: 'org-old' });
      mockPrisma.pontoConnection.findMany.mockImplementation(({ where }) =>
        Promise.resolve(where.pendingRevokeOrganizationId ? [conn] : []),
      );
      mockPontoClient.deleteIntegration.mockRejectedValue(new Error('down'));

      await service.checkConnectionHealth();

      expect(mockPrisma.pontoConnection.updateMany).not.toHaveBeenCalled();
    });

    it('should retry the refresh-token revoke of a consent whose userinfo failed, then delete it', async () => {
      const stranded = {
        id: 'conn-s',
        coopId: 'coop-1',
        status: 'DISCONNECT_PENDING',
        pontoOrganizationId: null,
        pendingRevokeOrganizationId: null,
        refreshToken: 'encrypted:stranded-refresh',
        accessToken: null,
      };
      mockPrisma.pontoConnection.findMany.mockImplementation(({ where }) =>
        Promise.resolve(where.status === 'DISCONNECT_PENDING' ? [stranded] : []),
      );
      mockPontoClient.revokeRefreshToken.mockResolvedValue(undefined);

      await service.checkConnectionHealth();

      expect(mockPontoClient.revokeRefreshToken).toHaveBeenCalledWith('stranded-refresh');
      expect(mockPontoClient.deleteIntegration).not.toHaveBeenCalled();
      expect(mockPrisma.pontoConnection.delete).toHaveBeenCalledWith({ where: { id: 'conn-s' } });
    });

    it('should keep that row pending while the refresh-token revoke fails', async () => {
      const stranded = {
        id: 'conn-s',
        coopId: 'coop-1',
        status: 'DISCONNECT_PENDING',
        pontoOrganizationId: null,
        refreshToken: 'encrypted:stranded-refresh',
      };
      mockPrisma.pontoConnection.findMany.mockImplementation(({ where }) =>
        Promise.resolve(where.status === 'DISCONNECT_PENDING' ? [stranded] : []),
      );
      mockPontoClient.revokeRefreshToken.mockRejectedValue(new Error('down'));

      await service.checkConnectionHealth();

      expect(mockPrisma.pontoConnection.delete).not.toHaveBeenCalled();
      expect(mockPrisma.pontoConnection.update).toHaveBeenCalledWith({
        where: { id: 'conn-s' },
        data: { revokeAttemptedAt: expect.any(Date) },
      });
    });
  });

  describe('maskIban', () => {
    it('should keep the country code and the last four digits', () => {
      expect(maskIban(TEST_IBAN)).toBe('BE** **** **** 7034');
      expect(maskIban('BE68 5390 0754 7034')).toBe('BE** **** **** 7034');
      expect(maskIban(null)).toBeNull();
      expect(maskIban('')).toBeNull();
    });
  });
});
