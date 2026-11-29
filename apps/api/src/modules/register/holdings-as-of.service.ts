import { Injectable, NotImplementedException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type {
  HoldingsAsOf,
  HoldingsAsOfOptions,
  MemberHoldingAsOf,
  MembershipPeriod,
  RegisterEntryView,
  VotingBasisAsOf,
} from './register.types';

/**
 * Who held which shares on a given date, rebuilt from register_entries only.
 * Every query is scoped to one coop. Interface first; implementation follows
 * in the next commit of PR "holdings-as-of + formal share register".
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
    void [coopId, asOf, opts, this.prisma];
    throw new NotImplementedException();
  }

  /** One member; null when the id is not a shareholder of this coop. */
  async getMemberHoldingAsOf(
    coopId: string,
    shareholderId: string,
    asOf: Date,
    opts: Omit<HoldingsAsOfOptions, 'shareholderIds'> = {},
  ): Promise<MemberHoldingAsOf | null> {
    void [coopId, shareholderId, asOf, opts];
    throw new NotImplementedException();
  }

  /** All periods in which the member held at least one share. */
  async getMembershipHistory(
    coopId: string,
    shareholderId: string,
    opts: Pick<HoldingsAsOfOptions, 'knownAt'> = {},
  ): Promise<MembershipPeriod[]> {
    void [coopId, shareholderId, opts];
    throw new NotImplementedException();
  }

  /** Input for vote weighting on `asOf`. Does not apply any weighting rule. */
  async getVotingBasisAsOf(
    coopId: string,
    asOf: Date,
    opts: HoldingsAsOfOptions = {},
  ): Promise<VotingBasisAsOf[]> {
    void [coopId, asOf, opts];
    throw new NotImplementedException();
  }

  /** Register entries with effectiveDate <= asOf (and recordedAt <= knownAt), by sequence. */
  async getEntriesAsOf(
    coopId: string,
    asOf: Date,
    opts: HoldingsAsOfOptions = {},
  ): Promise<RegisterEntryView[]> {
    void [coopId, asOf, opts];
    throw new NotImplementedException();
  }
}
