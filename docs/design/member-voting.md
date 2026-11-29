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
   - **Advance voting** (stemmen vooraf) on a convened AV, only if the statuten allow it.
   - **Written decision-making** (art. 6:71 WVV): unanimous, all shareholders, no statutory
     amendment. This is the existing `MeetingType.WRITTEN`. It is **not** an asynchronous
     majority vote.
2. Every resolution is voted in **rounds** (`VotingRound`). A round opens, closes, or is
   voided. A revote is a new round. This replaces the single `Resolution.closedAt`.
3. One participation row per shareholder per round (`Vote`, unique on round + shareholder)
   blocks double voting across portal, room, paper, advance, and proxy.
4. Weight comes from a **voter snapshot** (`MeetingVoterSnapshot`) taken from the
   holdings-as-of service at the meeting's record date. Weight no longer moves mid-meeting.
5. **Secret ballot** per resolution: recommended option is a split record. "Has voted" is
   linked to the shareholder. The choice is stored in an unlinked ballot row. Section 3 lists
   the options and what each role can see.
6. Everything sits behind per-coop flags, default **off**. With all flags off, behaviour is
   the same as today, except two bug fixes (section 8.1).
7. Estimate: **13 to 18 dev days** after holdings-as-of lands (section 10). Emiel's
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
pre-ticked secret; the admin can change it until the first round opens (Q-11).

### 3.1 Options

**Option A — split record (recommended).**

- `Vote` keeps "who voted, with what weight, through which channel, when". Its `choice` is
  `NULL` for a secret round.
- `SecretBallot` holds `roundId`, `choice`, `weight`, a random UUIDv4 id, and **no**
  shareholder id, user id, or timestamp. Both rows are written in one transaction.
- Tally = sum of `SecretBallot.weight` per choice. Count check: sum of ballot weights =
  sum of `Vote.weight` for the round.
- Consequence: a secret vote cannot be changed after submission (the server cannot find
  "your" ballot). The UI asks for confirmation first.
- While a round is open, the API returns **no** ballot totals, ballot list, or audit export
  for a secret round (`ROUND_OPEN`). Only turnout is live. Otherwise a teller who polls both
  the totals and the turnout list could link each new ballot to the new voter.
- The receipt code is random and stored on `Vote`; it is never derived from the ballot id.
- A unanimous result or a very small turnout reveals choices by arithmetic. The UI warns
  the chair when a secret round closes with fewer than 3 voters or a unanimous result.
- Limit: under `PER_SHARE`, a unique weight (one member with 37 shares) can identify a
  ballot to anyone who sees both tables. Mitigation: store a weight-N choice as N unit rows
  only when N ≤ 50; above that, accept the risk and say so in the docs (Q-12). Operators with
  direct database access can also correlate by physical row order or WAL. Option A protects
  against every app role, not against the database operator. That is a policy guarantee,
  not a cryptographic one.

**Option B — sealed envelope (encryption).**

- At round open, the browser of a key holder (chair, teller, or notary) generates a key
  pair. The server stores only the public key.
- The member's browser encrypts the choice to that public key. The server stores the
  ciphertext linked to the voter (enables change-until-close and a full recount).
- At close, the key holder decrypts in the browser and the server checks the posted tally
  against the ciphertexts.
- Strong against operators, but: key loss = the round is void (a deadlock by design); the
  key holder must be present and technical; cost is 5 to 7 extra days.

**Option C — counters only.**

- Increment `votesFor/Against/Abstain` and store "has voted". No ballot rows at all.
- Simplest secrecy. No recount, no audit of the tally itself.

### 3.2 Who sees what

| Role                           | Open vote                                 | Secret A (recommended)                                   | Secret B                | Secret C            |
| ------------------------------ | ----------------------------------------- | -------------------------------------------------------- | ----------------------- | ------------------- |
| Other members                  | Result after close; no individual choices | Result after close                                       | Same                    | Same                |
| The room (screen)              | Live turnout; result after close          | Live turnout; result after close                         | Same                    | Same                |
| Board / coop admin             | Who voted how (as today)                  | Who voted (turnout list), not how                        | Same                    | Same                |
| Chair / tellers (stemopnemers) | Who voted how                             | Live: who voted. After close: ballot totals, count check | + decrypts the tally    | Totals after close  |
| Notary                         | Export of all votes                       | Turnout list + anonymous ballot list + count check       | + can be the key holder | Totals only         |
| OpenCoop system admin (app)    | Same as coop admin                        | Who voted, not how                                       | Same                    | Same                |
| OpenCoop operator (database)   | Everything                                | Can correlate in theory (row order, unique weights)      | Cannot read choices     | Cannot read choices |

### 3.3 Recommendation

Build option A in this wave. Keep the `SecretBallot` table so option B can later replace
how a choice is stored, without changing the API. Offer option B only if a coop or a
notary asks for it (Q-13).

### 3.4 Audit trail

- `Vote` rows (turnout, weight, channel, author user id, idempotency key) are kept for the
  statutory retention period of the minutes (Q-14).
- `VotingRound` records open/close/void with user id, timestamp, `presentWeightAtOpen`,
  and a SHA-256 of `proposedText` at open (proves which text was voted on).
- At close, the server writes a **round digest**: SHA-256 over the sorted turnout list
  and the sorted anonymous ballot list. The digest is printed in the minutes annex. A notary
  can recompute it from the export.
- `AuditLog` gets `VOTE_CAST` without `choice` for secret rounds. For open rounds the choice
  is in `Vote`; the audit log does not duplicate it.

## 4. Flows

### 4.1 Round life cycle

```mermaid
stateDiagram-v2
  [*] --> Draft: resolution created
  Draft --> Open: admin/chair opens round n
  Open --> Closed: admin/chair closes (outcome computed)
  Open --> Voided: admin voids (reason required)
  Closed --> Voided: admin voids before minutes are final (reason required)
  Voided --> Open: admin opens round n+1
  Closed --> [*]
```

- Only one round per resolution can be `Open`.
- **Present** means: checked in at the room (admin, kiosk, paper), checked in **online**
  (the member presses "I attend" on the meeting page during the meeting; new
  `CheckInMethod.ONLINE`), represented by an active proxy of a present delegate, or, if the
  statuten allow it, an advance voter on that item (Q-1, Q-18).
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
  kept and shown in the minutes as void. Typical triggers: a technical incident, a wrong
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
   Secret round: confirmation dialog, then final.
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
5. Paper tally entry per round (section 4.5) with four-eyes check (second admin confirms).

### 4.4 Hybrid without double voting

The rule: **one participation row per shareholder per round**, whatever the channel.
`Vote` is unique on `[roundId, shareholderId]`. The channel is recorded.

| Channel        | Who                                                       | How it reaches `Vote`                                                                                                                                            |
| -------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORTAL`       | Member online (at home or in the room on their own phone) | Member POST                                                                                                                                                      |
| `PROXY_PORTAL` | Delegate online, for a grantor                            | Member POST with `onBehalfOf = grantor`                                                                                                                          |
| `ADVANCE`      | Member before the meeting                                 | Advance-vote POST; becomes a `Vote` when the round opens                                                                                                         |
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
  identify the holder, the same limit as option A (Q-12).

Advance vote then attendance: by default an advance vote is final and the member cannot vote
again in the room. The kiosk and the admin check-in show "voted in advance on items 2, 3, 5".
Whether attending in person should cancel the advance vote is statutory (Q-4).

### 4.5 Advance voting (stemmen vooraf)

Only if the statuten allow it (Q-1). Emiel's reading: art. 6:80 WVV allows written advance
voting on a convened AV when the statuten allow it. To check on Justel.

1. **Window:** opens when the convocation is sent; closes at `advanceVotingClosesAt`
   (default: 2 days before the meeting, set per meeting; the statutory deadline wins, Q-2).
2. **Form:** in the portal, one page per meeting, all resolutions with their full text and
   attachments, FOR / AGAINST / ABSTAIN per resolution, one form per vote held (self; proxies
   cannot vote in advance by default, Q-3).
3. **Identification:** logged-in session required (password, magic link, passkey, or OAuth),
   plus a re-confirmation step (re-enter password or passkey, or a one-time email code) on
   submit. The RSVP magic-link token alone is **not** enough to vote (Q-5).
4. **Final when:** the member can change the advance vote until the window closes. At close
   it is final. A confirmation email (no choices in it for secret items) is sent on every
   submit.
5. **Storage:** advance votes live in `AdvanceVote` (section 5), linked to the shareholder,
   until the round of that resolution opens. At open, each one becomes a `Vote` (channel
   `ADVANCE`). For a secret item, the choice moves to a `SecretBallot` and the `AdvanceVote`
   row is deleted in the same transaction. Until that moment the choice of a secret item is
   stored linked to the member, which is weaker than option A. The alternative is to make a
   secret advance vote final on submit and write the ballot at once (Q-20).
6. **Quorum:** an advance voter counts as present for quorum on the items they voted on, if
   the statuten say so (Q-1).
7. **Agenda change or amendment in the room:**
   - The server stores a hash of `proposedText` with each advance vote.
   - When the round opens, an advance vote whose text hash differs from the round's text
     hash is **not counted** (policy `VOID_ON_AMENDMENT`, default) and is listed as such in
     the minutes. Alternative policy: count it as abstention (Q-8).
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
inside a convened AV, if the statuten allow advance voting (Q-1). The 6:71 flow stays a separate, honest tool for small coops and unanimous decisions.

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
  advanceVotingEnabled       Boolean @default(false) // stemmen vooraf
  secretBallotEnabled        Boolean @default(false) // per-resolution secret option
  writtenResolutionsEnabled  Boolean @default(false) // art. 6:71 unanimity flow
}

enum VoteChannel { ADMIN PORTAL PROXY_PORTAL ADVANCE PAPER WRITTEN }
enum RoundStatus { OPEN CLOSED VOIDED }
enum RoundOutcome { PASSED REJECTED NO_QUORUM ADOPTED NOT_ADOPTED }
// CheckInMethod gains ONLINE (member presses "I attend" during the meeting)
enum AttendeeVotingChannel { DIGITAL PAPER }
enum AmendedAdvancePolicy { VOID_ON_AMENDMENT COUNT_AS_ABSTAIN }

model Meeting {
  // ...
  recordDate             DateTime?  // peildatum for weight; null = meeting date (Q-2)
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
  secret              Boolean      // copied from Resolution at open; immutable
  textHash            String?      // SHA-256 of proposedText at open (null on backfilled rounds)
  presentWeightAtOpen Decimal?     // null on backfilled rounds
  openedAt            DateTime
  openedByUserId      String?      // null on backfilled rounds
  closedAt            DateTime?
  closedByUserId      String?
  voidReason          String?
  outcome             RoundOutcome?
  digest              String?      // SHA-256 of sorted turnout + ballot lists at close
  votes               Vote[]
  secretBallots       SecretBallot[]
  paperTally          PaperTally?
  @@unique([resolutionId, roundNo])
  @@index([coopId])
}

model Vote {
  // existing: id, resolutionId, shareholderId, choice, castViaProxyId, weight, castAt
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

model AdvanceVote {
  id            String     @id @default(cuid())
  coopId        String
  meetingId     String
  resolutionId  String
  shareholderId String
  choice        VoteChoice
  textHash      String     // text the member saw
  castByUserId  String
  updatedAt     DateTime   @updatedAt
  @@unique([resolutionId, shareholderId])
  @@index([coopId])
  // converted to Vote (+ SecretBallot) at round open, then deleted (section 4.5)
}

model SecretBallot {
  id      String     @id @default(uuid()) // UUIDv4: not time-ordered (cuid is)
  coopId  String
  roundId String
  choice  VoteChoice
  weight  Decimal    // Decimal so the wave-2 cap can scale it
  // no shareholderId, no userId, no timestamp — by design
  @@index([roundId])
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
  first round opens (for late corrections). After that it is frozen.
- `Vote.weight` = snapshot weight of the shareholder the vote is for (self or grantor).
- Legacy rows: a backfill creates round 1 for each resolution that has votes or `closedAt`,
  then `Vote.roundId` becomes NOT NULL (a nullable column would let NULLs bypass the unique).
- Flags off: admin `recordVotes` creates round 1 on first use (no explicit open step) and keeps
  today's live weight calculation. Switching flag-off coops to snapshot weight is Q-23.
- Wave 2 voting cap hook (section 6) needs no table now; `Vote.cappedWeight` and Decimal
  ballot weights are reserved above; wave 2 adds `capPercent` to `Meeting`.

## 6. Voting cap (stemplafond) — hook only, built in wave 2

Typical rule: nobody casts more than 10% of the votes present or represented, own votes and
proxy votes together (recognition condition, KB of 8 January 1962, art. 1 §3; statuten may
differ). How the design leaves room for it:

1. **Raw weight** stays in `MeetingVoterSnapshot.weight` and `Vote.weight`.
2. **Denominator** = `VotingRound.presentWeightAtOpen`, frozen at round open. It already
   includes checked-in members, proxies, and advance voters.
3. **Cap factor per person, fixed at round open:** for each natural or legal person who
   holds votes (self + proxies received), `total` = sum of their raw weights from the
   snapshot, and `f = min(1, capPercent × denominator / total)`. Every vote they cast in the
   round gets `cappedWeight = raw × f`. The factor depends only on what the person holds, not
   on what or how many they vote, so the order of votes and the FOR/AGAINST split do not
   matter.
4. **Secret rounds:** the ballot is written with `raw × f`, known at submission. The count
   check compares ballot weights with `cappedWeight` sums. A scaled, fractional weight is an
   even stronger fingerprint than a raw one (Q-12).
5. Open for wave 2: is the denominator before or after capping, and what is it for an
   advance-only or written round (Q-16)? May a coop with a statutory cap and `PER_SHARE`
   enable member voting before wave 2 ships (Q-21)?

## 7. API

Member routes (JWT; the shareholder is derived from `user.id` + the meeting's `coopId`;
never from the body except `onBehalfOf`, which must be self or an active proxy grantor):

| Method | Route                                 | Purpose                                                                 | Flag                        |
| ------ | ------------------------------------- | ----------------------------------------------------------------------- | --------------------------- |
| GET    | `/meetings/upcoming`                  | Also returns meetings in progress (fix the `scheduledAt >= now` filter) | —                           |
| GET    | `/meetings/:id`                       | Stops returning running tallies of open rounds (fix the leak)           | —                           |
| GET    | `/meetings/:id/live`                  | Shared, cached: open round, turnout, closed results                     | `memberVotingEnabled`       |
| GET    | `/meetings/:id/live/me`               | My cards (each linked shareholder + proxies) with weight, my receipts   | `memberVotingEnabled`       |
| POST   | `/meetings/:id/attend`                | Online check-in during the meeting (`CheckInMethod.ONLINE`)             | `memberVotingEnabled`       |
| POST   | `/meetings/:id/rounds/:roundId/votes` | `{ onBehalfOf, choice, idempotencyKey }`                                | `memberVotingEnabled`       |
| GET    | `/meetings/:id/advance-votes`         | My advance ballot form and current choices                              | `advanceVotingEnabled`      |
| PUT    | `/meetings/:id/advance-votes`         | `{ onBehalfOf, votes: [{ resolutionId, choice }], confirmation }`       | `advanceVotingEnabled`      |
| GET    | `/meetings/:id/written`               | Proposals and my approvals                                              | `writtenResolutionsEnabled` |
| POST   | `/meetings/:id/written/:resolutionId` | `{ decision: APPROVE \| REJECT, confirmation }`                         | `writtenResolutionsEnabled` |

Admin routes under `admin/coops/:coopId/meetings` (existing guards + `canManageMeetings`):

| Method | Route                              | Purpose                                                                                         |
| ------ | ---------------------------------- | ----------------------------------------------------------------------------------------------- |
| POST   | `:id/voter-snapshot`               | Take or retake the snapshot (refused after the first round opened)                              |
| GET    | `:id/voter-snapshot`               | Eligible voters, weights, suspensions                                                           |
| POST   | `:id/resolutions/:resId/rounds`    | Open a round                                                                                    |
| POST   | `:id/rounds/:roundId/close`        | Close; compute quorum + outcome + digest                                                        |
| POST   | `:id/rounds/:roundId/void`         | `{ reason }`                                                                                    |
| GET    | `:id/rounds/:roundId/turnout`      | Who voted (never how, for secret rounds)                                                        |
| PUT    | `:id/rounds/:roundId/paper-tally`  | Enter totals; second call by another admin confirms                                             |
| GET    | `:id/rounds/:roundId/audit-export` | JSON/PDF for tellers or notary: turnout, ballots, digest. `ROUND_OPEN` for an open secret round |
| PATCH  | `:id/attendance/:shareholderId`    | Existing; adds `votingChannel`                                                                  |
| POST   | `:id/resolutions/:resId/votes`     | Existing admin entry; targets the open round; **refused for secret rounds**                     |
| POST   | `:id/resolutions/:resId/close`     | Existing; kept as alias of "close current round"                                                |

Kiosk: `POST /public/meetings/kiosk/:token/check-in` gains `votingChannel`. MCP: `record_votes` and
`close_resolution` follow the round model; no member-voting MCP tool (a member votes only in
the portal).

Errors use stable codes: `ROUND_NOT_OPEN`, `ROUND_CLOSED`, `ALREADY_VOTED_SECRET`,
`NOT_ELIGIBLE`, `CHANNEL_PAPER`, `ADVANCE_WINDOW_CLOSED`, `ROUND_OPEN`, `FLAG_DISABLED`.

## 8. Cross-cutting

### 8.1 Flags

Four per-coop feature booleans (plus `suspendVotesOnUnpaidCall`), default `false`, set by a system admin (and visible read-only in coop
settings). `secretBallotEnabled` requires `memberVotingEnabled`. With all four off, the admin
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
- Round, ballot, and tally ids from another coop return `404`, not `403` (no existence leak).

### 8.4 PII in logs and GlitchTip

- Add `choice` and `ballot` to `SENSITIVE_KEY` in `packages/shared/src/sentry-scrub.ts`, so a
  request body or breadcrumb never carries a choice. Add tests.
- Vote routes log only ids and error codes, never the body.
- `AuditLog` writes `VOTE_CAST` with round id and channel; no choice for secret rounds.
- Bull jobs (receipt e-mails) carry ids only, not choices.
- Receipt e-mails for secret items say "your vote was recorded", without the choice.

## 9. Tests needed

Unit:

1. Weight from snapshot: `PER_SHARE` vs `PER_SHAREHOLDER`, non-voting class, sold before
   record date, bought after record date, suspension.
2. Outcome: quorum not reached, tie, `TWO_THIRDS`/`THREE_QUARTERS` with abstentions,
   unanimity for WRITTEN (approve all / one reject / one silent).
3. Secret round: `Vote.choice` is null; ballot sum equals turnout weight; ballot has no
   shareholder link; change refused.
4. Advance: change until deadline; refused after; void on amended text hash.
5. Scrubber: `choice` key is filtered.
6. Cap factor (wave 2 hook): the same person gets the same factor whatever order or split
   they vote in.
7. Secret round open: totals, ballot list, and audit export return `ROUND_OPEN`.

Integration (API, real DB as in existing specs): 8. Double voting: portal then admin, admin then portal, proxy then grantor, paper attendee
tries portal → one row or refusal each time. 9. Idempotency: same key twice → one row, same receipt. 10. Round closed between submit and arrival → `ROUND_CLOSED`. 11. Tenant isolation: member of coop A cannot read or vote in coop B's meeting; admin of coop
A cannot open, close, tally, or export coop B's rounds; proxy from coop B is refused. 12. Flags off: every new route returns `FLAG_DISABLED`; existing admin flow unchanged
(current `votes.service.spec.ts` stays green). 13. Member `GET /meetings/:id` does not expose running tallies.

E2E (Playwright): 14. Hybrid meeting: admin opens round, member votes on phone, paper tally entered, close,
result on room screen. 15. Advance vote then check-in: kiosk shows "voted in advance". 16. WRITTEN: all approve → adopted; minutes list approvals.

## 10. Phased build plan

Starts after holdings-as-of (`HoldingsAsOfService`) is merged. Days are Claude Code dev days
(build, tests, i18n, PR), without review rounds or legal input.

| Phase | Content                                                                                                                                           | Days      | Depends on     |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | -------------- |
| 1     | Voter snapshot, `VotingRound`, backfill, quorum enforcement, admin open/close/void, leak fix, `upcoming` fix                                      | 3–4       | holdings-as-of |
| 2     | Member live voting: `/live`, vote POST, proxies, idempotency, polling, receipts, voting channel at check-in, paper tally with weight, room screen | 3–4       | 1              |
| 3     | Advance voting: window, form, re-confirmation, receipts, amendment policy, quorum counting                                                        | 2–3       | 2              |
| 4     | Secret ballot option A, turnout view, digest, audit export, scrubber change                                                                       | 2–3       | 2              |
| 5     | WRITTEN 6:71 flow: deadline, unanimity, statutory-amendment block, e-mails, minutes                                                               | 1.5–2     | 1              |
| 6     | i18n review, docs (`apps/docs`), E2E, minutes annex                                                                                               | 1.5–2     | 2–5            |
|       | **Total**                                                                                                                                         | **13–18** |                |

Wave 2: voting cap (2–4 days, Emiel's estimate) on top of phase 1. Option B (sealed
envelope) only on request: 5–7 days.

Phases 3, 4, and 5 are independent after phase 2 and can run in parallel lanes.

## 11. Open questions for Wouter and the board

Legal and statutory:

1. Do the statuten (Bronsgroen and typical REScoop model statuten) allow **advance voting**
   and **remote electronic participation** in the AV? Under which WVV article for a CV? Does
   an advance voter count as present for quorum?
2. May a CV fix a **record date** (peildatum) for voting weight before the meeting, or must
   weight be measured on the meeting day (the default in this design)? What is the closing
   time for advance votes?
3. May a **proxy holder** vote in advance for the grantor, or only the member themself?
4. A member who voted in advance and then attends: is the advance vote final, or does
   attendance cancel it?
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
12. Under `PER_SHARE`, unique weights can identify a secret or paper ballot. Is that
    acceptable with the documented mitigation, or must secret votes be per member only?
13. Is "secret against every app role, not cryptographically against the database operator"
    (option A) enough? Or must option B (sealed envelope, key with the board or a notary) be
    built? Who may see the turnout list (board, tellers, notary)?
14. **Retention**: how long are turnout lists and anonymous ballots kept (statutory period of
    the minutes)?

Scope:

15. For WRITTEN: who are "all shareholders" — every shareholder, or only holders of shares
    with voting rights? Is WRITTEN useful for a coop with 1,000+ members at all, or should the
    UI hide it above a size threshold?
16. Voting cap (wave 2): what is the denominator for an advance-only or written round?
17. Statutory amendments need an authentic deed. Can online or advance votes count at an
    extraordinary AV in front of a notary, and does the notary accept the audit export?

Added after the internal review:

18. Who counts as **present** for quorum: a member who checks in online from home, a member
    who arrives after a round opened, an advance voter?
19. Are **abstentions** left out of numerator and denominator for every coop and every
    majority type (today's rule, from Bronsgroen statuten art. 25), or is it a per-coop
    setting?
20. A **secret advance vote**: may its choice be stored linked to the member until the round
    opens (changeable until the deadline), or must it be final and unlinked at submission?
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
- Option B encryption unless asked.
- Non-binding member consultations.
- Multi-candidate elections and run-offs. An `ELECTION` item stays one FOR / AGAINST /
  ABSTAIN resolution per candidate in this wave. A real candidate ballot is a follow-up (Q-24).
- A discussion forum.
