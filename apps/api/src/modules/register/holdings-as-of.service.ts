import { Injectable } from '@nestjs/common';
import type { Prisma, RegisterEntry, ShareClass } from '@opencoop/database';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CalcEntry,
  CalcShareClass,
  CalculatedMember,
  calculateClassTotals,
  calculateHoldings,
  calculateMembershipPeriods,
  calculateVotingBasis,
  deceasedOnOrBefore,
  effectiveEntries,
} from './holdings-calculator';
import { toRegisterDay } from './register-dates';
import type {
  HoldingsAsOf,
  HoldingsAsOfOptions,
  MemberHoldingAsOf,
  MembershipPeriod,
  RegisterEntryView,
  VotingBasisAsOf,
} from './register.types';

interface ScopedShareholder {
  id: string;
  memberNumber: number | null;
  deceasedAt: Date | null;
}

const toCalcEntry = (r: RegisterEntry): CalcEntry => ({
  id: r.id,
  sequenceNumber: r.sequenceNumber,
  entryType: r.entryType,
  effectiveDate: r.effectiveDate,
  shareholderId: r.shareholderId,
  counterpartyShareholderId: r.counterpartyShareholderId,
  shareClassId: r.shareClassId,
  quantity: r.quantity,
  amount: Number(r.amount),
  paidInAmount: Number(r.paidInAmount),
  pricePerShare: r.pricePerShare === null ? null : Number(r.pricePerShare),
  correctsEntryId: r.correctsEntryId,
});

const toCalcShareClass = (c: ShareClass): CalcShareClass => ({
  id: c.id,
  code: c.code,
  name: c.name,
  hasVotingRights: c.hasVotingRights,
  pricePerShare: Number(c.pricePerShare),
});

const withoutInternals = ({ heldSharesBefore, ...member }: CalculatedMember): MemberHoldingAsOf => {
  void heldSharesBefore;
  return member;
};

const SHAREHOLDER_SELECT = { id: true, memberNumber: true, deceasedAt: true } as const;

/**
 * Who held which shares on a given date, rebuilt from register_entries only.
 * Every query filters on coopId. The math lives in holdings-calculator.ts.
 *
 * `asOf` is normalised to its Brussels calendar day (inclusive). `knownAt` is
 * resolved to a sequence cut-off: recordedAt never decreases along the sequence
 * (insert trigger), so "recorded by knownAt" is the register prefix 1..n.
 */
@Injectable()
export class HoldingsAsOfService {
  constructor(private readonly prisma: PrismaService) {}

  /** Holdings of all members (or opts.shareholderIds) on the register day of `asOf`. */
  async getHoldingsAsOf(
    coopId: string,
    asOf: Date,
    opts: HoldingsAsOfOptions = {},
  ): Promise<HoldingsAsOf> {
    return this.compute(coopId, asOf, opts);
  }

  /** One member; null when the id is not a shareholder of this coop. */
  async getMemberHoldingAsOf(
    coopId: string,
    shareholderId: string,
    asOf: Date,
    opts: Omit<HoldingsAsOfOptions, 'shareholderIds'> = {},
  ): Promise<MemberHoldingAsOf | null> {
    const shareholder = await this.prisma.shareholder.findFirst({
      where: { coopId, id: shareholderId },
      select: SHAREHOLDER_SELECT,
    });
    if (!shareholder) return null;
    const holdings = await this.compute(coopId, asOf, { ...opts, includeFormerMembers: true }, [
      shareholder,
    ]);
    return (
      holdings.members[0] ?? {
        shareholderId,
        isMember: false,
        memberSince: null,
        deceasedAt: deceasedOnOrBefore(shareholder.deceasedAt, holdings.asOf),
        classes: [],
        totalShares: 0,
        totalSubscribedAmount: 0,
        totalPaidInAmount: 0,
      }
    );
  }

  /** All periods in which the member held at least one share. */
  async getMembershipHistory(
    coopId: string,
    shareholderId: string,
    opts: Pick<HoldingsAsOfOptions, 'knownAt' | 'maxSequenceNumber'> = {},
  ): Promise<MembershipPeriod[]> {
    const shareholder = await this.prisma.shareholder.findFirst({
      where: { coopId, id: shareholderId },
      select: { id: true },
    });
    if (!shareholder) return [];
    const cutoff = await this.sequenceCutoff(coopId, opts);
    const rows = await this.loadEntries(coopId, null, cutoff, [shareholderId]);
    return calculateMembershipPeriods(rows.map(toCalcEntry), shareholderId, cutoff);
  }

  /** Input for vote weighting on `asOf`. Does not apply any weighting rule. */
  async getVotingBasisAsOf(
    coopId: string,
    asOf: Date,
    opts: HoldingsAsOfOptions = {},
  ): Promise<VotingBasisAsOf[]> {
    const holdings = await this.compute(coopId, asOf, opts);
    return calculateVotingBasis(holdings.members);
  }

  /** Register entries with effectiveDate <= asOf (and recorded by knownAt), by sequence. */
  async getEntriesAsOf(
    coopId: string,
    asOf: Date,
    opts: HoldingsAsOfOptions = {},
  ): Promise<RegisterEntryView[]> {
    const asOfDay = toRegisterDay(asOf);
    const scope = opts.shareholderIds
      ? (await this.findShareholders(coopId, opts.shareholderIds)).map((s) => s.id)
      : undefined;
    if (scope && scope.length === 0) return [];
    const cutoff = await this.sequenceCutoff(coopId, opts);
    const rows = await this.loadEntries(coopId, asOfDay, cutoff, scope);
    const { reversedIds } = effectiveEntries(rows.map(toCalcEntry), asOfDay, cutoff);
    return rows.map((r) => ({
      id: r.id,
      sequenceNumber: r.sequenceNumber,
      entryType: r.entryType,
      effectiveDate: r.effectiveDate,
      recordedAt: r.recordedAt,
      shareholderId: r.shareholderId,
      counterpartyShareholderId: r.counterpartyShareholderId,
      shareClassId: r.shareClassId,
      quantity: r.quantity,
      amount: Number(r.amount),
      paidInAmount: Number(r.paidInAmount),
      pricePerShare: r.pricePerShare === null ? null : Number(r.pricePerShare),
      transferReason: r.transferReason,
      lotId: r.lotId,
      counterpartyLotId: r.counterpartyLotId,
      groupId: r.groupId,
      correctsEntryId: r.correctsEntryId,
      reversed: reversedIds.has(r.id),
      actorType: r.actorType,
      actorUserId: r.actorUserId,
      origin: r.origin,
      sourceType: r.sourceType,
      sourceId: r.sourceId,
      entryHash: r.entryHash,
    }));
  }

  /**
   * `scoped` restricts the result to these (already coop-checked) shareholders.
   * Without it, opts.shareholderIds is checked against the coop first.
   */
  private async compute(
    coopId: string,
    asOf: Date,
    opts: HoldingsAsOfOptions,
    scoped?: ScopedShareholder[],
  ): Promise<HoldingsAsOf> {
    const asOfDay = toRegisterDay(asOf);
    const knownAt = opts.knownAt ?? new Date();
    const scope =
      scoped ??
      (opts.shareholderIds ? await this.findShareholders(coopId, opts.shareholderIds) : undefined);
    const scopeIds = scope?.map((s) => s.id);

    const cutoff = await this.sequenceCutoff(coopId, {
      knownAt: opts.knownAt,
      maxSequenceNumber: opts.maxSequenceNumber,
    });
    const [rows, classRows] = await Promise.all([
      scopeIds && scopeIds.length === 0
        ? Promise.resolve([])
        : this.loadEntries(coopId, asOfDay, cutoff, scopeIds),
      this.prisma.shareClass.findMany({ where: { coopId } }),
    ]);
    const entries = rows.map(toCalcEntry);
    const shareClasses = classRows.map(toCalcShareClass);

    const shareholders =
      scope ??
      (await this.findShareholders(coopId, [
        ...new Set(entries.flatMap((e) => [e.shareholderId, e.counterpartyShareholderId ?? ''])),
      ]));
    const byId = new Map(shareholders.map((s) => [s.id, s]));

    const calculated = calculateHoldings({
      entries,
      shareClasses,
      asOf: asOfDay,
      lastSequenceNumber: cutoff,
      deceasedAt: new Map(shareholders.map((s) => [s.id, s.deceasedAt])),
    });
    const members = calculated
      .filter((m) => byId.has(m.shareholderId))
      .filter((m) => m.isMember || (opts.includeFormerMembers && m.heldSharesBefore))
      .sort((a, b) => {
        const na = byId.get(a.shareholderId)?.memberNumber ?? Number.MAX_SAFE_INTEGER;
        const nb = byId.get(b.shareholderId)?.memberNumber ?? Number.MAX_SAFE_INTEGER;
        return na - nb || a.shareholderId.localeCompare(b.shareholderId);
      })
      .map(withoutInternals);

    return {
      coopId,
      asOf: asOfDay,
      knownAt,
      lastSequenceNumber: cutoff,
      members,
      classTotals: calculateClassTotals(members, shareClasses),
    };
  }

  /**
   * Highest sequence number recorded by knownAt, capped by maxSequenceNumber; 0 when
   * nothing was recorded yet. Without knownAt every entry counts: recordedAt comes from
   * the database clock, so comparing it with the app clock could drop fresh entries.
   */
  private async sequenceCutoff(
    coopId: string,
    opts: Pick<HoldingsAsOfOptions, 'knownAt' | 'maxSequenceNumber'>,
  ): Promise<number> {
    const last = await this.prisma.registerEntry.findFirst({
      where: opts.knownAt ? { coopId, recordedAt: { lte: opts.knownAt } } : { coopId },
      orderBy: { sequenceNumber: 'desc' },
      select: { sequenceNumber: true },
    });
    const known = last?.sequenceNumber ?? 0;
    const max = opts.maxSequenceNumber;
    if (max === undefined) return known;
    if (!Number.isInteger(max)) throw new Error('maxSequenceNumber must be an integer');
    return Math.max(0, Math.min(known, max));
  }

  private findShareholders(coopId: string, ids: string[]): Promise<ScopedShareholder[]> {
    return this.prisma.shareholder.findMany({
      where: { coopId, id: { in: ids.filter(Boolean) } },
      select: SHAREHOLDER_SELECT,
    });
  }

  /**
   * Entries of one coop up to the cut-off. With shareholderIds: entries where they are a
   * party, plus corrections of such entries. A correction normally copies its target's
   * parties, but matching via `corrects` does not depend on the writer doing so.
   */
  private async loadEntries(
    coopId: string,
    asOfDay: Date | null,
    cutoff: number,
    shareholderIds?: string[],
  ): Promise<RegisterEntry[]> {
    if (cutoff === 0) return [];
    const where: Prisma.RegisterEntryWhereInput = {
      coopId,
      sequenceNumber: { lte: cutoff },
      ...(asOfDay ? { effectiveDate: { lte: asOfDay } } : {}),
    };
    if (shareholderIds) {
      const touches: Prisma.RegisterEntryWhereInput[] = [
        { shareholderId: { in: shareholderIds } },
        { counterpartyShareholderId: { in: shareholderIds } },
      ];
      where.OR = [...touches, { corrects: { is: { OR: touches } } }];
    }
    return this.prisma.registerEntry.findMany({ where, orderBy: { sequenceNumber: 'asc' } });
  }
}
