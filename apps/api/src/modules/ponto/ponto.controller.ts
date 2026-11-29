import {
  Controller,
  Get,
  Post,
  Query,
  Req,
  Res,
  Headers,
  Logger,
  BadRequestException,
  HttpCode,
  HttpStatus,
  RawBodyRequest,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { PontoService } from './ponto.service';
import { PontoWebhookKeysUnavailableError, PontoWebhookVerifier } from './ponto-webhook.verifier';
import { parsePontoWebhookEvent } from './dto/ponto-webhook.dto';

/** Retries for webhook-driven transaction jobs: 5 attempts, 30 s doubling. */
export const PONTO_TRANSACTION_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 30_000 },
  removeOnComplete: true,
  removeOnFail: 100,
};

const SAFE_JOB_ID = /^[A-Za-z0-9_-]{1,100}$/;

@ApiTags('ponto')
@Controller('ponto')
export class PontoController {
  private readonly logger = new Logger(PontoController.name);

  constructor(
    private readonly pontoService: PontoService,
    private readonly verifier: PontoWebhookVerifier,
    @InjectQueue('ponto') private readonly pontoQueue: Queue,
  ) {}

  // ==================== OAuth Callback ====================

  @Get('callback')
  @Public()
  @ApiOperation({ summary: 'OAuth2 callback from Ponto' })
  async handleCallback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Query('error') error: string,
    @Res() res: Response,
  ) {
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3002';

    if (error) {
      this.logger.warn('Ponto OAuth returned an error');
      return res.redirect(
        `${frontendUrl}/dashboard/admin/settings?ponto=error&reason=${encodeURIComponent(error)}`,
      );
    }

    if (!code || !state) {
      return res.redirect(
        `${frontendUrl}/dashboard/admin/settings?ponto=error&reason=missing_params`,
      );
    }

    try {
      await this.pontoService.handleCallbackByState(code, state);
      res.redirect(`${frontendUrl}/dashboard/admin/settings?ponto=connected`);
    } catch (err) {
      this.logger.error(`Ponto OAuth callback failed: ${(err as Error).message}`);
      res.redirect(`${frontendUrl}/dashboard/admin/settings?ponto=error`);
    }
  }

  // ==================== Webhook ====================

  /**
   * Isabel webhook. Verifies the `Signature` JWT, then enqueues work and answers
   * at once (Isabel retries without a 200 within 5 s).
   */
  @Post('webhooks')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Receive Ponto webhook events' })
  async handleWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('signature') signature: string | undefined,
  ) {
    const applicationId = process.env.PONTO_APPLICATION_ID;
    if (!applicationId) {
      this.logger.error('PONTO_APPLICATION_ID is not set; webhook refused');
      throw new ServiceUnavailableException('Ponto webhooks are not configured');
    }

    const rawBody = req.rawBody;
    if (!rawBody || rawBody.length === 0) {
      throw new BadRequestException('Missing request body');
    }

    let verification;
    try {
      verification = await this.verifier.verify(signature, rawBody, applicationId);
    } catch (err) {
      if (err instanceof PontoWebhookKeysUnavailableError) {
        this.logger.error('Ponto webhook keys unavailable; webhook refused');
        throw new ServiceUnavailableException('Webhook verification is unavailable');
      }
      throw err;
    }
    if (!verification.ok) {
      this.logger.warn(`Ponto webhook rejected: ${verification.reason}`);
      throw new UnauthorizedException('Invalid webhook signature');
    }
    if (verification.duplicate) {
      return { received: true };
    }

    // The jti is already marked as seen. If the work below fails, forget it so
    // Isabel's retry with the same JWT is processed instead of dropped as a replay.
    try {
      await this.dispatch(rawBody);
    } catch (err) {
      await this.verifier.releaseReplayMarker(verification.jti);
      throw err;
    }
    return { received: true };
  }

  private async dispatch(rawBody: Buffer): Promise<void> {
    let body: unknown;
    try {
      body = JSON.parse(rawBody.toString('utf-8'));
    } catch {
      throw new BadRequestException('Invalid JSON body');
    }
    const event = parsePontoWebhookEvent(body);
    if (!event) {
      throw new BadRequestException('Invalid webhook body');
    }

    const jobId = SAFE_JOB_ID.test(event.id) ? `ponto-webhook:${event.id}` : undefined;

    switch (event.type) {
      case 'pontoConnect.account.transactionsCreated':
      case 'pontoConnect.account.transactionsUpdated': {
        if (!event.accountId || !event.synchronizationId) {
          this.logger.warn(`Ponto webhook ${event.type} without account or synchronization id`);
          break;
        }
        await this.pontoQueue.add(
          'process-transactions',
          {
            synchronizationId: event.synchronizationId,
            accountId: event.accountId,
            organizationId: event.organizationId,
            eventType: event.type.endsWith('Updated') ? 'updated' : 'created',
          },
          { ...PONTO_TRANSACTION_JOB_OPTIONS, jobId },
        );
        this.logger.log(
          `Enqueued ${event.type} for account ${event.accountId}, sync ${event.synchronizationId}`,
        );
        break;
      }
      case 'pontoConnect.integration.accountAdded':
      case 'pontoConnect.integration.accountRevoked': {
        if (!event.organizationId) {
          this.logger.warn(`Ponto webhook ${event.type} without organization id`);
          break;
        }
        await this.pontoQueue.add(
          'sync-accounts',
          { organizationId: event.organizationId },
          { ...PONTO_TRANSACTION_JOB_OPTIONS, jobId },
        );
        break;
      }
      case 'pontoConnect.integration.revoked': {
        if (event.organizationId) {
          await this.pontoService.markIntegrationRevoked(event.organizationId);
        }
        break;
      }
      default:
        this.logger.debug(`Ignoring Ponto webhook ${event.type}`);
    }
  }
}
