# Retention and pseudonymisation of register extracts

Technical description. This is not legal advice. The formal register itself is described
in [formal-register.md](formal-register.md).

Every generated PDF extract is logged in `register_extracts`. The row keeps the canonical
`content` and its fingerprint (`contentHash`), so a printed fingerprint can be checked
later. The content holds personal data. This page describes how long the rows stay and
what happens when a member is erased.

## Retention: 10 years

- A row is kept for 10 years after its `createdAt`. Then it is deleted.
- Reason: the row is evidence for the register and for the annual accounts. Ten years
  covers the usual retention period for accounting records.
- The rule counts from the moment the extract was generated, not from its reference date
  (`asOf`).

## Pseudonymisation when a member is erased

OpenCoop has no erasure flow for members. When a coop handles an erasure request, an
operator runs the pseudonymisation job for that member (commands below).

### What changes

The job replaces the erased member's personal data in the extract content:

| Content key                             | New value                                                         |
| --------------------------------------- | ----------------------------------------------------------------- |
| `members[].identity.name`               | a fixed label in the extract language                             |
| `members[].identity.residence`          | `null`                                                            |
| `members[].identity.companyNumber`      | `null`                                                            |
| `members[].identity.registeredOffice`   | `null`                                                            |
| `members[].history[].counterparty.name` | the same label, where the member is the other party of a transfer |

The labels are `[gepseudonimiseerd]`, `[pseudonymisé]`, `[pseudonymisiert]` and
`[pseudonymised]`. They are not derived from personal data. The member number stays next
to the label, so the lines of one member stay recognisable.

The content holds no email, phone, birth date, national number, bank account or note.
There is nothing else to replace.

The job changes these extracts of the coop:

- the member's own MEMBER extracts;
- every FULL extract that lists the member;
- the MEMBER extracts of other members that name the member as the other party of a
  transfer.

### What stays

- The member number, the member type, membership dates and the date of death.
- Every amount, date, quantity, share class and register sequence number.
- The data of every other member.
- The row's `id`, `createdAt`, scope, reference date, language and author.

### How the job finds the member

The content stores no shareholder ids, and member numbers are not unique. Each history
line carries a register sequence number. The job reads the register entry with that
number and takes its parties, with the same rule that built the extract.

### How the row changes

The database rejects every `UPDATE` on `register_extracts`, and that rule stays. The job
therefore replaces a row in one transaction: it deletes the row and inserts it again with
the same `id` and `createdAt`. The new row has:

- `content`: the pseudonymised content;
- `contentHash`: the sha256 of the new canonical content;
- `originalContentHash`: the fingerprint printed on the extract as issued;
- `pseudonymisedAt`: the moment of the first pseudonymisation.

A CHECK constraint requires both columns set or both empty. When a second member of the
same FULL extract is erased later, the row changes again. It keeps the first
`originalContentHash` and the first `pseudonymisedAt`.

The job is idempotent: a second run for the same member changes nothing.

## The fingerprint after pseudonymisation

The stored record keeps the original fingerprint as a reference.

- A printed extract can still be matched. `GET .../register/extracts/verify` finds a row by
  `contentHash` or by `originalContentHash`.
- For a match on the original fingerprint, the answer has `contentReproducible: false`
  and the `pseudonymisedAt` date. The register page shows: issued on `<createdAt>`,
  pseudonymised on `<pseudonymisedAt>`, and that the stored record can no longer
  reproduce the content.
- The printed content itself can no longer be reproduced from the database. The names on
  the paper are gone from the record.

## Operator commands

The job is never run at deploy, at boot or by the nightly scheduler. An operator runs it
by hand. Always run with `--dry-run` first and check the counts.

In the production image (working directory of the API container, `DATABASE_URL` set):

```bash
# Delete extracts older than 10 years: all coops, or one coop.
node dist/scripts/register-extracts-retention.js --purge-expired --dry-run
node dist/scripts/register-extracts-retention.js --purge-expired
node dist/scripts/register-extracts-retention.js --purge-expired --coop <slug>

# Pseudonymise one member after an erasure request. --coop is required.
node dist/scripts/register-extracts-retention.js --pseudonymise-shareholder <id> --coop <slug> --dry-run
node dist/scripts/register-extracts-retention.js --pseudonymise-shareholder <id> --coop <slug>
```

Locally, the same flags after `--`:

```bash
pnpm --filter @opencoop/api register:extracts -- --purge-expired --dry-run
```

- The output holds ids, slugs and counts only. It prints no personal data.
- A shareholder id that does not belong to the coop is refused.
- Exit code: 0 on success, 1 on an error, 2 on bad arguments.
- The job changes `register_extracts`, and with `--pseudonymise-shareholder` also the
  member's internal notes (next section). It does not change the shareholder row or the
  register entries.
- Order on an erasure request: first remove the personal data from the shareholder row (by
  hand; OpenCoop has no erasure flow yet), then run the job. An extract generated in between
  prints the member's data again from the shareholder row.
- The job refuses a full extract with a member block that has no history lines, because it
  cannot tell whose block it is. That content does not occur today; the error says which
  member number to check by hand.

## Internal notes on an erasure request

`--pseudonymise-shareholder` also erases the member's internal notes
(`shareholder_notes`, docs/api/shareholder-notes.md), after the extracts and in its own
transaction:

- Every note of the member in that coop is deleted for good, soft-deleted notes included.
- In `audit_logs` (entity `ShareholderNote`) the old and new text of every `body` change
  becomes `[erased]`. Action, actor, time and the other fields stay.
- `--dry-run` prints the counts and changes nothing.

Notes are admin remarks, not part of the share register (WVV 6:24), so no retention duty
keeps them. A rerun finds nothing and changes nothing. The output prints counts only.

## Migration and rollback

Migration `20261129122000_register_extract_pseudonymisation` is additive. It adds the two
nullable columns, the CHECK constraint `register_extracts_pseudonymised_check` and an
index on `originalContentHash`. It changes no existing row.

Rollback: deploy the previous application version, then drop the constraint, the index
and the two columns, and delete the migration's row from `_prisma_migrations`. A row that
was pseudonymised stays pseudonymised; its original fingerprint is lost with the column.

## Code

- `apps/api/src/modules/register/register-extract-pseudonymise.ts`: the pure content change.
- `apps/api/src/modules/register/register-extract-retention.service.ts`: purge and
  pseudonymisation.
- `apps/api/src/scripts/register-extracts-retention.ts`: the CLI.
