import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { VotesService } from './votes.service';
import { PrismaService } from '../../prisma/prisma.service';
import { VotingRulesService } from './voting-rules.service';
import { MajorityType, RegistrationType, VoteChoice, VotingWeight } from '@opencoop/database';

type VoteRegistrationFixture = {
  type: RegistrationType;
  quantity: number;
};

describe('VotesService.computeOutcome', () => {
  let service: VotesService;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        VotesService,
        { provide: PrismaService, useValue: {} },
        { provide: VotingRulesService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(VotesService);
  });

  // SIMPLE MAJORITY (strict) — abstentions ignored, tie = rejected
  it('simple: 5 for, 4 against -> passed', () => {
    expect(
      service.computeOutcome({
        majorityType: MajorityType.SIMPLE,
        votesFor: 5,
        votesAgainst: 4,
        votesAbstain: 0,
      }),
    ).toBe(true);
  });

  it('simple: 5 for, 5 against -> NOT passed (tie = rejected)', () => {
    expect(
      service.computeOutcome({
        majorityType: MajorityType.SIMPLE,
        votesFor: 5,
        votesAgainst: 5,
        votesAbstain: 0,
      }),
    ).toBe(false);
  });

  it('simple: abstentions ignored', () => {
    expect(
      service.computeOutcome({
        majorityType: MajorityType.SIMPLE,
        votesFor: 3,
        votesAgainst: 2,
        votesAbstain: 100,
      }),
    ).toBe(true);
  });

  it('simple: 0 for, 0 against -> NOT passed (no strict majority)', () => {
    expect(
      service.computeOutcome({
        majorityType: MajorityType.SIMPLE,
        votesFor: 0,
        votesAgainst: 0,
        votesAbstain: 10,
      }),
    ).toBe(false);
  });

  // TWO_THIRDS — abstentions excluded from numerator AND denominator
  it('two-thirds: 6 for, 3 against, 99 abstain -> passed (6*3 >= 9*2)', () => {
    expect(
      service.computeOutcome({
        majorityType: MajorityType.TWO_THIRDS,
        votesFor: 6,
        votesAgainst: 3,
        votesAbstain: 99,
      }),
    ).toBe(true);
  });

  it('two-thirds: 5 for, 3 against -> NOT passed (15 < 16)', () => {
    expect(
      service.computeOutcome({
        majorityType: MajorityType.TWO_THIRDS,
        votesFor: 5,
        votesAgainst: 3,
        votesAbstain: 0,
      }),
    ).toBe(false);
  });

  // THREE_QUARTERS (Art. 25) — abstentions excluded from numerator AND denominator
  it('three-quarters: 9 for, 3 against -> passed (9*4 >= 12*3)', () => {
    expect(
      service.computeOutcome({
        majorityType: MajorityType.THREE_QUARTERS,
        votesFor: 9,
        votesAgainst: 3,
        votesAbstain: 0,
      }),
    ).toBe(true);
  });

  it('three-quarters: 8 for, 3 against, 100 abstain -> NOT passed (32 < 33)', () => {
    expect(
      service.computeOutcome({
        majorityType: MajorityType.THREE_QUARTERS,
        votesFor: 8,
        votesAgainst: 3,
        votesAbstain: 100,
      }),
    ).toBe(false);
  });
});

/** Statutory voting rules off: the defaults of a coop. */
const RULES_OFF = {
  votingCapEnabled: false,
  votingCapPercent: '10',
  votingCapBasis: 'PRESENT_OR_REPRESENTED',
  votingCapIncludesProxies: true,
  suspendVotesOnUnpaidCall: false,
};

describe('VotesService.recordVotes', () => {
  const createService = async (
    registrationRowsByShareholder: Record<string, VoteRegistrationFixture[]>,
  ) => {
    const storedVotes: Array<{ shareholderId: string; choice: VoteChoice; weight: number }> = [];
    const tx = {
      registration: {
        findMany: jest.fn(({ where }) => {
          const shareholderId = where?.shareholderId;
          return Promise.resolve(registrationRowsByShareholder[shareholderId] ?? []);
        }),
      },
      vote: {
        upsert: jest.fn(({ create, update, where }) => {
          const shareholderId = where.resolutionId_shareholderId.shareholderId;
          const existing = storedVotes.find((v) => v.shareholderId === shareholderId);
          if (existing) {
            Object.assign(existing, update);
          } else {
            storedVotes.push({
              shareholderId,
              choice: create.choice,
              weight: create.weight,
            });
          }
          return Promise.resolve(existing ?? create);
        }),
        aggregate: jest.fn(({ where }) => {
          const sum = storedVotes
            .filter((v) => v.choice === where.choice)
            .reduce((total, v) => total + v.weight, 0);
          return Promise.resolve({ _sum: { weight: sum } });
        }),
      },
      resolution: {
        update: jest.fn(({ data }) => Promise.resolve(data)),
      },
    };
    const prisma = {
      resolution: {
        findUnique: jest.fn().mockResolvedValue({
          closedAt: null,
          agendaItem: {
            meeting: {
              id: 'meeting-1',
              coopId: 'coop-1',
              votingWeight: VotingWeight.PER_SHARE,
              coop: RULES_OFF,
            },
          },
        }),
      },
      shareholder: {
        findMany: jest.fn(({ where }) =>
          Promise.resolve(where.id.in.map((id: string) => ({ id }))),
        ),
      },
      proxy: {
        findMany: jest.fn(),
      },
      $transaction: jest.fn((callback) => callback(tx)),
    };

    const votingRules = { prepare: jest.fn(), recomputeResolution: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      providers: [
        VotesService,
        { provide: PrismaService, useValue: prisma },
        { provide: VotingRulesService, useValue: votingRules },
      ],
    }).compile();

    return {
      votingRules,
      service: moduleRef.get(VotesService),
      prisma,
      tx,
      storedVotes,
    };
  };

  it('weights transfer recipients from their own BUY row in PER_SHARE meetings', async () => {
    const { service, tx, storedVotes } = await createService({
      'shareholder-recipient': [{ type: RegistrationType.BUY, quantity: 7 }],
    });

    const result = await service.recordVotes('coop-1', 'resolution-1', [
      { shareholderId: 'shareholder-recipient', choice: VoteChoice.FOR },
    ]);

    expect(tx.registration.findMany).toHaveBeenCalledWith({
      where: {
        shareholderId: 'shareholder-recipient',
        status: { in: ['ACTIVE', 'COMPLETED'] },
        type: { in: ['BUY', 'SELL'] },
      },
      select: {
        type: true,
        quantity: true,
      },
    });
    expect(storedVotes[0].weight).toBe(7);
    expect(result.votesFor).toBe(7);
  });

  it('does not floor zero-share PER_SHARE voters to weight one', async () => {
    const { service, storedVotes } = await createService({
      'shareholder-former': [
        {
          type: RegistrationType.BUY,
          quantity: 5,
        },
        {
          type: RegistrationType.SELL,
          quantity: 5,
        },
      ],
    });

    const result = await service.recordVotes('coop-1', 'resolution-1', [
      { shareholderId: 'shareholder-former', choice: VoteChoice.AGAINST },
    ]);

    expect(storedVotes[0].weight).toBe(0);
    expect(result.votesAgainst).toBe(0);
  });
});

describe('VotesService with statutory voting rules', () => {
  const RULES_ON = { ...RULES_OFF, votingCapEnabled: true };

  const build = (opts: {
    coop?: typeof RULES_OFF;
    closedAt?: Date | null;
    lockedClosedAt?: Date | null;
    votesFor?: number;
    votesAgainst?: number;
  }) => {
    const meeting = {
      id: 'meeting-1',
      coopId: 'coop-1',
      votingWeight: VotingWeight.PER_SHARE,
      scheduledAt: new Date('2026-05-09T08:00:00Z'),
      recordDate: null,
      coop: opts.coop ?? RULES_ON,
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ closedAt: opts.lockedClosedAt ?? null }]),
      registration: { findMany: jest.fn().mockResolvedValue([]) },
      vote: {
        upsert: jest.fn().mockResolvedValue({}),
        aggregate: jest.fn().mockResolvedValue({ _sum: { weight: 0 } }),
      },
      resolution: {
        update: jest.fn(({ data }) => Promise.resolve({ id: 'res-1', ...data })),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'res-1', votesFor: 40 }),
      },
    };
    const prisma = {
      resolution: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'res-1',
          closedAt: opts.closedAt ?? null,
          majorityType: MajorityType.SIMPLE,
          votesFor: opts.votesFor ?? 0,
          votesAgainst: opts.votesAgainst ?? 0,
          votesAbstain: 0,
          agendaItem: { meeting },
        }),
        update: jest.fn(({ data }) => Promise.resolve({ id: 'res-1', ...data })),
      },
      shareholder: {
        findMany: jest.fn(({ where }) =>
          Promise.resolve(where.id.in.map((id: string) => ({ id }))),
        ),
      },
      proxy: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((callback) => callback(tx)),
    };
    const prepared = { meetingId: 'meeting-1' };
    const votingRules = {
      prepare: jest.fn().mockResolvedValue(prepared),
      lockOpenResolution: jest.fn(async (_tx: unknown, _id: string, message: string) => {
        const [row] = await tx.$queryRaw();
        if (row.closedAt) throw new BadRequestException(message);
      }),
      recomputeResolution: jest.fn().mockResolvedValue({
        votesFor: 40,
        votesAgainst: 30,
        votesAbstain: 0,
        cappedFor: 10_000_000n,
        cappedAgainst: 20_000_000n,
        cappedAbstain: 0n,
      }),
    };
    const service = new VotesService(prisma as never, votingRules as never);
    return { service, prisma, tx, votingRules, meeting, prepared };
  };

  it('rules off: recordVotes writes no rule columns and does not touch the register', async () => {
    const { service, tx, votingRules } = build({ coop: RULES_OFF });

    await service.recordVotes('coop-1', 'res-1', [
      { shareholderId: 'sh-1', choice: VoteChoice.FOR },
    ]);

    expect(votingRules.prepare).not.toHaveBeenCalled();
    expect(votingRules.recomputeResolution).not.toHaveBeenCalled();
    const upsert = tx.vote.upsert.mock.calls[0][0];
    expect(Object.keys(upsert.create).sort()).toEqual(
      ['castViaProxyId', 'choice', 'resolutionId', 'shareholderId', 'weight'].sort(),
    );
    expect(Object.keys(upsert.update).sort()).toEqual(
      ['castAt', 'castViaProxyId', 'choice', 'weight'].sort(),
    );
    expect(Object.keys(tx.resolution.update.mock.calls[0][0].data).sort()).toEqual([
      'votesAbstain',
      'votesAgainst',
      'votesFor',
    ]);
  });

  it('rules off: closeResolution uses the plain totals and writes only passed and closedAt', async () => {
    const { service, prisma, votingRules } = build({
      coop: RULES_OFF,
      votesFor: 40,
      votesAgainst: 30,
    });

    const result = await service.closeResolution('coop-1', 'res-1');

    expect(votingRules.prepare).not.toHaveBeenCalled();
    expect(result.passed).toBe(true);
    expect(Object.keys(prisma.resolution.update.mock.calls[0][0].data).sort()).toEqual([
      'closedAt',
      'passed',
    ]);
  });

  it('rules on: records the choices, then recomputes the whole resolution in the transaction', async () => {
    const { service, tx, votingRules, meeting, prepared } = build({});

    const result = await service.recordVotes('coop-1', 'res-1', [
      { shareholderId: 'sh-1', choice: VoteChoice.FOR },
      { shareholderId: 'sh-2', choice: VoteChoice.ABSTAIN },
    ]);

    expect(votingRules.prepare).toHaveBeenCalledWith(meeting, expect.any(Date));
    expect(votingRules.lockOpenResolution).toHaveBeenCalledWith(
      tx,
      'res-1',
      'Resolution is closed',
    );
    expect(tx.vote.upsert).toHaveBeenCalledTimes(2);
    // The old per-registration weighting does not run: the register gives the weight.
    expect(tx.registration.findMany).not.toHaveBeenCalled();
    expect(votingRules.recomputeResolution).toHaveBeenCalledWith(tx, prepared, 'res-1');
    expect(votingRules.recomputeResolution.mock.invocationCallOrder[0]).toBeGreaterThan(
      tx.vote.upsert.mock.invocationCallOrder[1],
    );
    expect(result).toEqual({ id: 'res-1', votesFor: 40 });
  });

  it('rules on: close decides on the capped totals, not on the uncapped ones', async () => {
    const { service, tx, votingRules } = build({ votesFor: 40, votesAgainst: 30 });

    const result = await service.closeResolution('coop-1', 'res-1');

    expect(votingRules.recomputeResolution).toHaveBeenCalledTimes(1);
    // Uncapped 40 > 30 would pass; capped 10 < 20 rejects.
    expect(result.passed).toBe(false);
    expect(tx.resolution.update.mock.calls[0][0].data.closedAt).toBeInstanceOf(Date);
  });

  it('never recomputes a closed resolution', async () => {
    const closed = build({ closedAt: new Date() });
    await expect(
      closed.service.recordVotes('coop-1', 'res-1', [
        { shareholderId: 'sh-1', choice: VoteChoice.FOR },
      ]),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(closed.service.closeResolution('coop-1', 'res-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(closed.votingRules.prepare).not.toHaveBeenCalled();
    expect(closed.votingRules.recomputeResolution).not.toHaveBeenCalled();

    // Closed by a concurrent request between the first read and the row lock.
    const raced = build({ lockedClosedAt: new Date() });
    await expect(raced.service.closeResolution('coop-1', 'res-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      raced.service.recordVotes('coop-1', 'res-1', [
        { shareholderId: 'sh-1', choice: VoteChoice.FOR },
      ]),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(raced.votingRules.recomputeResolution).not.toHaveBeenCalled();
    expect(raced.tx.vote.upsert).not.toHaveBeenCalled();
  });
});
