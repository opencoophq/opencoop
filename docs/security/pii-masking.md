# Member names and `canViewPII`

A coop admin role can hide personal data with the permission `canViewPII`
("Persoonsgegevens bekijken"). Only an explicit `false` hides data. A role
without the key and a `SYSTEM_ADMIN` see everything. The REST check is
`AdminController.mayViewPII` (and the same expression in the shareholder and
charge card handlers); MCP uses `McpToolkit`, which masks every tool result.

## What a masked row shows

- Name: `Aandeelhouder #<last 4 characters of the shareholder id>`
  (`maskedShareholderName` in `apps/api/src/common/utils/mask-pii.ts`).
- Email: `***`. Phone, address, company number: `***`, or `null` when empty.
- Ids, share counts, amounts, dates and payment references stay. An admin can
  still reconcile figures and open the member page by id.

## REST endpoints that mask without `canViewPII`

All under `/admin/coops/:coopId/`.

| Endpoint                                                                                                  | Masked                                                                              |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `GET shareholders`, `GET shareholders/:id`, `GET shareholders/:id/minors`                                 | name, contact data                                                                  |
| `GET charge-cards`                                                                                        | registering member's name and email                                                 |
| `GET reports/capital-statement`, `GET reports/capital-statement/csv`, `GET reports/capital-statement/pdf` | `shareholderName` of each movement                                                  |
| `GET reports/dividend-summary`, `GET reports/dividend-summary/csv`                                        | `shareholderName` of each payout                                                    |
| `GET dividends/:id`, `POST dividends/:id/calculate`, `POST dividends/:id/mark-paid`                       | `payouts[].shareholder` name and email (the last two return the same detail object) |
| `GET dividends/:id/export`                                                                                | `Name` and `Email` columns                                                          |

The capital statement and dividend summary mask inside `ReportsService`
(the `canViewPII` argument), so the JSON, CSV and PDF use one code path.
The dividend period detail is masked in the controller with
`maskDividendPeriodPII`.

## Not covered here

- `reports/shareholder-register` has its own permission
  (`canViewShareholderRegister`) and shows names to whoever holds it.
- `reports/shareholders-per-project` (JSON and CSV) still returns names and
  emails to every admin with `canViewReports`. MCP masks it; REST does not yet.
