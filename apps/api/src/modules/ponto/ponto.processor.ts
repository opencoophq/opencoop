import { Processor, Process } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import * as Sentry from '@sentry/nestjs';
import { PontoService, PontoTransactionEvent } from './ponto.service';

export interface ProcessTransactionsJob {
  synchronizationId: string;
  accountId: string;
  organizationId?: string;
  eventType?: PontoTransactionEvent;
}

@Processor('ponto')
export class PontoProcessor {
  private readonly logger = new Logger(PontoProcessor.name);

  constructor(private readonly pontoService: PontoService) {}

  @Process('process-transactions')
  async handleProcessTransactions(job: Job<ProcessTransactionsJob>) {
    const { synchronizationId, accountId, organizationId, eventType } = job.data;
    return this.run('process-transactions', `sync ${synchronizationId}, account ${accountId}`, () =>
      this.pontoService.processNewTransactions(
        synchronizationId,
        accountId,
        organizationId,
        eventType ?? 'created',
      ),
    );
  }

  @Process('sync-accounts')
  async handleSyncAccounts(job: Job<{ organizationId: string }>) {
    const { organizationId } = job.data;
    return this.run('sync-accounts', `organisation ${organizationId}`, () =>
      this.pontoService.syncAccountsForOrganization(organizationId),
    );
  }

  @Process('poll-transactions')
  async handlePollTransactions() {
    return this.run('poll-transactions', 'all accounts', () =>
      this.pontoService.pollTransactions(),
    );
  }

  @Process('health-check')
  async handleHealthCheck() {
    return this.run('health-check', 'all connections', () =>
      this.pontoService.checkConnectionHealth(),
    );
  }

  /** Sentry isolation scope per job. Logs carry ids and our own (body-free) messages. */
  private run(jobName: string, subject: string, work: () => Promise<void>) {
    return Sentry.withIsolationScope(async (scope) => {
      scope.setTag('queue', 'ponto');
      scope.setTag('job', jobName);
      try {
        await work();
        this.logger.log(`Ponto ${jobName} completed for ${subject}`);
      } catch (error) {
        Sentry.captureException(error);
        this.logger.error(`Ponto ${jobName} failed for ${subject}: ${(error as Error).message}`);
        throw error;
      }
    });
  }
}
