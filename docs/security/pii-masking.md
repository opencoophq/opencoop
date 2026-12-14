# Member names and `canViewPII`

A coop admin role can hide personal data with the permission `canViewPII`
("Persoonlijke gegevens inzien"). Only an explicit `false` hides data. A role
without the key and a `SYSTEM_ADMIN` see everything. The REST check is
`AdminController.mayViewPII` (and the same expression in the shareholder and
charge card handlers).

MCP tools mask every result in `McpToolkit`. There a `shareholderName` without
a `shareholderId` next to it becomes `***`, so the MCP capital statement and
dividend summary show `***`, not the label below.

## What a masked row shows

- Name: `Aandeelhouder #<member number>`, else the last 4 characters of the
  shareholder id. `maskedShareholderName` and `maskShareholderPII` (both in
  `apps/api/src/common/utils/mask-pii.ts`) read the `memberNumber` column.
- Email: `***`. Phone, address, company number, bank IBAN and BIC, birth date,
  national number: `***`, or `null` when empty. The shareholder's login email
  (`user.email`) and the beneficial owners' names and national numbers too.
- Bank statement lines: the payer's name (`counterparty`) becomes `***`. The
  reference text becomes the structured (OGM) reference the import found in it
  (`ogmCode`), or `***` when there is none: free text can name a person.
- VAT number: `***` (for a Belgian company it is the KBO number).

## REST endpoints that mask without `canViewPII`

All under `/admin/coops/:coopId/`. This list is not exhaustive: it names the
endpoints known to mask, not every endpoint that returns names.

| Endpoint                                                                                                  | Masked                                                                              |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `GET shareholders`, `GET shareholders/:id`, `GET shareholders/:id/minors`, `PUT shareholders/:id`         | name, contact data, bank and identity data                                          |
| `GET charge-cards`                                                                                        | registering member's name and email; phone and address become `null` (see below)    |
| `GET reports/capital-statement`, `GET reports/capital-statement/csv`, `GET reports/capital-statement/pdf` | `shareholderName` of each movement                                                  |
| `GET reports/dividend-summary`, `GET reports/dividend-summary/csv`                                        | `shareholderName` of each payout                                                    |
| `GET dividends/:id`, `POST dividends/:id/calculate`, `POST dividends/:id/mark-paid`                       | `payouts[].shareholder` name and email (the last two return the same detail object) |
| `GET dividends/:id/export`                                                                                | `Name` and `Email` columns                                                          |
| `GET reports/shareholders-per-project`, `GET reports/shareholders-per-project/csv`                        | `shareholderName` and `email` of each row                                           |
| `GET registrations`                                                                                       | `items[].shareholder` name                                                          |
| `POST shareholders/:id/buy`, `POST shareholders/:id/sell`                                                 | `shareholder` name, email, IBAN, BIC, `user.email`                                  |
| `GET registrations/:id/payment-details`                                                                   | `shareholderName`; on a refund also `beneficiaryName`, `iban`, `bic`                |
| `GET payments/unlinked`                                                                                   | `registration.shareholder` name                                                     |
| `GET bank-transactions`, `GET bank-transactions/unmatched`                                                | `counterparty`, matched member name (registration or charge card)                   |
| `POST registrations/:id/resend-payment-email`                                                             | `sentTo`                                                                            |
| `GET reports/shareholder-register`, `.../csv`, `.../pdf`                                                  | `name` and `email` of each row                                                      |
| `GET register`, `GET register/entries` (formal register)                                                  | `members[].name`, `shareholder.name`, `counterparty.name`                           |

The capital statement and dividend summary mask inside `ReportsService`
(the `canViewPII` argument), so the JSON, CSV and PDF use one code path.
The dividend period detail is masked in the controller with
`maskDividendPeriodPII`.

## Charge-card shipping contact (`canManageChargeCards`)

`GET charge-cards` returns, per card, the shipping contact of the registering
member: name, email, member number, `shareholderPhone` and `deliveryAddress`
(only the keys `street`, `number`, `box`, `postalCode`, `city`, `country` of
`Shareholder.address`). Nothing else from the profile is read: the select in
`ChargeCardsAdminService.list` is pinned by a spec.

An admin sees that contact with `canViewPII`, or with `canManageChargeCards`
even without `canViewPII`: handing out a card needs an address (issue #404).
`canViewChargeCards` or `canManageShareholders` alone keep the masked row
(`maskChargeCardContact`: name and email masked, phone and address `null`).
The rule is `mayViewShippingContact` in `charge-cards-admin.controller.ts`.
`canManageChargeCards` opens no shareholder or register route and does not
unmask them (`modules/admin/charge-card-permission-scope.spec.ts`). The MCP
tool `list_charge_cards` returns no phone or address and still masks without
`canViewPII`.

## Payment details

`GET registrations/:id/payment-details` feeds the EPC QR code. On a purchase
(`direction: incoming`) the payee is the coop: its name, IBAN and BIC stay for
everyone. On a refund (`outgoing`) the payee is the member: without
`canViewPII` the name is the member label, `iban` and `bic` are empty, and
`bankDetailsHidden` is `true`. The web dialog then shows "bank details hidden"
instead of a QR code. The masking is in `RegistrationsService.getPaymentDetails`,
because only the service knows whose account it is.

## Writing personal data

An admin without `canViewPII` cannot change a shareholder's personal fields:
`firstName`, `lastName`, `companyName`, `companyId`, `vatNumber`,
`nationalId`, `birthDate`, `email`, `phone`, `address`, `bankIban`, `bankBic`,
`beneficialOwners`. The same holds for `type`, `registeredByUserId` and
`registeredByShareholderId`: a switch to MINOR with a guardian unlinks the
member's login and gives the guardian the member's own bank-details route.
REST `PUT shareholders/:id` and MCP `update_shareholder` answer `403` and name
the refused fields. Nothing is written. The legal form and the Ecopower
fields stay editable.

The rule refuses every value, not only `***` or the member label. That admin
cannot see the current value, so any new value is a blind write: a bank
account changed this way could redirect a refund. The check is
`assertMayChangeShareholderPII` in
`apps/api/src/modules/shareholders/pii-write-guard.ts`.

The web edit form shows these fields and the type read-only for such an
admin, says why, and leaves them out of the save request.

Not covered yet: household linking
(`POST shareholders/:id/household/link`) sets both members' email to `null`,
and its REST response and `GET shareholders/:id/household/search-users` are
not masked. `POST shareholders/:id/household/emancipate` returns its claim
token to the admin.

## Formal register (`formalRegisterEnabled`)

The shareholder register report and the register reads mask in the service
(`ReportsService.getShareholderRegister`, `RegisterService.people`), so the
JSON, CSV and PDF report use one code path. MCP `get_shareholder_register`
passes `ctx.canViewPII` to the same method.

The PDF register extract (`GET register/extract`) is not masked. By law
(WVV art. 6:25) an extract names the member and their residence, and a masked
extract would carry a fingerprint for a document that is not the register.
The route requires `canViewPII` on top of `canViewShareholderRegister`
(`@RequirePermission`), so an admin without it gets `403` and no extract is
logged. `PermissionGuard` needs an explicit `true` here, so a role that
predates `canViewPII` sees names on the register screens but cannot print an extract.
`GET register/extracts/verify` and `GET register/reconciliation` return ids
and figures only.

## Routes checked, nothing to mask

These return no names, emails or IBANs: `PUT registrations/:id/approve`,
`reject`, `cancel`, `complete` (the bare registration row, ids only),
`PATCH registrations/:id/payment-date`, `POST registrations/:id/payments`,
`POST transfers`, `GET bank-imports`, `POST bank-import`,
`POST bank-transactions/rematch`, `ignore`, `unignore`, `:id/match`,
`POST registrations/:id/certificate`. Every one filters by `coopId`, and the
ids in a request body (registration, payment, charge card, recipient) are
looked up within the coop.

## Not covered here

- `GET payments/unlinked?search=` still searches on real names. An admin
  without `canViewPII` cannot read a name back, but can test whether a name
  has an open payment.
- MCP `list_bank_transactions` searches `counterparty` and the reference text
  on real values: the same existence test as above.

- MCP `get_payment_details` masks every `iban` key, so without `canViewPII` it
  also hides the coop's own IBAN on a purchase. That hides too much; it leaks
  nothing.

## Error reports (GlitchTip)

`packages/shared/src/sentry-scrub.ts` scrubs every API and web event before it
leaves the process (`beforeSend`, `beforeSendTransaction`, `beforeBreadcrumb`).
It works in two ways:

- **Value patterns** mask e-mail addresses, IBANs, national register numbers,
  tokens, JWTs and API keys in any string.
- **Key names** (`SENSITIVE_KEY`) mask the whole value of a key that holds a
  secret or personal data, wherever it appears in request bodies, `extra`, span
  data and breadcrumb data. A name has no pattern, so a name is only masked
  through its key.

Bank lines: `counterparty` (exact key), `counterpartyName`,
`counterpartyReference`, and Ponto's `counterpartName` and
`counterpartReference` are masked, and so is
`remittanceInformation`, because free reference text can hold a name.
`remittanceInformationType`, `paymentReference`, `referenceText` and every id,
count or column index (`counterpartyShareholderId`, `counterpartyLotId`,
`counterpartyColumn`, `counterparties`) stay readable. Names of people in mails
and PDFs (`buyerName`, `delegateName`, `adminName`, `referrerName`,
`referredName`, `volunteerName`, `signedByName`, `signDirectorName`,
`signatoryName`, `accountHolder`, `payerName`, `debtorName`, `creditorName`,
`userName`, `username`, `nickname`) and `municipality` are masked too.

Not masked by key, value patterns only:

- `description`. Ponto's bank `description` can hold a name, but the key is
  also used for share classes, projects and agenda items.
- `contexts` and `tags`. They hold SDK metadata such as `os.name`, so key
  masking is off there. The code sets only fixed tags (`queue`, `job`, `cron`).

The tests in `packages/shared/src/sentry-scrub.spec.ts` run in CI as
`unit-shared`. Add a new key there when a new field can hold personal data.
