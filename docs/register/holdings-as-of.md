# Holdings as of a date

`HoldingsAsOfService` (`apps/api/src/modules/register/holdings-as-of.service.ts`) answers
"who held which shares on date X". It reads only `register_entries`. Every query is
scoped to one coop.

The formal register itself (numbering, immutability, extracts, backfill) is described in
[formal-register.md](formal-register.md).

## API

| Method                                                    | Returns                                                   |
| --------------------------------------------------------- | --------------------------------------------------------- |
| `getHoldingsAsOf(coopId, asOf, opts)`                     | Holdings of every member on `asOf`, plus totals per class |
| `getMemberHoldingAsOf(coopId, shareholderId, asOf, opts)` | One member, or `null` when the id is not in this coop     |
| `getMembershipHistory(coopId, shareholderId, opts)`       | Periods in which the member held at least one share       |
| `getVotingBasisAsOf(coopId, asOf, opts)`                  | Raw input for vote weighting (no rule applied)            |
| `getEntriesAsOf(coopId, asOf, opts)`                      | Register entries up to `asOf`, by sequence number         |

Options:

- `knownAt` — only entries with `recordedAt <= knownAt` count. This gives "the register as
  it was written at that moment". Default: now, so later corrections of earlier facts are
  included.
- `shareholderIds` — restrict to these members. Ids from another coop are ignored.
- `includeFormerMembers` — also return members with 0 shares on `asOf` who held shares
  before. Default `false`.

Types are in `apps/api/src/modules/register/register.types.ts`. Money is a number in euros,
rounded to cents.

## Which entries count

`asOf` is a calendar day (Europe/Brussels), inclusive. `effectiveDate` is stored as a
date (`@db.Date`). Within one day, entries apply in sequence-number order.

An entry counts on `asOf` when `effectiveDate <= asOf` and `recordedAt <= knownAt`.
`recordedAt` never goes down as the sequence number goes up (the insert trigger enforces
it), so a `knownAt` view is always a prefix of the register: entries 1 … n.

A `CORRECTION` entry reverses exactly one earlier entry. It carries the effective date of
the entry it reverses. A corrected entry therefore disappears from every `asOf` view once
the correction is known, and stays visible in a `knownAt` view from before the correction.

## Effect of each entry type

Per member, per share class. All stored values are 0 or positive; the type gives the sign.

| Type                       | Shares                                    | Subscribed capital             | Paid-in capital                                      |
| -------------------------- | ----------------------------------------- | ------------------------------ | ---------------------------------------------------- |
| `ISSUE`                    | + quantity                                | + amount                       | 0                                                    |
| `PAYMENT`                  | 0                                         | 0                              | + amount                                             |
| `TRANSFER`                 | from − quantity, to + quantity            | moves quantity × pricePerShare | moves paidInAmount                                   |
| `WITHDRAWAL` / `EXCLUSION` | − quantity                                | − quantity × pricePerShare     | − paidInAmount                                       |
| `REPAYMENT`                | 0                                         | 0                              | 0 (payout to the member; recorded for art. 6:120 §2) |
| `CORRECTION`               | the exact opposite of the corrected entry |                                |                                                      |

`unpaidAmount = max(0, subscribed − paidIn)`.

## Membership

A member is a shareholder who holds at least one share (any class) on `asOf`. This matches
how the app derives `Shareholder.status` today: BUY rows in ACTIVE or COMPLETED, minus
COMPLETED SELL rows. `memberSince` is the start of the membership period that contains
`asOf`. A member who left and came back has two periods.

`deceasedAt` comes from `Shareholder.deceasedAt` and is returned only when it is on or
before `asOf`.

## Voting basis (not yet used for voting)

`getVotingBasisAsOf` returns, per member:

- `votingShares` — shares in classes with `hasVotingRights = true`
- `fullyPaidVotingShares` — per class `min(shares, floor(paidIn / pricePerShare))`
- `unpaidAmountOnVotingShares` — input for the art. 6:41 suspension check

`hasVotingRights` is the current flag on the share class. Its history is not tracked.

Vote weighting in `meetings/votes.service.ts` does **not** use this yet. The switch-over is
wave 2 work:

1. Pick the reference date of the meeting (convocation date or meeting date: decision for
   the board, see open questions).
2. Replace the current share count in `votes.service.ts` with `getVotingBasisAsOf`.
3. Apply the weighting rule of the meeting (`PER_SHAREHOLDER` or `PER_SHARE`) to members
   with `isMember = true`, using `votingShares` or `fullyPaidVotingShares` as the statutes
   require.
4. Apply the statutory voting cap on top of that result.

## Limits

- The service only knows what is in `register_entries`. A coop whose register was not yet
  backfilled returns empty holdings. Run the backfill (see formal-register.md) and check
  the reconciliation first.
- Share class flags (`hasVotingRights`, price) are current values, not historical values.
- `deceasedAt` is read from the `shareholders` table, not from the register. Death is not
  yet a register act.
- Entries carry a lot reference (`lotId`: the BUY registration), but the calculation is per
  class. `fullyPaidVotingShares` uses the class's current price; per-lot paid-in is
  possible later without a schema change.
