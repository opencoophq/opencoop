# Design: member voting at the general assembly

Status: **draft for review**. Design only. No code, schema change, or migration in this PR.
Date: 2026-11-29. Base: `origin/main` `b7084b41`.
Scope: Cooply-parity item 2 (online, advance, secret, and written voting by the member).

> This is a technical scope, not legal advice. Every legal or statutory choice below is
> marked as an open question (Q-n) for Wouter and the board. The authentic law text is the
> WVV of 23 March 2019 on Justel (2019A40586). Article readings come from Emiel's estimate
> of 2026-11-29 and must be checked against Justel before the build starts.

## 0. Summary

1. Three voting modes, kept apart in the product and in the data model:
   - **Live voting** in the portal during a convened physical, hybrid, or digital AV.
   - **Advance voting** (stemmen vooraf) on a convened AV. Two switches, both default off:
     one per coop and one per AV. Advance votes count for quorum (Q-1, decided).
   - **Written decision-making** (art. 6:71 WVV): unanimous, all shareholders, no statutory
     amendment. This is the existing `MeetingType.WRITTEN`. It is **not** an asynchronous
     majority vote.
2. Every resolution is voted in **rounds** (`VotingRound`). A round opens, closes, or is
   voided. A revote is a new round. This replaces the single `Resolution.closedAt`.
3. One participation row per shareholder per round (`Vote`, unique on round + shareholder)
   blocks double voting across portal, room, paper, advance, and proxy.
4. Weight comes from a **voter snapshot** (`MeetingVoterSnapshot`) taken from the
   holdings-as-of service at the meeting's record date. Weight no longer moves mid-meeting.
5. **Secret ballot** per resolution, **strongly secret** (Q-13, decided): a participation
   register (who voted) linked to the shareholder, and a ballot box of three weight sums per
   round (FOR, AGAINST, ABSTAIN), with no member reference, no timestamp, and no row per
   voter. A secret vote is final once cast, also in advance. Section 3 states how this holds
   against a database administrator without cryptography, and which risks remain.
6. Everything sits behind per-coop flags, default **off**. With all flags off, behaviour is
   the same as today, except two bug fixes (section 8.1).
7. Estimate: **13.5 to 18.5 dev days** after holdings-as-of lands (section 10). Emiel's
   estimate was 10 to 16. The difference is quorum enforcement and the voter snapshot,
   which the current code lacks.

## 1. What exists today (verified in code)

| Area          | Today                                                                                                                                                                               | Gap for this feature                                                                                                                                                                                                |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Meeting types | `MeetingType` `ANNUAL`, `EXTRAORDINARY`, `WRITTEN`; `MeetingFormat` `PHYSICAL`, `HYBRID`, `DIGITAL`                                                                                 | `WRITTEN` has no deadline, no unanimity rule, no member action.                                                                                                                                                     |
| Resolutions   | `Resolution` per `AgendaItem`: `proposedText`, `majorityType` (`SIMPLE`, `TWO_THIRDS`, `THREE_QUARTERS`), `quorumRequired`, cached `votesFor/Against/Abstain`, `passed`, `closedAt` | No "open" state. A resolution accepts admin votes from creation until `closedAt`. No revote.                                                                                                                        |
| Quorum        | `quorumRequired` is stored (`agenda.service.ts`)                                                                                                                                    | **Not enforced.** `closeResolution` ignores it.                                                                                                                                                                     |
| Votes         | `Vote` unique on `[resolutionId, shareholderId]`, `choice`, `weight`, `castViaProxyId`, `castAt`                                                                                    | Only the admin writes votes (`VotesService.recordVotes`, upsert). No channel, no author, no secret mode.                                                                                                            |
| Weight        | `PER_SHAREHOLDER` = 1; `PER_SHARE` = sum of BUY minus SELL of all ACTIVE/COMPLETED registrations, computed at vote time                                                             | Ignores record date, `ShareClass.hasVotingRights`, paid-up amounts, and stock moving during the meeting.                                                                                                            |
| Proxies       | `Proxy` per meeting, unique per grantor, `maxProxiesPerPerson`, revocable                                                                                                           | Fits. The delegate can vote for the grantor once member voting exists.                                                                                                                                              |
| Check-in      | `MeetingAttendance` with `checkedInAt`, `checkInMethod` (`ADMIN`, `KIOSK`, `PAPER_RECONCILED`); kiosk with signature                                                                | No record of which voting channel the attendee uses.                                                                                                                                                                |
| Paper ballots | `PdfService.ballotSheet`: N identical anonymous ballots, no weight, no number                                                                                                       | Admin voting page (`admin/meetings/[meetingId]/voting`) enters a choice **per shareholder**, so an anonymous paper ballot loses its anonymity at entry, and unweighted ballots cannot be counted under `PER_SHARE`. |
| Member API    | `shareholder-meetings.controller.ts`: `GET upcoming`, `GET :id` (+ RSVP/proxy via token routes)                                                                                     | No POST. `GET :id` returns `resolution.votesFor/Against/Abstain` to members **while the vote is open** (live tally leak). `upcoming` filters `scheduledAt >= now`, so a meeting in progress drops off the list.     |
| Minutes       | `MinutesService` writes results                                                                                                                                                     | Labels are hard-coded Dutch (`AANGENOMEN`, `VERWORPEN`).                                                                                                                                                            |
| PII scrubbing | `@opencoop/shared` `scrubSentryEvent` (keys + regex), `sendDefaultPii: false`; `AuditService` masks `SENSITIVE_FIELDS`                                                              | A vote `choice` is not a sensitive key. For a secret round, a request body in an error event would link choice and user.                                                                                            |

## 2. Dependency: holdings as of a date

Voting weight needs "who held what, of which class, how much paid up, on date D". That is
the formal-register work on branch `t3/register-holdings-as-of`. On 2026-11-29 that branch
exists only as an empty local worktree; nothing is pushed. This design therefore names the
**contract it needs**. If the register thread lands a different shape, section 5 adapts; the
voting logic does not.

```ts
// Assumed contract. Owned by the register thread, not by this feature.
interface HoldingsAsOfService {
  /** Holdings per shareholder per class at the end of `asOf` (Europe/Brussels). Scoped to coopId. */
  getHoldings(
    coopId: string,
    asOf: Date,
    opts?: { shareholderIds?: string[] },
  ): Promise<HoldingRow[]>;
}

interface HoldingRow {
  shareholderId: string;
  shareClassId: string;
  hasVotingRights: boolean; // ShareClass.hasVotingRights
  shares: number; // after BUY, SELL, transfers, exits up to asOf
  paidUpAmount: Decimal; // paid on these shares up to asOf
  calledUnpaidAmount: Decimal; // called but unpaid (art. 6:41 suspension), 0 if unknown
}
```

Voting derives from it, per shareholder:

- `PER_SHAREHOLDER`: weight 1 if the shareholder holds at least one share in a class with
  `hasVotingRights` on the record date; else 0.
- `PER_SHARE`: sum of `shares` over classes with `hasVotingRights`.
- `suspended = calledUnpaidAmount > 0` sets weight 0 with reason `UNPAID_CALL`, **only** when
  the coop setting `suspendVotesOnUnpaidCall` is on. Default off until Q-9 is answered.

## 3. Secret ballot

A resolution can be marked secret (`Resolution.secret`). The outcome is public; the
individual choice is not. Recommended default: elections (`AgendaType.ELECTION`) are
pre-ticked secret; the admin can change it until the first round of the resolution exists
(Q-11).

**Decision (Q-13, Wouter, 2026-11-29):** a secret vote is **strongly secret**. Nobody can
link a choice to a member afterwards, including a database administrator. Open (non-secret)
votes stay recorded by name.

### 3.1 Design: participation register + ballot box

Two tables, never joined, written so that nothing in the stored data links one to the other.

**Participation register (`Vote`, choice `NULL`).** Holds who voted, for whom, with which
weight, through which channel, and when. It blocks double voting (unique on round +
shareholder) and feeds turnout and quorum. It holds no choice.

**Ballot box (`SecretBallotBucket`).** Exactly three rows per round, one per choice (FOR,
AGAINST, ABSTAIN), each with `weightSum`. Nothing else: no shareholder id, no user id, no
per-ballot weight, no ballot count, no timestamp, no `@updatedAt`, no sequence. The id is a
random UUIDv4. A weighted ballot carries only its weight, and that weight disappears into a
sum at once. A row per voter, or a bucket per weight, would add a way to link: insert order
for the first, a bucket with one ballot of a known weight for the second.

The rules that make the box unlinkable:

1. **No per-voter row and no per-weight row.** A vote adds its weight to one of three sums.
   There is no insert order, no row id, no physical row position, and no weight value to
   match against the participation register.
2. **Buckets exist before the first vote.** The server creates the three rows with the
   round. A vote never inserts a row.
3. **Every vote updates all three rows.** One raw statement (`$executeRaw` with bound
   parameters; Prisma `update`/`upsert` cannot express it) adds the weight to the chosen row
   and 0 to the other two. In PostgreSQL all three rows then carry the same transaction id
   (`xmin`), so the transaction id shows that "someone voted", not which sum moved.
4. **Lock order.** A vote first locks its `VotingRound` row `FOR SHARE`, then updates the
   buckets in id order. Close and void lock the round `FOR UPDATE`. This closes the race
   between a vote and the close, and prevents deadlocks (a deadlock log line prints the
   statement). Votes of one round serialise on the three rows: about 5 ms each, so about 200
   votes per second per round; enough for 2,000 members.
5. **Close and void rewrite the box.** The close or void transaction rewrites the three rows.
   A job then runs `VACUUM (FULL, VERBOSE)` on the table and checks the output for dead rows
   that could not be removed (an open transaction, a running `pg_dump`, or a replication slot
   holds them back). It retries until none remain and alerts after one hour. Only then is
   the round marked `scrubbed`.
6. **Weight only, computed before the write.** The weight added is the one that counts: raw
   weight, or capped weight (section 6). The raw weight never reaches the box.
7. **Immutable.** A secret vote cannot be changed or withdrawn. The server has no code path
   that subtracts from a bucket or deletes a participation row of a secret round. A void
   keeps both and marks the round void.
8. **Atomic.** The participation row and the bucket update are one transaction. A crash
   loses both or neither, so the count check (below) always holds.
9. **Nothing else carries the choice.** No application log, audit log, Bull job, e-mail,
   Sentry/GlitchTip event, Redis key, or Prisma query log carries a secret choice
   (section 8.4). PostgreSQL runs with `log_statement` at `none` or `ddl`,
   `log_min_duration_statement = -1`, `auto_explain` off (all three can print bind
   parameters), and `track_commit_timestamp = off`.
10. **No live tally.** While a round is open or in advance, the API returns no bucket totals
    and no audit export for a secret round (`ROUND_OPEN`). Only turnout is live.

Count check, at close and in the export: the sum of the three `weightSum` values = the sum
of the counted weight of the non-paper participation rows of the round. Paper ballots stay in
`PaperTally` (aggregate already). Minutes of a secret round show weighted totals and the
number of voters, not the number of voters per choice.

The receipt code is random and stored on `Vote`. It proves participation, not the choice.

### 3.2 What remains (residual risks)

This is a policy-and-storage guarantee, not a cryptographic one. Without cryptography the
following stay possible. The docs and the admin UI say so.

1. **Arithmetic.** A unanimous result, or a round with very few voters, reveals choices. The
   UI warns the chair when a secret round closes with fewer than 3 voters or a unanimous
   result.
2. **Distinctive weights (Q-12).** The three sums are public after close. Under `PER_SHARE`,
   with few voters and very different weights, someone who knows every voter's weight can
   sometimes find the only split that adds up (for example one member with 400 shares and a
   FOR total of 412). A capped, fractional weight makes this easier. There is no bucket per
   weight to read it from directly.
3. **Watching while it happens.** Someone with live access to the database or the API server
   during an open round (attaching a debugger, logging queries, reading memory, polling the
   bucket table) can link each vote to the participation row written in the same transaction.
   The design protects stored data, not a live attacker with root.
4. **Two copies of an open round.** Two backups, dumps, or replica snapshots of the same open
   round differ by the votes cast in between. If few people voted between them, the
   difference links them to their choice. This matters most for **advance voting**: an
   advance round stays open for days, and fsn1 is dumped nightly. For a small coop, one secret
   advance voter on a quiet day is identifiable from two nightly dumps. Logical dumps hold no
   transaction ids, so a single dump after close links nothing.
5. **WAL and old disk blocks.** Until PostgreSQL recycles its write-ahead log, the WAL holds
   every bucket update with its transaction id. `VACUUM FULL` writes a new table file, but
   the file system can keep the old blocks until they are reused. Today fsn1 has no WAL
   archiving or point-in-time recovery; adding it later would keep this history for the
   archive retention period. Any such change must be checked against this section.

The only full fix for risks 3 to 5 is encryption with a key the server does not hold (sealed
envelope, below). It is not in this wave.

### 3.3 Alternatives considered

- **Per-voter anonymous ballot rows** (the earlier option A). Rejected: written in the same
  transaction as the participation row, the ballot row has the same `xmin`, and its physical
  position follows insert order. A database administrator can join them. Written in a separate
  transaction, it is still ordered in time, and a crash between the two breaks the count check.
- **Sealed envelope** (the earlier option B). The browser of a key holder (chair, teller, or
  notary) makes a key pair at round open; members encrypt their choice to it; the key holder
  decrypts at close. Strong against risks 3 to 5, and allows a recount per ballot. Costs:
  key loss voids the round, the key holder must be present and technical, 5 to 7 extra days.
  The bucket table can later hold the decrypted totals without an API change. Only on request.
- **A bucket per choice × weight.** Allows a recount per weight, but a bucket with one
  ballot names its voter with one SQL join. Rejected.
- **Counters on `Resolution`** (the earlier option C). The chosen design is close to this; it
  adds the per-round rows, the shared `xmin`, the close rewrite, and the count check.

### 3.4 Who sees what

| Role                           | Open vote                                 | Secret vote                                                      |
| ------------------------------ | ----------------------------------------- | ---------------------------------------------------------------- |
| Other members                  | Result after close; no individual choices | Result after close                                               |
| The room (screen)              | Live turnout; result after close          | Live turnout; result after close                                 |
| Board / coop admin             | Who voted how (as today)                  | Who voted (turnout list), not how                                |
| Chair / tellers (stemopnemers) | Who voted how                             | Live: who voted. After close: bucket totals, count check         |
| Notary                         | Export of all votes                       | Turnout list + three bucket sums + count check + digest          |
| OpenCoop system admin (app)    | Same as coop admin                        | Who voted, not how                                               |
| OpenCoop operator (database)   | Everything                                | After close: who voted, not how. During a round: see section 3.2 |

The turnout list stays visible to board, tellers, and notary, as in the table. Q-13 did not
change that; the board can narrow it.

### 3.5 Audit trail

- `Vote` rows (turnout, weight, channel, author user id, idempotency key) are kept for the
  statutory retention period of the minutes (Q-14). For secret rounds they hold no choice.
- `VotingRound` records creation, open, close, and void with user id, timestamp,
  `presentWeightAtOpen`, and a SHA-256 of `proposedText` (proves which text was voted on).
- At close, the server writes a **round digest**: SHA-256 over the sorted turnout list and the
  three bucket sums. The digest is printed in the minutes annex. A notary can recompute it
  from the export.
- **What a notary or teller can verify for a secret round:** that the turnout is right, that
  the bucket totals match the turnout weight, and that the result follows from the buckets.
  **What nobody can verify:** that one named member's ballot holds the choice they meant.
  That is the price of strong secrecy without cryptography. Whether a notary accepts this for
  a statutory amendment is Q-17.
- `AuditLog` gets `VOTE_CAST` without `choice` for secret rounds. For open rounds the choice
  is in `Vote`; the audit log does not duplicate it.

## 4. Flows

### 4.1 Round life cycle

```mermaid
stateDiagram-v2
  [*] --> Draft: resolution created
  Draft --> Advance: convocation sent, advance voting on for this AV
  Draft --> Open: admin/chair opens round n
  Advance --> Open: admin/chair opens the round at the meeting
  Advance --> Voided: text changed before the meeting (reason required)
  Open --> Closed: admin/chair closes (outcome computed)
  Open --> Voided: admin voids (reason required)
  Closed --> Voided: admin voids before minutes are final (reason required)
  Voided --> Advance: admin creates round n+1 before the meeting
  Voided --> Open: admin opens round n+1
  Closed --> [*]
```

- Only one round per resolution can be `Advance` or `Open`.
- An `Advance` round accepts only advance votes (section 4.5). It holds the text hash and,
  for a secret resolution, its buckets from the moment it is created. The text of the
  resolution is locked while the round exists.
- **Present** means: checked in at the room (admin, kiosk, paper), checked in **online**
  (the member presses "I attend" on the meeting page during the meeting; new
  `CheckInMethod.ONLINE`), represented by an active proxy of a present delegate, or an
  advance voter on that item when advance voting is on for the AV (Q-1, decided). An advance
  voter is present only for the rounds that hold their advance vote. Q-18 keeps the other
  cases open.
- Opening freezes `presentWeightAtOpen` (the cap denominator in wave 2). A member who
  checks in after the round opened may still vote in it.
- Closing computes the outcome: quorum first, then majority. Quorum = present weight at close
  divided by the snapshot total weight, compared with `quorumRequired` (its unit, fraction or
  count, is not defined today; the build fixes it as a fraction). Quorum not reached →
  `passed = null`, `outcome = NO_QUORUM`.
- Abstentions stay out of numerator and denominator for every majority type (current code,
  based on Bronsgroen statuten art. 25). Whether that holds for every coop is Q-19.
- A tie under `SIMPLE` is rejected (current rule, `votesFor > votesAgainst`). A chair's
  casting vote exists only if the statuten say so (Q-6).
- **Revote (herstemmen):** void the round with a reason, open round n+1. Votes of round n are
  kept and shown in the minutes as void. Advance votes of round n carry over when the text
  is unchanged and follow `amendedAdvancePolicy` when it changed (section 4.5, item 9). Typical triggers: a technical incident, a wrong
  text, an amendment adopted in the room.

### 4.2 Live voting — member

```mermaid
sequenceDiagram
  participant M as Member (portal)
  participant API
  participant A as Chair/admin
  A->>API: open round (resolution R, round 1)
  M->>API: GET /meetings/:id/live (poll every 3 s)
  API-->>M: open round R1, my eligible votes: self + proxies
  M->>API: POST /meetings/:id/rounds/R1/votes {onBehalfOf, choice, idempotencyKey}
  API-->>M: 201 receipt {castAt, channel, receiptCode}
  Note over M,API: connection lost → retry with same idempotencyKey → 200 same receipt
  A->>API: close round R1
  M->>API: GET /meetings/:id/live
  API-->>M: R1 closed, outcome, totals
```

1. The meeting page shows a "Vote now" banner when a round is open.
2. The member sees one card per vote they hold: one per shareholder linked to their user in
   this coop (for example themself, a minor, and a company they represent; the current code
   takes only the first match), plus one per active proxy received. Each card shows the
   weight.
3. FOR / AGAINST / ABSTAIN. Open round: the member can change the choice until close.
   Secret round: confirmation dialog ("your vote is final and cannot be changed"), then final.
   A card already voted in advance shows "voted in advance" and has no buttons.
4. Receipt: time, channel, and a short receipt code. No choice is shown for a secret round
   after reload, only "you voted".
5. **Connection loss:** the client keeps the pending vote with its idempotency key and
   retries. The server is the only source of truth. If the round closed before the vote
   arrived, the vote is refused with `ROUND_CLOSED` and the member sees that clearly. The
   chair sees live turnout and decides whether to wait or to revote (Q-7).
6. Live updates use **polling** (3 s while a round is open, 30 s otherwise). The stack has no
   WebSockets. 2,000 members at 3 s is about 670 requests per second, so `/live` is split:
   - `GET /meetings/:id/live` returns the shared part (round status, turnout, closed results),
     cached per meeting for 2 s in Redis, with an `ETag` (a `304` costs no database query);
   - `GET /meetings/:id/live/me` returns the member's cards and receipts, fetched only when
     the round id or status in the shared part changes.

### 4.3 Live voting — chair/admin

1. `Voting` tab per meeting: list of resolutions with round status.
2. "Open vote" → shows turnout live (votes cast / eligible weight present).
3. "Close vote" → outcome card (quorum, totals, passed). Projectable on the room screen
   (`/dashboard/admin/meetings/:id/voting/screen`, no names, large type).
4. "Void and revote" → reason field, then a new round.
5. Paper tally entry per round (section 4.4) with four-eyes check (second admin confirms).

### 4.4 Hybrid without double voting

The rule: **one participation row per shareholder per round**, whatever the channel.
`Vote` is unique on `[roundId, shareholderId]`. The channel is recorded.

| Channel        | Who                                                       | How it reaches `Vote`                                                                                                                                            |
| -------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORTAL`       | Member online (at home or in the room on their own phone) | Member POST                                                                                                                                                      |
| `PROXY_PORTAL` | Delegate online, for a grantor                            | Member POST with `onBehalfOf = grantor`                                                                                                                          |
| `ADVANCE`      | Member before the meeting                                 | Advance-vote PUT; writes the `Vote` in the `Advance` round at once (secret: + bucket update)                                                                     |
| `ADMIN`        | Admin enters a hand vote or a named paper ballot          | Existing admin `recordVotes` (open rounds only)                                                                                                                  |
| `PAPER`        | Anonymous paper ballot in the room                        | Turnout: one `Vote` row per paper attendee and per grantor they carry, `choice` NULL, written when the paper tally is confirmed. Choices: aggregate `PaperTally` |

Check-in assigns a **voting channel** per attendee: `DIGITAL` (default when member voting is
on) or `PAPER`. A `PAPER` attendee gets ballots and is locked out of the portal for that
meeting, together with the proxies they carry. Admin `recordVotes` is also refused for them
and their grantors. Switching channel after the first round opened needs an admin action and
is logged.

Anonymous paper ballots are counted as a total per round:

- `ballotsIssued` (count) and `issuedWeight` (weight) = paper attendees + their proxies,
  known at check-in.
- The admin enters FOR / AGAINST / ABSTAIN / INVALID weights; the server refuses a total
  above `issuedWeight`.
- Under `PER_SHARE`, an anonymous ballot must carry its weight. The ballot PDF gets a
  printed weight per ballot at check-in (one ballot per vote held). Unique weights can
  identify the holder, the same limit as for secret ballots (section 3.2, Q-12).

Advance vote then attendance: an advance vote is final once the advance window closes (open
item) or once it is cast (secret item). The member who attends is present and votes in the
room on every item they did not vote on in advance, but not again on the items they did. The
kiosk and the admin check-in show "voted in advance on items 2, 3, 5". For secret items no
other rule is possible: the server cannot find the member's ballot to cancel it. Open items
follow the same rule, so one member never meets two rules (Q-4).

### 4.5 Advance voting (stemmen vooraf)

**Decision (Q-1, Wouter, 2026-11-29):** advance voting is an option at two levels, both
default off:

- **Coop:** `Coop.advanceVotingEnabled`, set like the other coop flags (system admin, at the
  coop's request; section 8.1). Turning it on states that the statuten allow
  advance voting. Emiel's reading is art. 6:80 WVV; to check on Justel.
- **AV:** `Meeting.advanceVotingEnabled`, a toggle per meeting, settable only when the coop
  switch is on. It is set before the convocation is sent (the convocation announces it) and
  locked afterwards.

When both are on, advance votes count for quorum. Advance voting works with strongly secret
ballots (section 3): a secret advance vote is final and unlinked at the moment it is cast.

1. **Window:** opens when the convocation is sent; closes at `advanceVotingClosesAt`
   (default: 2 days before the meeting, set per meeting; the statutory deadline wins, Q-2).
2. **Rounds and snapshot:** sending the convocation takes the voter snapshot and creates
   round 1 of every resolution in status `Advance`, with the text hash and, for secret
   resolutions, the buckets. The snapshot can be retaken only until the first advance vote
   is cast: a secret ballot already carries its weight and cannot be found again. The record
   date must therefore be on or before the convocation date for an AV with advance voting
   (Q-2).
3. **Form:** in the portal, one page per meeting, all resolutions with their full text and
   attachments, FOR / AGAINST / ABSTAIN per resolution, one form per vote held (self; proxies
   cannot vote in advance by default, Q-3). The member may skip items and return for them
   before the deadline.
4. **Identification:** logged-in session required (password, magic link, passkey, or OAuth),
   plus a re-confirmation step (re-enter password or passkey, or a one-time email code) on
   submit. The RSVP magic-link token alone is **not** enough to vote (Q-5).
5. **Write and finality:**
   - **Open item:** the server writes a `Vote` (channel `ADVANCE`, with choice) in the
     `Advance` round. The member can change it until the window closes; then it is final.
   - **Secret item:** the server writes the participation `Vote` (choice `NULL`) and updates
     the buckets in one transaction, as in section 3.1. Final at once. The form shows secret
     items in a separate block with its own confirmation ("final, cannot be changed").
   - There is no `AdvanceVote` table and no moment when a secret choice is stored linked to
     a member (Q-20, decided by Q-13).
   - A confirmation e-mail is sent on every submit. It lists the open choices and says only
     "your vote was recorded" for secret items.
6. **At the meeting:** the chair opens the round (`Advance` → `Open`). Advance votes are
   already in it. Live votes join the same round; the unique on round + shareholder blocks a
   second vote.
7. **Quorum:** an advance voter counts as present on the items they voted on, for quorum and
   for `presentWeightAtOpen`. That includes an advance abstention. On items they did not vote
   on, they count only if they check in.
8. **Text change before the meeting:** the admin voids the `Advance` round with a reason and
   a new `Advance` round starts with the new text. Members who voted in advance get an e-mail
   to vote again. Their earlier votes, secret buckets included, stay in the void round.
9. **Revote in the room.** At `Advance` → `Open`, the server stores the three bucket sums of
   a secret round as `advanceSums` (only advance votes exist at that moment). When the chair
   voids an open round and opens round n+1:
   - **Text unchanged** (same text hash; for example a technical incident, Q-7): advance votes
     carry over. The server copies the advance participation rows into round n+1 and, for a
     secret round, adds `advanceSums` to its buckets. Advance voters stay present.
   - **Text amended:** advance votes stay in the void round. Policy `amendedAdvancePolicy`:
   - `VOID_ON_AMENDMENT` (default): advance voters are absent in round n+1 unless they
     attend. Quorum can fail because of this; the chair sees present weight before opening.
   - `COUNT_AS_ABSTAIN` (Q-8): at open of round n+1, the server writes an `ABSTAIN`
     participation row for each advance voter of round n. In a secret round it adds their
     weight to the abstain bucket. All of these are the same choice, so the batch links
     nobody.
   - An item added in the room has no advance votes; advance voters are absent for it.

### 4.6 Written decision-making (art. 6:71 WVV) — the `WRITTEN` type

What the law requires (Emiel's reading, to check on Justel):

- All shareholders decide **unanimously** and in writing.
- Any AV decision is possible **except a statutory amendment** (that needs an authentic deed).
- No convocation formalities.

This is not an asynchronous majority vote. A coop with 1,200 members will almost never
reach unanimity. The product must say so up front.

Flow for `MeetingType.WRITTEN` (flag `writtenResolutionsEnabled`):

1. The admin creates a WRITTEN meeting with a deadline (`writtenDeadline`) and one or more
   resolutions. A resolution marked `isStatutoryAmendment` is refused for WRITTEN.
2. "Send for signature" e-mails every shareholder with voting rights on the snapshot date
   (who counts as "all shareholders" is Q-15).
3. Each shareholder approves or rejects per resolution in the portal (channel `WRITTEN`;
   approve is stored as `FOR`, reject as `AGAINST`; there is no abstain).
   Approval is the explicit text "I approve this decision" plus re-confirmation, as in 4.5.
4. Outcome per resolution: `ADOPTED` only when every entitled shareholder approved before the
   deadline. One rejection → `REJECTED` at once. Silence at the deadline → `NOT_ADOPTED`.
5. The minutes PDF lists every approval with date and time. Whether a portal approval is a
   valid "written" decision (e-signature level) is Q-10.

### 4.7 How this covers Cooply's "asynchronous voting"

Cooply Growth sells "vote asynchrone". OpenCoop covers the same need with **advance voting
on a convened AV** (4.5), for example a `DIGITAL` AV with a short live session where advance
votes make up most of the turnout. That is a majority vote with a deadline,
inside a convened AV, where the coop and the AV have advance voting on (Q-1). The 6:71 flow
stays a separate, honest tool for small coops and unanimous decisions.

Optional later: a non-binding **member consultation** (raadpleging) with a deadline, clearly
labelled "not an AV decision". Not in this wave.

### 4.8 Kiosk / room

- Kiosk check-in screen adds the voting channel choice (Digital / Paper) and shows advance
  votes already cast.
- The room screen shows the open round, turnout bar, and after close the result. No names.
- Paper ballots: printed per checked-in paper attendee with weight (PER_SHARE) or plain
  (PER_SHAREHOLDER).

## 5. Data model (additions; no migration in this PR)

All new tables carry `coopId` (denormalised) for tenant-scoped queries.

```prisma
// Coop flags — all default false; nothing changes while they are off.
model Coop {
  // ...
  memberVotingEnabled        Boolean @default(false) // live portal voting
  suspendVotesOnUnpaidCall   Boolean @default(false) // art. 6:41, see Q-9
  advanceVotingEnabled       Boolean @default(false) // stemmen vooraf: coop switch (Q-1)
  secretBallotEnabled        Boolean @default(false) // per-resolution secret option
  writtenResolutionsEnabled  Boolean @default(false) // art. 6:71 unanimity flow
}

enum VoteChannel { ADMIN PORTAL PROXY_PORTAL ADVANCE PAPER WRITTEN }
enum RoundStatus { ADVANCE OPEN CLOSED VOIDED }
enum RoundOutcome { PASSED REJECTED NO_QUORUM ADOPTED NOT_ADOPTED }
// CheckInMethod gains ONLINE (member presses "I attend" during the meeting)
enum AttendeeVotingChannel { DIGITAL PAPER }
enum AmendedAdvancePolicy { VOID_ON_AMENDMENT COUNT_AS_ABSTAIN }

model Meeting {
  // ...
  recordDate             DateTime?  // peildatum for weight; null = meeting date (Q-2);
                                    // with advance voting: required, <= convocation date
  advanceVotingEnabled   Boolean    @default(false) // AV switch; needs Coop.advanceVotingEnabled;
                                                    // locked once the convocation is sent
  advanceVotingClosesAt  DateTime?
  amendedAdvancePolicy   AmendedAdvancePolicy @default(VOID_ON_AMENDMENT)
  writtenDeadline        DateTime?  // WRITTEN only
  voterSnapshots         MeetingVoterSnapshot[]
}

model Resolution {
  // ... existing fields stay; votesFor/Against/Abstain/passed/closedAt mirror the last closed round
  secret               Boolean @default(false)
  isStatutoryAmendment Boolean @default(false)
  rounds               VotingRound[]
}

model VotingRound {
  id                  String       @id @default(cuid())
  coopId              String
  resolutionId        String
  roundNo             Int
  status              RoundStatus
  secret              Boolean      // copied from Resolution at creation; immutable
  textHash            String?      // SHA-256 of proposedText at creation (null on backfilled rounds)
  presentWeightAtOpen Decimal?     // null on backfilled rounds and while ADVANCE
  createdAt           DateTime     @default(now())
  openedAt            DateTime?    // null while ADVANCE
  openedByUserId      String?      // null on backfilled rounds
  closedAt            DateTime?
  closedByUserId      String?
  voidReason          String?
  outcome             RoundOutcome?
  digest              String?      // SHA-256 of sorted turnout + bucket sums at close
  capDenominator      Decimal?     // wave 2; fixed once per round (section 6)
  advanceSums         Json?        // secret only: the three bucket sums at ADVANCE -> OPEN (4.5)
  scrubbedAt          DateTime?    // bucket rewrite + VACUUM FULL verified (section 3.1)
  votes               Vote[]
  ballotBuckets       SecretBallotBucket[]
  paperTally          PaperTally?
  @@unique([resolutionId, roundNo])
  @@index([coopId])
}

model Vote {
  // existing: id, resolutionId, shareholderId, choice, castViaProxyId, weight, castAt
  // = the participation register. For a secret round: choice NULL, no update or delete path.
  roundId        String       // backfilled, then NOT NULL in the same migration
  secret         Boolean      // copied from the round, so a row-level CHECK can hold:
                              // CHECK (channel = 'PAPER' OR secret = (choice IS NULL))
  choice         VoteChoice?
  channel        VoteChannel  @default(ADMIN)
  castByUserId   String?      // who pressed the button (member, delegate, or admin)
  receiptCode    String?      // random; never derived from a ballot id
  idempotencyKey String?
  cappedWeight   Decimal?     // wave 2 (voting cap); null = no cap
  // unique moves from [resolutionId, shareholderId] to [roundId, shareholderId]
  // @@unique([roundId, idempotencyKey]) — per round, not global
}

// No AdvanceVote table: an advance vote is a Vote (channel ADVANCE) in an ADVANCE round.

model SecretBallotBucket {
  id        String     @id @default(uuid()) // random UUIDv4; never time-ordered
  coopId    String
  roundId   String
  choice    VoteChoice
  weightSum Decimal    @default(0) // raw or capped weights, fixed before the write (section 6)
  // No shareholderId, userId, per-ballot weight, ballot count, timestamp, @updatedAt, or
  // sequence — by design (section 3.1). Three rows per round, created with the round;
  // every vote updates all three.
  @@unique([roundId, choice])
}

model PaperTally {
  id             String @id @default(cuid())
  coopId         String
  roundId        String @unique
  ballotsIssued  Int
  issuedWeight   Decimal
  forWeight      Decimal
  againstWeight  Decimal
  abstainWeight  Decimal
  invalidWeight  Decimal
  enteredByUserId   String
  confirmedByUserId String? // four-eyes; must differ from enteredBy
}

model MeetingVoterSnapshot {
  id            String   @id @default(cuid())
  coopId        String
  meetingId     String
  shareholderId String
  asOf          DateTime
  votingShares  Int      // shares in classes with hasVotingRights
  weight        Int      // per Meeting.votingWeight
  suspended     Boolean  @default(false)
  suspendReason String?  // UNPAID_CALL | NO_VOTING_CLASS | NOT_A_MEMBER
  takenAt       DateTime @default(now())
  @@unique([meetingId, shareholderId])
  @@index([coopId])
}

model MeetingAttendance {
  // ...
  votingChannel AttendeeVotingChannel?
}
```

Notes:

- The snapshot is taken when the convocation is sent and can be retaken by the admin until the
  first round opens, or, with advance voting on, until the first advance vote is cast. After
  that it is frozen. Buckets are created from the frozen snapshot, so a retake re-creates
  the empty buckets of every round that has no vote yet.
- `Vote.weight` = snapshot weight of the shareholder the vote is for (self or grantor).
- Legacy rows: a backfill creates round 1 for each resolution that has votes or `closedAt`,
  then `Vote.roundId` becomes NOT NULL (a nullable column would let NULLs bypass the unique).
- Flags off: admin `recordVotes` creates round 1 on first use (no explicit open step) and keeps
  today's live weight calculation. Switching flag-off coops to snapshot weight is Q-23.
- Wave 2 voting cap hook (section 6) needs no table now; `Vote.cappedWeight`, `VotingRound.capDenominator`, and
  the Decimal `weightSum` are reserved above; wave 2 adds `capPercent` to `Meeting`.
- Database settings this design relies on: `log_statement` `none` or `ddl`,
  `track_commit_timestamp = off`, Prisma query logging off in production, no WAL archiving
  without a review of section 3.2.

## 6. Voting cap (stemplafond) — hook only, built in wave 2

Typical rule: nobody casts more than 10% of the votes present or represented, own votes and
proxy votes together (recognition condition, KB of 8 January 1962, art. 1 §3; statuten may
differ). How the design leaves room for it:

1. **Raw weight** stays in `MeetingVoterSnapshot.weight` and `Vote.weight`.
2. **Denominator** = `VotingRound.capDenominator`, fixed **once per round, before the first
   vote of that round**:
   - a round without advance votes: at open, equal to `presentWeightAtOpen` (checked-in
     members, proxies);
   - an `Advance` round: at creation, by a rule that does not depend on who will be present
     (for example the snapshot total, or a figure the statuten allow; Q-16). This holds for
     open and secret items alike, so one round has one rule.
3. **Cap factor per person, fixed with the denominator:** for each natural or legal person
   who holds votes (self + proxies received), `total` = sum of their raw weights from the
   snapshot, and `f = min(1, capPercent × capDenominator / total)`. Every vote they cast in
   the round gets `cappedWeight = raw × f`. The factor depends only on what the person
   holds, not on what or how many they vote, so the order of votes and the FOR/AGAINST split
   do not matter. A proxy granted after the factor was fixed changes the person's `total`;
   whether the factor is recomputed for votes not yet cast is Q-16.
4. **Secret rounds:** the capped weight `raw × f` is computed **before** the write and is
   added to the bucket sum; the raw weight never reaches the ballot box. A secret ballot
   cannot be found again, so it cannot be re-scaled later. The count check compares the
   bucket sums with the `cappedWeight` sum. A fractional capped weight makes the arithmetic
   risk of section 3.2 larger (Q-12).
5. **Consequence:** a coop whose statuten fix the cap on the votes present at the meeting
   cannot combine the cap with advance voting, because an advance vote is weighed days
   before anyone is present (Q-16).
6. Open for wave 2: is the denominator before or after capping, and what is it for a round
   with advance votes or a written round (Q-16)? May a coop with a statutory cap and `PER_SHARE`
   enable member voting before wave 2 ships (Q-21)?

## 7. API

Member routes (JWT; the shareholder is derived from `user.id` + the meeting's `coopId`;
never from the body except `onBehalfOf`, which must be self or an active proxy grantor):

| Method | Route                                 | Purpose                                                                           | Flag                        |
| ------ | ------------------------------------- | --------------------------------------------------------------------------------- | --------------------------- |
| GET    | `/meetings/upcoming`                  | Also returns meetings in progress (fix the `scheduledAt >= now` filter)           | —                           |
| GET    | `/meetings/:id`                       | Stops returning running tallies of open rounds (fix the leak)                     | —                           |
| GET    | `/meetings/:id/live`                  | Shared, cached: open round, turnout, closed results                               | `memberVotingEnabled`       |
| GET    | `/meetings/:id/live/me`               | My cards (each linked shareholder + proxies) with weight, my receipts             | `memberVotingEnabled`       |
| POST   | `/meetings/:id/attend`                | Online check-in during the meeting (`CheckInMethod.ONLINE`)                       | `memberVotingEnabled`       |
| POST   | `/meetings/:id/rounds/:roundId/votes` | `{ onBehalfOf, choice, idempotencyKey }`                                          | `memberVotingEnabled`       |
| GET    | `/meetings/:id/advance-votes`         | My form; open choices; "voted" (no choice) for secret items                       | coop + meeting switch       |
| PUT    | `/meetings/:id/advance-votes`         | `{ onBehalfOf, votes: [{ resolutionId, choice, idempotencyKey }], confirmation }` | coop + meeting switch       |
| GET    | `/meetings/:id/written`               | Proposals and my approvals                                                        | `writtenResolutionsEnabled` |
| POST   | `/meetings/:id/written/:resolutionId` | `{ decision: APPROVE \| REJECT, confirmation }`                                   | `writtenResolutionsEnabled` |

Admin routes under `admin/coops/:coopId/meetings` (existing guards + `canManageMeetings`):

| Method | Route                                   | Purpose                                                                                              |
| ------ | --------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| POST   | `:id/voter-snapshot`                    | Take or retake the snapshot (refused after the first round opened or the first advance vote)         |
| GET    | `:id/voter-snapshot`                    | Eligible voters, weights, suspensions                                                                |
| POST   | `:id/resolutions/:resId/rounds`         | Open a round: opens the `Advance` round if one exists, else creates and opens round n+1              |
| POST   | `:id/resolutions/:resId/advance-rounds` | Create a new `Advance` round after a void, before the meeting (advance window open)                  |
| POST   | `:id/rounds/:roundId/close`             | Close; compute quorum + outcome + digest                                                             |
| POST   | `:id/rounds/:roundId/void`              | `{ reason }`                                                                                         |
| GET    | `:id/rounds/:roundId/turnout`           | Who voted (never how, for secret rounds)                                                             |
| PUT    | `:id/rounds/:roundId/paper-tally`       | Enter totals; second call by another admin confirms                                                  |
| GET    | `:id/rounds/:roundId/audit-export`      | Tellers/notary: turnout, buckets, count check, digest. `ROUND_OPEN` for an open/advance secret round |
| PATCH  | `:id/attendance/:shareholderId`         | Existing; adds `votingChannel`                                                                       |
| POST   | `:id/resolutions/:resId/votes`          | Existing admin entry; targets the open round; **refused for secret rounds**                          |
| POST   | `:id/resolutions/:resId/close`          | Existing; kept as alias of "close current round"                                                     |

Kiosk: `POST /public/meetings/kiosk/:token/check-in` gains `votingChannel`. MCP: `record_votes` and
`close_resolution` follow the round model; no member-voting MCP tool (a member votes only in
the portal).

A PUT item that repeats the `idempotencyKey` of a vote already stored returns that vote's
receipt (a retry after a lost response). A secret item already voted with another key is
refused with `ALREADY_VOTED_SECRET`; open items in the same PUT are saved.

Errors use stable codes: `ROUND_NOT_OPEN`, `ROUND_CLOSED`, `ALREADY_VOTED_SECRET`,
`NOT_ELIGIBLE`, `CHANNEL_PAPER`, `ADVANCE_WINDOW_CLOSED`, `ROUND_OPEN`, `FLAG_DISABLED`.

## 8. Cross-cutting

### 8.1 Flags

Four per-coop feature booleans (plus `suspendVotesOnUnpaidCall`), default `false`, set by a system admin (and visible read-only in coop
settings). `secretBallotEnabled` requires `memberVotingEnabled`. Advance voting has a second
switch per AV (`Meeting.advanceVotingEnabled`, default off, set by the coop admin before the
convocation; section 4.5). With all four off, the admin
voting page and the member page behave as today; the leak fix in `GET /meetings/:id` and the
`upcoming` fix apply always (they are bug fixes).

### 8.2 i18n (NL, FR, DE, EN)

- Web: new keys under `meetings.voting.*`, `meetings.advanceVoting.*`, `meetings.written.*`
  in `apps/web/messages/{en,nl,fr,de}.json`.
- E-mails: advance-vote receipt, written-resolution request and reminder, written outcome.
- PDF: ballot with weight, voting annex in the minutes, audit export. Replace the hard-coded
  Dutch outcome labels in `MinutesService` with translated labels.
- Legal labels ("Schriftelijke besluitvorming (eenparig, art. 6:71 WVV)") need a native check
  in FR and DE.

### 8.3 Tenant isolation

- Every query filters on `coopId`, taken from the guarded route or from the meeting row,
  never from the request body.
- Member routes resolve the shareholder via `user.id` + `meeting.coopId`. A user who is a
  member of coop A gets `404` for a meeting of coop B.
- `onBehalfOf` must be an active, non-revoked proxy for **this** meeting.
- Round, bucket, and tally ids from another coop return `404`, not `403` (no existence leak).

### 8.4 PII in logs and GlitchTip

- Add `choice` and `ballot` to `SENSITIVE_KEY` in `packages/shared/src/sentry-scrub.ts`, so a
  request body or breadcrumb never carries a choice. Add tests.
- Vote routes log only ids and error codes, never the body.
- `AuditLog` writes `VOTE_CAST` with round id and channel; no choice for secret rounds.
- Bull jobs (receipt e-mails) carry ids only, not choices.
- Receipt e-mails for secret items say "your vote was recorded", without the choice.
- PostgreSQL and Prisma settings from section 5 notes: no statement logging with bind
  parameters, no commit timestamps, no query logging in production.

## 9. Tests needed

Unit:

1. Weight from snapshot: `PER_SHARE` vs `PER_SHAREHOLDER`, non-voting class, sold before
   record date, bought after record date, suspension.
2. Outcome: quorum not reached, tie, `TWO_THIRDS`/`THREE_QUARTERS` with abstentions,
   unanimity for WRITTEN (approve all / one reject / one silent).
3. Secret round: `Vote.choice` is null; exactly three bucket rows per round, none inserted
   by a vote; bucket sums equal turnout weight; after a vote all three rows have the same
   `xmin`; change and withdrawal refused.
4. Advance: open item changeable until deadline, refused after; secret item final on submit;
   both switches required; snapshot retake refused after the first advance vote; advance
   voter counts for quorum only on items voted; revote with unchanged text carries advance
   votes and `advanceSums` over; amendment policies `VOID_ON_AMENDMENT` and
   `COUNT_AS_ABSTAIN`.
5. Scrubber: `choice` key is filtered.
6. Cap factor (wave 2 hook): the same person gets the same factor whatever order or split
   they vote in.
7. Secret round open or advance: bucket totals and audit export return `ROUND_OPEN`.

Integration (API, real DB as in existing specs):

8. Double voting: portal then admin, admin then portal, proxy then grantor, paper attendee
   tries portal → one row or refusal each time.
9. Idempotency: same key twice → one row, same receipt.
10. Round closed between submit and arrival → `ROUND_CLOSED`.
11. Tenant isolation: member of coop A cannot read or vote in coop B's meeting; admin of coop
    A cannot open, close, tally, or export coop B's rounds; proxy from coop B is refused.
12. Flags off: every new route returns `FLAG_DISABLED`; existing admin flow unchanged
    (current `votes.service.spec.ts` stays green).
13. Member `GET /meetings/:id` does not expose running tallies.
14. Secret close and void: the bucket rows are rewritten; the scrub job reports no
    non-removable dead rows (and retries while a long transaction holds them); `scrubbedAt`
    is set; no PostgreSQL log line holds a choice.

E2E (Playwright):

15. Hybrid meeting: admin opens round, member votes on phone, paper tally entered, close,
    result on room screen.
16. Advance vote then check-in: kiosk shows "voted in advance".
17. WRITTEN: all approve → adopted; minutes list approvals.

## 10. Phased build plan

Starts after holdings-as-of (`HoldingsAsOfService`) is merged. Days are Claude Code dev days
(build, tests, i18n, PR), without review rounds or legal input.

| Phase | Content                                                                                                                                           | Days          | Depends on            |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | --------------------- |
| 1     | Voter snapshot, `VotingRound`, backfill, quorum enforcement, admin open/close/void, leak fix, `upcoming` fix                                      | 3–4           | holdings-as-of        |
| 2     | Member live voting: `/live`, vote POST, proxies, idempotency, polling, receipts, voting channel at check-in, paper tally with weight, room screen | 3–4           | 1                     |
| 3     | Advance voting: two switches, `Advance` rounds, window, form, re-confirmation, receipts, amendment policy, quorum counting                        | 2–3           | 2; 4 for secret items |
| 4     | Strong secret ballot: participation register, bucket box, close rewrite, turnout view, digest, audit export, scrubber and DB-logging settings     | 2.5–3.5       | 2                     |
| 5     | WRITTEN 6:71 flow: deadline, unanimity, statutory-amendment block, e-mails, minutes                                                               | 1.5–2         | 1                     |
| 6     | i18n review, docs (`apps/docs`), E2E, minutes annex                                                                                               | 1.5–2         | 2–5                   |
|       | **Total**                                                                                                                                         | **13.5–18.5** |                       |

Wave 2: voting cap (2–4 days, Emiel's estimate) on top of phase 1. Sealed envelope
(section 3.3) only on request: 5–7 days.

Phases 3 and 5 are independent after phase 2 and can run in parallel lanes. Phase 4 must
land before phase 3 enables secret advance votes: a secret advance vote writes buckets.

## 11. Open questions for Wouter and the board

Legal and statutory:

1. Do the statuten (Bronsgroen and typical REScoop model statuten) allow **advance voting**
   and **remote electronic participation** in the AV? Under which WVV article for a CV? Does
   an advance voter count as present for quorum?
   **Decided 2026-11-29 (Wouter):** advance voting is an option per coop (default off) and
   per AV (toggle, default off). When on, advance votes count for quorum. It works with the
   strongly secret ballot of Q-13: a secret advance vote is final and unlinked when cast.
   Design: sections 4.1, 4.4, 4.5, 5. Still to check per coop: that its statuten allow it
   (the coop confirms this when it asks for the coop switch, section 8.1), and the WVV article on
   Justel. Remote electronic participation stays part of Q-18.
2. May a CV fix a **record date** (peildatum) for voting weight before the meeting, or must
   weight be measured on the meeting day (the default in this design)? What is the closing
   time for advance votes? With advance voting on, the design needs a record date on or
   before the convocation date (section 4.5): is that allowed?
3. May a **proxy holder** vote in advance for the grantor, or only the member themself?
4. A member who voted in advance and then attends: is the advance vote final, or does
   attendance cancel it? After Q-1 and Q-13 the design makes it final for every item
   (section 4.4): a secret advance vote cannot be cancelled, and one rule for open and secret
   items is simpler. Open only if the statuten demand that attendance cancels an **open**
   advance vote.
5. Which **identification level** is enough to vote online (password, magic link, passkey,
   MFA)? Is the RSVP magic link ever enough? Does the eIDAS "high" question from the register
   work (KB/WVV art. 7:13) also apply to voting?
6. Does the chair have a **casting vote** on a tie? Default today: a tie is rejected.
7. **Technical incident** during a live vote (members lose connection): who decides to wait,
   to revote, or to suspend the meeting, and how is that recorded in the minutes?
8. Advance votes on an **amended resolution**: not counted (default) or counted as abstention?
9. Is voting suspended for **called but unpaid** contributions (art. 6:41)? Does OpenCoop have
   the data for "called" amounts today, or is that a register field to add?
10. Is a portal approval (click + re-confirmation) a valid **written** decision under art.
    6:71, or is a qualified e-signature needed?

Secret ballot and audit:

11. Which items are **secret by default** (elections of directors)? Can a member demand a
    secret vote, and who decides?
12. Under `PER_SHARE`, unique weights can identify a paper ballot, and distinctive weights can
    let someone solve a small secret round by arithmetic (section 3.2). Is that acceptable,
    or must secret votes be per member only?
13. Is "secret against every app role, not cryptographically against the database operator"
    (option A) enough? Or must option B (sealed envelope, key with the board or a notary) be
    built? Who may see the turnout list (board, tellers, notary)?
    **Decided 2026-11-29 (Wouter):** strongly secret, unlinkable also for database
    administrators. Ballots without any member reference, no correlating timestamps, no
    ordered ids; a separate participation register blocks double voting; weighted ballots
    carry only the weight; a secret vote is final once cast; open votes stay by name.
    Achieved without cryptography by the bucket design in section 3.1; residual risks in
    section 3.2. The turnout list stays as in section 3.4 unless the board narrows it.
14. **Retention**: how long are turnout lists and ballot-box sums kept (statutory period of
    the minutes)?

Scope:

15. For WRITTEN: who are "all shareholders" — every shareholder, or only holders of shares
    with voting rights? Is WRITTEN useful for a coop with 1,000+ members at all, or should the
    UI hide it above a size threshold?
16. Voting cap (wave 2): what is the denominator for a round with advance votes or a written
    round? A secret advance ballot needs its capped weight when it is cast, days before the
    meeting (section 6, item 5).
17. Statutory amendments need an authentic deed. Can online or advance votes count at an
    extraordinary AV in front of a notary, and does the notary accept the audit export?

Added after the internal review:

18. Who counts as **present** for quorum: a member who checks in online from home, a member
    who arrives after a round opened? (The advance voter is decided by Q-1: present on the
    items they voted on.)
19. Are **abstentions** left out of numerator and denominator for every coop and every
    majority type (today's rule, from Bronsgroen statuten art. 25), or is it a per-coop
    setting?
20. A **secret advance vote**: may its choice be stored linked to the member until the round
    opens (changeable until the deadline), or must it be final and unlinked at submission?
    **Decided by Q-13 and Q-1 (2026-11-29, Wouter):** final and unlinked at submission. It
    cannot be changed after it is cast, also not before the deadline (section 4.5).
21. May a recognised coop with a statutory voting cap and `PER_SHARE` weight use member voting
    **before the cap ships** in wave 2?
22. For a WRITTEN decision: may several resolutions be approved in one action, or must each
    decision be approved on its own?
23. Once holdings-as-of is merged, should **all** coops (flags off too) switch to the correct
    snapshot weight? It changes today's results for coops that vote per share.
24. Are **multi-candidate elections** (several seats, ranking, run-off) needed in this wave,
    for example for board elections at Bronsgroen?

## 12. Out of scope

- Building any of this (later PRs, per phase).
- The voting cap itself (wave 2).
- Sealed-envelope encryption (section 3.3) unless asked.
- Non-binding member consultations.
- Multi-candidate elections and run-offs. An `ELECTION` item stays one FOR / AGAINST /
  ABSTAIN resolution per candidate in this wave. A real candidate ballot is a follow-up (Q-24).
- A discussion forum.
