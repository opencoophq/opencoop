import { BadRequestException, Injectable } from '@nestjs/common';
import { Tool } from '@rekog/mcp-nest';
import { z } from 'zod';
import { PlatformStatsService } from '../../system/platform-stats.service';
import { McpToolkit } from '../mcp-toolkit';

const isoDate = z.string().datetime({ offset: true }).or(z.string().date());
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RANGE_DAYS = 30;

const PLATFORM_KEY_NOTE =
  'Platform tool: needs a read-only platform API key owned by a system admin. A coop key is refused.';

export const emptyParameters = z.object({}).strict();

export const registrationActivityParameters = z
  .object({
    from: isoDate
      .optional()
      .describe(
        `Start of the range, inclusive (ISO 8601). Default: ${DEFAULT_RANGE_DAYS} days before "to".`,
      ),
    to: isoDate
      .optional()
      .describe(
        'End of the range (ISO 8601). A date without a time includes that whole day. Default: now.',
      ),
  })
  .strict();

type RegistrationActivityParams = z.infer<typeof registrationActivityParameters>;

/** Resolves the tool range to [from, to). A date-only "to" covers that whole UTC day. */
export function resolveActivityRange(
  params: RegistrationActivityParams,
  now = new Date(),
): { from: Date; to: Date } {
  const to = params.to
    ? new Date(new Date(params.to).getTime() + (DATE_ONLY.test(params.to) ? DAY_MS : 0))
    : now;
  const from = params.from
    ? new Date(params.from)
    : new Date(to.getTime() - DEFAULT_RANGE_DAYS * DAY_MS);
  if (from.getTime() >= to.getTime()) {
    throw new BadRequestException('"from" must be before "to"');
  }
  return { from, to };
}

/**
 * Read-only aggregates across all coops, for a platform API key (null coopId).
 * Coop-level data and counts only: no Stripe ids, emails, or person names.
 */
@Injectable()
export class McpPlatformTools {
  constructor(
    private readonly platformStats: PlatformStatsService,
    private readonly toolkit: McpToolkit,
  ) {}

  @Tool({
    name: 'list_coops_overview',
    description: `Every coop on the platform with its plan, trial end, sign-up date, active shareholder count and subscription (status, billing period, period end, cancel at period end, lapsed at). Status NONE means the coop has no subscription. ${PLATFORM_KEY_NOTE}`,
    parameters: emptyParameters,
  })
  async listCoopsOverview(params: Record<string, never>) {
    return this.toolkit.run({ platform: true }, params, async () =>
      this.platformStats.listCoopsOverview(),
    );
  }

  @Tool({
    name: 'get_platform_stats',
    description: `Platform totals: coops, active shareholders, total capital, coops per plan and per subscription status (NONE = no subscription). ${PLATFORM_KEY_NOTE}`,
    parameters: emptyParameters,
  })
  async getPlatformStats(params: Record<string, never>) {
    return this.toolkit.run({ platform: true }, params, async () =>
      this.platformStats.getPlatformStats(),
    );
  }

  @Tool({
    name: 'get_registration_activity',
    description: `Per coop, for rows created in a date range: share registrations (BUY/SELL) by type and status, new shareholders, and the date of the latest activity. Also counts platform sign-ups (waitlist entries, migration/contact requests). Counts only. ${PLATFORM_KEY_NOTE}`,
    parameters: registrationActivityParameters,
  })
  async getRegistrationActivity(params: RegistrationActivityParams) {
    return this.toolkit.run({ platform: true }, params, async () => {
      const { from, to } = resolveActivityRange(params);
      return this.platformStats.getRegistrationActivity(from, to);
    });
  }
}
