# Statutory voting rules: voting cap and art. 6:41 suspension

Status: built behind per-coop settings, default **off**. Wave 2 / a of the Cooply-parity
programme. Stacked on the formal register (`docs/register/holdings-as-of.md`).

> This is a technical scope, not legal advice. Every legal choice below is marked as an
> open question for Wouter and the board (section 9). The authentic law text is the WVV of
> 23 March 2019 on Justel (2019A40586).

## 1. What it does

Two rules from the statuten or the law, applied to the admin voting flow of a general
meeting (AV):

1. **Voting cap (stemplafond).** Nobody casts more than a set percentage of the votes
   present or represented, own votes and proxy votes together. The typical rule comes from
   the recognition conditions (KB of 8 January 1962, art. 1): no more than one tenth.
2. **Art. 6:41 WVV suspension.** The voting right on shares whose called contributions are
   unpaid is suspended.

Both rules need the voting weight on a fixed reference date. When either rule is on, the
weight of every vote comes from the formal register (`HoldingsAsOfService`) on the
meeting's **record date** (peildatum), not from the current registrations.

## 2. Settings

Per coop, in `Coop` (admin settings, section "General meeting"). Changing them needs
`canManageSettings`, like every other coop setting.

| Field                      | Type                                    | Default                  | Meaning                                                                   |
| -------------------------- | --------------------------------------- | ------------------------ | ------------------------------------------------------------------------- |
| `votingCapEnabled`         | Boolean                                 | `false`                  | Apply the voting cap.                                                     |
| `votingCapPercent`         | Decimal(5,2)                            | `10.00`                  | The cap, in percent. Allowed: more than 0, at most 100.                   |
| `votingCapBasis`           | `PRESENT_OR_REPRESENTED` \| `ALL_VOTES` | `PRESENT_OR_REPRESENTED` | The denominator: votes present or represented, or every vote in the coop. |
| `votingCapIncludesProxies` | Boolean                                 | `true`                   | Count proxy votes together with the holder's own votes.                   |
| `suspendVotesOnUnpaidCall` | Boolean                                 | `false`                  | Art. 6:41: no vote on voting shares with an unpaid called contribution.   |

Per meeting, in `Meeting`:

| Field        | Type              | Default | Meaning                                                                         |
| ------------ | ----------------- | ------- | ------------------------------------------------------------------------------- |
| `recordDate` | Date (`@db.Date`) | `null`  | The peildatum. `null` means the meeting day (Europe/Brussels) of `scheduledAt`. |

"Statutory voting rules active" means `votingCapEnabled` or `suspendVotesOnUnpaidCall` is
on. The API refuses to turn either on while `formalRegisterEnabled` is off (`409`): without
the register every weight would be 0. It also refuses while the register is not initialised
(`Coop.registerInitialisedAt` is empty, `409`), whatever the switch says: the marker, not
the switch or the presence of entries, tells that the backfill ran.

**With both settings off, nothing changes.** `recordVotes` and `closeResolution` run the
existing code path and write the same values as before. The new columns stay `null`.

## 3. The calculation

All steps run in `voting-rules.ts`, a pure module without database access. The service
`VotingRulesService` loads the inputs and calls it.

### 3.1 Inputs

- `basis[]` = `getVotingBasisAsOf(coopId, recordDay, { knownAt })`.
  `recordDay` = `meeting.recordDate`, or the Brussels day of `meeting.scheduledAt`.
  `knownAt` = the moment of the calculation (see 3.6).
- Present = shareholders with `MeetingAttendance.checkedInAt` not null for this meeting.
- Proxies = `Proxy` rows of this meeting with `revokedAt = null`.
- Voters = shareholders with a `Vote` on this resolution.

### 3.2 Weight per shareholder

For each shareholder `s`, from `basis`:

| Value         | `PER_SHARE`                                          | `PER_SHAREHOLDER`                                                                                        |
| ------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `raw(s)`      | `votingShares`                                       | `1` if `votingShares > 0`, else `0`                                                                      |
| `eligible(s)` | `fullyPaidVotingShares` if suspension on, else `raw` | `1` if suspension is off and `raw = 1`, or if suspension is on and `fullyPaidVotingShares > 0`; else `0` |

A shareholder who is not in `basis` with `isMember = true` (no share on the record day)
gets `raw = eligible = 0`.

Reason codes on a vote (zero or more):

| Code              | When                                                    |
| ----------------- | ------------------------------------------------------- |
| `NOT_A_MEMBER`    | No share on the record day.                             |
| `NO_VOTING_CLASS` | Member, but no share in a class with `hasVotingRights`. |
| `UNPAID_CALL`     | Suspension on and `eligible < raw`.                     |
| `CAPPED`          | Cap on and `capped < eligible`.                         |

### 3.3 Who holds the votes (the "person" of the cap)

- With `votingCapIncludesProxies = true`: the holder of `s` is the delegate of the active
  proxy that `s` granted for this meeting, or `s` itself when `s` granted none. A chain is
  followed to its end: A→B and B→C make C the holder of A and B. In a cycle, each
  shareholder in the cycle holds itself.
- With `votingCapIncludesProxies = false`: the holder of `s` is always `s`.

`total(h)` = sum of `eligible(s)` over every `s` held by `h` **that has a vote on this
resolution** (abstentions included). The cap limits the votes a person casts
("deelnemen aan de stemming"), so a proxy that is never used does not shrink the holder's
own votes. The total does not depend on the order of the votes or on how they split over
FOR, AGAINST, and ABSTAIN.

The meeting preview (`GET :id/voting-weights`) has no resolution. It treats every present
or represented shareholder as a voter, so it shows the strongest cap that can apply.

### 3.4 Denominator `D`

- `PRESENT_OR_REPRESENTED`: sum of `eligible(s)` over the set
  present ∪ {grantors whose direct delegate is present} ∪ voters on this resolution.
  In a chain A→B→C with only C present, A counts in `D` only when A's vote is cast.
  A shareholder with a recorded vote counts as present or represented, so a meeting that
  skips check-in does not end with `D = 0`.
- `ALL_VOTES`: sum of `eligible(s)` over every member on the record day.

`D` is taken **before** the cap (raw votes present or represented, after suspension).
Suspended votes are not in `D`: they are not votes.

### 3.5 Cap and rounding

With `p` = `votingCapPercent` in basis points (10.00 % = 1000):

```
limit L         = p × D / 10 000
factor f(h)     = min(1, L / total(h))          (f = 1 when total(h) = 0)
capped(s)       = floor_6(eligible(s) × f(holder(s)))
```

- Exact integer arithmetic in millionths of a vote (`BigInt`), then **rounded down** to
  6 decimals. Rounding down guarantees that no holder exceeds `L`.
- `capped` is stored as `Decimal(18,6)`. The UI shows 2 decimals.
- Without the cap, `capped(s) = eligible(s)`.

Worked example (`PER_SHARE`, cap 10 %, `PRESENT_OR_REPRESENTED`, proxies counted):

| Shareholder     | Eligible | Holder | Present |
| --------------- | -------- | ------ | ------- |
| A               | 30       | A      | yes     |
| B (proxy to A)  | 10       | A      | —       |
| C … L (10 rows) | 6 each   | self   | yes     |

`D` = 30 + 10 + 60 = 100, `L` = 10. `total(A)` = 40, `f(A)` = 0.25. A's own vote counts
7.5, B's vote (cast by A) 2.5. Everyone else: `f = 1`, 6 each.

If A votes and B's vote is not cast: `total(A)` = 30, `f(A)` = 1/3, A's vote counts 10.

### 3.6 When it is computed

- `recordVotes`: after writing the votes, the service recomputes **every** vote of the
  resolution and the resolution totals. The values are provisional while the resolution is
  open: a check-in or a new vote can change `D`.
- Changing any of the five settings while the coop has an open resolution with votes is
  refused (`409`). Close those resolutions first. So one resolution is never counted under
  two sets of rules.
- `closeResolution`: one final computation, then the outcome. After close, nothing is
  recomputed. A later change of the settings or the register does not change a closed
  result.
- `knownAt` = the moment of that computation. The register is append-only, so anyone can
  recompute a closed result from the register prefix at `weightsKnownAt`.

### 3.7 Outcome

With the rules active, the outcome uses the capped totals: `cappedVotesFor`,
`cappedVotesAgainst`, compared in millionths with the existing majority rule
(`computeOutcome`). Abstentions stay out of numerator and denominator, as today.

## 4. Data model

```prisma
enum VotingCapBasis { PRESENT_OR_REPRESENTED ALL_VOTES }
enum VoteWeightReason { NOT_A_MEMBER NO_VOTING_CLASS UNPAID_CALL CAPPED }

model Coop {
  votingCapEnabled         Boolean        @default(false)
  votingCapPercent         Decimal        @default(10) @db.Decimal(5, 2)
  votingCapBasis           VotingCapBasis @default(PRESENT_OR_REPRESENTED)
  votingCapIncludesProxies Boolean        @default(true)
  suspendVotesOnUnpaidCall Boolean        @default(false)
}

model Meeting {
  recordDate DateTime? @db.Date
}

model Resolution {
  cappedVotesFor     Decimal?  @db.Decimal(18, 6) // null = rules were off
  cappedVotesAgainst Decimal?  @db.Decimal(18, 6)
  cappedVotesAbstain Decimal?  @db.Decimal(18, 6)
  votingRules        Json?     // settings + recordDay + knownAt + D + L used (3.6)
  weightsKnownAt     DateTime?
}

model Vote {
  rawWeight     Int?               // before suspension; null = rules were off
  cappedWeight  Decimal?           @db.Decimal(18, 6)
  weightReasons VoteWeightReason[] @default([])
}
```

With the rules active, `Vote.weight` holds `eligible` and `Resolution.votesFor/Against/
Abstain` hold the sums of `eligible` (uncapped). The capped values are in the new columns.

## 5. API

In the record-votes dialog, while the rules are active, the admin can also record the vote
of a grantor whose delegate is checked in. The vote is sent with `castViaProxyId`. With the
rules off the dialog is unchanged.

MCP: `update_coop_settings` accepts the five settings (same `409` rules, same permission
`canManageSettings`). `create_meeting` and `update_meeting` accept `recordDate`.
`record_votes` and `close_resolution` apply the rules like the admin routes.

| Method | Route (under `admin/coops/:coopId/meetings`) | Returns                                                                                                   |
| ------ | -------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| GET    | `:id/voting-weights`                         | Preview for the meeting: settings, record day, `D`, `L`, rows for present, represented, and proxy holders |
| GET    | `:id/resolutions/:resId/votes`               | Weights of one resolution per member: raw, eligible, capped, reasons, proxy. No choice                    |

Both use the meeting routes' existing guards and permission. Both return `404` for a
meeting or resolution of another coop.

Without `canViewPII`, both routes replace each `name` and `holderName` with the member label
`Aandeelhouder #<member number>` (`maskedShareholderName`), as the shareholder list does. Ids,
member numbers, and weights do not change, and rows sort by the label shown.

`GET :id/resolutions/:resId/votes` returns rows only for a resolution that was counted under
the rules (it has a `votingRules` snapshot). For any other resolution it returns
`{ rules: null, votes: [] }`. Before this feature no route returned individual votes, so
with the rules off nobody can read back who voted what.

**Weights only** (decision of Emiel, 30/11/2026, answers open question 13). With the rules on,
the route lists per member the raw, counted, and capped weight, the reasons, and whether the
vote came through a proxy. It never returns the member's choice. Rows are sorted by name, not
by cast time, and carry no vote id (a cuid holds its creation time), so the order gives no
hint of a choice. The totals per choice, before and after the cap, are on the resolution
(`votesFor/Against/Abstain`, `cappedVotesFor/Against/Abstain`). The voting page shows them
above the list; the list itself has no choice column. The minutes print only the totals. No
MCP tool and no export returns a choice per member. `voting-rules.db.spec.ts` proves the row
shape and the order. `GET :id` returns the new `Resolution` and `Meeting` fields as they are.

Residual risk: a member's weight and the totals per choice can still give a vote away when
few members vote (for example one vote AGAINST equal to one member's capped weight). The
list does not prevent that inference.
An admin who may record votes can also probe an open resolution: record one member again
with another choice and read how the totals move. Only someone with `canManageMeetings` can
do that; this build does not block it.

**Re-opening the vote dialog** (fix of 30/11/2026). The dialog used to start every member on
ABSTAIN, so a second save overwrote real votes. Now:

- `GET :id/resolutions/:resId/ballot-state` returns `votedShareholderIds` (who has a vote,
  sorted by id, no choice) and `ownVotes` (the choices of the members linked to the signed-in
  user, nobody else's). It works with the rules on or off.
- The dialog prefills only `ownVotes`. Every other row starts empty. A member who already
  voted shows "vote recorded, leave empty to keep it". The dialog sends only rows with a
  new, explicit choice.
- If the ballot state cannot be loaded, the dialog blocks saving and says why. It never
  falls back to ABSTAIN.
- `POST :id/resolutions/:resId/votes` (and MCP `record_votes`) refuses a vote for a member
  who already has one unless that vote carries `replaceExisting: true`. The answer is `409`
  with `code: "VOTE_EXISTS"` and the member ids, and nothing is written. The check ignores
  whether the new choice equals the stored one, so the `409` reveals only that a vote
  exists, never which choice. The same member twice in one request is a `400`.

The probe risk above stays: an admin can still replace a vote on purpose and watch the
totals. The fix stops accidental overwrites, not deliberate ones.

Response shapes are in `packages/shared/src/types.ts` (`VotingWeightsPreviewDto`,
`ResolutionVoteRowDto`, `ResolutionBallotStateDto`, `RecordVoteInput`, `VoteExistsConflictDto`).

## 6. Secret ballots (later)

Secret voting is designed in PR #293 and not built yet. Decision of Wouter (29/11/2026):
a secret ballot carries no member reference, and only the capped weight. So the cap must be
applied **per member before** the anonymous ballot is written. `voting-rules.ts` is a pure
function for that reason: the secret-ballot path computes the factor of the holder, writes
`capped` on the ballot, and stores nothing else.

For that path `D` must be fixed when the round opens (`presentWeightAtOpen` in #293),
because a written ballot cannot be recomputed. The admin flow in this PR recomputes until
close, because its votes are on name.

A unique capped weight (for example 7.333333) can make a secret ballot recognisable. This
is open question Q12 of #293 and question 6 below.

## 7. Tenant isolation

- Every query filters on the `coopId` of the guarded route, through the meeting row.
- `getVotingBasisAsOf` is scoped to the coop; ids of another coop are ignored.
- Tests prove that a vote, attendance, or proxy of coop B never enters `D` or `total` of
  coop A, and that the two new routes return `404` across coops.

## 8. PII

The new routes return names the same way the attendance route does. No new log line writes
a name or a choice, and no response returns a choice per member (§5). Sentry scrubbing is
unchanged; the new fields hold numbers and codes.

## 9. Open questions for Wouter and the board

Each item is a choice this build makes so that it can run. None of them is a legal
conclusion.

1. **Source and default.** The 10 % default follows the usual recognition condition (KB of
   8 January 1962, art. 1, as worded in typical statuten). Check the exact text on Justel
   and each coop's statuten.
2. **Denominator.** "Present or represented" is counted before the cap and without
   suspended votes. A recorded vote counts as present. Abstainers count in `D` and their
   votes are capped too. Correct?
3. **Cast or held.** The holder's total counts only votes cast on the resolution (this
   build), not every proxy held. Correct?
4. **Pro rata.** When a holder is above the cap, own and proxy votes shrink by the same
   factor. So a delegate who votes FOR and a grantor's vote AGAINST both lose the same share.
   Do the statuten prescribe another order (for example own votes first)?
5. **Rounding.** This build allows fractions of a vote (rounded down to 6 decimals). Do the
   statuten or practice require whole votes (round down per holder)?
6. **Proxies.** Count proxy votes with the holder's own votes (default on)? A grantor who
   also attends in person stays held by the delegate while the proxy is active. A chain of
   proxies (sub-delegation) is followed to its end: is sub-delegation allowed at all?
7. **Who is one person.** The cap groups per shareholder record. Must it group natural
   persons who hold through several records (household, own company), or related legal
   persons?
8. **Art. 6:41: "called".** OpenCoop has no capital calls. This build assumes that the full
   price of a share is due at subscription, so every unpaid part counts as called and due.
   Are deferred payments (niet-opgevraagd) possible in some coop? The register pools
   payments per class, so two half-paid shares make one fully paid voting share. Under
   `PER_SHAREHOLDER` a member keeps the vote while one voting share is fully paid.
9. **Record date.** May the board set a peildatum before the meeting day (Q-2 in #293)?
   Should a payment made after the record date but before the meeting lift the suspension?
   A record date after the meeting day is accepted today.
10. **Late registrations.** `knownAt` is the computation time. Someone who subscribed
    before the record date and paid later counts on the record day once the payment is
    known.
11. **Deceased members.** The register reports `deceasedAt`, but this build counts their
    votes like any other member's. Should they count (until the heirs are registered)?
12. **Secret ballots.** A unique capped weight can identify a secret ballot (Q12 in #293).
    Accept with documentation, round capped weights to whole votes, or forbid secret
    ballots when the cap binds? For a secret round, the factor must be fixed at round open,
    so "cast or held" (item 3) needs a separate answer there.
13. **Reading votes back.** Decided by Emiel (30/11/2026): weights only. The votes route
    and the voting page show raw and capped weights per member and the totals per choice,
    never a member's choice (§5).
