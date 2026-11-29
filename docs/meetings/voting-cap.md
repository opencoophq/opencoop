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

| Field                      | Type                                       | Default                  | Meaning                                                                        |
| -------------------------- | ------------------------------------------ | ------------------------ | ------------------------------------------------------------------------------ |
| `votingCapEnabled`         | Boolean                                    | `false`                  | Apply the voting cap.                                                          |
| `votingCapPercent`         | Decimal(5,2)                               | `10.00`                  | The cap, in percent. Allowed: more than 0, at most 100.                        |
| `votingCapBasis`           | `PRESENT_OR_REPRESENTED` \| `ALL_VOTES`    | `PRESENT_OR_REPRESENTED` | The denominator: votes present or represented, or every vote in the coop.      |
| `votingCapIncludesProxies` | Boolean                                    | `true`                   | Count proxy votes together with the holder's own votes.                        |
| `suspendVotesOnUnpaidCall` | Boolean                                    | `false`                  | Art. 6:41: no vote on voting shares with an unpaid called contribution.         |

Per meeting, in `Meeting`:

| Field        | Type               | Default | Meaning                                                                 |
| ------------ | ------------------ | ------- | ----------------------------------------------------------------------- |
| `recordDate` | Date (`@db.Date`)  | `null`  | The peildatum. `null` means the meeting day (Europe/Brussels) of `scheduledAt`. |

"Statutory voting rules active" means `votingCapEnabled` or `suspendVotesOnUnpaidCall` is
on. The API refuses to turn either on while `formalRegisterEnabled` is off (`409`): without
the register every weight would be 0.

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

| Value          | `PER_SHARE`                                       | `PER_SHAREHOLDER`                                  |
| -------------- | ------------------------------------------------- | -------------------------------------------------- |
| `raw(s)`       | `votingShares`                                    | `1` if `votingShares > 0`, else `0`                |
| `eligible(s)`  | `fullyPaidVotingShares` if suspension on, else `raw` | `1` if suspension is off and `raw = 1`, or if suspension is on and `fullyPaidVotingShares > 0`; else `0` |

A shareholder who is not in `basis` with `isMember = true` (no share on the record day)
gets `raw = eligible = 0`.

Reason codes on a vote (zero or more):

| Code              | When                                                             |
| ----------------- | ---------------------------------------------------------------- |
| `NOT_A_MEMBER`    | No share on the record day.                                      |
| `NO_VOTING_CLASS` | Member, but no share in a class with `hasVotingRights`.          |
| `UNPAID_CALL`     | Suspension on and `eligible < raw`.                              |
| `CAPPED`          | Cap on and `capped < eligible`.                                  |

### 3.3 Who holds the votes (the "person" of the cap)

- With `votingCapIncludesProxies = true`: the holder of `s` is the delegate of the active
  proxy that `s` granted for this meeting, or `s` itself when `s` granted none.
- With `votingCapIncludesProxies = false`: the holder of `s` is always `s`.

`total(h)` = sum of `eligible(s)` over every `s` held by `h`. The total depends on what `h`
holds, not on what or how many `h` votes, so the order and the split of the votes do not
change the result.

### 3.4 Denominator `D`

- `PRESENT_OR_REPRESENTED`: sum of `eligible(s)` over the set
  present ∪ {grantors whose delegate is present} ∪ voters on this resolution.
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

| Shareholder      | Eligible | Holder | Present |
| ---------------- | -------- | ------ | ------- |
| A                | 30       | A      | yes     |
| B (proxy to A)   | 10       | A      | —       |
| C … L (10 rows)  | 6 each   | self   | yes     |

`D` = 30 + 10 + 60 = 100, `L` = 10. `total(A)` = 40, `f(A)` = 0.25. A's own vote counts
7.5, B's vote (cast by A) 2.5. Everyone else: `f = 1`, 6 each.

### 3.6 When it is computed

- `recordVotes`: after writing the votes, the service recomputes **every** vote of the
  resolution and the resolution totals. The values are provisional while the resolution is
  open: a check-in or a new vote can change `D`.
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

| Method | Route (under `admin/coops/:coopId/meetings`) | Returns                                                          |
| ------ | -------------------------------------------- | ---------------------------------------------------------------- |
| GET    | `:id/voting-weights`                         | Preview for the meeting: settings, record day, `D`, `L`, rows for present, represented, and proxy holders |
| GET    | `:id/resolutions/:resId/votes`               | Votes of one resolution: choice, raw, eligible, capped, reasons, proxy holder |

Both use the meeting routes' existing guards and permission. Both return `404` for a
meeting or resolution of another coop. `GET :id` returns the new `Resolution` and `Meeting`
fields as they are.

Response shapes are in `packages/shared/src/types.ts` (`VotingWeightsPreviewDto`,
`ResolutionVoteRowDto`).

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
a name or a choice. Sentry scrubbing is unchanged; the new fields hold numbers and codes.

## 9. Open questions for Wouter and the board

1. **Denominator.** Is "present or represented" counted before the cap (this build) or after?
   Are suspended votes left out of it (this build)?
2. **Rounding.** This build allows fractions of a vote (rounded down to 6 decimals). Do the
   statuten or practice require whole votes (round down per holder)?
3. **Proxies.** Does the cap count proxy votes with the holder's own votes (default on)? Is a
   grantor who also attends in person still held by the delegate (this build: yes, while the
   proxy is active)?
4. **Who is one person.** The cap groups per shareholder record. Must it group natural
   persons who hold through several records (household, own company), or related legal
   persons?
5. **Art. 6:41: "called".** OpenCoop has no capital calls. This build assumes that the full
   price of a share is due at subscription, so every unpaid part counts as called and due.
   Is that right for each coop, or are deferred payments (niet-opgevraagd) possible? Is the
   suspension per share (this build, `PER_SHARE`) and per member only when no voting share
   is fully paid (this build, `PER_SHAREHOLDER`)?
6. **Secret ballots.** A unique capped weight can identify a secret ballot (Q12 in #293).
   Accept with documentation, round capped weights to whole votes, or forbid secret
   ballots when the cap binds?
7. **Record date.** May the board set a peildatum before the meeting day (Q-2 in #293)?
   Should a payment made after the record date but before the meeting lift the suspension?
8. **Late registrations.** `ISSUE` is written at the first payment and dated
   `registerDate`. Someone who subscribed before the record date and paid later counts on the
   record day once the payment is known (`knownAt` = computation time).
