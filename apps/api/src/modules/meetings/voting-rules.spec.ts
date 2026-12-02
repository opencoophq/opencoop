import { MajorityType, VotingWeight } from '@opencoop/database';
import {
  BasisRow,
  VotingRulesInput,
  VotingRulesSettings,
  computeVotingWeights,
  formatMillionths,
  outcomeFromMillionths,
  percentToBasisPoints,
} from './voting-rules';
import { VotesService } from './votes.service';

const CAP_10: VotingRulesSettings = {
  capEnabled: true,
  capBasisPoints: 1000,
  basis: 'PRESENT_OR_REPRESENTED',
  includesProxies: true,
  suspendOnUnpaidCall: false,
};

const member = (
  shareholderId: string,
  votingShares: number,
  fullyPaid = votingShares,
): BasisRow => ({
  shareholderId,
  isMember: true,
  votingShares,
  fullyPaidVotingShares: fullyPaid,
});

const input = (over: Partial<VotingRulesInput>): VotingRulesInput => ({
  basis: [],
  votingWeight: VotingWeight.PER_SHARE,
  settings: CAP_10,
  present: [],
  proxies: [],
  voters: [],
  ...over,
});

const M = 1_000_000n;

const OTHERS = ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];

/** The worked example of docs/meetings/voting-cap.md §3.5: everyone votes, A also for B. */
const workedExample = () =>
  input({
    basis: [member('A', 30), member('B', 10), ...OTHERS.map((id) => member(id, 6))],
    present: ['A', ...OTHERS],
    proxies: [{ grantorShareholderId: 'B', delegateShareholderId: 'A' }],
    voters: ['A', 'B', ...OTHERS],
  });

describe('percentToBasisPoints', () => {
  it('turns a Decimal(5,2) percent into whole basis points', () => {
    expect(percentToBasisPoints('10')).toBe(1000);
    expect(percentToBasisPoints('10.00')).toBe(1000);
    expect(percentToBasisPoints('33.33')).toBe(3333);
    expect(percentToBasisPoints('0.01')).toBe(1);
    expect(percentToBasisPoints(12.5)).toBe(1250);
    expect(percentToBasisPoints('100')).toBe(10000);
  });

  it('refuses values outside (0, 100] or with more than 2 decimals', () => {
    for (const bad of ['0', '-1', '100.01', '10.001', 'abc', '', NaN]) {
      expect(() => percentToBasisPoints(bad)).toThrow(RangeError);
    }
  });
});

describe('formatMillionths', () => {
  it('writes millionths as a fixed 6-decimal string', () => {
    expect(formatMillionths(7_500_000n)).toBe('7.500000');
    expect(formatMillionths(0n)).toBe('0.000000');
    expect(formatMillionths(1n)).toBe('0.000001');
    expect(formatMillionths(123_456_789n)).toBe('123.456789');
  });
});

describe('computeVotingWeights — cap', () => {
  it('reproduces the worked example of the spec (A 7.5, B 2.5, others 6)', () => {
    const r = computeVotingWeights(workedExample());

    expect(r.denominator).toBe(100);
    expect(r.limitMillionths).toBe(10n * M);
    const a = r.weights.get('A')!;
    const b = r.weights.get('B')!;
    expect(a).toMatchObject({ raw: 30, eligible: 30, holderShareholderId: 'A', holderTotal: 40 });
    expect(a.factorMillionths).toBe(250_000n);
    expect(a.cappedMillionths).toBe(7_500_000n);
    expect(a.reasons).toEqual(['CAPPED']);
    expect(b).toMatchObject({ holderShareholderId: 'A', holderTotal: 40 });
    expect(b.cappedMillionths).toBe(2_500_000n);
    expect(b.reasons).toEqual(['CAPPED']);
    const c = r.weights.get('C')!;
    expect(c.cappedMillionths).toBe(6n * M);
    expect(c.factorMillionths).toBe(M);
    expect(c.reasons).toEqual([]);
  });

  it('without counting proxies, A and B are capped separately', () => {
    const r = computeVotingWeights({
      ...workedExample(),
      settings: { ...CAP_10, includesProxies: false },
    });
    // D is unchanged (100, L = 10). A: 30 -> 10. B: 10 -> 10, not capped.
    expect(r.weights.get('A')!.cappedMillionths).toBe(10n * M);
    expect(r.weights.get('A')!.holderShareholderId).toBe('A');
    expect(r.weights.get('B')!.holderShareholderId).toBe('B');
    expect(r.weights.get('B')!.cappedMillionths).toBe(10n * M);
    expect(r.weights.get('B')!.reasons).toEqual([]);
  });

  it('caps only the one member above the limit', () => {
    const r = computeVotingWeights(
      input({
        basis: [member('big', 50), member('s1', 25), member('s2', 25)],
        present: ['big', 's1', 's2'],
        voters: ['big', 's1', 's2'],
        settings: { ...CAP_10, capBasisPoints: 3000 },
      }),
    );
    // D = 100, L = 30.
    expect(r.weights.get('big')!.cappedMillionths).toBe(30n * M);
    expect(r.weights.get('s1')!.cappedMillionths).toBe(25n * M);
    expect(r.weights.get('s2')!.cappedMillionths).toBe(25n * M);
  });

  it('changes nothing when everyone is under the cap', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'];
    const r = computeVotingWeights(
      input({ basis: ids.map((id) => member(id, 3)), present: ids, voters: ids }),
    );
    // D = 36, L = 3.6; every member holds 3.
    for (const id of ids) {
      expect(r.weights.get(id)!.cappedMillionths).toBe(3n * M);
      expect(r.weights.get(id)!.reasons).toEqual([]);
    }
  });

  it('counts abstainers in D and caps them, and the outcome ignores abstentions', () => {
    const r = computeVotingWeights(
      input({
        basis: [member('for', 10), member('against', 10), member('abst', 80)],
        voters: ['for', 'against', 'abst'],
        settings: { ...CAP_10, capBasisPoints: 5000 },
      }),
    );
    // Nobody checked in: voters count as present. D = 100, L = 50.
    expect(r.denominator).toBe(100);
    expect(r.weights.get('abst')!.cappedMillionths).toBe(50n * M);
    expect(r.weights.get('abst')!.reasons).toEqual(['CAPPED']);
    expect(outcomeFromMillionths(MajorityType.SIMPLE, 10n * M, 10n * M)).toBe(false);
  });

  it('rounds down to 6 decimals and never lets a holder exceed L', () => {
    // Holder X holds own 1 + three grantors of 1 = 4; others make D = 10 -> L = 1 at 10 %.
    const r = computeVotingWeights(
      input({
        basis: [
          member('X', 1),
          member('g1', 1),
          member('g2', 1),
          member('g3', 1),
          member('o1', 3),
          member('o2', 3),
        ],
        present: ['X', 'o1', 'o2'],
        voters: ['X', 'g1', 'g2', 'g3', 'o1', 'o2'],
        proxies: ['g1', 'g2', 'g3'].map((g) => ({
          grantorShareholderId: g,
          delegateShareholderId: 'X',
        })),
        settings: { ...CAP_10, capBasisPoints: 1000 },
      }),
    );
    expect(r.denominator).toBe(10);
    expect(r.limitMillionths).toBe(M);
    // 1 * 1 / 4 = 0.25 each; exact.
    expect(r.weights.get('X')!.cappedMillionths).toBe(250_000n);

    // 1/3 case: L = 1, holder total 3 -> 0.333333 each, sum 0.999999 <= 1.
    const r3 = computeVotingWeights(
      input({
        basis: [member('Y', 1), member('h1', 1), member('h2', 1), member('p', 7)],
        present: ['Y', 'p'],
        voters: ['Y', 'h1', 'h2', 'p'],
        proxies: ['h1', 'h2'].map((g) => ({ grantorShareholderId: g, delegateShareholderId: 'Y' })),
      }),
    );
    expect(r3.limitMillionths).toBe(M);
    const held = ['Y', 'h1', 'h2'].map((id) => r3.weights.get(id)!.cappedMillionths);
    expect(held).toEqual([333_333n, 333_333n, 333_333n]);
    expect(held.reduce((s, x) => s + x, 0n) <= r3.limitMillionths!).toBe(true);
  });

  it('keeps every holder at or below L on uneven splits', () => {
    const basis = [member('H', 7), member('q1', 11), member('q2', 13), member('z', 50)];
    const r = computeVotingWeights(
      input({
        basis,
        present: ['H', 'z'],
        voters: ['H', 'q1', 'q2', 'z'],
        proxies: ['q1', 'q2'].map((g) => ({ grantorShareholderId: g, delegateShareholderId: 'H' })),
        settings: { ...CAP_10, capBasisPoints: 1733 },
      }),
    );
    // D = 81, L = 14.0373
    expect(r.limitMillionths).toBe(14_037_300n);
    const sumH = ['H', 'q1', 'q2']
      .map((id) => r.weights.get(id)!.cappedMillionths)
      .reduce((s, x) => s + x, 0n);
    expect(sumH <= r.limitMillionths!).toBe(true);
    expect(r.limitMillionths! - sumH < 3n).toBe(true);
  });

  it('does not depend on input order or on how the votes are split', () => {
    const base = workedExample();
    const shuffled: VotingRulesInput = {
      ...base,
      basis: [...base.basis].reverse(),
      present: [...base.present].reverse(),
      voters: [...base.voters].reverse(),
      proxies: [...base.proxies].reverse(),
    };
    const a = computeVotingWeights(base);
    const b = computeVotingWeights(shuffled);
    // Who casts B's vote (A for B, or B itself) is not an input: only the set of voters is.
    for (const id of ['A', 'B', 'C', 'L']) {
      expect(b.weights.get(id)).toEqual(a.weights.get(id));
    }
    expect(b.denominator).toBe(a.denominator);
  });

  it("uncast proxy does not reduce the holder's own capped weight", () => {
    // Spec example, but B never votes: total(A) = 30, D = 100, L = 10, f(A) = 1/3.
    const r = computeVotingWeights({ ...workedExample(), voters: ['A', ...OTHERS] });

    expect(r.denominator).toBe(100);
    expect(r.weights.get('A')).toMatchObject({ holderShareholderId: 'A', holderTotal: 30 });
    expect(r.weights.get('A')!.cappedMillionths).toBe(10n * M);
    expect(r.weights.get('A')!.factorMillionths).toBe(333_333n);
  });

  it("an uncast proxy alone leaves the holder's own vote uncapped", () => {
    // A 6 votes, holds B's 30 by proxy; B does not vote. Without B: total(A) = 6 <= L.
    const r = computeVotingWeights(
      input({
        basis: [member('A', 6), member('B', 30), member('P', 64)],
        present: ['A', 'P'],
        proxies: [{ grantorShareholderId: 'B', delegateShareholderId: 'A' }],
        voters: ['A', 'P'],
      }),
    );
    // D = 6 + 30 + 64 = 100 (B is represented), L = 10.
    expect(r.weights.get('A')!.cappedMillionths).toBe(6n * M);
    expect(r.weights.get('A')!.reasons).toEqual([]);
  });

  it('counts every voter in D, so no holder total exceeds what D counts', () => {
    // Nobody checked in and a proxy whose delegate is absent: voters still enter D.
    const cases: VotingRulesInput[] = [
      workedExample(),
      input({
        basis: [member('A', 30), member('B', 10), member('C', 5)],
        present: [],
        proxies: [{ grantorShareholderId: 'B', delegateShareholderId: 'A' }],
        voters: ['A', 'B', 'C'],
      }),
      input({
        basis: [member('A', 30), member('B', 10), member('C', 5), member('Z', 99)],
        present: ['C'],
        proxies: [
          { grantorShareholderId: 'A', delegateShareholderId: 'B' },
          { grantorShareholderId: 'B', delegateShareholderId: 'C' },
        ],
        voters: ['A', 'B', 'C'],
      }),
    ];
    for (const c of cases) {
      const r = computeVotingWeights(c);
      const voters = new Set(c.voters);
      const eligibleOfVoters = [...voters].reduce((s, id) => s + r.weights.get(id)!.eligible, 0);
      expect(eligibleOfVoters).toBeLessThanOrEqual(r.denominator);
      const holders = new Map<string, number>();
      for (const id of voters) {
        const w = r.weights.get(id)!;
        holders.set(w.holderShareholderId, w.holderTotal);
      }
      const sumOfTotals = [...holders.values()].reduce((s, t) => s + t, 0);
      expect(sumOfTotals).toBe(eligibleOfVoters);
      for (const t of holders.values()) expect(t).toBeLessThanOrEqual(r.denominator);
    }
  });

  it('follows a proxy chain to the last delegate', () => {
    // A -> B -> C: C holds A, B and itself.
    const r = computeVotingWeights(
      input({
        basis: [member('A', 10), member('B', 10), member('C', 10), member('P', 70)],
        present: ['C', 'P'],
        proxies: [
          { grantorShareholderId: 'A', delegateShareholderId: 'B' },
          { grantorShareholderId: 'B', delegateShareholderId: 'C' },
        ],
        voters: ['A', 'B', 'C', 'P'],
        settings: { ...CAP_10, capBasisPoints: 1500 },
      }),
    );
    // D = 100 (A is a voter, B is represented by C), L = 15; total(C) = 30 -> f = 0.5.
    for (const id of ['A', 'B', 'C']) {
      expect(r.weights.get(id)).toMatchObject({ holderShareholderId: 'C', holderTotal: 30 });
      expect(r.weights.get(id)!.cappedMillionths).toBe(5n * M);
    }
  });

  it('lets every member of a proxy cycle hold itself', () => {
    // A -> B -> C -> A is a cycle; D -> A leads into it and is held by A.
    const r = computeVotingWeights(
      input({
        basis: ['A', 'B', 'C', 'D'].map((id) => member(id, 10)).concat(member('P', 60)),
        present: ['A', 'B', 'C', 'P'],
        proxies: [
          { grantorShareholderId: 'A', delegateShareholderId: 'B' },
          { grantorShareholderId: 'B', delegateShareholderId: 'C' },
          { grantorShareholderId: 'C', delegateShareholderId: 'A' },
          { grantorShareholderId: 'D', delegateShareholderId: 'A' },
        ],
        voters: ['A', 'B', 'C', 'D', 'P'],
        settings: { ...CAP_10, capBasisPoints: 1500 },
      }),
    );
    expect(r.weights.get('A')!.holderShareholderId).toBe('A');
    expect(r.weights.get('B')!.holderShareholderId).toBe('B');
    expect(r.weights.get('C')!.holderShareholderId).toBe('C');
    expect(r.weights.get('D')!.holderShareholderId).toBe('A');
    // D = 100, L = 15. total(A) = 20 -> 7.5 each; B and C hold 10 each, under L.
    expect(r.weights.get('A')!.cappedMillionths).toBe(7_500_000n);
    expect(r.weights.get('D')!.cappedMillionths).toBe(7_500_000n);
    expect(r.weights.get('B')!.cappedMillionths).toBe(10n * M);
  });

  it('holds every shareholder itself when proxies are not counted, even in a chain', () => {
    const r = computeVotingWeights(
      input({
        basis: [member('A', 10), member('B', 10), member('C', 10)],
        present: ['C'],
        proxies: [
          { grantorShareholderId: 'A', delegateShareholderId: 'B' },
          { grantorShareholderId: 'B', delegateShareholderId: 'C' },
        ],
        voters: ['A', 'B', 'C'],
        settings: { ...CAP_10, includesProxies: false },
      }),
    );
    for (const id of ['A', 'B', 'C']) {
      expect(r.weights.get(id)!.holderShareholderId).toBe(id);
    }
  });

  it('uses every vote in the coop as D with the ALL_VOTES basis', () => {
    const r = computeVotingWeights(
      input({
        basis: [member('A', 20), member('absent', 180)],
        present: ['A'],
        voters: ['A'],
        settings: { ...CAP_10, basis: 'ALL_VOTES' },
      }),
    );
    expect(r.denominator).toBe(200);
    expect(r.limitMillionths).toBe(20n * M);
    expect(r.weights.get('A')!.cappedMillionths).toBe(20n * M);
    expect(r.weights.get('A')!.reasons).toEqual([]);
  });

  it('PER_SHAREHOLDER with a proxy: one vote each, the delegate is capped on two', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const r = computeVotingWeights(
      input({
        votingWeight: VotingWeight.PER_SHAREHOLDER,
        basis: [member('del', 5), member('gr', 100), ...ids.map((id) => member(id, 1))],
        present: ['del', ...ids],
        proxies: [{ grantorShareholderId: 'gr', delegateShareholderId: 'del' }],
        voters: ['del', 'gr', ...ids],
      }),
    );
    // D = 10 (del, gr, 8 others), L = 1. del holds 2 -> f = 0.5.
    expect(r.denominator).toBe(10);
    expect(r.weights.get('del')).toMatchObject({ raw: 1, eligible: 1, holderTotal: 2 });
    expect(r.weights.get('del')!.cappedMillionths).toBe(500_000n);
    expect(r.weights.get('gr')!.cappedMillionths).toBe(500_000n);
    expect(r.weights.get('a')!.cappedMillionths).toBe(M);
  });

  it('counts a grantor only when the delegate is present', () => {
    const r = computeVotingWeights(
      input({
        basis: [member('del', 5), member('gr', 5), member('p', 10)],
        present: ['p'],
        proxies: [{ grantorShareholderId: 'gr', delegateShareholderId: 'del' }],
        settings: { ...CAP_10, capEnabled: false },
      }),
    );
    expect(r.denominator).toBe(10);
    expect(r.limitMillionths).toBeNull();
  });
});

describe('computeVotingWeights — art. 6:41 suspension', () => {
  const SUSPEND: VotingRulesSettings = { ...CAP_10, capEnabled: false, suspendOnUnpaidCall: true };

  it('PER_SHARE: a partially paid member votes with fully paid shares only', () => {
    const r = computeVotingWeights(
      input({
        basis: [member('part', 10, 4), member('full', 6)],
        present: ['part', 'full'],
        settings: SUSPEND,
      }),
    );
    expect(r.weights.get('part')).toMatchObject({ raw: 10, eligible: 4, reasons: ['UNPAID_CALL'] });
    expect(r.weights.get('part')!.cappedMillionths).toBe(4n * M);
    expect(r.weights.get('full')).toMatchObject({ raw: 6, eligible: 6, reasons: [] });
    // Suspended votes are not in D.
    expect(r.denominator).toBe(10);
    expect(r.limitMillionths).toBeNull();
  });

  it('PER_SHAREHOLDER: no vote without a fully paid voting share', () => {
    const r = computeVotingWeights(
      input({
        votingWeight: VotingWeight.PER_SHAREHOLDER,
        basis: [member('unpaid', 3, 0), member('onepaid', 3, 1)],
        present: ['unpaid', 'onepaid'],
        settings: SUSPEND,
      }),
    );
    expect(r.weights.get('unpaid')).toMatchObject({
      raw: 1,
      eligible: 0,
      reasons: ['UNPAID_CALL'],
    });
    expect(r.weights.get('onepaid')).toMatchObject({ raw: 1, eligible: 1, reasons: [] });
  });

  it('without suspension an unpaid share still votes', () => {
    const r = computeVotingWeights(
      input({ basis: [member('part', 10, 4)], present: ['part'], settings: CAP_10 }),
    );
    expect(r.weights.get('part')).toMatchObject({ raw: 10, eligible: 10 });
  });

  it('combines suspension and cap: suspended votes are out of D and out of the total', () => {
    const r = computeVotingWeights(
      input({
        basis: [member('x', 50, 10), member('y', 40)],
        present: ['x', 'y'],
        voters: ['x', 'y'],
        settings: { ...CAP_10, suspendOnUnpaidCall: true, capBasisPoints: 2000 },
      }),
    );
    // D = 10 + 40 = 50, L = 10. y: 40 -> 10.
    expect(r.denominator).toBe(50);
    expect(r.weights.get('x')!.cappedMillionths).toBe(10n * M);
    expect(r.weights.get('x')!.reasons).toEqual(['UNPAID_CALL']);
    expect(r.weights.get('y')!.cappedMillionths).toBe(10n * M);
    expect(r.weights.get('y')!.reasons).toEqual(['CAPPED']);
  });
});

describe('computeVotingWeights — record day membership', () => {
  it('gives 0 and NOT_A_MEMBER to a voter without shares on the record day', () => {
    const r = computeVotingWeights(
      input({ basis: [member('m', 5)], voters: ['m', 'late'], subjects: ['late'] }),
    );
    expect(r.weights.get('late')).toMatchObject({
      raw: 0,
      eligible: 0,
      cappedMillionths: 0n,
      reasons: ['NOT_A_MEMBER'],
    });
    expect(r.denominator).toBe(5);
  });

  it('treats a basis row with isMember false as not a member', () => {
    const r = computeVotingWeights(
      input({
        basis: [
          { shareholderId: 'gone', isMember: false, votingShares: 0, fullyPaidVotingShares: 0 },
        ],
        voters: ['gone'],
      }),
    );
    expect(r.weights.get('gone')!.reasons).toEqual(['NOT_A_MEMBER']);
  });

  it('gives NO_VOTING_CLASS to a member with only non-voting shares', () => {
    const r = computeVotingWeights(
      input({
        votingWeight: VotingWeight.PER_SHAREHOLDER,
        basis: [member('nv', 0)],
        voters: ['nv'],
      }),
    );
    expect(r.weights.get('nv')).toMatchObject({
      raw: 0,
      eligible: 0,
      reasons: ['NO_VOTING_CLASS'],
    });
  });
});

describe('outcomeFromMillionths', () => {
  const service = new VotesService({} as never, {} as never);
  const cases: Array<[MajorityType, number, number]> = [
    [MajorityType.SIMPLE, 5, 4],
    [MajorityType.SIMPLE, 5, 5],
    [MajorityType.SIMPLE, 0, 0],
    [MajorityType.TWO_THIRDS, 6, 3],
    [MajorityType.TWO_THIRDS, 5, 3],
    [MajorityType.TWO_THIRDS, 0, 0],
    [MajorityType.THREE_QUARTERS, 9, 3],
    [MajorityType.THREE_QUARTERS, 8, 3],
  ];

  it.each(cases)('%s %d for, %d against agrees with computeOutcome', (majorityType, f, a) => {
    expect(outcomeFromMillionths(majorityType, BigInt(f) * M, BigInt(a) * M)).toBe(
      service.computeOutcome({ majorityType, votesFor: f, votesAgainst: a, votesAbstain: 0 }),
    );
  });

  it('compares fractions exactly', () => {
    // 2/3 of 3.000003 = 2.000002: exactly on the line passes.
    expect(outcomeFromMillionths(MajorityType.TWO_THIRDS, 2_000_002n, 1_000_001n)).toBe(true);
    expect(outcomeFromMillionths(MajorityType.TWO_THIRDS, 2_000_001n, 1_000_001n)).toBe(false);
  });
});
