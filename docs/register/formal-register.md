# Formal share register (WVV art. 6:24 / 6:25)

Technical description. This is not legal advice. Legal choices that are still open are
listed at the end.

## What it is

`register_entries` is an append-only log of register acts per coop. Each entry has:

- a **sequence number** per coop: 1, 2, 3, … strictly increasing, never reused;
- an **author**: `actorType` `USER` (with `actorUserId`), `SYSTEM`, or `UNKNOWN_BACKFILL`;
- two dates: `effectiveDate` (calendar day of the legal fact, Europe/Brussels) and
  `recordedAt` (moment of inscription, database clock);
- a lot reference: `lotId` is the BUY registration the entry acts on;
- the act: type, member(s), share class, quantity, amounts;
- provenance: the source row it was derived from;
- a **hash chain**: `entryHash = sha256(previousHash + canonical entry)`.

Entry types: `ISSUE` (emissie / inschrijving), `PAYMENT` (storting), `TRANSFER`
(overdracht / overgang, incl. inheritance), `WITHDRAWAL` (uittreding), `EXCLUSION`
(uitsluiting, written by the wave 2 exclusion flow), `REPAYMENT` (terugbetaling),
`CORRECTION`.

## Immutability

- The database rejects every `UPDATE` on `register_entries` (trigger
  `register_entries_no_update`).
- The database rejects `DELETE` while the coop exists (trigger
  `register_entries_no_delete`). Deleting a whole coop cascades; by then the coop row is
  gone, so the cascade is allowed.
- An insert trigger checks that the member(s) and the share class belong to the coop; that
  the sequence number is exactly the previous one + 1; that `previousHash` equals the
  previous entry's `entryHash`; that `recordedAt` is not before the previous entry's; and
  that a correction targets an entry of the same coop that is not itself a correction.
- A mistake is fixed with a `CORRECTION` entry that reverses one earlier entry, followed by
  a new entry with the right values. An entry is corrected at most once (unique
  `correctsEntryId`).

## Numbering and concurrency

Every write runs in one transaction that first takes `pg_advisory_xact_lock` for the coop.
The lock serialises register writers per coop until commit. Only then does the writer read
the last entry, the source rows and the existing entries. The insert trigger accepts only
`previous + 1`, so a writer that skips the lock fails on the unique index instead of
leaving a gap. A rolled-back transaction leaves no entry, so numbers are never reused.
`recordedAt` is taken from the database clock after the lock.

## How entries are written

`RegisterSyncService` is the only writer. It does not take the register act as input. It
reads the operational rows (registrations, payments, share transfers) of a member or a
coop, derives the entries they imply, and appends what is missing:

| Source                                                             | Entries                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BUY registration in ACTIVE or COMPLETED, not part of a transfer    | `ISSUE` (effective: `registerDate`)                                                                                                                                                                                                                               |
| Payment on such a BUY                                              | `PAYMENT` (effective: `bankDate`)                                                                                                                                                                                                                                 |
| SELL registration in COMPLETED with `toShareholderId` (a transfer) | one `TRANSFER` per SELL row (effective: `processedAt`, which the transfer flow sets to the transfer date; reason from `ShareTransfer`, `OTHER` for older transfers; `groupId` = `shareTransferId`). The matching BUY row and both synthetic payments are skipped. |
| SELL registration in COMPLETED without `toShareholderId`           | `WITHDRAWAL` (effective: `processedAt`, else `registerDate`)                                                                                                                                                                                                      |
| Payment on such a SELL                                             | `REPAYMENT` (effective: `bankDate`)                                                                                                                                                                                                                               |

Instants are converted to their Europe/Brussels calendar day. One transfer of shares from
several purchases at different prices gives one `TRANSFER` per purchase, each at its own
price; `groupId` ties them together. Lots: `lotId` is the BUY the entry acts on (for a
`TRANSFER` or `WITHDRAWAL`: the sold BUY, `sellsRegistrationId`); `counterpartyLotId` is
the BUY written for the transferee.

Author: `processedByUserId` (registrations), `matchedByUserId` (payments),
`ShareTransfer.processedByUserId` (transfers). No user on the source row: `SYSTEM` for live
writes, `UNKNOWN_BACKFILL` for the backfill.

If a source row changes after its entry was written (for example a payment date), the next
sync appends a `CORRECTION` of the old entry and a new entry with `sourceRevision + 1`.

The same code runs in four places, so it is idempotent:

1. **Live**: after each operation that changes holdings, outside that operation's
   transaction. A failure is logged and does not change the operation's result (see
   Write policy).
2. **Nightly catch-up**: syncs every initialised coop and fills anything a live write
   missed (`origin = BACKFILL`).
3. **Before an extract**: the same catch-up sync, so an extract is never stale.
4. **Backfill**: the one-off migration of history (below).

A coop's register is **initialised** once `Coop.registerInitialisedAt` is set. The marker
means: the register holds the coop's whole history, so live writes can start. Two places
set it, and nothing clears it:

- **Coop creation** (`CoopsService.create`, self-signup in `AuthService.onboard`): a new
  coop has no history, so its register starts empty and needs no backfill.
- **The backfill CLI**, for an existing coop, after a clean run (see Backfill).

Live writes and the nightly job skip a coop without the marker, even when it has entries.
The extract endpoint answers `409 Conflict` for it, and the holdings endpoint reports
`registerInitialised: false`. `Coop.formalRegisterEnabled` (default `false`) only controls
whether the new screens, reports and PDF extracts are shown. It can be turned on only for an
initialised register: before that, a settings save that turns it on answers `409 Conflict`
and saves nothing. Turning it off is always allowed.
What the flag changes in the dated shareholder report, and how that report masks personal
data, is in [holdings-as-of.md](holdings-as-of.md#dated-shareholder-report).

### Write policy

The register is a derived log. An operation (payment, purchase, sale, transfer) never
depends on it:

- **After the commit, not inside it.** The live sync runs after the operation's own
  transaction. A register failure cannot roll back or fail a payment or a registration.
  Writing in the same transaction was rejected: the correction cap or a trigger error
  would then block payments.
- **Bounded wait.** The live sync gives up when the coop's register lock is not free
  within 5 seconds (`LIVE_LOCK_TIMEOUT_MS`), for example while the nightly job or an
  extract holds it. That write then returns without a register entry. One live sync call
  takes the lock once, for all its members together (a transfer has two), so the limit
  is per call, not per member.
- **Retry.** A skipped or failed live sync is retried by the nightly catch-up and by the
  sync that runs before every extract. Until then the register lacks that entry; an
  extract never does. The entry's `effectiveDate` comes from the source row, so a late
  write changes only `recordedAt` and the sequence number.
- **Only after initialisation.** A coop without `registerInitialisedAt` gets no live write
  and no nightly write. Entries alone do not count: a backfill whose reconciliation failed
  leaves entries but no marker. There are no gaps in the numbering: the backfill writes
  the whole history in one transaction, and the insert trigger accepts only
  `previous + 1`.
- **Independent of the feature flag.** Once initialised, the register is written whether
  `formalRegisterEnabled` is on or off. Turning the flag off and on again leaves no hole.
- **Nothing before approval.** A registration in `PENDING` or `PENDING_PAYMENT`, and a
  SELL that is not `COMPLETED`, produce no entry.

**Bulk paths.** The bank CSV import, the re-match of unmatched bank rows and the Ponto
sync book many payments in one run. Their rows do not run the live hook: `matchTransaction`
books the payment with `addPayment(…, { deferRegisterSync: true })` and returns the member
in `registerShareholderId`. The bulk path collects these members and calls
`syncAfterOperation` once after its loop, also when a row fails halfway. An import of N
rows therefore waits at most one lock timeout, not N. When that sync fails or times out,
nothing is written for any member of the run; the retry rules above apply. Single
operations (a manual match, a payment added in the UI or through MCP) keep their own live
sync.

A new coop is initialised at creation: its first paid registration is written live, as
entry 1. An existing coop that is not initialised yet needs one backfill run, also when it
has no registrations (the run then writes no entries and sets the marker).

### Correction cap

A sync refuses to write when its plan holds more `CORRECTION` entries than the cap
(default 50). The cap guards against a mapping bug that mass-reverses the register. It
applies to every sync: live writes, the nightly job, the sync before an extract, and the
backfill. A bulk change of more than 50 source rows (for example, payment dates fixed in
bulk) therefore blocks the coop's register: the extract answers `503`, and the nightly job
logs an error. An operator checks the change, then runs the backfill CLI with
`--max-corrections <n>` for that coop.

## Backfill

The register of an existing coop starts with this explicit backfill. Before it, live writes
and the nightly job skip the coop. Nothing is lost: the backfill derives every entry from the
source rows. A coop created after the marker was introduced needs no backfill.

**On hold for production data.** Nobody runs the backfill on production, on acc, or on a
restored copy of production until Wouter approves it. Until then it runs only on test and
development databases.

### Dry run on prod copy (30/11/2026)

One run was done on a throwaway copy: the 30/11/2026 production backup, restored into a
temporary database on fsn1. Production itself was not touched.

- The 3 register migrations applied cleanly on the copy.
- `--dry-run` and then the strict run: both exit 0.
- All 3 coops reconcile. The largest coop has 2303 entries and 731 of 731 members match;
  shares and paid-in capital match per class.
- A second strict run appends nothing (idempotent).
- Nothing would block the backfill on production as the data stood on 30/11/2026.

The hold above still applies to production and acc.

Operator procedure, per coop:

1. Run `--dry-run` on a restored copy of the production database. Check the planned
   counts. `--dry-run` does not reconcile.
2. Run it for real on that restored copy and check the reconciliation there. Entries are
   append-only: a mismatch found on production cannot be undone, only corrected.
3. Run it for real (on production).
4. Check the reconciliation in the output. A clean run sets `registerInitialisedAt`
   (output: `register initialised`). A mismatch leaves the marker unset: see
   [A reconciliation mismatch](#a-reconciliation-mismatch).
5. Turn on `formalRegisterEnabled` for the coop.

### A reconciliation mismatch

The backfill is strict. A mismatch blocks the coop: the run sets no
`registerInitialisedAt`, and the coop stays uninitialised (no live writes, no nightly
writes, extracts answer `409`, `formalRegisterEnabled` cannot be turned on). Other coops in
the same run are not affected.

**What a mismatch is.** After the sync, the backfill compares the register
(`register_entries`, as of today) with the operational tables (registrations and payments,
`countOperationalHoldings` in `register-derive.ts`). Per member and share class it compares
the number of shares and the paid-in capital; for the coop, the number of members. Any
difference is a mismatch. The output marks the class with `<- differs` and lists the
shareholder ids. The cause is a source row that the derivation reads differently from the
operational count, for example a legacy transfer without `toShareholderId` (see Known
gaps).

**What the operator does.**

1. Read the class lines and the shareholder ids in the output.
2. Find the source rows of those members. Do this on the restored copy, not on production.
3. Correct the source data through the normal flows: the admin screens, the API, or MCP
   (for example, record the missing payment or complete the transfer). If no flow can make
   the change, the fix is a code or data change with its own review, not an operator edit.
4. Run the backfill again for that coop. The sync notices the changed source rows. It
   appends a `CORRECTION` for each entry that no longer matches, and then the right entry
   (see How entries are written). The register itself is never edited by hand.
5. Repeat until the run prints `reconciliation ok` and `register initialised`.

The entries of a run with a mismatch stay in the register (append-only). A later clean run
continues the same chain. When a fix needs more corrections than the cap, see Correction
cap.

**No override, on purpose.** The CLI has no `--force` or similar flag, and an unknown flag
fails with exit code 2. A register that disagrees with the operational tables is not a
legal register: initialising it would start live writes on top of wrong history and let
extracts certify it. `--max-corrections` raises the correction cap only; it does not skip
the reconciliation. Decided by Emiel (Engineering) in the review of PR #292.

In the production image (working directory of the API container, `DATABASE_URL` set):

```bash
node dist/scripts/register-backfill.js                         # all coops
node dist/scripts/register-backfill.js --coop <slug>
node dist/scripts/register-backfill.js --dry-run
node dist/scripts/register-backfill.js --max-corrections 200   # default 50
```

Locally, the same flags after `--`:

```bash
pnpm --filter @opencoop/api register:backfill -- --coop <slug> --dry-run
```

- Non-destructive: it only inserts into `register_entries`. Existing tables are read, not
  changed. It starts no HTTP server, queue or cron.
- Per coop it verifies the hash chain first. A broken chain is reported and the coop is
  skipped. Then it syncs, verifies the chain again, and reconciles.
- Author unknown: `actorType = UNKNOWN_BACKFILL`, `origin = BACKFILL`.
- Numbers are assigned in chronological order of `effectiveDate` (ties: source creation
  time, then id).
- Idempotent: a second run appends nothing.
- Sets `Coop.registerInitialisedAt` when the coop's chain is valid before and after the
  sync and the reconciliation is clean, and only while the marker is still empty: a later
  run keeps the first timestamp.
- `--dry-run` prints what would be appended and corrected, and writes nothing, the marker
  included. It skips the reconciliation.
- More than `--max-corrections` corrections in one coop: nothing is written for that coop,
  and the run fails.
- It ends with a reconciliation per coop: shares and paid-in capital per class, and the
  number of members, from the register (as of today) versus the operational tables. A
  mismatch is printed and the exit code is non-zero. Output holds ids, slugs and counts
  only, no personal data.
- Exit code: 0 when every coop is in order; 1 on an error, a broken chain or a mismatch; 2
  on bad arguments.

## Migration and rollback

Migration `20261129120000_formal_share_register` is additive: two new tables, five enum
types, three trigger functions, and the column `coops.formalRegisterEnabled` (constant
default, no table rewrite). It changes and deletes no existing row. The triggers are on the
two new tables only, so existing writes are not affected. The new tables are empty at
deploy time, so the foreign keys validate at once.

Migration `20261129121000_register_initialised_at` adds the nullable column
`coops.registerInitialisedAt` (no default, no table rewrite). It then sets the marker,
only where it is `NULL`, to the earliest `recordedAt` of each coop that already has
register entries. Only development databases have entries at that point; production has
none, so there every coop stays `NULL` until its backfill. It changes no other row.

Once a coop is backfilled, a shareholder or share class with register entries cannot be
deleted (foreign key without cascade). The application deletes neither today.

Rollback, in this order:

1. Turn `formalRegisterEnabled` off for every coop. The screens disappear; the register
   stays.
2. Deploy the previous application version. It ignores the new tables and the new columns.
   An application version from before the marker treats a coop with entries as
   initialised again.
3. Only if the marker must go: `ALTER TABLE "coops" DROP COLUMN "registerInitialisedAt"`,
   and delete the row of `20261129121000_register_initialised_at` from
   `_prisma_migrations`. Nothing else depends on the column. A later deploy of this version
   re-adds it and marks the coops that have entries.
4. Only if the tables must go: do step 3 first. Then drop the tables `register_extracts`
   and `register_entries`, drop the functions `register_reject_update`,
   `register_entries_reject_delete` and `register_entries_check_insert`, drop the five
   `Register*` enum types, drop the column `coops.formalRegisterEnabled`, and delete the
   row of `20261129120000_formal_share_register` from `_prisma_migrations`. This loses the
   register and the extract log. The source rows are untouched, so a later backfill
   rebuilds the entries, with new sequence numbers and new hashes.

## Tests

The `*.db.spec.ts` suites test the triggers, the numbering under concurrency, tenant
checks and the backfill against a real PostgreSQL. They run only when `TEST_DATABASE_URL`
is set. The CI test job runs them in a separate step: it builds a throwaway PostgreSQL 16
database with `prisma migrate deploy` (so triggers and CHECKs come from the migrations) and
runs every `*.db.spec.ts` one at a time. To run them locally:

```bash
DATABASE_URL=postgresql://… pnpm --filter @opencoop/database exec prisma migrate deploy
TEST_DATABASE_URL=postgresql://… pnpm --filter @opencoop/api exec jest --runInBand db.spec
```

## Hash chain format

Each entry links to the one before it in the same coop:

```text
entryHash = sha256_hex( (previousHash ?? "") + "\n" + canonical(entry) )
```

`previousHash` is `NULL` for sequence number 1 (the empty string in the formula) and the
previous entry's `entryHash` otherwise. `canonical(entry)` is compact JSON (no spaces) of an
object with exactly these keys, in this order:

`coopId`, `sequenceNumber`, `entryType`, `effectiveDate`, `recordedAt`, `shareholderId`,
`counterpartyShareholderId`, `shareClassId`, `quantity`, `amount`, `paidInAmount`,
`pricePerShare`, `lotId`, `counterpartyLotId`, `groupId`, `transferReason`,
`correctsEntryId`, `note`, `actorType`, `actorUserId`, `origin`, `sourceType`, `sourceId`,
`sourceRevision`.

- `effectiveDate`: `YYYY-MM-DD`.
- `recordedAt`: ISO 8601 in UTC with milliseconds, e.g. `2026-11-29T10:11:12.345Z`.
- `amount`, `paidInAmount`, `pricePerShare`: strings with exactly 2 decimals, e.g.
  `"100.00"`.
- `sequenceNumber`, `quantity`, `sourceRevision`: JSON integers.
- Empty values are JSON `null`, never left out.
- The entry `id`, `previousHash` and `entryHash` are not part of `canonical(entry)`.

Anyone with a copy of `register_entries` can recompute the chain in sequence order.
`RegisterSyncService.verifyChain` does this and returns the first sequence number whose
link or hash does not match. Code: `apps/api/src/modules/register/register-hash.ts`.

## Known gaps

- A legacy transfer whose SELL row has no `toShareholderId` is derived as a `WITHDRAWAL` of
  the seller. The recipient's BUY (with `fromShareholderId`) gets no entry, so the
  recipient's shares are missing from the register. Reconciliation flags the recipient.
  Check for such rows on a copy of production before the first backfill.

## Extracts (PDF)

Two PDFs, in NL, FR, DE and EN:

- **Member extract**: one member on a reference date.
- **Full register**: all members on a reference date.

Contents (art. 6:25 WVV): coop name and company number, total issued shares per class,
member identity (natural person: name and place of residence; legal person: name and
registered office), shares per class, payments made, transfers with date, withdrawal or
exclusion with date and amount paid, voting and profit rights per class.

Each extract states that it binds the coop only once signed by a director, and that
OpenCoop does not certify it. It carries a fingerprint: the sha256 of the canonical
extract content. Each generated extract is logged in `register_extracts`, so a fingerprint
on paper can be checked later.

`register_extracts`:

- A trigger rejects every `UPDATE`. A `DELETE` is allowed, for retention and erasure.
- `content` holds personal data: names, place of residence, company number. A row is kept
  10 years. When a member is erased, an operator job pseudonymises their data in the
  extracts. See [extract-retention.md](extract-retention.md).

Generating an extract writes: the catch-up sync and the log row. It therefore also works
for a coop on a read-only subscription tier. This is intended: access to a legal document
must not depend on the subscription.

## Open questions for Wouter / the board

1. When does a subscription become a register fact: the request, board approval, or first
   payment? Current choice: the entry is written once the registration is ACTIVE (first
   payment), with `registerDate` as its effective date. Membership therefore appears
   retroactively from `registerDate` once the first payment lands; `recordedAt` shows when
   it was written.
2. Exact wording of the 6:25 items on the extract, and the statement that the extract
   binds the coop only after a director signs it.
3. Company number (KBO/BCE) on the extract: not in art. 6:25, 2°, but common practice.
4. Member access to their own extract: KB/WVV art. 7:13 asks for electronic
   identification at assurance level "high" (eIDAS) for direct access to an electronic
   register. Until that is settled, extracts are generated by admins only.
5. Statutory transfer restrictions on the extract: free text per coop, not built yet.
6. Retention of `register_extracts`: **decided**. A row is kept 10 years after it was
   generated. When a member is erased, their personal data in the extracts are
   pseudonymised; the printed fingerprint stays verifiable. See
   [extract-retention.md](extract-retention.md).
7. The database suites in CI: **decided** and built. The CI test job runs them against
   PostgreSQL 16 (see Tests).
