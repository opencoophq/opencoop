import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { HoldingsAsOfService } from '../../register/holdings-as-of.service';
import { formatRegisterDay, parseRegisterDay, toRegisterDay } from '../../register/register-dates';
import { buildStatement, measuresByClass } from './capital-export.calc';
import type { RegisterCapitalStatement } from './capital-export.types';

const DAY_MS = 24 * 60 * 60 * 1000;

/** True when the coop has the capital export on (it needs the formal register too). */
export function capitalExportOn(
  coop: { formalRegisterEnabled: boolean; capitalExportEnabled: boolean } | null,
): boolean {
  return !!coop && coop.formalRegisterEnabled && coop.capitalExportEnabled;
}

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

  /** Whether the capital export is on for this coop. */
  async isEnabled(coopId: string): Promise<boolean> {
    const coop = await this.prisma.coop.findUnique({
      where: { id: coopId },
      select: { formalRegisterEnabled: true, capitalExportEnabled: true },
    });
    return capitalExportOn(coop);
  }

  async getStatement(coopId: string, from: string, to: string): Promise<RegisterCapitalStatement> {
    const fromDay = parseDay('from', from);
    const toDay = parseDay('to', to);
    if (fromDay > toDay) {
      throw new BadRequestException('from must be on or before to');
    }
    if (!(await this.isEnabled(coopId))) {
      throw new NotFoundException('Capital export is not enabled for this coop');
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
