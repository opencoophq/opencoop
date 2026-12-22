import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import * as Sentry from '@sentry/nestjs';
import { TrialReminderService } from './trial-reminder.service';

/** Once a day, so each 24-hour reminder window in `dueTrialReminder` is hit exactly once. */
@Injectable()
export class TrialReminderScheduler {
  private readonly logger = new Logger(TrialReminderScheduler.name);

  constructor(private readonly reminders: TrialReminderService) {}

  @Cron('0 9 * * *', { timeZone: 'Europe/Brussels' })
  async dailyTick() {
    return Sentry.withIsolationScope(async (scope) => {
      scope.setTag('cron', 'trialReminders');
      try {
        const sent = await this.reminders.sendDueReminders();
        this.logger.log(`Trial reminders: ${sent} sent`);
      } catch (error) {
        Sentry.captureException(error);
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`Trial reminders failed: ${message}`);
      }
    });
  }
}
