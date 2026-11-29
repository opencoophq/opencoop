# Dividend cap and SEPA payout file

Two coop settings, both off by default. With both off, the dividend calculation, the
CSV export and the dividend statement work exactly as before.

| Setting                     | What it does                                                                  |
| --------------------------- | ----------------------------------------------------------------------------- |
| `dividendCapEnabled`        | Caps each member's gross dividend at a percentage of paid-in capital.         |
| `dividendCapRate`           | That percentage. The API takes and returns a percent (`6`); stored as `0.06`. |
| `dividendSepaExportEnabled` | Adds a pain.001.001.09 payout file per dividend period. Download only.        |

This is a technical implementation, not legal advice. The choices marked **open
question** are for the board.

## Dividend cap

### Rule as implemented

For each member and each share class the member receives a dividend on:

```
cap      = floor to the cent (capRate × paid-in capital of the class on the record day)
capped   = min(gross dividend of the class, cap)
```

The payout is the sum over the member's classes:

| Column                | Meaning                                                    |
| --------------------- | ---------------------------------------------------------- |
| `paidInCapital`       | Paid-in capital on the record day, from the share register |
| `uncappedGrossAmount` | Gross dividend before the cap (the existing calculation)   |
| `capAmount`           | Sum of the per-class caps                                  |
| `grossAmount`         | Gross dividend after the cap                               |
| `withholdingTax`      | Withholding tax (roerende voorheffing) on the capped gross |
| `netAmount`           | Capped gross minus withholding tax                         |

`capDetails` (JSON) holds the same figures per share class. All cap columns are `null`
when a period was calculated without the cap.

The withholding tax logic is unchanged: the period rate (default 30%) is apportioned over
the payouts so that the payouts add up to `round(total gross × rate)`. It now runs on
the capped gross.

The cap is per share class, not per member. A class whose rate is above the cap is cut,
even when another class of the same member stays far below it. The headroom of one class
does not absorb the excess of another, because the cap is a limit per share.

### Paid-in capital and the record day

- Paid-in capital comes from the share register (PR #292), through
  `HoldingsAsOfService.getHoldingsAsOf` (`classes[].paidInAmount`). Subscribed but unpaid
  capital does not count.
- Only members who hold shares on the record day count (`includeFormerMembers` stays
  `false`). Paid-in capital that a former member keeps, such as an overpayment, carries no
  dividend and so no cap. See "Capital reports: one source, never two" in
  [holdings-as-of.md](../register/holdings-as-of.md).
- The record day is the Brussels calendar day before the ex-dividend date. A payment on
  the ex-date itself does not count. This matches the existing calculation, which counts
  payments with `bankDate < exDividendDate`.
- Before reading, the calculation runs the register catch-up sync and reads the register
  up to the sequence number that sync left, as the register extract does. The number is
  stored on the period (`capRegisterSequenceNumber`), so the figures can be traced back.
- The cap rate used is stored on the period (`capRate`). A later change of the setting
  does not change a calculated period; recalculating does.

### Pro rata temporis

The existing calculation is **not** pro rata temporis. It pays on the shares held (paid
for) on the record day, for the whole year, and the cap follows that: paid-in capital on
the record day. A member who joined mid-year gets the full-year dividend on the shares
held on the record day, and the full-year cap on the capital paid in by then.

FOD Economie allows a pro rata temporis dividend, as long as the 6% is respected.
Switching to pro rata would change the dividend and the cap together. **Open question**
for the board, if the statutes ask for it.

### Preconditions and errors

- The cap needs the share register. Turning the setting on before the register backfill
  answers `409 Conflict` ("Register not initialised for this coop; run the backfill
  first"), the same rule as `formalRegisterEnabled`. A calculation with the cap on and no
  initialised register also answers `409`. "Initialised" means `Coop.registerInitialisedAt`
  is set (see [formal-register.md](../register/formal-register.md)); register entries
  alone do not count.
- If the register catch-up fails or cannot be read up to date, the calculation answers
  `503` and leaves the existing payouts as they were.
- `capBaseMismatchCount` on the period counts members whose register paid-in capital is
  lower than their dividend base (`quantity × price`). That means the register and the
  registrations disagree. Check the register reconciliation before paying.

### Gross or net: open question

The setting caps the **gross** dividend. Withholding tax is not part of the cap. This
follows the reading of FOD Economie (recognition conditions for cooperatives): "The
gross amount of the dividend distributed to the partners may not exceed 6 percent of the
paid-up amount of the contributions."

The text of KB 8 januari 1962, art. 1, §1, 5° (Justel, version with amendments up to 2016) reads: "het dividend … mag niet hoger zijn dan 6 procent van de nominale waarde
van de aandelen, na aftrek van de roerende voorheffing". Read literally, that caps the
**net** dividend, on the **nominal value**. The FOD page itself still contains the older
net wording too.

**Open question** for the board: which reading applies to the coop. The gross reading is
the stricter one, so it stays on the safe side of both texts. We did not confirm the
text after KB 28 juni 2019; check Justel (and, if needed, ask the Nationale Raad voor de
Coöperatie).

### Where the cap is shown

- Admin, dividend period: notice with the cap rate and register entry number; columns
  paid-in capital, gross before cap, cap, gross after cap, withholding tax, net; rows that
  were cut are highlighted; a warning when `capBaseMismatchCount > 0`.
- Member dashboard, dividends: gross before cap and the cap, next to gross, tax and net.
- Dividend statement PDF: paid-in capital on the record day, gross before cap, cap, gross
  after cap, then withholding tax and net. Without a cap the PDF is unchanged. The
  template only has Dutch and English text: every other language, French and German
  included, gets the English PDF, with or without the cap. The new rows follow the same
  rule. Translating the whole statement into FR and DE is a separate change, because it
  would also change the PDF for coops without the cap.

## SEPA payout file (pain.001.001.09)

### Endpoints

All under `/admin/coops/:coopId/dividends/:id/sepa`, with the same guards as the other
dividend routes and `Cache-Control: no-store`. With the setting off they answer `404`.

| Route                | Permission                          | Returns                                      |
| -------------------- | ----------------------------------- | -------------------------------------------- |
| `GET ''`             | `canManageDividends`                | Summary: debtor check, included and excluded |
| `GET 'pain001'`      | `canManageDividends` + `canViewPII` | `dividend-<year>-pain.001.001.09.xml`        |
| `GET 'excluded.csv'` | `canManageDividends` + `canViewPII` | `dividend-<year>-sepa-excluded.csv`          |

`pain001` takes `executionDate=YYYY-MM-DD` (optional). The default is the period's
payment date when that is today or later, else today (Brussels). A past or malformed date
answers `400`. The period must be `CALCULATED` or `PAID`, else `409`.

### File content

- One payment information block: debtor = coop name, `Coop.bankIban`, `Coop.bankBic`
  (`NOTPROVIDED` when there is no BIC), service level `SEPA`, charges `SLEV`.
- One transaction per member with a valid IBAN: `EndToEndId` `DIV<year>-<member number>`,
  amount = net dividend in EUR, creditor IBAN, BIC only when the member has a valid one,
  free-text remittance `Dividend <period> <coop>`.
- Names and texts are converted to the SEPA Latin character set and cut to the allowed
  length (70 for names, 140 for the remittance).
- `MsgId` is fixed for the same file content: `OCDIV-<year>-` + 12 hex characters of a
  sha256 over the period id, the execution date, the debtor IBAN and, per transaction,
  the EndToEndId, amount and creditor IBAN. Downloading twice gives the same file id, so
  the bank's duplicate check rejects a second upload of the same batch. A change in
  amounts, accounts, members or date gives a new id.
- **Re-downloads can still pay twice.** Example: a file with 300 members is uploaded, 5
  excluded members get an IBAN, and a new download holds 305 transactions with a new id.
  The bank accepts it and pays the 300 again. Every download is audit-logged; the summary
  lists earlier exports (`previousExports`) and the page asks for a confirmation before a
  new download when there is one. Upload only payments that were not paid yet.
- Nothing is sent to a bank. The file is built per request and streamed. It is not
  stored on disk, in the database or in object storage.

### Excluded members

A member is left out of the file, and listed in the summary and the CSV, for one of
these reasons:

| Reason          | Meaning                                             |
| --------------- | --------------------------------------------------- |
| `ZERO_AMOUNT`   | Net amount is 0                                     |
| `NO_IBAN`       | No IBAN on the member                               |
| `INVALID_IBAN`  | Wrong length for the country or mod-97 check fails  |
| `NON_SEPA_IBAN` | IBAN country outside the SEPA scheme                |
| `INVALID_BIC`   | A BIC is filled in but invalid (fix it or clear it) |

The CSV has `Member number;Name;Reason;Net amount`. It has no IBANs.

### Personal data

- No IBAN, BIC or name is written to logs, exception messages or the audit log. The audit
  entry (`EXPORT` on `DividendPeriod`) holds the file id, execution date, counts and total.
- Both files need `canViewPII`; the web page disables the buttons without it. The summary
  (`GET ''`) needs only `canManageDividends`. Without `canViewPII` it shows excluded
  members as `Aandeelhouder #<member number>`, the label the reports use, not their name.
  It never shows an IBAN. Known gap, older than this change: the dividend period page
  itself (`GET dividends/:id`) still returns the names and emails of all payees without
  checking `canViewPII`.
- The excluded CSV prefixes a text cell that starts with `=`, `+`, `-` or `@` with `'`,
  so a spreadsheet does not run it as a formula.
- GlitchTip: the shared scrubber masks `iban`/`bic`/`name` keys (`bankIban`, `bankBic`,
  `creditorName`, `debtorName` included) and IBAN-shaped strings, including IBANs inside
  the XML. Known gap (it existed before this change): a compact
  lower-case non-Belgian IBAN is not masked, because the generic pattern is upper case
  only to leave database ids alone. A `it.failing` test in
  `packages/shared/src/sentry-scrub.spec.ts` records it.

### Validation

Tests check the structure of the file (namespace, order, counts, control sum, escaping,
with and without BIC). The official ISO 20022 XSD is **not** in the repo, because we
could not confirm that its licence allows redistribution. To validate against it locally,
download `pain.001.001.09.xsd` and run:

```bash
cd apps/api
PAIN001_XSD=/path/to/pain.001.001.09.xsd npx jest src/modules/dividends/sepa
```

The XSD test is skipped when `PAIN001_XSD` is not set (as in CI).

### Structured remittance: not built

Only free-text remittance is supported. A structured reference (`SCOR`, issuer `BBA`, the
Belgian OGM) identifies the creditor's own invoice. Here the coop is the debtor and the
member gave no reference. Reusing the coop's OGM codes could also collide with the
matching of incoming payments. If the board wants a structured reference, decide first
which numbers to use.

### Open questions

- **Bank acceptance.** Febelfin's guideline (2025 v1.3) calls pain.001.001.09 the
  preferred version. Belfius publishes a .09 guideline; Isabel supports .03 and .09. KBC,
  BNP Paribas Fortis and ING publish no hard end date for .03; we found nothing for
  Triodos. Test an upload in each bank's business banking before the first payout.
- **SEPA countries.** The list is EU27, IS, LI, NO, CH, GB, MC, SM, VA, AD, GI, GG, JE,
  IM. The EPC later admitted AL, ME, MK and MD; they are excluded until confirmed.
- **Batch booking.** The file does not set `BtchBookg`, so the bank's default applies
  (one debit line or one per payout).
