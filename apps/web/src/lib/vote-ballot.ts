import type { RecordVoteInput, ResolutionBallotStateDto, VoteChoice } from '@opencoop/shared';

/** A ballot maps a member id to a choice. A missing key means "no choice". */
export type Ballot = Record<string, VoteChoice>;

/**
 * Starting ballot for the dialog. Only the signed-in user's own earlier votes are prefilled.
 * No row defaults to ABSTAIN, and other members' choices are never known here.
 */
export function initialBallot(
  rowIds: readonly string[] | undefined,
  ownVotes: ResolutionBallotStateDto['ownVotes'] | undefined,
): Ballot {
  const shown = new Set(rowIds ?? []);
  const ballot: Ballot = {};
  for (const v of ownVotes ?? []) {
    if (shown.has(v.shareholderId)) ballot[v.shareholderId] = v.choice;
  }
  return ballot;
}

/** True when the row has a choice that differs from its initial state. */
export function isRowChanged(id: string, ballot: Ballot, initial: Ballot): boolean {
  return ballot[id] !== undefined && ballot[id] !== initial[id];
}

/** Put a row back to its initial state: unset, or the own earlier vote. */
export function resetRow(ballot: Ballot, id: string, initial: Ballot): Ballot {
  const next = { ...ballot };
  if (initial[id] !== undefined) next[id] = initial[id];
  else delete next[id];
  return next;
}

/**
 * After a 409 and a refetch of the ballot state:
 * - a row the admin did not change follows the new initial state (so a stale own prefill is
 *   never resent as a "change");
 * - a choice made while the member had no vote is dropped once that member has one: the
 *   admin must pick again, knowing a vote now exists;
 * - a deliberate change to a vote that was already recorded is kept.
 */
export function rebaseBallot(
  current: Ballot | undefined,
  oldInitial: Ballot | undefined,
  newInitial: Ballot | undefined,
  oldVotedIds: ReadonlySet<string> | undefined,
  newVotedIds: ReadonlySet<string> | undefined,
): Ballot {
  const next: Ballot = { ...(newInitial ?? {}) };
  const before = oldInitial ?? {};
  for (const [id, choice] of Object.entries(current ?? {})) {
    if (choice === before[id]) continue;
    const newlyVoted = !!newVotedIds?.has(id) && !oldVotedIds?.has(id);
    if (newlyVoted) continue;
    next[id] = choice;
  }
  return next;
}

/**
 * Votes to POST: rows with a choice that differs from the initial state.
 * `replaceExisting` is set only when the member already has a recorded vote.
 */
export function buildVoteSubmission(
  rowIds: readonly string[] | undefined,
  ballot: Ballot | undefined,
  initial: Ballot | undefined,
  votedIds: ReadonlySet<string> | undefined,
  proxyByGrantor: ReadonlyMap<string, string> | undefined,
): RecordVoteInput[] {
  const votes: RecordVoteInput[] = [];
  const b = ballot ?? {};
  const init = initial ?? {};
  for (const shareholderId of rowIds ?? []) {
    const choice = b[shareholderId];
    if (choice === undefined || choice === init[shareholderId]) continue;
    const vote: RecordVoteInput = { shareholderId, choice };
    const castViaProxyId = proxyByGrantor?.get(shareholderId);
    if (castViaProxyId) vote.castViaProxyId = castViaProxyId;
    if (votedIds?.has(shareholderId)) vote.replaceExisting = true;
    votes.push(vote);
  }
  return votes;
}
