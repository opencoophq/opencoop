# Capital statement and accountant export

The capital statement report ("Kapitaalstaat") has two modes. The coop setting
`capitalExportEnabled` picks the mode. It is off by default.

| Setting                            | Source                     | Exports                                                                 |
| ---------------------------------- | -------------------------- | ----------------------------------------------------------------------- |
| off (default)                      | registrations and payments | CSV, PDF (as before)                                                    |
| on, and `formalRegisterEnabled` on | formal share register      | CSV, PDF, plus the accountant export (CSV movements, CSV summary, XLSX) |

The setting can only be turned on while the formal register is on. Saving it with the
register off answers `409 Conflict` and saves nothing. When the register is turned off
later, the report falls back to the old mode.

Code: `apps/api/src/modules/admin/capital-export/` (types, pure calculation, service,
CSV/XLSX files). The register reads go through `HoldingsAsOfService`
(`docs/register/holdings-as-of.md`); this module does not change that interface.

## Why a new mode: the old statement

The old statement (still used with the setting off) mixes three dates:

1. The opening balance sums payments with `bankDate < from` (BUY payments minus SELL payments).
2. The movements are registrations with `createdAt` in the period, each with the sum of
   **all** its payments, whatever their bank date. `createdAt` is the moment the row was
   written, so imported and backfilled rows carry the import day.
3. The closing balance is opening + movements. It is not computed on its own.

As a result, a registration created in December and paid in January counts in December's
movements and again in January's opening. A registration created in November and paid in
December is missing from both. The closing balance of one period is not the opening
balance of the next. SELL rows subtract the payout to the member, not the capital that
leaves.

## The date rule (register mode)

Every amount is dated by the effective date of its register entry:

| Capital                                | Register entry             | Date                                                                              |
| -------------------------------------- | -------------------------- | --------------------------------------------------------------------------------- |
| Subscribed (geplaatst / onderschreven) | `ISSUE`                    | the registration's `registerDate` (day of subscription)                           |
| Paid-in (gestort)                      | `PAYMENT`                  | the bank date of the payment                                                      |
| Moved between members                  | `TRANSFER`                 | the date of the transfer                                                          |
| Cancelled                              | `WITHDRAWAL` / `EXCLUSION` | the date of the withdrawal or exclusion                                           |
| Paid out (incl. the exit value)        | `REPAYMENT`                | the payment day (not a capital movement: the capital left on the withdrawal date) |

Opening, movements and closing all use this one rule. Days are Europe/Brussels calendar
days, inclusive.

## How a statement is built

For the period `from` … `to`:

1. Read the holdings on `to` (`getHoldingsAsOf`, with `includeFormerMembers`). Its
   `lastSequenceNumber` N pins the register. Every other read uses `maxSequenceNumber: N`,
   so entries written during the export do not mix in.
2. **Opening** = holdings on the day before `from`, per share class.
3. **Movements** = every register entry with `from <= effectiveDate <= to`, one row per
   member side. A transfer gives two rows with the same register number (transferor
   minus, transferee plus). A correction gives the opposite of the rows of the entry it
   reverses; both rows stay in the export, so the accountant sees the correction.
4. **Closing** = holdings on `to`, per share class.
5. **Reconciliation**, per class and in total, for shares, subscribed and paid-in:
   `difference = closing − (opening + movements)`. A class reconciles when all three
   differences are 0. Differences are printed, never hidden.

Money is summed in integer cents. Unpaid = subscribed − paid-in.

### What a difference means

- **Payment before its subscription date.** Holdings-as-of only returns people who hold,
  or held, at least one share. A payment dated before the `ISSUE` of its registration is
  a movement, but no holding shows it until the issue date. That period shows a negative
  paid-in difference, and the next period a positive one. A payment that never gets an
  `ISSUE` stays a difference. Check the registration date or the bank date of that member.
- **A drift between this module and the register calculator.** The movement rows mirror
  `deltas()` in `register/holdings-calculator.ts` (private there). If the two rules ever
  differ, every statement shows it as a difference.

### Corrections after the period

The register view includes every entry recorded so far. A correction entry carries the
date of the entry it reverses, so a correction recorded in March of the next year changes
the figures of a closed year, in opening, movements and closing alike. The statement then
still reconciles, but it differs from the one printed before. The summary prints the
register cut-off (last register number) so two exports can be compared.

## Exports

| Request                                                           | Result                                                                  |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `GET /admin/coops/:coopId/reports/capital-statement?from&to`      | JSON; with the setting on it also has `register` (the full statement)   |
| `GET …/reports/capital-statement/pdf?from&to&locale`              | PDF; with the setting on, translated types and a reconciliation section |
| `GET …/reports/capital-export/csv?from&to&locale[&sheet=summary]` | CSV of the movements, or of the summary                                 |
| `GET …/reports/capital-export/xlsx?from&to&locale`                | XLSX: sheet 1 movements, sheet 2 summary                                |

The accountant export answers `404` when the setting is off. It needs `canViewReports`,
like the other reports. `locale` is `nl` (default), `fr`, `de` or `en`.

### Register not initialised

Register mode reads the register only when the coop has `Coop.registerInitialisedAt`
(set by the backfill, see `docs/register/formal-register.md`). Before that, the register
is incomplete, so no figure comes from it. With both settings on and no marker:

| Request                                              | Result                                                                           |
| ---------------------------------------------------- | -------------------------------------------------------------------------------- |
| JSON capital statement, PDF, `capital-statement` CSV | The old statement from the payments, plus the notice below; no `register`        |
| `capital-export` CSV and XLSX                        | `409 Conflict`, "Register not initialised for this coop; run the backfill first" |

Each format carries the notice "register not initialised: these figures come from the
payments, not from the share register":

- JSON: `registerNotInitialised: true`.
- PDF: an amber box under the title, before the opening balance.
- `capital-statement` CSV: a seventh column `Notice`, with the sentence in every data row.
  The header stays the first row, and columns 1 to 6 keep their names and order, so an
  import by position or by column name still works. A period without movements gives the
  header only, with no figures. Without the notice, the CSV has the usual six columns.

The PDF and CSV text follows `locale` (`nl` default, `fr`, `de`, anything else `en`). The
report screen sends the UI language in this state. The old PDF has Dutch and English
labels only, so with `fr` or `de` the labels are English and the notice is French or
German. The text lives in `REGISTER_NOT_INITIALISED_TEXT` in `@opencoop/pdf-templates`.

The report screen shows a notice and hides the accountant downloads. The settings screen
already refuses to turn on the formal register before the backfill, so this case needs a
coop whose register setting is on without the marker (for example from before the
marker existed).

### Names and canViewPII

The capital statement shows a name per movement in the JSON, the PDF and the
`capital-statement` CSV. For an admin without `canViewPII`, every name is
`Aandeelhouder #<member number>` (the last four characters of the shareholder id when
there is no member number), the same label as the shareholder register report. This
applies in register mode and in the old mode. The MCP tool `get_capital_statement`
passes the key owner's `canViewPII` and masks the result again in the toolkit. A movement
has no shareholder id, so there the toolkit replaces the label with `***`. The
`capital-export` CSV and XLSX hold member numbers only, for every admin.

Movement columns: date, register number, member reference, class, type, shares,
subscribed, paid-in, repaid (repayment), counterparty
reference (transfer), corrected register number (correction). Amounts are signed from the
member's point of view. The member reference is the member number. The export holds no
names, e-mail addresses or bank details.

In the CSV files, a text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage
return gets a leading `'`, so a spreadsheet does not run it as a formula. This applies to
free text (class code, class name, coop name), not to numbers. The XLSX stores text as text.

The summary holds the coop name, the period, the date rule, the register cut-off, the
time of export, the reconciliation per class and in total, the status line, and totals
per entry type.

With the setting on, the JSON and PDF capital statement keep their old fields:
`openingBalance` and `closingBalance` are paid-in capital from the holdings, and each
movement is one row with a register type, signed quantity and signed paid-in amount.
The capital timeline chart is unchanged (payments by bank date, per project).

The MCP tool `get_capital_statement` returns the same JSON, so it follows the setting.

## One source per mode

`docs/register/holdings-as-of.md` ("Capital reports: one source, never two") requires a
capital report to use either the register or the payments, never both. Each mode here
uses one source: register mode reads only the register, the old mode only payments.
That note also plans to move the capital statement to the register for every coop with
an initialised register, without a setting. This PR keeps a per-coop setting, because
the wave 2 rules require every new feature behind a setting that is off by default.
Dropping the setting later is one line in `capitalExportState`. Decision for Wouter.

## Not built

- **Journal entries** (account, debit, credit). The account numbers depend on the
  accountant's chart of accounts. Since the WVV, a CV has no capital in the accounting
  sense: contributions go to "inbreng buiten kapitaal" (account 11 in the current
  minimum chart, to be confirmed by the accountant), and the split between available and
  unavailable contribution follows the statutes. Open question.
- **CODA** or other bank formats.
- **A frozen view per closed year** (`knownAt`). The register supports it; the export
  does not offer it yet. See "Corrections after the period".

## Open questions (accountant / board)

1. Which file does the accountant want: the XLSX as is, or a fixed column layout for
   their software (Exact, Octopus, Yuki, …)?
2. Which accounts should a journal export use, and how is the contribution split into
   available and unavailable contribution?
3. Should a closed year be exported "as known at" the closing date of the books, so later
   corrections do not change it?
4. Is the registration date the right date for subscribed capital, or should it be the
   date the board accepted the member (statutes)? This is a legal choice, not a technical one.
