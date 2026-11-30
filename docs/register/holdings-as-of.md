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

Types are in `apps/api/src/modules/register/register.types.ts`. `RegisterSyncOptions.lockTimeoutMs`
(sync only, not a read option) bounds the wait for the per-coop register lock; the live hook
uses it, see "Write policy" in formal-register.md. Money is a number in euros,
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

## Dated shareholder report

`GET /admin/coops/:coopId/reports/shareholder-register?date=`, its CSV and PDF exports, and
the MCP tool `get_shareholder_register` share one implementation:
`ReportsService.getShareholderRegister`. Each row has `id`, `shareholderNumber`, `name`,
`type`, `email`, `status`, `shareCount`, `totalValue` and `joinDate`.

**Personal data.** Without `canViewPII`, `name` becomes `Aandeelhouder #<member number>`
(the last 4 characters of the id when there is no member number), and `email` becomes
`***` (`null` stays `null`). This is the label `/register` uses. A permission set without
an explicit `canViewPII: false` sees the data, and `SYSTEM_ADMIN` always sees it, as on the
shareholder endpoints. The rule applies with and without a date, and with the flag on or
off. In MCP output the toolkit's central masking also replaces a null `email` with `***`.

**Without a date, or with `formalRegisterEnabled` off**, the report reads the operational
tables:

- The rows are the shareholders whose status is `ACTIVE` today. A shareholder who left
  after the date is missing; one who joined after it is listed with `shareCount` 0.
- `shareCount` counts paid shares: per BUY (ACTIVE or COMPLETED) registered on or before
  the date, `min(floor(paid / pricePerShare), quantity)`. Sales are not subtracted.
- `totalValue` is the sum of the payments on those BUYs, whatever the payment date.
- `joinDate` is the earliest register date of those BUYs, else the record's creation date.

**With a date and `formalRegisterEnabled` on**, the report reads `getHoldingsAsOf` for that
day (an invalid date answers `400`):

- The rows are the members who hold at least one share on that day, also those who left
  later. Their status today does not matter, so `status` is always `ACTIVE`.
- `shareCount` is `totalShares`: the subscribed shares held on that day, paid or not, after
  transfers and withdrawals.
- `totalValue` is `totalPaidInAmount`: the paid-in capital on that day. A payment counts
  from its bank date. Subscribed but unpaid capital is not in the report.
- `joinDate` is `memberSince`: the start of the membership period that contains the day.

**With a date and `formalRegisterEnabled` on, but no `Coop.registerInitialisedAt`** (the
backfill has not run, or it found a mismatch), the register is empty or partial and is never
shown. The JSON and MCP answer use the operational tables, as without a date, and add
`registerNotInitialised: true`. The CSV and PDF answer `409 Conflict`
(`Register not initialised for this coop; run the backfill first`), because a file cannot
carry that notice. The capital statement (#295) uses the same rule. `canViewPII` masking
applies in both cases. The admin report tab sends no date, so it never reaches this path.

## Limits

- The service only knows what is in `register_entries`. A coop whose register was not yet
  backfilled returns empty holdings. Run the backfill (see formal-register.md) and check
  the reconciliation first. A reconciliation mismatch blocks the backfill for that coop;
  there is no override (see formal-register.md, "A reconciliation mismatch").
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
   - `paidInAmount` is the paid-in capital that lapses with the cancelled shares. For an
     exit SELL that is the SELL's `totalAmount`: the design (§5.5) sets `pricePerShare` to
     the BUY price and `totalAmount` to the paid-in amount that lapses. `amount` holds the
     same `totalAmount`. For a fully paid lot this equals quantity × price of the sold lot,
     the rule for a plain SELL today. It is lower when the exit cancels shares that are not
     fully paid; quantity × price would then remove more capital than was paid in.
   - The exit value (`MemberExit.amountDue`, which can follow the net assets) is **not** on
     the `WITHDRAWAL` / `EXCLUSION` entry. It reaches the register as `REPAYMENT` entries
     (next item).
   - For such a SELL, payments on the SELL row do not produce `REPAYMENT`; the payouts come
     from `ExitPayout`, so nothing is counted twice.
   - An earlier version of this section said `paidInAmount` = quantity × lot price and
     `amount` = exit value. That read `totalAmount` as the exit value, which the design does
     not do. Corrected on 2026-11-29 in the review of PR #292.
2. `RegisterSourceType.EXIT_PAYOUT` exists already (enum value only; no tables). An
   `ExitPayout` row with status `PAID` becomes a `REPAYMENT` (effective date: payment day,
   `lotId` empty, `groupId` = `memberExitId`). A `PAID` row that later becomes `REVERSED`
   gets a `CORRECTION` of that `REPAYMENT`, through the normal source-changed rule.
3. A plain SELL without `memberExitId` stays `WITHDRAWAL`, as today (the current sale is a
   take-back by the coop).
4. A transfer of shares stays `TRANSFER`, also for an heir after death; death itself is not
   a register act yet (`deceasedAt` comes from `shareholders`).

5. The reconciliation (`countOperationalHoldings` in `register-derive.ts`) subtracts
   quantity × lot price for every COMPLETED SELL. Wave 2 must give it the same exit rule as
   item 1 (`totalAmount` for a SELL with `memberExitId`), or an exit of a partly paid lot
   shows a permanent mismatch.
6. A registration that waits for board approval (the per-coop approval toggles for joining
   and leaving) writes nothing. Only a BUY in ACTIVE or COMPLETED and a SELL in COMPLETED
   produce entries, so the entry appears after approval. Wave 2 must keep that: an exit
   SELL stays `PENDING` until the exit takes effect.

The derivation code is built so that these rules are one extra branch in
`register-derive.ts`, with no schema change.

### Capital reports: one source, never two

Paid-in capital changes with three entry types only: `PAYMENT` (+ `amount`), `TRANSFER`
(moves `paidInAmount`), and `WITHDRAWAL` / `EXCLUSION` (− `paidInAmount`, on the effective
date). A `REPAYMENT` never changes capital: on the effective date the capital is gone and
the coop owes the former member; the `REPAYMENT` settles that debt.

A capital report therefore uses one of two sources, and never mixes them:

- the register: paid-in capital from `getHoldingsAsOf` with `includeFormerMembers: true` (a
  former member can keep paid-in capital, for example an overpayment); or
- the payments, as `apps/api/src/modules/admin/reports.service.ts` does today: payments on BUY rows minus payments on
  SELL rows.

Mixing them is wrong in both directions. Subtracting `WITHDRAWAL.paidInAmount` and also
the `REPAYMENT` / `ExitPayout` amounts counts an exit twice. Using payments for an exit
SELL, which has no payment, keeps capital that is no longer there. Wave 2 moves the
capital statement and the annual overview to the register for every coop with an
initialised register, not per feature flag, so plain sales and statutory exits are counted
by the same rule.
