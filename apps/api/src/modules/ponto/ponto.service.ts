import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomBytes, createHash } from 'crypto';
import { Prisma, PontoAutoMatchRule, PontoConnection } from '@opencoop/database';
import { extractOgmCode } from '@opencoop/shared';
import { PrismaService } from '../../prisma/prisma.service';
import {
  PONTO_REFRESH_TOKEN_LIFETIME_MS,
  PontoClient,
  PontoRefreshTokenInvalidError,
  PontoTransaction,
} from './ponto.client';
import { EmailService } from '../email/email.service';
import { BankMatchingService } from '../bank-import/bank-matching.service';
import { AuditService } from '../audit/audit.service';
import { encryptField, decryptField } from '../../common/crypto/field-encryption';

const DAY_MS = 24 * 60 * 60 * 1000;
const OAUTH_STATE_TTL_MS = 60 * 60 * 1000;
const EXPIRY_WARNING_MS = 7 * DAY_MS;
const DEFAULT_POLL_LOOKBACK_DAYS = 7;
const POLL_MAX_PAGES = 20;

export type PontoTransactionEvent = 'created' | 'updated';
type ProcessOutcome = 'created' | 'refreshed' | 'duplicate' | 'skipped';

/** The account a transaction belongs to, with everything matching needs. */
interface AccountContext {
  id: string;
  coopId: string;
  pontoAccountId: string;
  autoMatchPayments: boolean;
  autoMatchRule: PontoAutoMatchRule;
}

/** Account fields the admin UI sees. */
export interface PontoAccountView {
  id: string;
  iban: string | null;
  description: string | null;
  currency: string | null;
  syncEnabled: boolean;
  lastSyncAt: Date | null;
  revokedAt: Date | null;
}

const ACCOUNT_VIEW_SELECT = {
  id: true,
  iban: true,
  description: true,
  currency: true,
  syncEnabled: true,
  lastSyncAt: true,
  revokedAt: true,
} as const;

/** `BEkk bbbb bbbb 1234` → `BE** **** **** 1234`. For emails; never log an IBAN at all. */
export function maskIban(iban: string | null | undefined): string | null {
  if (!iban) return null;
  const compact = iban.replace(/\s+/g, '');
  if (compact.length < 6) return null;
  return `${compact.slice(0, 2)}** **** **** ${compact.slice(-4)}`;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

@Injectable()
export class PontoService {
  private readonly logger = new Logger(PontoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pontoClient: PontoClient,
    private readonly emailService: EmailService,
    private readonly bankMatchingService: BankMatchingService,
    private readonly auditService: AuditService,
  ) {}

  private getRedirectUri(): string {
    const redirectUri = process.env.PONTO_REDIRECT_URI;
    if (!redirectUri) {
      throw new ServiceUnavailableException(
        'Ponto is not configured on this server: PONTO_REDIRECT_URI is not set.',
      );
    }
    return redirectUri;
  }

  // -------------------------------------------------------------------------
  // OAuth flow
  // -------------------------------------------------------------------------

  /**
   * Start a Ponto connection for a coop. Reuses an existing non-active row (its
   * accounts stay) and stores a hashed OAuth state and the encrypted PKCE verifier.
   */
  async initiateConnection(coopId: string): Promise<{ authorizationUrl: string }> {
    return this.beginOAuth(coopId, false);
  }

  /** Reauthorise: keeps the row and its accounts; only the OAuth state changes. */
  async reauthorize(coopId: string): Promise<{ authorizationUrl: string }> {
    return this.beginOAuth(coopId, true);
  }

  private async beginOAuth(
    coopId: string,
    allowActive: boolean,
  ): Promise<{ authorizationUrl: string }> {
    const coop = await this.prisma.coop.findUnique({ where: { id: coopId } });
    if (!coop) {
      throw new NotFoundException('Coop not found');
    }
    if (!coop.pontoEnabled) {
      throw new BadRequestException('Ponto is not enabled for this cooperative');
    }

    // Validate before touching anything, so a server that cannot finish the
    // handshake does not start it.
    const redirectUri = this.getRedirectUri();
    this.pontoClient.assertOAuthConfigured();

    const existing = await this.prisma.pontoConnection.findUnique({ where: { coopId } });
    if (existing?.status === 'ACTIVE' && !allowActive) {
      throw new BadRequestException('An active Ponto connection already exists. Disconnect first.');
    }
    if (existing?.status === 'DISCONNECT_PENDING') {
      throw new BadRequestException(
        'The previous Ponto connection is still being revoked. Try again later.',
      );
    }

    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
    const state = randomBytes(32).toString('hex');
    const oauthData = {
      oauthStateHash: sha256Hex(state),
      oauthCodeVerifier: encryptField(codeVerifier),
      oauthStartedAt: new Date(),
    };

    if (existing) {
      await this.prisma.pontoConnection.update({ where: { id: existing.id }, data: oauthData });
    } else {
      await this.prisma.pontoConnection.create({
        data: { coopId, status: 'PENDING', ...oauthData },
      });
    }

    return {
      authorizationUrl: this.pontoClient.generateAuthorizationUrl(
        redirectUri,
        codeChallenge,
        state,
      ),
    };
  }

  /**
   * OAuth callback. Finds the connection by the hash of `state` (single use,
   * one hour), then completes the handshake. Returns the coop id.
   */
  async handleCallbackByState(code: string, state: string): Promise<string> {
    const stateHash = sha256Hex(state);
    const connection = await this.prisma.pontoConnection.findUnique({
      where: { oauthStateHash: stateHash },
    });
    if (
      !connection ||
      !connection.oauthCodeVerifier ||
      !connection.oauthStartedAt ||
      Date.now() - connection.oauthStartedAt.getTime() > OAUTH_STATE_TTL_MS
    ) {
      throw new BadRequestException('Invalid or expired OAuth state');
    }

    // Consume the state first, so a replayed callback cannot run twice.
    const consumed = await this.prisma.pontoConnection.updateMany({
      where: { id: connection.id, oauthStateHash: stateHash },
      data: { oauthStateHash: null, oauthCodeVerifier: null, oauthStartedAt: null },
    });
    if (consumed.count !== 1) {
      throw new BadRequestException('Invalid or expired OAuth state');
    }

    const codeVerifier = decryptField(connection.oauthCodeVerifier);
    await this.handleCallback(connection, code, codeVerifier);
    return connection.coopId;
  }

  /**
   * Exchange the code, read the organisation id from /userinfo, activate the
   * connection and sync its accounts.
   */
  async handleCallback(
    connection: PontoConnection,
    code: string,
    codeVerifier: string,
  ): Promise<void> {
    const redirectUri = this.getRedirectUri();
    const tokens = await this.pontoClient.exchangeAuthorizationCode(
      code,
      codeVerifier,
      redirectUri,
    );

    let organizationId: string;
    try {
      ({ organizationId } = await this.pontoClient.getUserInfo(tokens.accessToken));
    } catch (err) {
      await this.undoConsentWithoutOrganization(connection, tokens.refreshToken);
      throw new ServiceUnavailableException(
        `Ponto organisation lookup failed for connection ${connection.id}: ${(err as Error).message}`,
      );
    }

    // One Ponto organisation is one integration. If another coop holds it, a later
    // disconnect there would delete this coop's integration too. Revoke nothing:
    // the integration belongs to the other coop.
    const otherCoop = await this.prisma.pontoConnection.findFirst({
      where: { pontoOrganizationId: organizationId, coopId: { not: connection.coopId } },
      select: { id: true },
    });
    if (otherCoop) {
      if (connection.status === 'PENDING' && !connection.pontoOrganizationId) {
        await this.prisma.pontoConnection.delete({ where: { id: connection.id } });
      }
      this.logger.error(
        `Ponto consent for connection ${connection.id} refused: organisation already used by connection ${otherCoop.id}`,
      );
      throw new BadRequestException(
        'This Ponto organisation is already connected to another cooperative.',
      );
    }

    const previousOrganizationId = connection.pontoOrganizationId;
    const pendingRevokeOrganizationId = await this.revokePreviousOrganizations(
      connection,
      organizationId,
    );

    const now = Date.now();
    await this.prisma.pontoConnection.update({
      where: { id: connection.id },
      data: {
        accessToken: encryptField(tokens.accessToken),
        refreshToken: encryptField(tokens.refreshToken),
        tokenExpiresAt: new Date(now + tokens.expiresIn * 1000),
        pontoOrganizationId: organizationId,
        pendingRevokeOrganizationId,
        status: 'ACTIVE',
        authExpiresAt: new Date(now + PONTO_REFRESH_TOKEN_LIFETIME_MS),
        lastRefreshAt: new Date(now),
        expiryNotifiedAt: null,
        revokeAttemptedAt: null,
      },
    });

    let accountCount: number | null = null;
    try {
      accountCount = (await this.syncAccounts(connection, tokens.accessToken)).active;
    } catch (err) {
      // The connection works; the daily health check syncs the accounts again.
      this.logger.warn(
        `Account sync after consent failed for connection ${connection.id}: ${(err as Error).message}`,
      );
    }

    await this.auditService.log({
      coopId: connection.coopId,
      entity: 'PontoConnection',
      entityId: connection.id,
      action: 'PONTO_CONNECT',
      changes: [
        { field: 'status', oldValue: connection.status, newValue: 'ACTIVE' },
        { field: 'accountCount', oldValue: null, newValue: accountCount },
        {
          field: 'organizationChanged',
          oldValue: null,
          newValue: !!previousOrganizationId && previousOrganizationId !== organizationId,
        },
      ],
    });

    this.logger.log(
      `Ponto connection ${connection.id} activated for coop ${connection.coopId}` +
        (accountCount === null ? '' : ` with ${accountCount} account(s)`),
    );
  }

  /**
   * userinfo failed, so the new integration has no known organisation id. Revoke
   * the fresh refresh token. If that fails too and the row tracks no other
   * integration, keep the token on the row as DISCONNECT_PENDING: the health
   * check retries the refresh-token revoke.
   */
  private async undoConsentWithoutOrganization(
    connection: PontoConnection,
    refreshToken: string,
  ): Promise<void> {
    try {
      await this.pontoClient.revokeRefreshToken(refreshToken);
      return;
    } catch {
      this.logger.warn(`Could not revoke the new Ponto token for connection ${connection.id}`);
    }

    if (connection.pontoOrganizationId || connection.status === 'ACTIVE') {
      // The row serves an existing integration; do not break it for this token.
      this.logger.error(
        `Unrevoked Ponto refresh token dropped for connection ${connection.id}; check the Ponto dashboard`,
      );
      return;
    }

    await this.prisma.pontoConnection.update({
      where: { id: connection.id },
      data: {
        status: 'DISCONNECT_PENDING',
        refreshToken: encryptField(refreshToken),
        accessToken: null,
        tokenExpiresAt: null,
        revokeAttemptedAt: new Date(),
      },
    });
    await this.auditService.log({
      coopId: connection.coopId,
      entity: 'PontoConnection',
      entityId: connection.id,
      action: 'PONTO_DISCONNECT_PENDING',
      changes: [{ field: 'status', oldValue: connection.status, newValue: 'DISCONNECT_PENDING' }],
    });
  }

  /**
   * A reauth consented a different organisation: delete the old integration(s).
   * Returns the organisation id to keep for a retry when a delete fails.
   */
  private async revokePreviousOrganizations(
    connection: PontoConnection,
    newOrganizationId: string,
  ): Promise<string | null> {
    const candidates = [
      ...new Set([connection.pendingRevokeOrganizationId, connection.pontoOrganizationId]),
    ].filter((org): org is string => !!org && org !== newOrganizationId);

    let keepForRetry: string | null = null;
    for (const organizationId of candidates) {
      try {
        await this.pontoClient.deleteIntegration(organizationId);
      } catch {
        if (keepForRetry) {
          this.logger.error(
            `Connection ${connection.id}: a second previous Ponto integration could not be revoked ` +
              `and is not kept for retry; check the Ponto dashboard`,
          );
          continue;
        }
        keepForRetry = organizationId;
        this.logger.warn(
          `Could not revoke a previous Ponto integration of connection ${connection.id}; kept for retry`,
        );
      }
    }
    return keepForRetry;
  }

  // -------------------------------------------------------------------------
  // Accounts
  // -------------------------------------------------------------------------

  /**
   * Upsert the integration's accounts for this connection's coop. An account id
   * attached to another coop is refused. Accounts missing from the list get `revokedAt`.
   */
  async syncAccounts(
    connection: { id: string; coopId: string },
    accessToken: string,
  ): Promise<{ active: number; refused: number }> {
    const remote = await this.pontoClient.listAccounts(accessToken);
    const seen: string[] = [];
    let refused = 0;

    for (const account of remote) {
      const existing = await this.prisma.pontoAccount.findUnique({
        where: { pontoAccountId: account.id },
      });
      if (existing && existing.coopId !== connection.coopId) {
        refused++;
        this.logger.error(
          `Ponto account ${account.id} already belongs to coop ${existing.coopId}; ` +
            `refused for connection ${connection.id}`,
        );
        continue;
      }

      const data = {
        connectionId: connection.id,
        iban: account.iban,
        description: account.description,
        currency: account.currency,
        revokedAt: null,
      };
      try {
        if (existing) {
          await this.prisma.pontoAccount.update({ where: { id: existing.id }, data });
        } else {
          await this.prisma.pontoAccount.create({
            data: { ...data, coopId: connection.coopId, pontoAccountId: account.id },
          });
        }
        seen.push(account.id);
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        // Created concurrently, maybe for another coop. The next sync sorts it out.
        refused++;
        this.logger.warn(`Ponto account ${account.id} was created concurrently; skipped`);
      }
    }

    await this.prisma.pontoAccount.updateMany({
      where: { connectionId: connection.id, revokedAt: null, pontoAccountId: { notIn: seen } },
      data: { revokedAt: new Date() },
    });

    return { active: seen.length, refused };
  }

  /** Job `sync-accounts` (integration.accountAdded / accountRevoked webhooks). */
  async syncAccountsForOrganization(organizationId: string): Promise<void> {
    const connections = await this.prisma.pontoConnection.findMany({
      where: {
        pontoOrganizationId: organizationId,
        status: 'ACTIVE',
        coop: { pontoEnabled: true },
      },
    });
    if (connections.length === 0) {
      this.logger.warn(`No active Ponto connection for organisation ${organizationId}; skipped`);
      return;
    }
    for (const connection of connections) {
      const accessToken = await this.getAccessToken(connection);
      if (!accessToken) continue;
      const result = await this.syncAccounts(connection, accessToken);
      this.logger.log(
        `Synced Ponto accounts for connection ${connection.id}: ${result.active} active, ${result.refused} refused`,
      );
    }
  }

  async setAccountSyncEnabled(
    coopId: string,
    accountId: string,
    syncEnabled: boolean,
    actorId?: string,
  ): Promise<PontoAccountView> {
    const account = await this.prisma.pontoAccount.findFirst({
      where: { id: accountId, coopId },
      select: ACCOUNT_VIEW_SELECT,
    });
    if (!account) {
      throw new NotFoundException('Ponto account not found');
    }

    const updated = await this.prisma.pontoAccount.update({
      where: { id: account.id },
      data: { syncEnabled },
      select: ACCOUNT_VIEW_SELECT,
    });

    if (account.syncEnabled !== syncEnabled) {
      await this.auditService.log({
        coopId,
        entity: 'PontoAccount',
        entityId: account.id,
        action: 'UPDATE',
        changes: [{ field: 'syncEnabled', oldValue: account.syncEnabled, newValue: syncEnabled }],
        actorId,
      });
    }
    return updated;
  }

  async updateSettings(
    coopId: string,
    settings: { autoMatchPayments?: boolean; autoMatchRule?: PontoAutoMatchRule },
    actorId?: string,
  ): Promise<{ autoMatchPayments: boolean; autoMatchRule: PontoAutoMatchRule }> {
    const before = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { autoMatchPayments: true, pontoAutoMatchRule: true },
    });
    if (!before) {
      throw new NotFoundException('Coop not found');
    }

    const updated = await this.prisma.coop.update({
      where: { id: coopId },
      data: {
        autoMatchPayments: settings.autoMatchPayments,
        pontoAutoMatchRule: settings.autoMatchRule,
      },
      select: { autoMatchPayments: true, pontoAutoMatchRule: true },
    });

    await this.auditService.log({
      coopId,
      entity: 'Coop',
      entityId: coopId,
      action: 'UPDATE',
      changes: this.auditService.diff(before, updated),
      actorId,
    });

    return {
      autoMatchPayments: updated.autoMatchPayments,
      autoMatchRule: updated.pontoAutoMatchRule,
    };
  }

  // -------------------------------------------------------------------------
  // Disconnect and revoke
  // -------------------------------------------------------------------------

  /**
   * Revoke the integration at Ponto, then delete the row. When the revoke fails
   * the row becomes DISCONNECT_PENDING (no syncing) and the daily health check retries.
   */
  async disconnect(coopId: string, actorId?: string): Promise<{ pendingRevoke: boolean }> {
    const connection = await this.prisma.pontoConnection.findUnique({ where: { coopId } });
    if (!connection) {
      throw new NotFoundException('No Ponto connection found for this cooperative');
    }

    const revoked = await this.revokeIntegration(connection);
    if (revoked) {
      await this.prisma.pontoConnection.delete({ where: { id: connection.id } });
      await this.auditService.log({
        coopId,
        entity: 'PontoConnection',
        entityId: connection.id,
        action: 'PONTO_DISCONNECT',
        changes: [{ field: 'status', oldValue: connection.status, newValue: 'DELETED' }],
        actorId,
      });
      this.logger.log(`Ponto connection ${connection.id} disconnected for coop ${coopId}`);
      return { pendingRevoke: false };
    }

    await this.prisma.pontoConnection.update({
      where: { id: connection.id },
      data: {
        status: 'DISCONNECT_PENDING',
        revokeAttemptedAt: new Date(),
        oauthStateHash: null,
        oauthCodeVerifier: null,
        oauthStartedAt: null,
      },
    });
    if (connection.status !== 'DISCONNECT_PENDING') {
      await this.auditService.log({
        coopId,
        entity: 'PontoConnection',
        entityId: connection.id,
        action: 'PONTO_DISCONNECT_PENDING',
        changes: [{ field: 'status', oldValue: connection.status, newValue: 'DISCONNECT_PENDING' }],
        actorId,
      });
    }
    this.logger.warn(`Ponto revoke failed for connection ${connection.id}; disconnect pending`);
    return { pendingRevoke: true };
  }

  /**
   * True when nothing at Ponto remains to revoke: the current integration and a
   * previous organisation kept for retry. Prefers DELETE integration with the
   * organisation id; rows without one (legacy, or a consent whose userinfo
   * failed) revoke the stored refresh token.
   */
  private async revokeIntegration(connection: PontoConnection): Promise<boolean> {
    const previousRevoked = await this.revokePendingOrganization(connection);
    const currentRevoked = await this.revokeCurrentIntegration(connection);
    return previousRevoked && currentRevoked;
  }

  /**
   * Retry the delete of `pendingRevokeOrganizationId` (a previous organisation
   * after a reauth). Clears the column on success or 404. True when none is left.
   */
  private async revokePendingOrganization(connection: PontoConnection): Promise<boolean> {
    const organizationId = connection.pendingRevokeOrganizationId;
    if (!organizationId) return true;

    // Never delete the integration the connection uses now.
    if (organizationId !== connection.pontoOrganizationId) {
      try {
        await this.pontoClient.deleteIntegration(organizationId);
      } catch (err) {
        this.logger.warn(
          `Previous Ponto integration delete failed for connection ${connection.id}: ${(err as Error).message}`,
        );
        return false;
      }
    }
    await this.prisma.pontoConnection.updateMany({
      where: { id: connection.id, pendingRevokeOrganizationId: organizationId },
      data: { pendingRevokeOrganizationId: null },
    });
    this.logger.log(`Previous Ponto integration of connection ${connection.id} revoked`);
    return true;
  }

  private async revokeCurrentIntegration(connection: PontoConnection): Promise<boolean> {
    if (connection.status === 'REVOKED') return true;

    if (connection.pontoOrganizationId) {
      try {
        const { alreadyGone } = await this.pontoClient.deleteIntegration(
          connection.pontoOrganizationId,
        );
        if (alreadyGone) {
          this.logger.log(`Ponto integration of connection ${connection.id} was already gone`);
        }
        return true;
      } catch (err) {
        this.logger.warn(
          `Ponto integration delete failed for connection ${connection.id}: ${(err as Error).message}`,
        );
        return false;
      }
    }

    // A PENDING row never finished consent (legacy PENDING rows hold the OAuth
    // state in the token columns): there is nothing at Ponto to revoke.
    // A DISCONNECT_PENDING row without an organisation id holds a refresh token
    // whose revoke failed (legacy row, or a consent whose userinfo failed).
    if (connection.status === 'PENDING' || !connection.refreshToken) return true;

    try {
      await this.pontoClient.revokeRefreshToken(decryptField(connection.refreshToken));
      return true;
    } catch (err) {
      this.logger.warn(
        `Ponto token revoke failed for legacy connection ${connection.id}: ${(err as Error).message}`,
      );
      // An expired legacy token cannot be revoked and has no organisation id to
      // revoke by. Keeping the row would retry forever, so delete it.
      return connection.status === 'EXPIRED';
    }
  }

  /** Webhook `integration.revoked`: the customer revoked the integration in Ponto. */
  async markIntegrationRevoked(organizationId: string): Promise<void> {
    const connections = await this.prisma.pontoConnection.findMany({
      where: { pontoOrganizationId: organizationId },
    });
    for (const connection of connections) {
      if (connection.status === 'DISCONNECT_PENDING') {
        // Our pending revoke is done: the integration is gone.
        await this.prisma.pontoConnection.delete({ where: { id: connection.id } });
        await this.auditService.log({
          coopId: connection.coopId,
          entity: 'PontoConnection',
          entityId: connection.id,
          action: 'PONTO_DISCONNECT',
          changes: [{ field: 'status', oldValue: connection.status, newValue: 'DELETED' }],
        });
        continue;
      }
      if (connection.status === 'REVOKED') continue;

      await this.prisma.pontoConnection.update({
        where: { id: connection.id },
        data: { status: 'REVOKED' },
      });
      await this.auditService.log({
        coopId: connection.coopId,
        entity: 'PontoConnection',
        entityId: connection.id,
        action: 'PONTO_REVOKED',
        changes: [{ field: 'status', oldValue: connection.status, newValue: 'REVOKED' }],
      });
      this.logger.warn(`Ponto integration revoked for connection ${connection.id}`);
    }
  }

  // -------------------------------------------------------------------------
  // Status
  // -------------------------------------------------------------------------

  async getConnectionStatus(coopId: string) {
    const connection = await this.prisma.pontoConnection.findUnique({
      where: { coopId },
      include: { accounts: { select: ACCOUNT_VIEW_SELECT, orderBy: { createdAt: 'asc' } } },
    });
    if (!connection) {
      return null;
    }

    const accounts = connection.accounts ?? [];
    const firstActive = accounts.find((a) => !a.revokedAt);
    return {
      id: connection.id,
      status: connection.status,
      iban: firstActive?.iban ?? null,
      bankName: connection.bankName ?? null,
      lastSyncAt: connection.lastSyncAt,
      lastRefreshAt: connection.lastRefreshAt ?? null,
      authExpiresAt: connection.authExpiresAt,
      createdAt: connection.createdAt,
      accounts,
    };
  }

  // -------------------------------------------------------------------------
  // Transactions
  // -------------------------------------------------------------------------

  /**
   * Job `process-transactions` from a webhook. Resolves the tenant from the
   * Ponto account id and stops (logging ids) unless the account is synced, its
   * connection ACTIVE, its coop pontoEnabled, and the organisation id matches.
   * `created` lists the account's recent transactions; `updated` reads the
   * synchronization's updated transactions.
   */
  async processNewTransactions(
    synchronizationId: string,
    pontoAccountId: string,
    organizationId?: string,
    event: PontoTransactionEvent = 'created',
  ): Promise<void> {
    const account = await this.prisma.pontoAccount.findUnique({
      where: { pontoAccountId },
      include: {
        connection: true,
        coop: { select: { pontoEnabled: true, autoMatchPayments: true, pontoAutoMatchRule: true } },
      },
    });

    if (!account) {
      this.logger.warn(`Ponto webhook for unknown account ${pontoAccountId}; skipped`);
      return;
    }
    const { connection, coop } = account;
    if (
      connection.status !== 'ACTIVE' ||
      !coop.pontoEnabled ||
      !account.syncEnabled ||
      account.revokedAt
    ) {
      this.logger.warn(
        `Ponto webhook for account ${account.id} skipped: connection ${connection.id} ` +
          `status ${connection.status}, pontoEnabled ${coop.pontoEnabled}, ` +
          `syncEnabled ${account.syncEnabled}, revoked ${!!account.revokedAt}`,
      );
      return;
    }
    if (organizationId && organizationId !== connection.pontoOrganizationId) {
      this.logger.error(
        `Ponto webhook organisation mismatch for account ${account.id} (connection ${connection.id}); skipped`,
      );
      return;
    }

    const accessToken = await this.getAccessToken(connection);
    if (!accessToken) return;

    const transactions =
      event === 'updated'
        ? await this.pontoClient.getUpdatedTransactions(accessToken, synchronizationId)
        : await this.pontoClient.listTransactions(accessToken, account.pontoAccountId, {
            since: this.lookbackStart(),
            maxPages: POLL_MAX_PAGES,
          });

    const context: AccountContext = {
      id: account.id,
      coopId: account.coopId,
      pontoAccountId: account.pontoAccountId,
      autoMatchPayments: coop.autoMatchPayments,
      autoMatchRule: coop.pontoAutoMatchRule,
    };
    const counts = await this.processAll(transactions, context, event);
    await this.markSynced(account.id, connection.id);

    this.logger.log(
      `Ponto sync ${synchronizationId} (${event}) for account ${account.id}: ` +
        `${counts.created} new, ${counts.refreshed} refreshed, ${counts.duplicate} known, ` +
        `${counts.skipped} skipped`,
    );
  }

  /**
   * Job `poll-transactions`: the fallback for missed webhooks. Idle (no Ponto
   * call) unless the server is configured and a synced account exists on an
   * ACTIVE connection of a pontoEnabled coop.
   */
  async pollTransactions(): Promise<void> {
    if (!this.pontoClient.isConfigured()) return;

    const accounts = await this.prisma.pontoAccount.findMany({
      where: {
        syncEnabled: true,
        revokedAt: null,
        connection: { status: 'ACTIVE' },
        coop: { pontoEnabled: true },
      },
      include: {
        connection: true,
        coop: { select: { autoMatchPayments: true, pontoAutoMatchRule: true } },
      },
    });
    if (accounts.length === 0) return;

    const since = this.lookbackStart();
    const byConnection = new Map<string, typeof accounts>();
    for (const account of accounts) {
      const list = byConnection.get(account.connectionId) ?? [];
      list.push(account);
      byConnection.set(account.connectionId, list);
    }

    for (const group of byConnection.values()) {
      const connection = group[0].connection;
      const accessToken = await this.getAccessToken(connection).catch((err: Error) => {
        this.logger.warn(`Ponto poll: no token for connection ${connection.id}: ${err.message}`);
        return null;
      });
      if (!accessToken) continue;

      for (const account of group) {
        try {
          const transactions = await this.pontoClient.listTransactions(
            accessToken,
            account.pontoAccountId,
            { since, maxPages: POLL_MAX_PAGES },
          );
          const counts = await this.processAll(
            transactions,
            {
              id: account.id,
              coopId: account.coopId,
              pontoAccountId: account.pontoAccountId,
              autoMatchPayments: account.coop.autoMatchPayments,
              autoMatchRule: account.coop.pontoAutoMatchRule,
            },
            'created',
          );
          await this.markSynced(account.id, connection.id);
          if (counts.created > 0) {
            this.logger.log(
              `Ponto poll found ${counts.created} new transaction(s) for account ${account.id}`,
            );
          }
        } catch (err) {
          this.logger.warn(
            `Ponto poll failed for account ${account.id}: ${(err as Error).message}`,
          );
        }
      }
    }
  }

  private lookbackStart(): Date {
    const days = Number(process.env.PONTO_POLL_LOOKBACK_DAYS) || DEFAULT_POLL_LOOKBACK_DAYS;
    return new Date(Date.now() - days * DAY_MS);
  }

  private async markSynced(accountId: string, connectionId: string): Promise<void> {
    const now = new Date();
    await this.prisma.pontoAccount.update({ where: { id: accountId }, data: { lastSyncAt: now } });
    await this.prisma.pontoConnection.update({
      where: { id: connectionId },
      data: { lastSyncAt: now },
    });
  }

  private async processAll(
    transactions: PontoTransaction[],
    account: AccountContext,
    event: PontoTransactionEvent,
  ): Promise<Record<ProcessOutcome, number>> {
    const counts: Record<ProcessOutcome, number> = {
      created: 0,
      refreshed: 0,
      duplicate: 0,
      skipped: 0,
    };
    for (const txn of transactions) {
      counts[await this.processTransaction(txn, account, event)]++;
    }
    return counts;
  }

  /**
   * One Ponto transaction, shared by webhook and poll. Dedupes on the unique
   * `pontoTransactionId` (lookup, then P2002 on insert). Outgoing amounts are
   * stored IGNORED. On `updated`, a known row that is still UNMATCHED without a
   * payment is refreshed and matched again; other known rows are never touched.
   *
   * Fail-safe by design: the row is inserted before matching. If the match then
   * throws, the row stays UNMATCHED in the admin review queue, and a Bull retry
   * (or the next poll) sees it as a duplicate and does not match it again.
   */
  private async processTransaction(
    txn: PontoTransaction,
    account: AccountContext,
    event: PontoTransactionEvent,
  ): Promise<ProcessOutcome> {
    const amount = Number(txn.amount);
    const bankDate = new Date(txn.executionDate || txn.valueDate || NaN);
    if (!txn.id || !Number.isFinite(amount) || Number.isNaN(bankDate.getTime())) {
      this.logger.warn(
        `Ponto transaction ${txn.id ?? '(no id)'} has no valid amount or date; skipped`,
      );
      return 'skipped';
    }
    const ogmCode = extractOgmCode(txn.remittanceInformation);
    const referenceText = txn.remittanceInformation || null;

    const existing = await this.prisma.bankTransaction.findUnique({
      where: { pontoTransactionId: txn.id },
      select: {
        id: true,
        coopId: true,
        matchStatus: true,
        matchedPayment: { select: { id: true } },
      },
    });
    if (existing) {
      if (existing.coopId !== account.coopId) {
        this.logger.error(
          `Ponto transaction ${txn.id} is stored for another coop; skipped for account ${account.id}`,
        );
        return 'skipped';
      }
      if (
        event !== 'updated' ||
        existing.matchStatus !== 'UNMATCHED' ||
        existing.matchedPayment ||
        amount <= 0
      ) {
        return 'duplicate';
      }
      // Guarded: an admin or another worker may have matched the row since the read.
      const refreshed = await this.prisma.bankTransaction.updateMany({
        where: { id: existing.id, matchStatus: 'UNMATCHED', matchedPayment: { is: null } },
        data: {
          amount,
          date: bankDate,
          referenceText,
          ogmCode,
          counterparty: txn.counterpartName || null,
        },
      });
      if (refreshed.count !== 1) return 'duplicate';
      await this.match(existing.id, account, { date: bankDate, amount, referenceText, ogmCode });
      return 'refreshed';
    }

    let created: { id: string };
    try {
      created = await this.prisma.bankTransaction.create({
        data: {
          coopId: account.coopId,
          bankImportId: null,
          pontoAccountRowId: account.id,
          date: bankDate,
          amount,
          counterparty: txn.counterpartName || null,
          ogmCode,
          referenceText,
          pontoTransactionId: txn.id,
          matchStatus: amount > 0 ? 'UNMATCHED' : 'IGNORED',
        },
        select: { id: true },
      });
    } catch (err) {
      // A webhook and the poll saw the same transaction at the same time.
      if (isUniqueViolation(err)) return 'duplicate';
      throw err;
    }

    if (amount > 0) {
      await this.match(created.id, account, { date: bankDate, amount, referenceText, ogmCode });
    }
    return 'created';
  }

  private async match(
    bankTransactionId: string,
    account: AccountContext,
    txn: { date: Date; amount: number; referenceText: string | null; ogmCode: string | null },
  ): Promise<void> {
    const result = await this.bankMatchingService.matchTransaction(
      account.coopId,
      { id: bankTransactionId, ...txn },
      { allowCreate: account.autoMatchPayments, rule: account.autoMatchRule },
    );

    if (result.status !== 'AUTO_MATCHED') {
      this.logger.log(
        `Bank transaction ${bankTransactionId} unmatched (${result.unmatchedReason ?? 'unknown'})`,
      );
      return;
    }

    // Ids, amount, rule and outcome only: never IBAN, counterparty or remittance text.
    await this.auditService.log({
      coopId: account.coopId,
      entity: 'BankTransaction',
      entityId: bankTransactionId,
      action: 'PONTO_AUTO_MATCH',
      changes: [
        { field: 'matchStatus', oldValue: 'UNMATCHED', newValue: 'AUTO_MATCHED' },
        { field: 'paymentId', oldValue: null, newValue: result.paymentId ?? null },
        { field: 'amount', oldValue: null, newValue: txn.amount },
        { field: 'rule', oldValue: null, newValue: account.autoMatchRule },
        { field: 'targetKind', oldValue: null, newValue: result.targetKind ?? null },
        { field: 'targetId', oldValue: null, newValue: result.targetId ?? null },
        { field: 'linkedExisting', oldValue: null, newValue: result.linkedExisting },
        { field: 'createdPayment', oldValue: null, newValue: result.createdPayment },
        { field: 'source', oldValue: null, newValue: 'PONTO' },
      ],
    });
  }

  // -------------------------------------------------------------------------
  // Tokens and expiry
  // -------------------------------------------------------------------------

  /** A valid access token, or null after marking the connection EXPIRED. */
  private async getAccessToken(connection: PontoConnection): Promise<string | null> {
    try {
      return await this.pontoClient.getValidAccessToken(connection.id);
    } catch (err) {
      if (err instanceof PontoRefreshTokenInvalidError) {
        await this.markExpired(connection.id);
        return null;
      }
      throw err;
    }
  }

  /** ACTIVE → EXPIRED exactly once, with one audit entry and one email per admin. */
  private async markExpired(connectionId: string): Promise<void> {
    const changed = await this.prisma.pontoConnection.updateMany({
      where: { id: connectionId, status: 'ACTIVE' },
      data: { status: 'EXPIRED' },
    });
    if (changed.count !== 1) return;

    const connection = await this.prisma.pontoConnection.findUnique({
      where: { id: connectionId },
      include: this.notificationInclude(),
    });
    if (!connection) return;

    await this.auditService.log({
      coopId: connection.coopId,
      entity: 'PontoConnection',
      entityId: connection.id,
      action: 'PONTO_EXPIRED',
      changes: [{ field: 'status', oldValue: 'ACTIVE', newValue: 'EXPIRED' }],
    });
    this.logger.warn(`Ponto connection ${connection.id} expired for coop ${connection.coopId}`);
    await this.notifyAdmins(connection, 0);
  }

  private notificationInclude() {
    return {
      coop: { include: { admins: { include: { user: true } } } },
      accounts: { where: { revokedAt: null }, orderBy: { createdAt: 'asc' as const }, take: 1 },
    };
  }

  private async notifyAdmins(
    connection: Prisma.PontoConnectionGetPayload<{
      include: ReturnType<PontoService['notificationInclude']>;
    }>,
    daysRemaining: number,
  ): Promise<void> {
    const subject =
      daysRemaining > 0
        ? `Ponto bank connection expiring in ${daysRemaining} days`
        : 'Ponto bank connection expired';
    for (const admin of connection.coop.admins) {
      try {
        await this.emailService.send({
          coopId: connection.coopId,
          to: admin.user.email,
          subject,
          templateKey: 'ponto-expiry-warning',
          templateData: {
            coopName: connection.coop.name,
            daysRemaining,
            bankName: connection.bankName,
            iban: maskIban(connection.accounts[0]?.iban),
          },
        });
      } catch (err) {
        this.logger.warn(
          `Ponto expiry email to admin ${admin.id} failed: ${(err as Error).message}`,
        );
      }
    }
  }

  // -------------------------------------------------------------------------
  // Health check
  // -------------------------------------------------------------------------

  /**
   * Daily job:
   * - retries the revoke of DISCONNECT_PENDING connections;
   * - for each ACTIVE connection of a pontoEnabled coop: refreshes an expired
   *   access token (keep-alive, so a used connection never reaches 90 days),
   *   resyncs accounts, warns admins once when `authExpiresAt` is within 7 days
   *   (refreshes keep failing) and marks the connection EXPIRED once it passed.
   */
  async checkConnectionHealth(): Promise<void> {
    if (!this.pontoClient.isConfigured()) return;
    await this.retryPendingRevokes();
    await this.retryPreviousOrganizationRevokes();

    const connections = await this.prisma.pontoConnection.findMany({
      where: { status: 'ACTIVE', coop: { pontoEnabled: true } },
    });

    for (const conn of connections) {
      try {
        const accessToken = await this.getAccessToken(conn);
        if (!accessToken) continue; // marked EXPIRED
        await this.syncAccounts(conn, accessToken);
      } catch (err) {
        this.logger.warn(
          `Ponto keep-alive failed for connection ${conn.id}: ${(err as Error).message}`,
        );
      }
      await this.checkExpiry(conn.id);
    }
  }

  private async checkExpiry(connectionId: string): Promise<void> {
    // Re-read: a refresh above moves authExpiresAt.
    const conn = await this.prisma.pontoConnection.findUnique({
      where: { id: connectionId },
      include: this.notificationInclude(),
    });
    if (!conn || conn.status !== 'ACTIVE' || !conn.authExpiresAt) return;

    const now = Date.now();
    const timeUntilExpiry = conn.authExpiresAt.getTime() - now;
    if (timeUntilExpiry <= 0) {
      await this.markExpired(conn.id);
      return;
    }
    if (timeUntilExpiry < EXPIRY_WARNING_MS && !conn.expiryNotifiedAt) {
      const daysRemaining = Math.ceil(timeUntilExpiry / DAY_MS);
      await this.notifyAdmins(conn, daysRemaining);
      await this.prisma.pontoConnection.update({
        where: { id: conn.id },
        data: { expiryNotifiedAt: new Date(now) },
      });
      this.logger.warn(
        `Ponto connection ${conn.id} expires in ${daysRemaining} days; admins notified`,
      );
    }

    if (conn.lastSyncAt && now - conn.lastSyncAt.getTime() > DAY_MS) {
      const hours = Math.round((now - conn.lastSyncAt.getTime()) / (60 * 60 * 1000));
      this.logger.warn(`Ponto connection ${conn.id} has not synced in ${hours} hours`);
    }
  }

  /** Connections still in use that keep a previous organisation to revoke. */
  private async retryPreviousOrganizationRevokes(): Promise<void> {
    const connections = await this.prisma.pontoConnection.findMany({
      where: { pendingRevokeOrganizationId: { not: null }, status: { not: 'DISCONNECT_PENDING' } },
    });
    for (const connection of connections) {
      await this.revokePendingOrganization(connection);
    }
  }

  private async retryPendingRevokes(): Promise<void> {
    const pending = await this.prisma.pontoConnection.findMany({
      where: { status: 'DISCONNECT_PENDING' },
    });
    for (const connection of pending) {
      if (!(await this.revokeIntegration(connection))) {
        await this.prisma.pontoConnection.update({
          where: { id: connection.id },
          data: { revokeAttemptedAt: new Date() },
        });
        continue;
      }
      await this.prisma.pontoConnection.delete({ where: { id: connection.id } });
      await this.auditService.log({
        coopId: connection.coopId,
        entity: 'PontoConnection',
        entityId: connection.id,
        action: 'PONTO_DISCONNECT',
        changes: [{ field: 'status', oldValue: 'DISCONNECT_PENDING', newValue: 'DELETED' }],
      });
      this.logger.log(`Pending Ponto revoke succeeded; connection ${connection.id} deleted`);
    }
  }
}
