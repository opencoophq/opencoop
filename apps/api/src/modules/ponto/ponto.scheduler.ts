import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';

/** Bull keeps the job id for a day, so every replica's cron run maps to one job. */
const KEEP_FOR_A_DAY = { age: 24 * 60 * 60 };

@Injectable()
export class PontoScheduler {
  private readonly logger = new Logger(PontoScheduler.name);

  constructor(@InjectQueue('ponto') private readonly pontoQueue: Queue) {}

  @Cron(CronExpression.EVERY_DAY_AT_8AM)
  async handleDailyHealthCheck() {
    this.logger.log('Scheduling daily Ponto connection health check');
    await this.pontoQueue.add('health-check', {});
  }

  /** 30 minutes after each Ponto background sync (02:00, 08:00, 14:00, 20:00 Brussels). */
  @Cron('30 2,8,14,20 * * *', { timeZone: 'Europe/Brussels' })
  async handleTransactionPoll() {
    const hour = new Date().toISOString().slice(0, 13); // UTC, e.g. 2026-11-29T07
    await this.pontoQueue.add(
      'poll-transactions',
      {},
      {
        jobId: `ponto-poll:${hour}`,
        removeOnComplete: KEEP_FOR_A_DAY,
        removeOnFail: KEEP_FOR_A_DAY,
      },
    );
  }
}
