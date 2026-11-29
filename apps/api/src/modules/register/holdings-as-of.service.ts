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
  effectiveEntries,
} from './holdings-calculator';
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

interface Computed {
  holdings: HoldingsAsOf;
  shareClasses: CalcShareClass[];
}

const toCalcEntry = (r: RegisterEntry): CalcEntry => ({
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
 */
@Injectable()
export class HoldingsAsOfService {
  constructor(private readonly prisma: PrismaService) {}

  /** Holdings of all members (or opts.shareholderIds) at the end of `asOf`'s instant. */
  async getHoldingsAsOf(
    coopId: string,
    asOf: Date,
    opts: HoldingsAsOfOptions = {},
  ): Promise<HoldingsAsOf> {
    return (await this.compute(coopId, asOf, opts)).holdings;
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
    const { holdings } = await this.compute(coopId, asOf, { ...opts, includeFormerMembers: true }, [
      shareholder,
    ]);
    return (
      holdings.members[0] ?? {
        shareholderId,
        isMember: false,
        memberSince: null,
        deceasedAt:
          shareholder.deceasedAt && shareholder.deceasedAt <= asOf ? shareholder.deceasedAt : null,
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
    opts: Pick<HoldingsAsOfOptions, 'knownAt'> = {},
  ): Promise<MembershipPeriod[]> {
    const shareholder = await this.prisma.shareholder.findFirst({
      where: { coopId, id: shareholderId },
      select: { id: true },
    });
    if (!shareholder) return [];
    const knownAt = opts.knownAt ?? new Date();
    const rows = await this.loadEntries(coopId, null, knownAt, [shareholderId]);
    return calculateMembershipPeriods(rows.map(toCalcEntry), shareholderId, knownAt);
  }

  /** Input for vote weighting on `asOf`. Does not apply any weighting rule. */
  async getVotingBasisAsOf(
    coopId: string,
    asOf: Date,
    opts: HoldingsAsOfOptions = {},
  ): Promise<VotingBasisAsOf[]> {
    const { holdings, shareClasses } = await this.compute(coopId, asOf, opts);
    return calculateVotingBasis(holdings.members, shareClasses);
  }

  /** Register entries with effectiveDate <= asOf (and recordedAt <= knownAt), by sequence. */
  async getEntriesAsOf(
    coopId: string,
    asOf: Date,
    opts: HoldingsAsOfOptions = {},
  ): Promise<RegisterEntryView[]> {
    const knownAt = opts.knownAt ?? new Date();
    const scope = opts.shareholderIds
      ? (await this.findShareholders(coopId, opts.shareholderIds)).map((s) => s.id)
      : undefined;
    if (scope && scope.length === 0) return [];
    const rows = await this.loadEntries(coopId, asOf, knownAt, scope);
    const { reversedIds } = effectiveEntries(rows.map(toCalcEntry), asOf, knownAt);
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
  ): Promise<Computed> {
    const knownAt = opts.knownAt ?? new Date();
    const scope =
      scoped ??
      (opts.shareholderIds ? await this.findShareholders(coopId, opts.shareholderIds) : undefined);
    const scopeIds = scope?.map((s) => s.id);

    const [rows, classRows] = await Promise.all([
      scopeIds && scopeIds.length === 0
        ? Promise.resolve([])
        : this.loadEntries(coopId, asOf, knownAt, scopeIds),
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
      asOf,
      knownAt,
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
      shareClasses,
      holdings: {
        coopId,
        asOf,
        knownAt,
        lastSequenceNumber: effectiveEntries(entries, asOf, knownAt).lastSequenceNumber,
        members,
        classTotals: calculateClassTotals(members, shareClasses),
      },
    };
  }

  private findShareholders(coopId: string, ids: string[]): Promise<ScopedShareholder[]> {
    return this.prisma.shareholder.findMany({
      where: { coopId, id: { in: ids.filter(Boolean) } },
      select: SHAREHOLDER_SELECT,
    });
  }

  /**
   * Entries of one coop within the filter. With shareholderIds: entries where they are a
   * party, plus corrections of such entries. A correction normally copies its target's
   * parties, but matching via `corrects` does not depend on the writer doing so.
   */
  private loadEntries(
    coopId: string,
    asOf: Date | null,
    knownAt: Date,
    shareholderIds?: string[],
  ): Promise<RegisterEntry[]> {
    const where: Prisma.RegisterEntryWhereInput = {
      coopId,
      recordedAt: { lte: knownAt },
      ...(asOf ? { effectiveDate: { lte: asOf } } : {}),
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
