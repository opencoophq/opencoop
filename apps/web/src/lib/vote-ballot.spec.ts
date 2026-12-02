import type { VoteChoice } from '@opencoop/shared';
import {
  buildVoteSubmission,
  initialBallot,
  isRowChanged,
  rebaseBallot,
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
    expect(buildVoteSubmission(rows, { ...initial }, initial, new Set(['a']), noProxy)).toEqual([]);
  });

  it('sends a changed own vote with replaceExisting', () => {
    const initial = initialBallot(rows, [{ shareholderId: 'a', choice: 'FOR' }]);
    expect(buildVoteSubmission(rows, { a: 'AGAINST' }, initial, new Set(['a']), noProxy)).toEqual([
      { shareholderId: 'a', choice: 'AGAINST', replaceExisting: true },
    ]);
  });

  it('sends an explicit choice for an already-voted member with replaceExisting', () => {
    const initial = initialBallot(rows, []);
    expect(buildVoteSubmission(rows, { b: 'ABSTAIN' }, initial, new Set(['b']), noProxy)).toEqual([
      { shareholderId: 'b', choice: 'ABSTAIN', replaceExisting: true },
    ]);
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

  it('rebase keeps explicit selections and fills the rest from the new initial', () => {
    expect(
      rebaseBallot(
        { a: 'AGAINST' },
        {},
        { a: 'FOR', b: 'FOR' },
        new Set(['a']),
        new Set(['a', 'b']),
      ),
    ).toEqual({
      a: 'AGAINST',
      b: 'FOR',
    });
  });

  it('rebase: an unchanged own prefill follows the refreshed vote, so it is not resent', () => {
    // Own vote was FOR; another admin changed it to AGAINST in the meantime.
    const rebased = rebaseBallot(
      { me: 'FOR' },
      { me: 'FOR' },
      { me: 'AGAINST' },
      new Set(['me']),
      new Set(['me']),
    );
    expect(rebased).toEqual({ me: 'AGAINST' });
    expect(
      buildVoteSubmission(['me'], rebased, { me: 'AGAINST' }, new Set(['me']), undefined),
    ).toEqual([]);
  });

  it('rebase: a choice made for a member who had no vote is cleared once that member has one', () => {
    const rebased = rebaseBallot({ x: 'FOR', y: 'AGAINST' }, {}, {}, new Set(), new Set(['x']));
    expect(rebased).toEqual({ y: 'AGAINST' });
    expect(buildVoteSubmission(['x', 'y'], rebased, {}, new Set(['x']), undefined)).toEqual([
      { shareholderId: 'y', choice: 'AGAINST' },
    ]);
  });

  it('rebase: a deliberate change to an already-recorded vote is kept', () => {
    expect(rebaseBallot({ x: 'AGAINST' }, {}, {}, new Set(['x']), new Set(['x']))).toEqual({
      x: 'AGAINST',
    });
  });

  it('rebase handles undefined inputs', () => {
    expect(rebaseBallot(undefined, undefined, undefined, undefined, undefined)).toEqual({});
  });
});
