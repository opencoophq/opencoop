# Custom domains and white label for OpenCoop Pro: design decision and implementation plan

- Status: accepted direction, implementation starting (2 Dec 2026, Europe/Brussels)
- Decision owner: the product owner. Written by the engineering agent from the architecture assessment of the same day.
- Tracking: epic issue #316 (labels `custom-domains`, `epic`).
- Related: `docs/sender-domain.md` (per-coop sender domain, already built), `docs/plans/2026-10-05-charge-cards-plan.md` (format reference).

## 1. Decision

1. **Pro coops get their own domain** for a full white-label portal. Example: `leden.example-coop.be`. It is **included in the Professional plan**, no extra price.
2. **Model.** The coop adds a CNAME for its own subdomain to a fixed target (for example `custom.opencoop.be`). OpenCoop registers the hostname through the **Cloudflare for SaaS custom hostnames API**. Certificate validation is HTTP DCV once the CNAME is live. TXT validation is only used for pre-validation (zero-downtime switch). The app maps the request host to a coop.
3. **`<coop>.opencoop.be` is an optional alias** on the same plumbing. It is not a replacement and nobody is forced to move.
4. **`opencoop.be/<locale>/<coopSlug>/...` keeps working forever.** Those URLs are in sent mail and on coop websites. They are the permanent fallback, and token links (magic link, RSVP, invites) are never redirected away.
5. **Subdomains only.** Apex domains are not supported (Cloudflare for SaaS needs an add-on for them).
6. **One custom domain per coop in v1.**
7. **Not in scope:** MCP and API hosts (`mcp.`, `api.opencoop.be` stay platform hosts), per-coop API hosts, Caddy on-demand TLS (rejected: bypasses the Cloudflare proxy and exposes the origin).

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

- New additive columns on `Coop`: `customDomain` (unique, nullable), `customDomainStatus`, `customDomainCheckedAt`, `customDomainProofToken`, `customDomainCfId`, `customDomainRevision`, plus `aliasEnabled` for `<slug>.opencoop.be`. A separate `CoopHost` table is the alternative if we later allow more than one host; v1 keeps it on `Coop`.
- Only a host with status `ACTIVE` (hostname active, certificate active, DNS proof current) resolves. Everything else behaves as an unknown host.
- Resolver: `GET /hosts/resolve?host=...` (internal, not public enumeration) used by the Next middleware, cached in Redis with a short TTL and explicit invalidation on status change. Unknown host returns 404 and never falls back to a default coop.
- The platform hosts (`opencoop.be`, `acc.opencoop.be`, `docs.`, `api.`, `mcp.`, `www.`) are never resolvable as tenants.
- Reserved slugs and prefixes are extended so a coop slug can never collide with a platform hostname (`acc`, `acc-*`, `api`, `api-*`, `mcp`, `mcp-*`, `docs`, `www`, `mail`, `app`, `custom`, `customers`, `nieuws`).

### 3.2 URL builder (the main refactor)

One injectable service replaces every `process.env.FRONTEND_URL` read:

- `platformBaseUrl()`: `FRONTEND_URL`, normalised. Used for platform-level mail and OAuth relay.
- `forCoop(coop)` and `link(coop, path)`: the coop's active host when it has one, else the platform URL plus the existing `/<locale>/<slug>` path shape.
- `allowedOrigins()`: platform origin plus all active coop hosts (CORS).
- `relyingParty(host)`: RP ID and origin for WebAuthn, validated against the host table.
  Background jobs have no request, so the builder reads the coop row, never the request host.
  Step 1 ships this with no behaviour change: `forCoop` always returns the platform URL.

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

### 3.4 Cloudflare for SaaS client

- Typed client for the custom hostnames API (create, get, delete, list) with a hard feature flag (`CLOUDFLARE_SAAS_ENABLED`, default off) and an injectable HTTP layer.
- With the flag off the client throws a typed `FeatureDisabled` error and makes **no network call**. Tests run against a recorded fake. No live call exists in CI.
- Enabling it on the Cloudflare account (payment details, fallback origin) is an infra decision and is **not part of any code step**. Credentials are injected through the normal secret mechanism and never logged.

### 3.5 Plan gating

- Capability map by plan, enforced in the API and not only in the UI: `customDomain` and `hideBranding` are Professional only, with an explicit per-coop override column for pilots.
- Builds on the pricing-switch / plan-limits PR. We do not start gating before it merges, to avoid conflicts. When a coop leaves Pro, the domain keeps serving for a grace period (aligned with the existing 14 day lapse behaviour), then is deactivated and the Cloudflare hostname deleted.

### 3.6 White-label scope

Hide "Powered by OpenCoop" (public RSVP page, email and PDF footers), per-tenant favicon and page title, coop address instead of `noreply@opencoop.be` as calendar organizer when a sender domain is verified, logo and colours on login, register and dashboard. Legal pages keep naming Armlab BV as processor until the legal read says otherwise.

### 3.7 Admin UI

- Coop settings, "Domain" page (Pro only): enter the subdomain, see the CNAME and TXT records to add, status (not configured, waiting for DNS, waiting for certificate, active, failed with reason), re-check, remove.
- Platform admin: list of all custom hosts with status and last check.

## 4. Migration and rollout

- **Schema:** purely additive migrations, nullable columns, no backfill, reversible by dropping the columns. No data loss.
- **No coop moves by default.** Existing coops stay on path URLs. A coop switches only when it has Pro and its admin configures a domain.
- **Order of exposure:** (1) refactor with no behaviour change, (2) schema and resolver dark, (3) per-host auth behind a flag, (4) pilot coop on acc with a test domain, (5) pilot on prod, (6) general availability for Pro.
- **Rollback:** every user-facing step is behind a flag. Turning the flag off makes custom hosts stop resolving while path URLs keep working.
- **Link policy:** after a host is active, only the login and register entry pages may redirect to it. Token links are never redirected.
- **Deploy gates:** steps that touch auth, billing or security settings get the owner a heads-up before merge and deploy, with independent review and green CI as usual.

## 5. Steps and dependencies

Every step has a GitHub issue (labels `custom-domains`; auth steps also `auth-sensitive`; infra and legal also `needs-owner-ok` where an owner decision is needed).

| Step  | Issue | What                                                                           | Depends on                             | Extra labels             |
| ----- | ----- | ------------------------------------------------------------------------------ | -------------------------------------- | ------------------------ |
| CD-1  | #317  | URL service replacing global `FRONTEND_URL`, no behaviour change               | none                                   | auth-sensitive           |
| CD-2  | #318  | Reserved slugs and prefixes, clash check                                       | none                                   | -                        |
| CD-3  | #319  | Schema for custom domain and alias (additive)                                  | none                                   | -                        |
| CD-4  | #320  | Plan capabilities `customDomain`, `hideBranding`                               | pricing-switch / plan-limits PR merged | auth-sensitive (billing) |
| CD-5  | #323  | Host-to-coop resolver, Redis cache, Next middleware, cross-tenant tests        | #317 #318 #319                         | auth-sensitive           |
| CD-6  | #326  | Per-host passkey RP ID and origin, CORS allowlist                              | #317 #323                              | auth-sensitive           |
| CD-7  | #329  | Google and Apple OAuth relay via opencoop.be                                   | #323 #326                              | auth-sensitive           |
| CD-8  | #324  | Cloudflare for SaaS client behind a flag, no live calls                        | #319                                   | -                        |
| CD-9  | #327  | Custom domain lifecycle: register, DNS proof, poll, demote, delete, audit      | #319 #320 #324 (live: #321)            | -                        |
| CD-10 | #330  | Admin UI for domain status                                                     | #327 #323                              | -                        |
| CD-11 | #325  | Hide branding, white-label details                                             | #320 (full variant: #322)              | -                        |
| CD-12 | #321  | Infra: CNAME target, fallback origin, any-Host, Cloudflare for SaaS enablement | none in code                           | infra, needs-owner-ok    |
| CD-13 | #328  | Optional `<coop>.opencoop.be` alias                                            | #323 #326 #321                         | -                        |
| CD-14 | #331  | Docs, pricing page, FAQ copy                                                   | #327 #325 #322                         | needs-owner-ok           |
| CD-15 | #322  | Legal read: DPA, privacy, AGPL notices                                         | none                                   | needs-owner-ok           |
| CD-16 | #332  | Pilot rollout, migration playbook, rollback                                    | all                                    | needs-owner-ok           |

Critical path: #317 -> #323 -> #326 -> #329. Second chain: #319 + #320 + #324 -> #327 -> #330. Independent starts: #317, #318, #319. Step CD-1 is implemented first because everything else builds on it and it changes no behaviour.

## 6. Open questions

1. Cloudflare plan of the `opencoop.be` zone, and approval to add payment details for Cloudflare for SaaS (the first 100 hostnames are included, then a per-hostname fee). Owner decision, infra executes.
2. Name of the CNAME target (`custom.opencoop.be` vs `customers.opencoop.be`) and whether it is a proxied record to the origin. Infra to confirm together with the Caddy any-Host setup.
3. Which pilot coop and which domain name goes first.
4. Brevo cap on sender domains per account.
5. Legal read on DPA, privacy and AGPL notices when "OpenCoop" is hidden everywhere.
6. Whether `<coop>.opencoop.be` aliases are on by default for every coop or only for Pro.
