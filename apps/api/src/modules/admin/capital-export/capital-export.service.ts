import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { HoldingsAsOfService } from '../../register/holdings-as-of.service';
import { formatRegisterDay, parseRegisterDay, toRegisterDay } from '../../register/register-dates';
import { buildStatement, measuresByClass } from './capital-export.calc';
import type { RegisterCapitalStatement } from './capital-export.types';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * - `off`: the capital export or the formal register is off.
 * - `not-initialised`: both flags are on, but the register has no
 *   Coop.registerInitialisedAt yet. Its figures are incomplete, so nothing reads them.
 * - `on`: the statement comes from the register.
 */
export type CapitalExportState = 'off' | 'not-initialised' | 'on';

export function capitalExportState(
  coop: {
    formalRegisterEnabled: boolean;
    capitalExportEnabled: boolean;
    registerInitialisedAt: Date | null;
  } | null,
): CapitalExportState {
  if (!coop || !coop.formalRegisterEnabled || !coop.capitalExportEnabled) return 'off';
  return coop.registerInitialisedAt ? 'on' : 'not-initialised';
}

/** Same text as the settings save that refuses the register before the backfill. */
export const REGISTER_NOT_INITIALISED_MESSAGE =
  'Register not initialised for this coop; run the backfill first';

/**
 * Register-based capital statement (Coop.capitalExportEnabled). Every read is scoped to
 * one coop and pinned to one register prefix, so opening, rows and closing describe the
 * same register while new entries are written.
 */
@Injectable()
export class CapitalExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly holdingsAsOf: HoldingsAsOfService,
  ) {}

  /** Whether the capital export is on for this coop, and whether its register is ready. */
  async getState(coopId: string): Promise<CapitalExportState> {
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: {
        formalRegisterEnabled: true,
        capitalExportEnabled: true,
        registerInitialisedAt: true,
      },
    });
    return capitalExportState(coop);
  }

  async getStatement(coopId: string, from: string, to: string): Promise<RegisterCapitalStatement> {
    const fromDay = parseDay('from', from);
    const toDay = parseDay('to', to);
    if (fromDay > toDay) {
      throw new BadRequestException('from must be on or before to');
    }
    const state = await this.getState(coopId);
    if (state === 'off') {
      throw new NotFoundException('Capital export is not enabled for this coop');
    }
    if (state === 'not-initialised') {
      throw new ConflictException(REGISTER_NOT_INITIALISED_MESSAGE);
    }

    // The closing read fixes the register prefix; every other read uses the same one.
    const closing = await this.holdingsAsOf.getHoldingsAsOf(coopId, toDay, {
      includeFormerMembers: true,
    });
    const maxSequenceNumber = closing.lastSequenceNumber;
    const [opening, entries, classes] = await Promise.all([
      this.holdingsAsOf.getHoldingsAsOf(coopId, new Date(fromDay.getTime() - DAY_MS), {
        includeFormerMembers: true,
        maxSequenceNumber,
      }),
      this.holdingsAsOf.getEntriesAsOf(coopId, toDay, { maxSequenceNumber }),
      this.prisma.shareClass.findMany({
        where: { coopId },
        select: { id: true, code: true, name: true },
      }),
    ]);

    const shareholderIds = [
      ...new Set(
        entries.flatMap((e) =>
          e.counterpartyShareholderId
            ? [e.shareholderId, e.counterpartyShareholderId]
            : [e.shareholderId],
        ),
      ),
    ];
    const shareholders =
      shareholderIds.length === 0
        ? []
        : await this.prisma.shareholder.findMany({
            where: { coopId, id: { in: shareholderIds } },
            select: { id: true, memberNumber: true },
          });
    const memberRefs = new Map(
      shareholders
        .filter((s) => s.memberNumber !== null)
        .map((s) => [s.id, String(s.memberNumber)]),
    );

    return buildStatement({
      from: formatRegisterDay(fromDay),
      to: formatRegisterDay(toDay),
      lastSequenceNumber: maxSequenceNumber,
      entries,
      // Per class over members[].classes. With includeFormerMembers this equals
      // classTotals (computed from the same members list).
      opening: measuresByClass(opening.members),
      closing: measuresByClass(closing.members),
      classes,
      memberRefs,
    });
  }
}

/** YYYY-MM-DD, or an ISO 8601 instant (the MCP tool accepts both) taken as its Brussels day. */
function parseDay(name: string, day: string): Date {
  try {
    if (/^\d{4}-\d{2}-\d{2}T/.test(day)) return toRegisterDay(new Date(day));
    return parseRegisterDay(day);
  } catch {
    throw new BadRequestException(`${name} must be a valid day in the form YYYY-MM-DD`);
  }
}
