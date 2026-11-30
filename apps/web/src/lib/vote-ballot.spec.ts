import type { VoteChoice } from '@opencoop/shared';
import {
  buildVoteSubmission,
  initialBallot,
  isRowChanged,
  mergeBallot,
  resetRow,
} from './vote-ballot';

const rows = ['a', 'b', 'c'];

describe('initialBallot', () => {
  it('has no default choice, so nothing is ABSTAIN', () => {
    expect(initialBallot(rows, [])).toEqual({});
  });

  it('prefills only own votes for rows shown', () => {
    const own = [
      { shareholderId: 'a', choice: 'FOR' as VoteChoice },
      { shareholderId: 'zzz', choice: 'AGAINST' as VoteChoice },
    ];
    expect(initialBallot(rows, own)).toEqual({ a: 'FOR' });
  });

  it('copes with undefined and empty inputs', () => {
    expect(initialBallot(undefined, undefined)).toEqual({});
    expect(initialBallot([], [{ shareholderId: 'a', choice: 'FOR' }])).toEqual({});
  });
});

describe('buildVoteSubmission', () => {
  const noProxy = new Map<string, string>();

  it('sends nothing for untouched rows, even if other members already voted', () => {
    const initial = initialBallot(rows, []);
    expect(buildVoteSubmission(rows, initial, initial, new Set(['b']), noProxy)).toEqual([]);
  });

  it('does not resend an unchanged own vote', () => {
    const initial = initialBallot(rows, [{ shareholderId: 'a', choice: 'FOR' }]);
    expect(buildVoteSubmission(rows, { ...initial }, initial, new Set(['a']), noProxy)).toEqual(
      [],
    );
  });

  it('sends a changed own vote with replaceExisting', () => {
    const initial = initialBallot(rows, [{ shareholderId: 'a', choice: 'FOR' }]);
    expect(
      buildVoteSubmission(rows, { a: 'AGAINST' }, initial, new Set(['a']), noProxy),
    ).toEqual([{ shareholderId: 'a', choice: 'AGAINST', replaceExisting: true }]);
  });

  it('sends an explicit choice for an already-voted member with replaceExisting', () => {
    const initial = initialBallot(rows, []);
    expect(
      buildVoteSubmission(rows, { b: 'ABSTAIN' }, initial, new Set(['b']), noProxy),
    ).toEqual([{ shareholderId: 'b', choice: 'ABSTAIN', replaceExisting: true }]);
  });

  it('sends a new vote without replaceExisting', () => {
    const initial = initialBallot(rows, []);
    expect(buildVoteSubmission(rows, { c: 'FOR' }, initial, new Set(), noProxy)).toEqual([
      { shareholderId: 'c', choice: 'FOR' },
    ]);
  });

  it('keeps the proxy id for grantors', () => {
    const initial = initialBallot(rows, []);
    const proxies = new Map([['c', 'proxy-1']]);
    expect(buildVoteSubmission(rows, { c: 'FOR' }, initial, new Set(), proxies)).toEqual([
      { shareholderId: 'c', choice: 'FOR', castViaProxyId: 'proxy-1' },
    ]);
  });

  it('ignores ballot entries for rows that are not shown', () => {
    expect(buildVoteSubmission(rows, { zzz: 'FOR' }, {}, new Set(), noProxy)).toEqual([]);
  });

  it('copes with undefined inputs', () => {
    expect(buildVoteSubmission(undefined, undefined, undefined, undefined, undefined)).toEqual([]);
  });
});

describe('row helpers', () => {
  it('detects a changed row', () => {
    expect(isRowChanged('a', { a: 'FOR' }, {})).toBe(true);
    expect(isRowChanged('a', { a: 'FOR' }, { a: 'FOR' })).toBe(false);
    expect(isRowChanged('a', {}, { a: 'FOR' })).toBe(false);
    expect(isRowChanged('a', {}, {})).toBe(false);
  });

  it('resets a row to unset or to the own earlier vote', () => {
    expect(resetRow({ a: 'FOR', b: 'AGAINST' }, 'a', {})).toEqual({ b: 'AGAINST' });
    expect(resetRow({ a: 'AGAINST' }, 'a', { a: 'FOR' })).toEqual({ a: 'FOR' });
  });

  it('merge keeps explicit selections and fills the rest from the new initial', () => {
    expect(mergeBallot({ a: 'AGAINST' }, { a: 'FOR', b: 'FOR' })).toEqual({
      a: 'AGAINST',
      b: 'FOR',
    });
  });
});
