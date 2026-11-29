# Ponto Connect go-live gaps — design (2026-11-29)

Status: implemented in a draft PR. Ponto stays off: `Coop.pontoEnabled` defaults to `false`, no
live credentials, AIS only (no payment initiation).

Sources (read 2026-11-29): https://documentation.isabel.eu/webhooks,
https://documentation.isabel.eu/webhooks/api#list-keys, https://documentation.isabel.eu/ponto-connect,
https://documentation.isabel.eu/ponto-connect/api, https://documentation.isabel.eu/ponto-connect/faq.

## Facts from the Isabel docs

- Webhook body: `{ "data": { "id", "type": "<eventType>", "attributes": { "createdAt", "count"? },
"relationships": { "account"?: {data:{id}}, "organization"?: {data:{id}}, "synchronization"?: {data:{id}} } } }`.
  The event type is `data.type`. Account, organization and synchronization ids are in
  `data.relationships.*.data.id`, **not** in `attributes` (the old DTO was wrong).
- Ponto Connect event types: `pontoConnect.account.transactionsCreated`,
  `pontoConnect.account.transactionsUpdated`, `pontoConnect.account.reauthorized`,
  `pontoConnect.integration.accountAdded`, `pontoConnect.integration.accountRevoked`,
  `pontoConnect.integration.created`, `pontoConnect.integration.revoked`,
  `pontoConnect.organization.blocked`, `pontoConnect.organization.unblocked`, plus sync/pending events we ignore.
- Signature: JWT in the `Signature` header. Header `{alg:"RS512", kid}`. Hardcode RS512.
  Keys: `GET https://api.ibanity.com/webhooks/keys` with the application mTLS certificate,
  `Accept: application/vnd.api+json`; response `{ "keys": [ {alg,e,kid,kty,n,status,use} ] }`.
  Cache keys up to 1 hour. A new key is advertised at least 2 hours before use.
  Claims: `aud` = application id, `digest` = Base64(SHA-512(raw body)), `exp`, `iat`,
  `iss` = `https://api.ibanity.com`, `jti` (replay protection). Sandbox and live use different keys;
  the certificate decides which.
- Respond 200 within 5 seconds or Isabel retries.
- Tokens: access token 30 min. Refresh token is single use; each refresh returns a new one.
  It expires after 90 days **of non-use**; it can be renewed indefinitely.
- Organisation id: `GET /ponto-connect/userinfo` → `sub`. Record it at the end of consent.
- Revoke (FAQ, preferred): client access token (`POST /ponto-connect/oauth2/token`
  `grant_type=client_credentials`, Basic auth) + `DELETE /ponto-connect/organizations/{organizationId}/integration`.
  Works when the refresh token is lost or expired. Expired-but-not-revoked integrations keep billing.
  Alternative: `POST /ponto-connect/oauth2/revoke` with `token=<refresh token>` (only while valid).
- Accounts: `GET /ponto-connect/accounts` (paginated). IBAN is attribute `reference` when
  `referenceType` = `IBAN`; there is no `iban` or `financialInstitutionName` attribute (the old code read both).
- Transactions: `GET /accounts/{id}/transactions?page[limit]=1..100`, cursor pagination via
  `links.next`; `GET /synchronizations/{id}/updated-transactions` likewise. Default page size is 10.
- Ponto syncs in the background at 02:00, 08:00, 14:00, 20:00. A partner may only create a
  synchronization when the customer is present (PSD2 RTS). We never create one from a job.

## Design

### 1. Webhook verification (`ponto-webhook.verifier.ts`)

Node `crypto` only, no new dependency. Steps: split JWT; header `alg` must equal `RS512` exactly
and `kid` must be a string; find key by `kid` in cached keys (refetch once if unknown, at most once
per 60 s); `crypto.createPublicKey({ key: jwk, format: 'jwk' })`; `crypto.verify('RSA-SHA512', …)`;
claims: `iss === 'https://api.ibanity.com'`, `aud === PONTO_APPLICATION_ID`, `exp > now - 30s`,
`iat <= now + 30s`, `digest` equals Base64 SHA-512 of the raw body (timing-safe). `jti` replay:
Redis `SET ponto:webhook:jti:<jti> 1 NX EX <exp - now + 60>`; a replay returns 200 without
enqueueing; Redis errors fail open (processing is idempotent). Env: `PONTO_APPLICATION_ID`
replaces `PONTO_WEBHOOK_SIGNING_KEY`. Missing `PONTO_APPLICATION_ID` → 503, nothing processed.

### 2. Organisation id and revoke

- Callback: exchange code → `GET /userinfo` → store `pontoOrganizationId = sub`. If userinfo
  fails, revoke the fresh refresh token (best effort) and fail the callback.
- Disconnect: client-credentials token + `DELETE /organizations/{orgId}/integration`
  (404 = already gone). Legacy row without org id → `POST /oauth2/revoke` with the **refresh**
  token. Success → delete the row (accounts cascade; bank transactions keep their history).
  Failure → status `DISCONNECT_PENDING`: no syncing; the daily health check retries the revoke and
  deletes the row on success. The API returns `{ success: true, pendingRevoke: boolean }`.
- Reauthorize keeps the row and its accounts. Only the OAuth state changes. If the new `sub`
  differs from the stored org id, the old integration is revoked (best effort) and accounts resync.

### 3. Multiple accounts

New `PontoAccount` (one row per authorised Ponto account): `connectionId` (cascade), `coopId`,
`pontoAccountId @unique`, `iban`, `description`, `currency`, `syncEnabled @default(true)`,
`lastSyncAt`, `revokedAt`. One `PontoConnection` per coop stays (one integration, one token set).
Accounts sync from `GET /accounts` after callback, on `integration.accountAdded/accountRevoked`
and in the daily health check. An account id already attached to another coop is refused and
logged (ids only). Missing from the list → `revokedAt = now`. Migration is additive and backfills
one `PontoAccount` per existing connection with a non-null `pontoAccountId`. The legacy
`pontoAccountId/iban/bankName` columns stay (deprecated, unused).
`BankTransaction.pontoAccountRowId` (nullable FK → `PontoAccount.id`, `onDelete: SetNull`).

Tenant resolution: webhook → `PontoAccount` by `pontoAccountId` (unique) → its connection must be
`ACTIVE`, the coop `pontoEnabled`, and, when the webhook carries an organization id, it must equal
the connection's `pontoOrganizationId`. Otherwise the job logs ids and stops. Every row and every
match uses that account's `coopId`; OGM lookup is already coop-scoped.

### 4. Polling fallback

`@Cron('30 2,8,14,20 * * *', { timeZone: 'Europe/Brussels' })` enqueues `poll-transactions` with
`jobId: ponto-poll:<ISO hour>` (Bull dedupes across replicas). Idle-safe: no Ponto env or no
ACTIVE connection on a `pontoEnabled` coop → no HTTP call. Per syncEnabled, non-revoked account:
list transactions newest first, `page[limit]=100`, follow `links.next` until the page's oldest
`valueDate`/`executionDate` is older than `PONTO_POLL_LOOKBACK_DAYS` (default 7) or 20 pages.
Each transaction runs through the same `processTransaction` as the webhook. Dedupe on the unique
`pontoTransactionId`: insert, catch P2002 → duplicate, skip. `Payment.bankTransactionId` is unique
too, so a race cannot create two payments for one bank row.
`transactionsUpdated`: an existing row that is still `UNMATCHED` with no payment gets its
amount/date/reference/OGM refreshed and is matched again; matched or ignored rows are never touched.

### 5. Refresh-token lifetime

`authExpiresAt` now means "refresh token expires if unused until": set to now + 90 days at consent
and on every successful refresh; `lastRefreshAt` records the refresh. A Redis lock
`ponto:refresh:<connectionId>` (SET NX PX 30000, compare-and-delete release) serialises refreshes;
after the lock, re-read the row and reuse a still-valid token. On `400/401` from the token endpoint
(invalid_grant), re-read: if the stored refresh token changed, retry once with it; otherwise mark the
connection `EXPIRED`, email the admins once (existing template, `daysRemaining: 0`) and stop.
The daily health check refreshes each ACTIVE connection whose access token expired (keep-alive), so
a used connection never reaches 90 days; the 7-day warning only fires when refreshes keep failing.

### 6. Auto-match rule

`Coop.pontoAutoMatchRule` enum `PontoAutoMatchRule { EXACT_REMAINING, ANY_AMOUNT }`,
default `EXACT_REMAINING`. `autoMatchPayments` stays the on/off switch. Applies to the Ponto path
only; CSV import and admin rematch keep today's behaviour (an admin action).
`EXACT_REMAINING`: link an existing unlinked payment with the same amount in cents (as today), or
create a payment only if the registration is `PENDING_PAYMENT`/`ACTIVE`, `totalAmount` is set, and
`toCents(amount) === toCents(totalAmount) - toCents(sum(paid))`. Charge card: only `REQUESTED` and
`toCents(amount) === toCents(feeInclVat)`. Anything else stays `UNMATCHED` (review queue).
`ANY_AMOUNT`: today's behaviour.
`BankMatchingService.matchTransaction` gains an options object (see code) and returns
`paymentId`, `targetKind`, `targetId` and an `unmatchedReason`
(`NOT_INCOMING | NO_OGM | OGM_NOT_FOUND | AMOUNT_MISMATCH | INELIGIBLE_STATUS | AUTO_CREATE_DISABLED | CONFLICT`).

### 7. Audit log

`AuditService.log` (global module) for: Ponto auto-match (`entity: 'BankTransaction'`,
`action: 'PONTO_AUTO_MATCH'`), connect (`PONTO_CONNECT`), disconnect (`PONTO_DISCONNECT`,
`PONTO_DISCONNECT_PENDING`), expiry (`PONTO_EXPIRED`), settings and account toggle (`UPDATE`).
Changes hold ids, amounts, rule, outcome — never IBAN, counterparty, remittance text or tokens.

### 8. Logging hygiene

No IBAN, counterparty name, remittance text, token or response body in logs or thrown errors.
`PontoClient` errors carry method, path template and status only (Ponto error `code`s are allowed).

## API contract (web ↔ API)

- `GET /admin/coops/:coopId/ponto/status` →
  `{ pontoEnabled, autoMatchPayments, autoMatchRule, connection: null | { id, status, iban, bankName,
lastSyncAt, lastRefreshAt, authExpiresAt, createdAt, accounts: [{ id, iban, description, currency,
syncEnabled, lastSyncAt, revokedAt }] } }`. `status` ∈ `PENDING | ACTIVE | EXPIRED | REVOKED |
DISCONNECT_PENDING`. `iban` on the connection = first active account's IBAN (compat).
- `PUT /admin/coops/:coopId/ponto/settings` body `{ autoMatchPayments?, autoMatchRule? }`.
- `PATCH /admin/coops/:coopId/ponto/accounts/:accountId` body `{ syncEnabled }` → the account.
- `POST /admin/coops/:coopId/ponto/disconnect` → `{ success: true, pendingRevoke: boolean }`.
- `POST /admin/coops/:coopId/ponto/reauthorize` → `{ authorizationUrl }`.

## Env (names only)

`PONTO_CLIENT_ID`, `PONTO_CLIENT_SECRET`, `PONTO_APPLICATION_ID`, `PONTO_REDIRECT_URI`,
`PONTO_CERT_PATH`, `PONTO_KEY_PATH`, `PONTO_KEY_PASSPHRASE`, `PONTO_SANDBOX`,
`PONTO_POLL_LOOKBACK_DAYS`. Removed: `PONTO_WEBHOOK_SIGNING_KEY`.

## Changes after review (implemented)

- `transactionsCreated` reads the account's recent transactions (same path as the poll);
  `transactionsUpdated` reads `/synchronizations/{id}/updated-transactions`. Both dedupe on the
  Ponto transaction id.
- Only the token-endpoint error code `invalid_grant` marks a connection `EXPIRED`. Any other
  400/401 (for example `invalid_client` after a wrong `PONTO_CLIENT_SECRET`) is a plain error.
- The webhook `jti` marker is deleted again when enqueueing fails, so Isabel's retry is processed.
- A reauthorize that consents a different organisation keeps the old organisation id in
  `pendingRevokeOrganizationId` until the health check has deleted that integration.
- userinfo and the fresh-token revoke both failing on a new connection → `DISCONNECT_PENDING` with
  the encrypted refresh token; the health check retries the revoke.
- One Ponto organisation can be connected to one coop only; a second callback is refused.
- The bank-matching create path claims the bank row (`UNMATCHED` → `AUTO_MATCHED`) before it
  books a payment, and rolls the claim back if booking fails. An admin's `IGNORED` row is never flipped.
- Every Ponto HTTP call has a timeout (20 s; 4 s for webhook keys). Key fetches are throttled to
  once a minute.
- A match that fails after the bank row was stored leaves the row `UNMATCHED` in the review queue.
  Bull retries see the row as a duplicate. This fails safe by design.
- Known limits: a race between two different bank rows that both pay the exact remaining amount
  at the same moment can still book both (overpayment, visible on the registration); an ACTIVE
  connection on a coop whose `pontoEnabled` is switched off gets no keep-alive or revoke until
  it is disconnected.
