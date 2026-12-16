---
status: "accepted"
date: 2026-12-12
decision-makers: Wouter Hermans
author: Ruben (Architect)
reviewers: Wouter Hermans, Emiel (Engineering), Thomas (Engineering), Daan (Infra)
informed: Bjorn, Britt
repo: opencoophq/opencoop (Armlab BV), read at main d409b51 (10 Dec 2026 11:05 UTC)
proposed-path: docs/adr/0001-forced-postgres-rls.md
---
# OpenCoop tenancy: forced PostgreSQL row level security behind the existing coopId scoping

Numbering and format. opencoophq/opencoop has no docs/adr folder today (design material lives in docs/plans, docs/superpowers/specs and docs/OPERATIONS.md). This record therefore follows the MADR layout that armlabhq/toparum uses (its ADR 0001 and 0004). Number 0001 assigned by Emiel (Engineering).

## 1. Context

### 1.1 What isolates coops today (verified in code)

* One database, one schema, 56 Prisma models. 23 models carry a non-null `coopId`, 4 carry a nullable one (`coop_slugs`, `api_keys`, `email_logs`, `audit_logs`), 21 are children without `coopId` (they hang off a parent), 8 are platform tables.
* `CoopGuard` (apps/api/src/common/guards/coop.guard.ts) compares `request.params.coopId` with `user.coopIds`; `SYSTEM_ADMIN` passes for any coop. It protects routes, not queries.
* Queries rely on every developer writing `where: { coopId }`. The api has 919 `prisma.*`/`tx.*` call sites in 91 files, 43 `$transaction` uses in 24 files, and 12 files with raw SQL. Review is the only backstop.
* `PrismaService` (apps/api/src/prisma/prisma.service.ts) is a bare `extends PrismaClient` with connect and disconnect. No middleware, no extension, no per-request state. It is a global module, so any class can inject it and query anything.
* MCP: `McpAuthMiddleware` validates the bearer key, then `McpAuthStore` (an AsyncLocalStorage) holds userId, coopId (null for platform keys), apiKeyId, scope. `McpToolkit.run` is the single choke point for every tool.
* The database runs as one role. deploy/docker-compose.yml sets `POSTGRES_USER: opencoop`; migrate and api both receive the same `DATABASE_URL`; docs/OPERATIONS.md dumps with `pg_dump -U opencoop -Fc opencoop`. In the official postgres image POSTGRES_USER is the bootstrap superuser. A superuser bypasses RLS even with FORCE, so today the application, the migrations and the backup are all superuser. Enabling RLS without changing roles would enforce nothing.
* docker-compose.test.yml (CI) also uses `POSTGRES_USER: opencoop`, so every database test today runs as superuser.
* No RLS, policy, GRANT or CREATE ROLE exists in any of the 74 migrations. A search of opencoop issues for RLS returned nothing.

### 1.2 Gaps

1. No database backstop. One forgotten `coopId` filter, one `findUnique({ where: { id } })` on a request that came from another coop, or one new MCP tool leaks a legal share register. I found such unscoped reads in main already: auth.service.ts:1271, emancipation.service.ts:40, magic-link.service.ts:100, channels.service.ts:681 and :714 (giftCode), registrations.service.ts:918 and :934, coops.service.ts:1042 (referralCode), documents.service.ts:318. Most run inside an admin coop context and are fine today, but nothing enforces that.
2. Exposure is growing: custom domains (epic #316, flag-gated), the `/mcp` server with platform and coop keys, the `/external` API, and a platform key that reads across all coops.
3. Legal integrity: shareholders, registrations, payments, bank_transactions and the formal register (register_entries, hash chained, with insert and reject-update triggers) are the legal share register and money. A cross-coop read is a GDPR incident; a cross-coop write corrupts a register that is meant to be evidential.
4. Superuser runtime (1.1) means a SQL injection or a stray raw query has full cluster reach.
5. The raw cross-coop job shareholder-status.service.ts reconcileAll (a single `UPDATE shareholders ... FROM (... GROUP BY s.id)` over all coops) is the textbook case that RLS turns into a silent no-op. It must be found and fixed before enforcement, not after.

### 1.3 Why Toparum's pattern applies

armlabhq/toparum ADR 0004 (accepted 2 Dec 2026) took the same starting point ("OpenCoop breaktest lesson") and shipped forced RLS in seven steps (issue #30, finished 10 Dec 2026, migration 20261215100000_forced_rls). What transfers directly:

* Roles (packages/database/sql/create-roles.sql): owner (NOSUPERUSER NOBYPASSRLS, owns every table, runs migrations), app (NOSUPERUSER NOBYPASSRLS NOINHERIT, owns nothing), grants re-applied on every migrate run by sql/app-role-grants.sql.
* Context (src/workspace-context.ts): `set_config('app.workspace_id', $1, true)`, transaction-local, a transaction may hold one workspace and a second one throws. Policy compares the setting as the column type, so index scans on the leading column stay usable.
* Policies per tenant table: `workspace_isolation` (FOR ALL TO PUBLIC, USING and WITH CHECK) plus `owner_maintenance` (FOR ALL TO owner USING true). Wouter accepted the owner exemption on 8 Dec 2026 (decision 9 of #30).
* Lookups that must find the tenant before the tenant is known are SECURITY DEFINER functions with `SET search_path = public, pg_temp` that return ids or a boolean, never a row (migrations 20261210100000_rls_groundwork, 20261213100000_rls_member_resolvers, 20261214100000_platform_admin_rls_reads).
* Catalog rule as code (src/rls-catalog.ts): a table has the column and both policies, or it is on the reviewed global list. The api start and the migration runner refuse a database that breaks it (src/roles.ts assertSafeRuntimeRole). CI runs every database spec as the app role.
* Staging: policies first (inert), conversion of stores, then ENABLE plus FORCE, roll forward only with a refusing down.sql. Roll the image first, then migrate: an older image on a forced schema sees zero rows.
* Lesson from Toparum issue #211 (open, review-followup, 10 Dec 2026): `pg_dump` sets row_security off. A dump role that is neither superuser nor BYPASSRLS fails under FORCE with "query would be affected by row-level security policy", and the backup script lives outside the repo so nobody notices until the first night. Making the owner exempt through a policy does not help: with row_security off, PostgreSQL errors whenever a policy would apply to the role. OpenCoop's backup scripts are also outside the repo (~/opencoop/backup/backup.sh on fsn1, fra1:~/backup/backup-fsn1.sh), so the same trap is live here. I could not read them.

Differences from Toparum: ids are TEXT (cuid), not uuid; the column is the camelCase quoted `"coopId"` (no field level @map exists in schema.prisma, tables are mapped snake_case plural through @@map, `BrevoSyncRun` has no @@map and is literally the table `"BrevoSyncRun"`); Prisma 6 (^6.2.0 in packages/database/package.json, exact installed version not verified); there is an existing AsyncLocalStorage (McpAuthStore); and an existing append-only register with triggers.

## 2. Decision

Adopt forced PostgreSQL RLS keyed on a transaction-local `app.coop_id`, in waves, with application scoping kept as defence in depth. Every request, job, cron and webhook binds one coop explicitly. Anything that cannot know its coop up front goes through a reviewed SECURITY DEFINER resolver. No path uses a superuser or BYPASSRLS connection except the backup role.

### 2.1 Database roles

| Role | Attributes | Used by | Notes |
| --- | --- | --- | --- |
| `opencoop` (exists, bootstrap superuser, pinned) | SUPERUSER | break-glass only | Cannot be dropped or demoted (initdb user). Stops being used by api, migrate and backup. New password, only reachable over the internal docker network or `docker exec` (postgres publishes no ports in compose). |
| `opencoop_owner` | LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS | migrate container (`prisma migrate deploy`), grants script, operator repairs | Owns database, all tables, sequences, enum types and functions. Exempt from policies only through `owner_maintenance`, as in Toparum. |
| `opencoop_app` | LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT | api, Bull processors, crons | Owns nothing; no CREATE on schema public or the database; SELECT, INSERT, UPDATE, DELETE and sequence USAGE through app-role-grants.sql; no access to _prisma_migrations. |
| `opencoop_backup` | LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS, member of pg_read_all_data | nightly dumps on fsn1 and the fra1 pull | Read only (cannot write) and bypasses RLS, so pg_dump (row_security off) works without being superuser. This is the explicit fix for the Toparum #211 pitfall. |
| `opencoop_platform` (decided, see decision 1) | LOGIN NOSUPERUSER NOBYPASSRLS, SELECT only | SYSTEM_ADMIN analytics and platform MCP tools | Has one extra policy `platform_read` FOR SELECT TO opencoop_platform USING (true) on tenant tables. Cannot write by grant. |

Provisioning SQL (run once as `opencoop` on acc first; passwords generated, never committed; same shape as Toparum create-roles.sql):

```sql
CREATE ROLE opencoop_owner  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'owner_password';
CREATE ROLE opencoop_app    LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT PASSWORD :'app_password';
CREATE ROLE opencoop_backup LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS PASSWORD :'backup_password';
GRANT pg_read_all_data TO opencoop_backup;
REVOKE ALL ON DATABASE opencoop FROM PUBLIC;
GRANT CONNECT ON DATABASE opencoop TO opencoop_app, opencoop_backup;
ALTER DATABASE opencoop OWNER TO opencoop_owner;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
-- Ownership of existing objects (tables, sequences, enum types, functions incl. register_* triggers):
-- REASSIGN OWNED cannot be used on the pinned bootstrap role, so a DO block loops
-- ALTER TABLE/SEQUENCE/TYPE/FUNCTION ... OWNER TO opencoop_owner under lock_timeout 5s. Rehearse on an acc restore.
```

Wiring: the migrate service gets `DATABASE_URL: ${MIGRATE_DATABASE_URL}` (owner), the api gets the app DSN, the backup scripts connect as opencoop_backup. docker-compose.test.yml and the dev compose get a roles init script (Toparum dev-init-roles.sh) so CI runs every spec as opencoop_app. The api refuses to start if current_user is superuser, has BYPASSRLS or owns a relation (port Toparum assertSafeRuntimeRole).

### 2.2 Tenant context mechanism

* Setting: `app.coop_id`, transaction-local only: `set_config('app.coop_id', $1, true)`. Never a session level SET. The api has no PgBouncer in compose; if one is added later it must run in transaction mode, which this design supports.
* Fail closed: the policy compares `"coopId" = nullif(current_setting('app.coop_id', true), '')`. Unset gives NULL (missing_ok true), empty string gives NULL, NULL = anything is not true, so reads return 0 rows and writes fail WITH CHECK. A pooled connection that kept an earlier value after commit also reads as unset, because transaction-local settings revert at transaction end.
* ids are TEXT cuids, so no cast; the comparison is `"coopId" = <stable value>` and keeps the leading-coopId indexes usable.
* API in packages/database (names proposed, mirror Toparum setWorkspace/withWorkspace):
  * `setCoop(tx, coopId)`: one SELECT, throws `CoopContextError` if the transaction already holds a different coop; rejects empty strings.
  * `withCoopContext(coopId, fn)`: binds an AsyncLocalStorage store and runs fn. Entry points call this; business code does not.
  * `forEachCoop(fn)`: lists coop ids from `coops` (global table) then runs fn per coop in its own context, for crons.
* Mechanism (to be proven in a one day spike before Wave 1, acceptance tests in 4): PrismaService keeps its injected API, so none of the 919 call sites change. Reads the ALS store; with a store, every root operation runs as `$transaction([set_config, op])` (one short transaction, no connection held across Stripe or Brevo calls) and `$transaction(async tx => ...)` is overridden to run setCoop first and mark the store as "in transaction" so inner operations do not nest. Without a store, tenant models throw `MissingCoopContextError` when RLS_STRICT=true (dev, CI, acc) and otherwise run bare, where the database returns 0 rows. Whether this is a Prisma 6 client extension or explicit delegates is the spike's call; the contract above is the decision.
* Guard rails: ESLint rule banning `new PrismaClient` and imports of `@opencoop/database` client outside prisma.service.ts and the database package; catalog test (2.5).

### 2.3 Table scope, in waves

Names below are verified from packages/database/prisma/schema.prisma. Columns are quoted camelCase, ids TEXT.

**Wave 1, pilot (4 tables, all with non-null `"coopId"` and FK to coops)**

| Prisma model | Table | coopId index today | Action |
| --- | --- | --- | --- |
| Shareholder | `shareholders` | `@@unique([coopId, email])` leads with coopId | none |
| Registration | `registrations` | `@@index([coopId])` | none |
| Payment | `payments` | none (indexes: registrationId, chargeCardId, bankDate) | add `payments_coopId_idx` in the groundwork migration |
| BankTransaction | `bank_transactions` | `@@index([coopId, matchStatus])` | none |

Direct child tables of the pilot (beneficial_owners, shareholder_documents, shareholder_emancipation_tokens, dividend_payouts) have no coopId yet and stay app-scoped until Wave 2a. Payments carry a DB CHECK `payments_exactly_one_target_check` (registrationId or chargeCardId); unaffected.

**Wave 2, remaining coop tables (44 tables in three groups)**

* 2a, register and money (highest value first): register_entries, register_extracts, share_transfers, share_classes, projects, charge_cards, bank_imports, dividend_periods, subscriptions, ponto_connections (holds accessToken and refreshToken), plus children needing a new denormalised `"coopId"`: dividend_payouts, beneficial_owners, shareholder_documents, shareholder_emancipation_tokens.
* 2b, governance and communication: meetings, volunteers, conversations, channels, `"BrevoSyncRun"`, trial_reminders, plus children: agenda_items, agenda_attachments, resolutions, votes, proxies, meeting_attendances, meeting_minutes, meeting_documents, meeting_kiosk_sessions, conversation_participants, messages, message_attachments, channel_share_classes, channel_projects.
* 2c, admin and nullable-coopId tables: coop_admins, coop_roles, admin_invitations, plus children coop_admin_roles, coop_admin_notification_settings, admin_invitation_roles; and the four nullable ones: api_keys (coopId NULL = platform key), audit_logs, email_logs, coop_slugs.
* Children: add a NOT NULL denormalised `"coopId"` (backfilled from the parent in the same migration, same policy as everyone else) instead of EXISTS-parent policies. It keeps policies index friendly and uniform, and lets the catalog rule stay one sentence. See open decision 2 for cross-tenant FK integrity.
* Nullable tables: the policy matches the context coop only. NULL rows (platform keys, platform emails and audit rows, retired slug rows) are invisible to the app role and are written or read through a definer function or the platform role.

**Explicitly exempt (platform scope, reviewed list GLOBAL_TABLES, no policy)**

* `coops`: read before any context exists (host resolution, slug, custom domain, plan gates, ogm sequence `UPDATE "coops" ... RETURNING`). Residual risk accepted: coop settings readable by any app-role query. Row policies as Toparum did on `workspace` are a possible later wave.
* `users`, `webauthn_credentials`, `refresh_tokens`, `magic_link_tokens`: identity spans coops (a user can be member of several, host-scoped sessions use scopeCoopId and scopeHost). Residual risk accepted; mitigated by 2.4 and the existing session work.
* `waitlist_entries`, `feature_requests`, `migration_requests`: platform intake, no coop.
* `_prisma_migrations`: owner only, revoked from the app role.

**Policy template (per table, Wave 1 shown for shareholders; identical shape everywhere)**

```sql
-- Migration 1 (inert): create policies, nothing enforced yet.
CREATE POLICY coop_isolation ON "shareholders" AS PERMISSIVE FOR ALL TO PUBLIC
  USING      ("coopId" = nullif(current_setting('app.coop_id', true), ''))
  WITH CHECK ("coopId" = nullif(current_setting('app.coop_id', true), ''));
CREATE POLICY owner_maintenance ON "shareholders" AS PERMISSIVE FOR ALL TO opencoop_owner
  USING (true) WITH CHECK (true);
-- same two statements for "registrations", "payments", "bank_transactions"

-- Migration 2 (enforcement, roll forward only, down.sql refuses):
DO $locks$ BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  LOCK TABLE "shareholders", "registrations", "payments", "bank_transactions" IN ACCESS EXCLUSIVE MODE;
END $locks$;
ALTER TABLE "shareholders"      ENABLE ROW LEVEL SECURITY;  ALTER TABLE "shareholders"      FORCE ROW LEVEL SECURITY;
ALTER TABLE "registrations"     ENABLE ROW LEVEL SECURITY;  ALTER TABLE "registrations"     FORCE ROW LEVEL SECURITY;
ALTER TABLE "payments"          ENABLE ROW LEVEL SECURITY;  ALTER TABLE "payments"          FORCE ROW LEVEL SECURITY;
ALTER TABLE "bank_transactions" ENABLE ROW LEVEL SECURITY;  ALTER TABLE "bank_transactions" FORCE ROW LEVEL SECURITY;
```

Notes: policies are PERMISSIVE and OR-ed, so the catalog test must reject any extra policy. FOR ALL also covers `SELECT ... FOR UPDATE` (the row locks in open PR #272 and in share-transfer.service.ts line 171 run on `tx.$queryRaw` inside the transaction, so they inherit the context). The register triggers (register_entries_check_insert and the reject-update and reject-delete triggers) are not SECURITY DEFINER, so they read under the same policy as the inserting session, which is what we want. Foreign key checks run as the referenced table owner and bypass RLS, which is why open decision 2 exists.

**Resolvers (SECURITY DEFINER, owner opencoop_owner, `SET search_path = public, pg_temp`, STABLE, return text ids or a boolean, never a row; EXECUTE revoked from PUBLIC and granted to opencoop_app only). Names are proposals, none exist yet.**

| Function | Replaces this global lookup | Needed in |
| --- | --- | --- |
| `rls_coop_of_gift_code(text)` | registrations.giftCode (channels.service.ts:681, :714; registrations.service.ts:918, :934) | Wave 1 |
| `rls_coop_of_ogm_code(text)` | ogmCode matching (bank import, payments) | Wave 1 |
| `rls_coop_of_referral_code(text)` | shareholders.referralCode (coops.service.ts:1042) | Wave 1 |
| `rls_coop_of_shareholder(text)` | flows holding only a shareholderId before a coop is bound (auth.service.ts:1271, emancipation.service.ts:40) | Wave 1 |
| `rls_member_coop_ids(text)` | member portal and magic link: coops where a user has a shareholder (shareholder-meetings.controller.ts, host-session-scope.ts, magic-link.service.ts:100) | Wave 1 |
| `rls_coop_of_stripe_subscription(text)` | Subscription by stripeSubscriptionId / customer (billing.service.ts 781 to 940 handlers) | Wave 2a |
| `rls_coop_of_ponto_account(text)`, `rls_ponto_coop_ids()` | ponto.service.ts processNewTransactions (by pontoAccountId) and checkConnectionHealth (all connections) | Wave 2a |
| `rls_api_key_lookup(text)` | McpAuthMiddleware and external API key validation by keyHash before any coop is known; returns id, userId, coopId, scope, revokedAt | Wave 2c |

Each returns ids only, so a compromised caller learns "which coop", not data. Every function is on a reviewed list in the catalog test (Toparum RLS_FUNCTIONS pattern); an unreviewed definer function fails CI and api start.

### 2.4 Entry points and how they bind app.coop_id

| Entry point | Where the coop comes from (verified) | Binding |
| --- | --- | --- |
| Admin REST `/admin/coops/:coopId/*` | `request.params.coopId`, already authorised by `CoopGuard` | New `CoopContextInterceptor` (runs after guards) calls withCoopContext(params.coopId). SYSTEM_ADMIN acts inside the chosen coop like anyone else; no cross-coop write path. |
| Member and public REST (shareholder portal, `charge-cards-public.controller.ts`, `volunteers-public.controller.ts`, registration by slug) | request host via `HostResolverService` and `RequestHostService`, slug, or the selected shareholder | Resolve coopId from the global `coops` table (or a resolver), then withCoopContext. Host-scoped sessions already carry scopeCoopId. Cross-coop member views (user with shareholders in several coops, e.g. shareholder-meetings.controller.ts) call rls_member_coop_ids then loop one context per coop. |
| MCP `/mcp` (`McpToolkit`) | `McpAuthStore.getCoopId()` from the API key | Bind in McpAuthMiddleware around `next()` when coopId is not null, so `buildContext` (which already reads coop_admins and subscriptions) and the tool body both run in context. Platform keys (coopId null) never get a coop context; platform tools use the platform path (open decision 1) and are read only by grant. |
| `/external` API (ExternalApiController, api key throttle guard) | coopId of the validated key | Same as MCP: bind after key validation via rls_api_key_lookup. |
| Bull processors | job payload. email: `job.data.coopId`; audience-sync: `coopId`; meetings-convocation: `coopId`; ponto `process-transactions`: payload is only {synchronizationId, accountId}; meetings-reminder `tick` scans meetings | Every processor wraps its body in withCoopContext(job.data.coopId). ALS does not survive the Redis hop, so ponto's enqueue site adds coopId (resolved by rls_coop_of_ponto_account) and `tick` / `health-check` use forEachCoop. |
| Cron (13 files with @Cron: ponto, register-sync, shareholder-status, birthday, volunteers, messages, reminder, trial-reminder, custom-domain, sender-domain, audience-sync, admin-notifications, retention) | none | forEachCoop. shareholder-status reconcileAll is rewritten per coop (the cross-coop raw UPDATE of 1.2 point 5). |
| Stripe webhook `POST /billing/webhook` (billing-webhook.controller.ts; signature verified first, then dedup, then dispatch) | event metadata coopId (checkout) or stripeSubscriptionId (invoice and subscription events) | Resolve through rls_coop_of_stripe_subscription for subscription events, metadata.coopId for checkout, then withCoopContext around the handler. Unknown subscription: ack and log, no write. Wave 2a. |
| Ponto webhook and OAuth callback (ponto.controller.ts, ponto.service.ts handleCallbackByState) | pontoAccountId or OAuth state | rls_coop_of_ponto_account, then context. Wave 2a. |
| Auth (login, signup, refresh, OAuth, WebAuthn) | email or token, before any coop | Runs on global tables (users, refresh_tokens, ...). Signup creates coop, coop_admin, subscription in one transaction: bind the new coopId inside that transaction right after the coop insert. Login with coop admin or shareholder lookups uses rls_member_coop_ids and resolvers. |
| Migrate container (deploy/migrate.Dockerfile, `prisma migrate deploy`) | n/a | Runs as opencoop_owner, passes owner_maintenance. |

### 2.5 Verification built into the repo

* Catalog test (port of Toparum rls-catalog.ts): every table has `"coopId"`, ENABLE plus FORCE and exactly `coop_isolation` + `owner_maintenance`, or it is on GLOBAL_TABLES (the 8 tables above plus _prisma_migrations); every SECURITY DEFINER function is on the reviewed list; the runtime role is not superuser, not BYPASSRLS, owns nothing. api start and the migrate runner run it.
* Privilege snapshot (Toparum privilege-snapshot.db.spec.ts and privilege-snapshot.txt): grants of app, backup and platform roles are diffed in CI.
* Cross-tenant contract test (already assigned to Thomas): two coops A and B seeded; for every `/admin/coops/:coopId/*`, `/external` route and every MCP tool, call as coop A with B's ids: never 2xx with B data. Runs as opencoop_app.
* Raw SQL guard: a spec that fails when a new `$queryRaw` or `$executeRaw` appears outside a reviewed list (12 files today).

## 3. Consequences and trade-offs

* Good: a missing `where: { coopId }` returns 0 rows instead of another coop's shareholders; writes to another coop fail WITH CHECK; the runtime is no longer superuser; backups and migrations get named, least-privilege roles.
* Performance: one policy predicate per tenant table, a stable comparison on the leading coopId column. payments needs the new index (the only pilot table without one). Per operation overhead is one set_config round trip in the batch form; I expect it to be small next to Prisma itself, but I have not measured it. Measure on acc with the Wave 1 pilot (p50 and p95 of the registrations list and bank import) before Wave 2.
* Prisma ergonomics: no stray un-scoped `prisma.*` outside a context; new code in jobs and webhooks must bind a coop or fails loudly in dev and CI. Calls that catch an error inside a `$transaction` and continue will break, because a Postgres error aborts the whole transaction; the 43 transaction uses are audited in Wave 1 and wrapped in savepoints or restructured where needed.
* Connection safety: only transaction-local settings. A leaked or forgotten setting cannot carry to the next request. Never `SET` at session level; a lint rule and the contract test grep for it.
* Operations: pg_dump needs opencoop_backup (or superuser). Restores: create roles first (dumps do not include roles, so keep create-roles.sql in the runbook and take `pg_dumpall --globals-only` once), restore as superuser, ownership comes back as opencoop_owner. The existing OPERATIONS.md restore outline (psql into the container as the db user) needs the new role names; restore drill #243 must be rerun on the new setup.
* Migrations: ALTER TABLE ... ENABLE/FORCE takes ACCESS EXCLUSIVE per table. Wave 1 is 4 small catalog changes under lock_timeout 5s; Wave 2 is batched by group. Enforcement migrations are roll forward only.
* Deploy ordering gotcha (from Toparum): an image that does not bind the coop sees nothing on a forced schema. docker compose recreates api after migrate, and migrate runs before the new api image starts, so the old api container is live during the migration. Hence the staged order in section 4: enforcement migration only after the context-aware image is already serving, never in the same release.
* Residual risk: users, refresh_tokens and coops stay readable to the app role; a compromised app process can still read identities. Child table cross-tenant FK pairing is not enforced by RLS (open decision 2). SYSTEM_ADMIN is a powerful account by design.
* Cost estimate (not a commitment): roles and compose wiring 0.5 day (Daan); spike plus context library and entry points 3 to 4 days; Wave 1 conversion, resolvers and tests 2 to 3 days; Wave 2 four to six days. All through the T3 Code relay.

## 4. Rollout and verification plan

Ownership: Daan (roles, compose, backup scripts), Thomas (context library, entry points, contract test), Emiel (review, deploy sequence), Ruben (catalog rule, wave scoping, this ADR). Acc before prod at every step. Prod steps marked GATE need Wouter's explicit OK.

1. Prerequisite (in flight): ship main to prod, merge #272 (share double sell race), contract test merged. Do not start prod role changes on a prod that is 66 commits behind main (per the review of 12 Dec; not re-verified here).
2. Role split on acc (no behaviour change, no RLS): create roles, ALTER ... OWNER per object, grants script, switch migrate to owner and api to app, CI on app role. Verify: api boots, full test suite green as opencoop_app, assertSafeRuntimeRole passes.
3. Backup check on acc, before any RLS exists: run the real backup script as opencoop_backup, confirm a non-empty dump and a restore into a scratch container (also closes the OPERATIONS.md drill #243). Check fra1 pull and QNAP still work with the new dump name or user.
4. Spike (1 day): prove the context mechanism on Prisma 6 with acceptance tests: GUC visible inside batch and interactive transactions; second coop in one transaction throws; 200 parallel requests on a small pool never see each other's coop; unset gives 0 rows; no session level leak.
5. Groundwork migration, Wave 1, inert: policies on the 4 tables, 5 Wave 1 resolvers, payments coopId index, catalog test in report only mode. Ship the context-aware image everywhere (interceptor, MCP and external binding, processors, forEachCoop, shareholder-status rewrite). Dual test on acc: full suite with RLS not enabled, then the same suite with the enforcement script applied (Toparum ran its suite twice until the gate).
6. Cross-tenant contract test on acc with Wave 1 enforced: must be green, including MCP tools and `/external`.
7. Enforcement migration, Wave 1, on acc: ENABLE plus FORCE on the 4 tables. Smoke: admin list, shareholder portal in two coops, bank import, Ponto sync, Stripe test events, convocation job. pg_dump as opencoop_backup, restore into scratch, row counts per coop equal.
8. Soak 3 to 5 days on acc with RLS_STRICT=true logging MissingCoopContextError.
9. GATE, prod: Wouter's explicit OK for the one-way prod migration (and for the prod role split, which changes DATABASE_URL on fsn1). Order on prod: encrypted pre-change dump (OPERATIONS.md procedure) -> role split -> context-aware image -> verify -> enforcement migration -> verify backup and restore again the same night.
10. Wave 2a, 2b, 2c each repeat steps 5 to 9 (groundwork, dual test, contract test, enforcement, backup check, GATE for prod). 2c includes rls_api_key_lookup and is the last because it touches authentication.
11. Close: catalog rule runs at api start in prod, docs: OPERATIONS.md (roles, backup user, restore), AGENTS or CLAUDE rules (no PrismaClient outside the service; every new table is tenant or reviewed global), and a short ADR changelog entry per wave.

## 5. Decisions (locked 12 Dec 2026)

Approved by the decision-maker on 12 Dec 2026. The question as it was put for review stays under each decision.

1. Decided: a dedicated read-only `opencoop_platform` role for SYSTEM_ADMIN cross-coop analytics. Question as reviewed: Platform and SYSTEM_ADMIN reads (analytics.service.ts alone has 20 raw queries across coops, reports.service.ts 3, plus platform MCP tools). Recommended: a fifth role opencoop_platform with SELECT-only grants and a platform_read policy, used only by SYSTEM_ADMIN analytics and platform tools, so cross-coop read is DB-enforced read-only. Alternative: definer functions per report (Toparum did this for platform admin reads, more code, narrower). Which one?
2. Decided: composite `(coopId, id)` foreign keys on the register-critical edges. Question as reviewed: Cross-tenant FK integrity. RLS does not stop a payments row of coop A pointing at a registration of coop B (RI checks bypass RLS). Recommended: composite foreign keys (coopId, id) on the register-critical edges only (registrations to shareholders, payments to registrations and bank_transactions, register_entries to shareholders) in Wave 2a, plus consistency checks in the catalog test for the rest. Alternative: rely on RLS plus contract tests. Approve the composite FK cost?
3. Decided: the same `owner_maintenance` exemption pattern as Toparum; no day-to-day app code connects as `opencoop_owner`. Question as reviewed: Owner exemption. Toparum accepted the owner_maintenance pattern (owner role exempt via policy, limited to migrations and documented operator repairs) on 8 Dec 2026. Confirm the same for OpenCoop, including that no day to day code ever connects as opencoop_owner.

## 6. Sources read

opencoophq/opencoop at main d409b51: packages/database/prisma/schema.prisma, packages/database/prisma/migrations (74), deploy/docker-compose.yml, deploy/migrate.Dockerfile, docker-compose.test.yml, docs/OPERATIONS.md, apps/api/src/prisma/*, common/guards/coop.guard.ts, modules/mcp (toolkit, auth middleware, auth store), modules/hosts, modules/billing, modules/ponto, modules/email, modules/auth, and the other api modules scanned for prisma, raw SQL and cron usage. armlabhq/toparum at main: docs/adr/0004 and README, packages/database/sql/create-roles.sql and app-role-grants.sql, src/roles.ts, src/rls-catalog.ts, src/workspace-context.ts, migrations 20261210100000_rls_groundwork, 20261215100000_forced_rls, 20261213100000_rls_member_resolvers, issue #211.

Not verified (read only, no live access): live prod and acc role setup and Postgres settings, the actual backup scripts on fsn1 and fra1, installed Prisma version, whether Toparum #211 has since been resolved on acc, per file line numbers beyond the main commit named above.

## 7. Changelog

* 13 Dec 2026: `shareholder_notes` (new table, migration 20261213160000_shareholder_notes) is created with `coop_isolation`, ENABLE and FORCE from the start; the notes service binds `app.coop_id` per transaction (`apps/api/src/common/rls/coop-context.ts`, a minimal `setCoop`). It has no `platform_read` policy (free text about a person; platform tools return aggregates only). `owner_maintenance` is created only where `opencoop_owner` already exists, so the role split (rollout step 2) must add it for this table: `CREATE POLICY owner_maintenance ON "shareholder_notes" AS PERMISSIVE FOR ALL TO opencoop_owner USING (true) WITH CHECK (true);`. The catalog test (2.5) should list the table as tenant with both policies. `shareholders` got the unique `(coopId, id)` that composite foreign keys (decision 2) point at.
