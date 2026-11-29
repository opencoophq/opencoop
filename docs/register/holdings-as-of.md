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
  it was written at that moment". Default: every entry recorded so far, so later
  corrections of earlier facts are included. Without `knownAt` there is no `recordedAt`
  filter, because `recordedAt` is database time and the app clock can lag behind it.
- `maxSequenceNumber` — only entries up to this sequence number count. The cut-off is the
  lower of this and the one `knownAt` gives. Pass the same value to several reads to see
  one register prefix while new entries are written. The extract does this with the last
  sequence number of its catch-up sync, without `knownAt`. If its reads stop short of that
  number, it answers `503` and logs no extract.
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
- `fullyPaidVotingShares` — per class `min(shares, floor(paidIn / nominalPerShare))`
- `unpaidAmountOnVotingShares` — input for the art. 6:41 suspension check

`nominalPerShare` comes from the register, not from the share class: `subscribed / shares`
of the member's holding in that class. It is exact when all lots have one price, and the
average otherwise. A later change of the class price does not change it. A nominal of 0
counts as fully paid.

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
- Share class flags (`hasVotingRights`) are current values, not historical values.
- `deceasedAt` is read from the `shareholders` table, not from the register. Death is not
  yet a register act.
- Entries carry a lot reference (`lotId`: the BUY registration), but the calculation is per
  class. `fullyPaidVotingShares` uses the average nominal of the class holding; per-lot
  paid-in is possible later without a schema change.

## Agreements with wave 2

Recorded on 2026-11-29 for the designs in PR #293 (member voting) and PR #294
(withdrawal and exclusion). Change them only together with those designs.

### Member voting (`docs/design/member-voting.md` §2)

The voting design assumes `getHoldings(coopId, asOf, { shareholderIds })` returning flat
`HoldingRow`s. `getHoldingsAsOf` covers it; the voter snapshot flattens
`members[].classes[]`:

| `HoldingRow` field   | Source in `HoldingsAsOf`                                                                                                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shareholderId`      | `members[].shareholderId`                                                                                                                                                                 |
| `shareClassId`       | `members[].classes[].shareClassId`                                                                                                                                                        |
| `hasVotingRights`    | `classes[].hasVotingRights` (current class flag)                                                                                                                                          |
| `shares`             | `classes[].shares`                                                                                                                                                                        |
| `paidUpAmount`       | `classes[].paidInAmount`                                                                                                                                                                  |
| `calledUnpaidAmount` | Not available: OpenCoop has no capital calls (opgevraagde stortingen). Use `0` ("unknown"), as the design allows. `classes[].unpaidAmount` is subscribed minus paid, not the called part. |

Differences from the assumed contract:

- Money is a `number` in euros (cents precision), not a `Decimal`.
- `asOf` is the end of the Europe/Brussels calendar day, as the design assumes. The result
  returns `asOf` as that day (00:00 UTC form).
- Pass `{ shareholderIds }` to limit the snapshot; ids from another coop are ignored.
- `getVotingBasisAsOf` gives the same data already summed per member, if that is simpler.
- `ISSUE` is dated `registerDate` but written at the first payment. Someone who registered
  before the record date and paid after it therefore appears as a member on the record
  date in any later view. Wave 2 decides: pass `knownAt` (the moment the voter list is
  frozen) to use the register as it was known then.

### Withdrawal and exclusion (`docs/design/withdrawal-exclusion.md` §11.1)

1. A COMPLETED SELL with `memberExitId` (a wave 2 column) becomes `WITHDRAWAL` or
   `EXCLUSION` according to `MemberExit.kind`. `IPSO_JURE` and `LOSS_OF_QUALIFICATION` are
   written as `WITHDRAWAL` (uittreding), with the kind in `note`.
   - **Divergence from the design:** `paidInAmount` is the paid-in capital on the cancelled
     shares (quantity × price of the sold lot), not the SELL's `totalAmount`. `amount` holds
     the exit value (`totalAmount`). The two differ when the value follows the net assets,
     and the register must show both: capital that leaves, and the value paid.
   - For such a SELL, payments on the SELL row do not produce `REPAYMENT`; the payouts come
     from `ExitPayout` (next item), so nothing is counted twice.
2. `RegisterSourceType.EXIT_PAYOUT` exists already (enum value only; no tables). An
   `ExitPayout` row with status `PAID` becomes a `REPAYMENT` (effective date: payment day,
   `lotId` empty, `groupId` = `memberExitId`). A `PAID` row that later becomes `REVERSED`
   gets a `CORRECTION` of that `REPAYMENT`, through the normal source-changed rule.
3. A plain SELL without `memberExitId` stays `WITHDRAWAL`, as today (the current sale is a
   take-back by the coop).
4. A transfer of shares stays `TRANSFER`, also for an heir after death; death itself is not
   a register act yet (`deceasedAt` comes from `shareholders`).

The derivation code is built so that these rules are one extra branch in
`register-derive.ts`, with no schema change.
