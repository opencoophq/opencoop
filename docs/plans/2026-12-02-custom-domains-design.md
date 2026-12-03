# Custom domains and white label for OpenCoop Pro: design decision and implementation plan

- Status: accepted direction, implementation starting (2 Dec 2026, Europe/Brussels)
- Decision owner: the product owner. Written by the engineering agent from the architecture assessment of the same day.
- Tracking: epic issue #316 (labels `custom-domains`, `epic`).
- Related: `docs/sender-domain.md` (per-coop sender domain, already built), `docs/plans/2026-10-05-charge-cards-plan.md` (format reference).

## 1. Decision

1. **Pro coops get their own domain** for a full white-label portal. Example: `leden.example-coop.be`. It is **included in the Professional plan**, no extra price.
2. **Model.** The coop adds a CNAME for its own subdomain to its own alias `<slug>.opencoop.be`. Example: `leden.bronsgroen.be` CNAME `bronsgroen.opencoop.be`. A proxied wildcard record `*.opencoop.be` covers every alias. OpenCoop registers the hostname through the **Cloudflare for SaaS custom hostnames API**. Certificate validation is HTTP DCV once the CNAME is live. Two different TXT records exist. (a) OpenCoop's own proof TXT (`_opencoop-challenge.<their host>`, value: our token) proves that the coop controls the host. It is always required. (b) Cloudflare's pre-validation TXT is optional and is only used for a zero-downtime switch. Custom hostnames route to the Cloudflare for SaaS fallback origin, an exact proxied record such as `proxy-fallback.opencoop.be`. The app maps the request host (`leden.bronsgroen.be`) to a coop through the host table, never through the CNAME target.
3. **`<coop>.opencoop.be` is the coop's alias** on the same plumbing. It is Pro only, gated by the same `customDomain` capability. Every Pro coop with a custom domain has one, because it is the CNAME target. It is not a replacement for path URLs and nobody is forced to move.
4. **`opencoop.be/<locale>/<coopSlug>/...` keeps working forever.** Those URLs are in sent mail and on coop websites. They are the permanent fallback, and token links (magic link, RSVP, invites) are never redirected away.
5. **Subdomains only.** Apex domains are not supported. On Cloudflare for SaaS, apex custom hostnames are a paid add-on on Enterprise only, and wildcard custom hostnames are Enterprise only too. v1 supports subdomains only.
6. **One custom domain per coop in v1.**
7. **Not in scope:** MCP and API hosts (`mcp.`, `api.opencoop.be` stay platform hosts), per-coop API hosts, Caddy on-demand TLS (rejected: bypasses the Cloudflare proxy and exposes the origin).

## Owner decisions (2 Dec 2026)

- **CNAME target (11:03):** the coop's own alias `<slug>.opencoop.be`, covered by a proxied wildcard `*.opencoop.be`. Custom hostnames route to the fallback origin, an exact proxied record such as `proxy-fallback.opencoop.be`. Routing in the app stays on the custom hostname. This replaces the earlier single shared target.
- **Slugs are permanent:** a slug is never released or reused. A rename keeps the old slug as a permanent redirect and alias, so existing CNAMEs keep working (section 3.8).
- **Pilot coop:** Bronsgroen on `leden.bronsgroen.be`. That host has a proxied Cloudflare record today that returns HTTP 525, and nobody has identified its origin yet. Infra checks it before any cutover. No cutover happens until it is clear.
- **Alias:** `<coop>.opencoop.be` is Pro only, gated by the same `customDomain` capability. Every Pro coop with a custom domain has its alias.
- **Legal read:** the owner does it. The hide-branding toggle ("no OpenCoop mention") ships off and stays off until the owner has finished the legal read.
- **Cloudflare for SaaS:** enabling it (payment details) needs the owner's explicit OK to infra. That OK has not been given.

## 2. What exists today (facts, verified in the repo at 09f55f8)

- Tenancy is an app-level `coopId` filter. The web app resolves the coop from the URL path (`GET /coops/<slug>/public-info`). `apps/web/src/middleware.ts` only does locale routing.
- `FRONTEND_URL` is one global value read in about 45 non-test places (mail and magic links, password reset, invites, RSVP, convocations, dividend and registration mails, billing return URLs, Ponto callback, charge cards, volunteers, CORS in `main.ts`, WebAuthn RP ID and origin, OAuth failure redirects, Sentry allow-lists, signup notice).
- Sessions are `localStorage` tokens, not cookies. The API sets no auth cookie. Each origin therefore has its own login state.
- Passkeys: `webauthn.service.ts` derives RP ID and expected origin once, in the constructor, from `FRONTEND_URL`.
- OAuth: Google and Apple, one fixed callback each (`GOOGLE_CALLBACK_URL`, `APPLE_CALLBACK_URL`).
- CORS allows exactly one origin.
- A per-coop sender domain with TXT proof, nightly re-check and compare-and-swap revision already exists (PR #265). We reuse that pattern.
- Plan limits are cosmetic today. The pricing-switch / plan-limits PR (EE-75) moves them into code. Capability gating in this plan builds on it.

## 3. Target design

### 3.1 Host to coop resolution

- New additive columns on `Coop`: `customDomain` (unique, nullable), `customDomainStatus`, `customDomainCheckedAt`, `customDomainProofToken`, `customDomainCfId`, `customDomainRevision`, plus `aliasEnabled` for `<slug>.opencoop.be` (Pro only, gated by the `customDomain` capability). A separate `CoopHost` table is the alternative if we later allow more than one host; v1 keeps it on `Coop`.
- Only a host with status `ACTIVE` (hostname active, certificate active, DNS proof current) resolves. Everything else behaves as an unknown host.
- Resolver: `GET /hosts/resolve?host=...`, used by the Next middleware. It must not be public: either it requires a shared-secret header, or only the web container can reach it and Caddy does not route it publicly. That restriction is part of the CD-5 (#323) acceptance criteria. It is cached in Redis with a short TTL and explicit invalidation on status change. Unknown host returns 404 and never falls back to a default coop.
- The platform hosts (`opencoop.be`, `acc.opencoop.be`, `api-acc.`, `mcp-acc.`, `docs.`, `api.`, `mcp.`, `www.`) are never resolvable as tenants.
- Reserved slugs and prefixes are extended so a coop slug can never collide with a platform hostname (`acc`, `acc-*`, `api`, `api-*`, `mcp`, `mcp-*`, `docs`, `www`, `mail`, `app`, `proxy-fallback`, `nieuws`), plus every retired slug (section 3.8).
- The wildcard `*.opencoop.be` sends every unknown `x.opencoop.be` to the origin. The app returns 404 for it, as for any unknown host. Explicit DNS records (`acc`, `api-acc`, `mcp-acc`, `api`, `docs`, `mcp`, `www`) keep priority over the wildcard.

#### 3.1.1 Resolver cache and invalidation (#347)

- A result is cached in Redis for 60 s (a coop found) or 15 s (no coop). Every write that changes a resolver input drops the cached hosts of that coop after it commits (`HostResolverService.invalidateCoop`), so the change applies at once:
  - custom domain status changes, release and removal (`CustomDomainService`), and the alias switch (`CoopAliasService`);
  - `PUT /system/coops/:id/billing` (system controller);
  - the Stripe webhooks that change the subscription or plan: checkout completed (and the two async payment results), invoice paid, invoice failed, subscription updated, subscription deleted (`BillingService`).
- A failed invalidation never fails the write. It is logged without values, and the change waits for the TTL.
- **Bounds that remain.** A trial that ends, and the end of the 14-day `PAST_DUE` grace, have no event, so after either a resolved host can live up to 60 s, and a coop that pays again resolves after at most 15 s. A direct database change (SQL, a script) is not invalidated either and has the same bounds.
- **No writer renames a slug or deactivates a coop today.** `retireSlug` has no caller and neither `slug` nor `active` is in an update DTO. Whatever adds one must call `invalidateCoop` after the commit. That also covers a rename: the old slug stays in `coop_slugs`, so `invalidateCoop` still names its hosts.
- **Late writes cannot bring back a stale result.** A resolve that read the database before a change could write its result after the invalidation. Each host therefore has a generation key (`host-resolve-gen:v1:<host>`, 24 h). A resolve reads the generation together with the cached value and tags what it writes with that generation. An invalidation writes a new random generation before it deletes the value, so a late write carries the old generation and every later read treats it as a miss. A Redis error on that read means no write at all. If the generation write itself fails, the old bound applies (60 s, or 15 s for no coop).
- **acc and prod aliases.** The API reads its environment from `FRONTEND_URL`: `acc.opencoop.be` / `acc.opencoop.eu` is acc, the apex `opencoop.be` / `opencoop.eu` is prod, anything else (local, CI) is neither. On prod, only `<slug>.opencoop.<zone>` resolves; on acc, only `acc-<slug>.opencoop.<zone>`. With no environment both forms resolve, as before. So a prod coop never answers on an acc host, even if the edge routes one to prod.

### 3.2 URL builder (the main refactor)

One injectable service replaces every `process.env.FRONTEND_URL` read:

- `platformBaseUrl()`: `FRONTEND_URL`, normalised. Used for platform-level mail and OAuth relay.
- `forCoop(coop)` and `link(coop, path)`: the coop's active host when it has one, else the platform URL plus the existing `/<locale>/<slug>` path shape.
- `allowedOrigins()`: platform origin plus all active coop hosts (CORS).
- `relyingParty(host)`: RP ID and origin for WebAuthn, validated against the host table.

Background jobs have no request, so the builder reads the coop row, never the request host. CD-1 ships this with no behaviour change: `forCoop` always returns the platform URL.

### 3.3 Auth risks and mitigations

| Risk                                              | Why                                                                                                                                                                      | Mitigation                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Passkey RP ID per host                            | A passkey is bound to the exact RP ID. Today RP ID is a constructor constant. On `leden.example-coop.be` a passkey made on `opencoop.be` does not work, and the reverse. | Per-request RP ID and expected origin from the resolved host, strict allowlist from the host table, never taken from a client header unchecked. Members register a new passkey on the custom host. Keep password and magic-link login working, and show a clear prompt. Existing passkeys on `opencoop.be` keep working there. Tests for registration and authentication on both hosts and for cross-host replay rejection. |
| Cookies and sessions per host                     | Tokens are in `localStorage`, so hosts are isolated by the browser.                                                                                                      | No cross-host session sharing and none is introduced. Users log in once more on a new host. Do not add cookies with a parent-domain scope. If cookies are introduced later they are host-only.                                                                                                                                                                                                                              |
| OAuth redirect allow-list                         | Google does not allow wildcard redirect URIs and Apple wants each domain registered.                                                                                     | Keep one central callback on `opencoop.be`. Flow: login starts on the custom host with a signed `state` carrying the return host (checked against the host table), bounce through `opencoop.be`, return to the custom host with a one-time code exchanged server-side for tokens. Tokens never appear in a redirect URL. Open-redirect tests. Until this ships, Google and Apple buttons are hidden on custom hosts.        |
| Host to tenant mapping is a new security boundary | A wrong mapping shows one coop's portal on another host.                                                                                                                 | Cross-tenant test suite, an explicit allowlist, only `ACTIVE` hosts resolve, unknown hosts 404, audit log on every change.                                                                                                                                                                                                                                                                                                  |
| Magic links, invites, RSVP already sent           | They carry the old host.                                                                                                                                                 | Old host keeps serving every token link. New links use the coop's active host. Short-lived magic links make the cut-over cost low.                                                                                                                                                                                                                                                                                          |
| CORS                                              | Single origin today.                                                                                                                                                     | Allowlist from the host table, or same-origin through `/api` (the web app already does this).                                                                                                                                                                                                                                                                                                                               |
| Phishing and domain squatting                     | White-label login on any domain is easy to clone, and a lapsed domain can be taken.                                                                                      | Subdomains only, DNS proof, nightly re-check, demote on lost proof, delete the Cloudflare hostname, rate limit and cap to one host per coop, audit log.                                                                                                                                                                                                                                                                     |

#### 3.3.1 Host-scoped sessions (CD-6, #326; owner decision 2 Dec 2026)

An account-wide session on a coop host is not accepted. With `CUSTOM_DOMAINS_ENABLED` on:

- Every session minted on a coop host (custom domain or alias) is bound to that coop and host. The access token carries `scopeCoopId` and `scopeHost`, its `coopIds` and `coopPermissions` hold only that coop, and the refresh token stores the same scope (`refresh_tokens.scopeCoopId`, `scopeHost`).
- `JwtStrategy` checks every authenticated request in one place: the token's scope must equal the scope of the request `Host` (resolved through the host resolver; `X-Forwarded-Host` and `Origin` are ignored). A scoped token is also refused on another coop's route parameters (`:coopId`, `:slug`, `:coopSlug`, `:shareholderId`) and on `/system`. A platform token is refused on a coop host, and the reverse.
- A refresh keeps the scope and works only on a request with the same scope, so a session never moves between a coop host and the platform.
- `SYSTEM_ADMIN` cannot log in or use passkeys on a coop host (error code `PLATFORM_ROLE_ON_TENANT_HOST`); platform administrators use opencoop.be or opencoop.eu.
- `/auth/me` and the member meetings list show only the scope coop. Accepting a coop-admin invitation needs a platform session.
- A scoped session never changes an account credential or login identity, because any such change could open a platform login (fable review of #349). `HostSessionScopeService.assertTokenFitsRequest` refuses with 403 `ACCOUNT_CHANGE_ON_PLATFORM_ONLY`:
  - every authenticated `/auth` route except `SCOPED_SESSION_AUTH_ROUTES` (`GET`/`PUT /auth/me`, `POST /auth/logout`, `POST /auth/resend-verification`, `GET /auth/mfa/status`, passkey registration bound to the coop host). Refused: change password, MFA setup, enable, disable and recovery codes, passkey list, rename and delete, accepting an invitation, and any new `/auth` route by default;
  - `SCOPED_SESSION_DENIED_ROUTES`: coop API keys (create, revoke, regenerate the external API key) and the team member login identity edit.
  - OAuth link and unlink have no authenticated route: linking happens only through an OAuth login (#329 / #350).
  - Matching uses the registered route path, lower-cased, so case and trailing slashes cannot dodge it.
- Shared code: `apps/api/src/modules/auth/host-session-scope.ts`. The OAuth relay (#329 / PR #350) reuses it.
- Flag off: no scope is minted and a token carrying one is refused.

#### 3.3.2 Accepted residual risks (CD-6)

- **Membership oracle on coop hosts.** `POST /auth/webauthn/authenticate-options` with an email lists the user's credential ids only when that user is a member of the host's coop. The response shape therefore tells a caller whether an email belongs to a member of that coop who has passkeys. The platform host already reveals whether an email has passkeys at all. Accepted: the throttle limits it, and hiding it would mean dropping `allowCredentials` (discoverable-credential-only login) for every member.
- **Mocked WebAuthn library in the per-host tests.** `webauthn.per-host.spec.ts` mocks `@simplewebauthn/server`. The tests prove that the service passes the right RP ID, origin and challenge to the library, picks the right Redis keys and applies the membership and role checks. They do not prove the library's own RP ID hash, origin and signature checks. Accepted: those checks belong to the library, which has its own test suite, and the existing platform passkey flow already relies on them. The manual acc test on a real coop host (PR #349, "Not verified") covers the browser end to end.

### 3.4 Cloudflare for SaaS: DNS model and client

DNS model:

- Customer record: `CNAME <their host> -> <slug>.opencoop.be`.
- `opencoop.be` zone: a proxied wildcard `*.opencoop.be` covers every alias. A separate exact proxied record (for example `proxy-fallback.opencoop.be`) is designated as the fallback origin.
- Cloudflare sends custom hostname traffic to the fallback origin. The app picks the coop from the Host header through the host table.

Check against Cloudflare's docs (developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/start/getting-started). This was checked against the docs only, not against a live account. The supported pattern is customer CNAME -> a proxied CNAME target in the SaaS zone, which resolves to the fallback origin. The docs allow the CNAME target to be a wildcard (their example: `*.customers.saasprovider.com`). A proxied `*.opencoop.be` with `<slug>.opencoop.be` as target fits that pattern. Points to keep:

1. The fallback origin must be an exact proxied hostname record. A wildcard cannot be the fallback origin itself.
2. The wildcard makes every unknown `x.opencoop.be` resolve to the origin. Unknown hosts must 404 in the app (section 3.1), and explicit records (`acc`, `api-acc`, `mcp-acc`, `api`, `docs`, `mcp`, `www`) keep priority.
3. Routing is by Host header, so a custom domain keeps working even if its alias slug were removed. Slug permanence (section 3.8) is a deliberate consistency and safety rule (no slug reuse, no confusion), not a technical must.
4. Universal SSL covers one level only (`*.opencoop.be`). acc already uses flat names (`acc`, `api-acc`, `mcp-acc`), and acc aliases need flat names too.
5. Hostname validation and DCV happen after the customer adds the CNAME. Cloudflare's pre-validation TXT is optional and only needed for a zero-downtime switch. It is separate from OpenCoop's own proof TXT (`_opencoop-challenge`).
6. Apex custom domains stay unsupported. Apex custom hostnames are a paid add-on on Enterprise only, and wildcard custom hostnames are Enterprise only too. v1 supports subdomains only.
7. Confirm all of this on acc with a test hostname before any prod coop (CD-12, #321).
8. **Per-environment origin (`custom_origin_server`).** acc and prod share the `opencoop.be` SaaS zone and its one fallback origin, and Caddy's catch-all for that origin is prod. The manual acc test (Dec 2026) showed it: a hostname created with only `hostname` and `ssl` landed on prod. The client now sends `custom_origin_server` on every create, from `CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER`. acc sets `acc.opencoop.be`. prod sets its own origin explicitly and does not rely on the fallback. The value must be a plain DNS name in the SaaS zone `opencoop.be`: no scheme, port, path or wildcard. With `CLOUDFLARE_SAAS_ENABLED=true` and no valid origin, the config counts as incomplete: every client call throws `CloudflareSaasConfigError` with no network call, and the custom domain routes answer 503 `CUSTOM_DOMAINS_UNAVAILABLE`. So no hostname is ever created without an origin. With the flag off, the origin is not read. On a create conflict (409), the lifecycle adopts the existing hostname only when its `custom_origin_server` equals this environment's origin; one with no origin or another origin belongs to the other environment or predates this rule, and removing the claim would delete it. `ssl.method` stays `http`. `custom_origin_server` is set at create time only; a hostname created before this change keeps the fallback origin until it is deleted and created again.
9. **A customer zone with its own wildcard Caddy site steals its hosts.** Caddy on fsn1 serves other sites besides OpenCoop. If one of them is a wildcard site for a customer's own zone (example: `*.toparum.com`), Caddy matches `leden.toparum.com` to that site before it reaches OpenCoop's any-Host site, so the custom host never gets to the app. This is a host routing limit, not an app bug. Fix it in Caddy (an explicit site for the custom host ahead of the wildcard, or drop the wildcard) before that coop registers a host under that zone. The app does **not** validate against it: the list of other sites on the host lives in the Caddyfile, not in OpenCoop config, and a hard-coded list of customer domains would be wrong as soon as that file changes. A reserved-parent list in a new env was considered and not added; it would only copy the Caddyfile by hand. Check the Caddyfile before you onboard a coop whose domain already has a site on fsn1.
10. **Test hostnames are public.** Every custom hostname gets a certificate, and every certificate is logged in Certificate Transparency logs, which scanners read within minutes. A test hostname on acc is therefore public as soon as its certificate is issued. Create a test hostname, verify it, and delete it (and its DNS records) in the same session. Use a neutral name that does not reveal a customer or a plan. This is a manual rule for people running tests. The app adds no automatic deleter: real customer claims keep only the existing rule that a claim not `ACTIVE` after 7 days is released (CD-9, #327).

Client:

- Typed client for the custom hostnames API (create, get, delete, list) with a hard feature flag (`CLOUDFLARE_SAAS_ENABLED`, default off) and an injectable HTTP layer.
- With the flag off the client throws a typed `FeatureDisabled` error and makes **no network call**. Tests run against a recorded fake. No live call exists in CI.
- Enabled, the client also needs `CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER` (point 8 above). `deploy/docker-compose.yml` passes the four `CLOUDFLARE_SAAS_*` variables to the api service only, with empty or `false` defaults, so an environment without them stays off. The web service never gets the token.
- Enabling it on the Cloudflare account (payment details, fallback origin) is an infra decision and is **not part of any code step**. Credentials are injected through the normal secret mechanism and never logged.

### 3.5 Plan gating

- Capability map by plan, enforced in the API and not only in the UI: `customDomain` and `hideBranding` are Professional only, with an explicit per-coop override column for pilots. The `<slug>.opencoop.be` alias uses the `customDomain` capability, so it is Pro only too.
- `hideBranding` defaults to off. The toggle stays off for every coop until the owner's legal read (CD-15, #322) is done.
- Builds on the pricing-switch / plan-limits PR. We do not start gating before it merges, to avoid conflicts. When a coop leaves Pro, the domain keeps serving for a grace period (aligned with the existing 14 day lapse behaviour), then is deactivated and the Cloudflare hostname deleted. The slug stays reserved, so the CNAME target stays valid if the coop returns to Pro.

### 3.6 White-label scope

Hide "Powered by OpenCoop" (public RSVP page, email and PDF footers), per-tenant favicon and page title, coop address instead of `noreply@opencoop.be` as calendar organizer when a sender domain is verified, logo and colours on login, register and dashboard. Legal pages keep naming Armlab BV as processor until the legal read says otherwise. The hide-branding toggle ships off and stays off until the legal read (CD-15) is done.

### 3.7 Admin UI

- Coop settings, "Domain" page (Pro only): enter the subdomain, see the CNAME record to add (always the current `<slug>.opencoop.be`) and OpenCoop's proof TXT record (`_opencoop-challenge`, with the coop's token), status (not configured, waiting for DNS, waiting for certificate, active, failed with reason), re-check, remove.
- Platform admin: list of all custom hosts with status and last check.

### 3.8 Slug permanence

- A slug is never released and never reused by another coop.
- A rename keeps the old slug as a permanent redirect and alias, so a CNAME to the old `<slug>.opencoop.be` keeps working.
- A slug history table stores every old slug. `oldSlug` is unique across all coops and is never reusable. Reserved-slug checks include retired slugs.
- When a coop is renamed or loses Pro, its CNAME target stays valid. The admin UI always shows the current target.

## 4. Migration and rollout

- **Schema:** purely additive migrations, nullable columns, no backfill, reversible by dropping the columns. No data loss.
- **Onboarding:** by default the coop sets `CNAME <their host> -> <slug>.opencoop.be` and adds OpenCoop's proof TXT record (`_opencoop-challenge`, our token). Cloudflare's pre-validation TXT is optional, only for a zero-downtime switch. The alias exists before the custom domain is registered.
- **No coop moves by default.** Existing coops stay on path URLs. A coop switches only when it has Pro and its admin configures a domain.
- **Order of exposure:** (1) refactor with no behaviour change, (2) schema and resolver dark, (3) per-host auth behind a flag, (4) pilot coop on acc with a test domain, (5) pilot on prod, (6) general availability for Pro.
- **Rollback:** every user-facing step is behind a flag. Turning the flag off makes custom hosts stop resolving while path URLs keep working.
- **Link policy:** after a host is active, only the login and register entry pages may redirect to it. Token links are never redirected.
- **Deploy gates:** steps that touch auth, billing or security settings get the owner a heads-up before merge and deploy, with independent review and green CI as usual.
- **Pre-cutover check: no `acc-*` slugs (#347).** A host `acc-<x>.opencoop.<zone>` is always read as the acc alias of slug `<x>`. A coop whose own slug starts with `acc-` therefore has no alias on prod (the host is refused there), and on acc that host names coop `<x>`, never the `acc-` coop. #341 refuses new `acc-*` slugs. Before each cutover (acc pilot, prod pilot, general availability), run read-only on that environment: `SELECT slug FROM coops WHERE slug LIKE 'acc-%' UNION SELECT slug FROM coop_slugs WHERE slug LIKE 'acc-%';`. It must return no rows; on 2 Dec 2026 it returned none on prod and acc. If it returns a row, stop and rename that coop first.
- **Pre-cutover check: `FRONTEND_URL`.** The alias environment comes from `FRONTEND_URL` (section 3.1.1). acc must have `https://acc.opencoop.be` and prod `https://opencoop.be`; any other value makes the API accept both alias forms.

## 5. Steps and dependencies

Every step has a GitHub issue (labels `custom-domains`; auth steps also `auth-sensitive`; infra and legal also `needs-owner-ok` where an owner decision is needed).

| Step  | Issue | What                                                                                                                                                                                                         | Depends on                             | Extra labels             |
| ----- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- | ------------------------ |
| CD-1  | #317  | URL service replacing global `FRONTEND_URL`, no behaviour change                                                                                                                                             | none                                   | auth-sensitive           |
| CD-2  | #318  | Reserved slugs and prefixes, including retired slugs; clash check                                                                                                                                            | #319 (slug history table)              | -                        |
| CD-3  | #319  | Schema for custom domain and alias, plus slug history table (`oldSlug` unique across all coops, never reusable) (additive)                                                                                   | none                                   | -                        |
| CD-4  | #320  | Plan capabilities `customDomain` (also gates the alias), `hideBranding` (default off)                                                                                                                        | pricing-switch / plan-limits PR merged | auth-sensitive (billing) |
| CD-5  | #323  | Host-to-coop resolver, Redis cache, Next middleware, cross-tenant tests. Acceptance: `/hosts/resolve` is not public (shared-secret header, or reachable only from the web container and not routed by Caddy) | #317 #318 #319                         | auth-sensitive           |
| CD-6  | #326  | Per-host passkey RP ID and origin, CORS allowlist                                                                                                                                                            | #317 #323                              | auth-sensitive           |
| CD-7  | #329  | Google and Apple OAuth relay via opencoop.be                                                                                                                                                                 | #323 #326                              | auth-sensitive           |
| CD-8  | #324  | Cloudflare for SaaS client behind a flag, no live calls                                                                                                                                                      | #319                                   | -                        |
| CD-9  | #327  | Custom domain lifecycle: register, DNS proof, poll, demote, delete, audit; CNAME target stays valid on rename or lost Pro                                                                                    | #319 #320 #324 #328 (live: #321)       | -                        |
| CD-10 | #330  | Admin UI for domain status, shows the current CNAME target                                                                                                                                                   | #327 #323                              | -                        |
| CD-11 | #325  | Hide branding, white-label details; toggle ships off                                                                                                                                                         | #320; toggle stays off until #322      | -                        |
| CD-12 | #321  | Infra: proxied wildcard `*.opencoop.be`, exact fallback origin record (e.g. `proxy-fallback.opencoop.be`), any-Host, Cloudflare for SaaS enablement, acc test hostname first                                 | none in code                           | infra, needs-owner-ok    |
| CD-13 | #328  | `<coop>.opencoop.be` alias, Pro only; CNAME target for the custom domain                                                                                                                                     | #320 #323 #326 #321                    | -                        |
| CD-14 | #331  | Docs (onboarding: `CNAME <their host> -> <slug>.opencoop.be`), pricing page, FAQ copy                                                                                                                        | #327 #325 #322                         | needs-owner-ok           |
| CD-15 | #322  | Legal read by the owner: DPA, privacy, AGPL notices                                                                                                                                                          | none                                   | needs-owner-ok           |
| CD-16 | #332  | Pilot rollout, migration playbook, rollback                                                                                                                                                                  | all                                    | needs-owner-ok           |

Critical path: #317 -> #323 -> #326 -> #329. Second chain: #319 + #320 + #324 + #328 -> #327 -> #330. #328 (alias) is a prerequisite of #327 because the alias is the CNAME target; #328 itself needs #320 (the alias is Pro only, gated by the `customDomain` capability), #323, #326 and #321. #318 needs #319, because retired slugs come from the slug history table. Independent starts: #317 and #319. CD-1 is implemented first because everything else builds on it and it changes no behaviour.

## 6. Open questions

1. Cloudflare plan of the `opencoop.be` zone, and approval to add payment details for Cloudflare for SaaS (the first 100 hostnames are included, then a per-hostname fee). Owner decision, infra executes.
2. The origin behind `leden.bronsgroen.be`: its proxied Cloudflare record returns HTTP 525 and nobody has identified the origin. Infra checks it before the pilot cutover.

Resolved:

- Brevo sender-domain cap: Brevo's published quota table (help.brevo.com, 'What are the different quotas applied in Brevo') lists no maximum number of sender domains per account, and the API exposes create/list/delete/authenticate domain endpoints without a documented limit. Treated as no practical cap at our size; not confirmed by Brevo support. Re-check if a coop is refused when adding a domain.
