# Changelog

All notable changes to OpenCoop are documented in this file.

## Versioning scheme

As of July 2026, OpenCoop uses **CalVer** with the scheme `vYYYY.WW.MICRO`:
ISO week-year, ISO week number (zero-padded), and a per-week release counter
starting at 0. Example: `v2026.30.0` is the first release of week 30 of 2026,
`v2026.30.1` the second. Generate the prefix with `date +v%G.%V.` (always `%G`,
never `%Y` — they differ around New Year). Tags keep the `v` prefix; a `v*` tag
still triggers the production deploy. Changelog entries below stay dated by
calendar day — the week tag is an internal build id.

Releases up to and including `v0.9.0` predate this scheme and keep their
original SemVer-style tags.

## [Unreleased]

### Added

- **Charge-card shipping contact for `canManageChargeCards` (#404).** The admin charge-card list now shows, per card, the member's phone and address as stored on the shareholder, next to name, email and member number. Nothing else from the member profile. An admin with **Laadpassen beheren** sees this contact even without `canViewPII`, so a role without shareholder or register access can send out cards. `canViewChargeCards` or `canManageShareholders` alone still get the masked row (phone and address hidden). `canManageChargeCards` opens no shareholder or register route. The default Admin role of a new coop now has the permission; existing roles are not changed, so a coop admin switches it on under Team → Rollen. The toggle label now mentions the shipping contact. No migration.
- **Internal notes per shareholder (backend).** Coop admins with **Manage shareholders** and **View personal information** can list and add plain-text notes (max 4000 characters) on a shareholder: `GET/POST /admin/coops/:coopId/shareholders/:shareholderId/notes`, `PATCH/DELETE …/notes/:noteId`. Only the author, or an admin with **Manage admins**, can edit or delete a note. Delete is soft. Create, edit and delete are written to the audit log, including the previous text. Notes never reach the shareholder: the member responses of `/auth/me` and the profile update now pass an explicit allowlist instead of the whole database row. New MCP tools `list_shareholder_notes` and `add_shareholder_note` need a read & write key, also for reading. The `--pseudonymise-shareholder` erasure job now also deletes the member's notes and blanks their text in the audit log. The table `shareholder_notes` is the first one with forced row level security (ADR 0001). The dashboard UI follows. Contract: `docs/api/shareholder-notes.md`.
- **Read-only credentials for the public demo logins (TE-32).** The three demo accounts on `/demo` (`admin@zonnecooperatie.be`, `jan.peeters@email.be`, `els.devos@email.be`) can no longer change their password, request or use a password reset, change their login email, set up or change two-factor authentication or recovery codes, add, rename or delete passkeys, or create, revoke or regenerate API keys. The API answers 403 with code `DEMO_ACCOUNT_READ_ONLY` ("Demo account credentials cannot be modified"); normal accounts are unchanged. The settings screens disable those controls for a demo account and say why, in all four languages. `GET /auth/me` now returns `isDemo`.
- **Day and Night in the logged-in app (TE-34 Slice B).** Every dashboard page now sits in the new app shell: a 56px icon rail with the 36x36 Day/Night toggle, coop switcher and account menu; a contextual sidebar per section; a top bar with breadcrumb, Cmd+K search and the page actions (one filled primary); a 320px detail inspector (slide-over below 1280px, bottom sheet on phones); a status bar with the coop and Ponto sync; and on phones a bottom tab bar with a Meer sheet. Cmd+K (Ctrl K on Windows) finds pages, shareholders and commands. Keyboard: G then A, D or I, J and K for rows, `[` for the sidebar, Shift+T for the theme, `?` for the shortcuts. Shareholders, dividends, bank import, transactions, the overview and meetings use the new KPI strip, status pills, tables and inspector; bank lines can be linked in one click with undo. The theme stays one preference (`oc-theme`) that follows the device setting until someone picks Day or Night. Routes, data and permissions are unchanged. Notes: `docs/app-shell.md`.

- **Homepage Day and Night.** The localized homepage now has a compact theme switch, a mobile menu, new branding and a fictional dividend preview.

- **Day and Night on every public page, with the new logo (TE-34 Slice A).** Pricing, demo, migration, contact, feature requests, guides, newsletter pages, privacy, terms and DPA now use the homepage header, footer, type and colours. Login, registration, password reset, magic link, email verification, OAuth, onboarding, invitations and the 404 and error pages use a focused shell with the new logo and the theme switch. White-label coop pages (login, registration, claim, charge card, volunteers, meeting RSVP and kiosk) get the same palette and switch without OpenCoop branding. The old building icon is gone: the login card shows the new mark, `logo.png` and `logo-icon.png` now hold the new logo, and every page links the new favicons, web manifest and share image. Appearance is now one preference for the whole app (`oc-theme`): it follows the browser setting until someone picks Day or Night, and it applies before first paint on every page. A dashboard choice saved under the old key carries over once. The `?theme=` preview parameter on the homepage is gone.

- **Volunteer tag `ambassador`.** The sign-up form now translates the tag `ambassador`: nl and fr "Ambassadeur", de "Botschafter", en "Ambassador". Like `board`, it is not in the defaults; a coop shows it only after adding the tag. `list_volunteer_interests`, `update_volunteer_interests` and `update_coop_settings` describe it as a known tag. Tags have labels only, no description.

- **Per-environment origin for custom hostnames (#316).** The Cloudflare for SaaS client now sends `custom_origin_server` on every new custom hostname, from the new `CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER` (acc: `acc.opencoop.be`; prod sets its own origin explicitly). Before, a hostname created on acc landed on the zone's fallback origin, which is prod. The value must be a plain host in the `opencoop.be` zone. On a create conflict, the lifecycle adopts an existing hostname only when it has this environment's origin. With `CLOUDFLARE_SAAS_ENABLED=true` and no valid origin, the config is incomplete: the client makes no call and the custom domain routes answer 503 `CUSTOM_DOMAINS_UNAVAILABLE`, so no hostname is created without an origin. `deploy/docker-compose.yml` now passes `CLOUDFLARE_SAAS_ENABLED` (default `false`), `CLOUDFLARE_SAAS_ZONE_ID`, `CLOUDFLARE_SAAS_API_TOKEN` and `CLOUDFLARE_SAAS_CUSTOM_ORIGIN_SERVER` (default empty) to the api service only. The design doc now covers the wildcard Caddy site limit for customer zones and the rule that test hostnames are deleted promptly because certificates show up in CT logs.

- **Payment step after a share purchase: copy rows on phones, QR in the email (EE-85).** The public registration confirmation and the two member dialogs on `/dashboard/shares` (buy success, awaiting payment) now use one shared `PaymentDetails` component. It shows the EPC-QR with the beneficiary, IBAN, amount and OGM under it, and each of the four rows has a copy button with a "Gekopieerd" confirmation. A phone does not get the QR, and no toggle offers it: the Tailwind variant `phone` (`(hover: none) and (pointer: coarse) and (max-width: 767px), (hover: none) and (pointer: coarse) and (max-height: 500px)`) hides it. Detection is CSS only, no user agent. A phone shows a hint that the QR is in the confirmation email only when the API queued that email for this purchase (new response field `confirmationEmailQueued` on the public register and member buy endpoints); the awaiting-payment dialog never shows the hint. Without an IBAN the component shows no QR, no scan caption, no hint and no IBAN row. The `share-purchase` email now carries the EPC-QR as an inline PNG (`cid:epc-qr@opencoop`) above the payment details, for nodemailer (`cid`) and Microsoft Graph (`isInline`, `contentId`). The email has no QR when the IBAN or amount is missing, and a QR failure still sends the email. New copy keys, with Olaf's final text: web `payments.qrInEmailHint`, email `share-purchase.qrCaption` and `share-purchase.qrAlt`. The Dutch `share-purchase` email and `registration.scanDesktopHint` now use the formal "u". Removed the unused web key `registration.showQrCode`.

- **Billing country, VAT number and EU reverse charge at checkout (#351).** Before Stripe Checkout opens, the billing page asks for the billing country (prefilled from the coop) and an optional VAT number (prefilled from the coop's VAT number). The API checks the number's shape and, outside Belgium, asks VIES (the European Commission's free VAT check). A Belgian customer pays 21% BTW. An EU customer outside Belgium with a VIES-valid number gets reverse charge: the 0% rate from the new `STRIPE_REVERSE_CHARGE_TAX_RATE_ID`, `tax_exempt: reverse`, and an invoice custom field and footer that say "Reverse charge / BTW verlegd / Autoliquidation / Steuerschuldnerschaft des Leistungsempfängers" (art. 196, Directive 2006/112/EC). An EU customer without a valid number pays 21%. A country outside the EU is refused with 422 `BILLING_COUNTRY_NOT_SUPPORTED` and logged. A malformed or rejected number answers 400 `VAT_NUMBER_INVALID`; VIES down answers 503 `VAT_CHECK_UNAVAILABLE`. The Stripe customer now gets the coop name, address and VAT ID before checkout, and Checkout requires a billing address, collects tax IDs and saves both on the customer (`customer_update`). The webhook logs a warning when the Checkout billing country differs from the country the VAT was decided for. Stripe Tax stays off. FREE and invoiced coops still cannot start a checkout. The dashboard copy (labels, hints and error texts in NL, EN, FR, DE) is the final text from marketing.
- **Trial billing and failed payments (#352, #353, #354, #355, #356).** A coop that subscribes while more than 48 hours of trial remain keeps those days: checkout sends `subscription_data.trial_end`, Stripe stores the card and charges at the end of the trial. Stripe `trialing` is now stored as `ACTIVE`, so a coop that paid during the trial stays writable; `TRIALING` means only the checkout placeholder. A daily cron (09:00 Europe/Brussels) emails every admin of an unpaid Stripe trial coop 7 days before, 1 day before and on the day the trial ends, with a link to Billing. Each reminder goes out at most once per coop (migration `20261203090000_trial_reminders`, table `trial_reminders`). FREE, invoiced and demo coops get none. A failed renewal (`PAST_DUE`) keeps the coop writable for 14 days after `lapsedAt`; `UNPAID`, `CANCELED` and `INCOMPLETE` get no grace. The dashboard shows a payment-failed banner with a button to the Stripe portal, and Billing shows a Fix payment button. Checkout answers 409 when the coop already has a Stripe subscription that is not canceled; the Subscribe card shows only without a subscription, after cancellation, or for the placeholder. New `POST /admin/coops/:coopId/billing/upgrade` moves an active Essentials subscription to Professional in the same period with a prorated invoice; the plan follows through the existing `customer.subscription.updated` webhook. No downgrade. New copy in NL/EN/FR/DE is final copy from Olaf; FAQ 5, `subscribeDescription` and `checkoutSuccess` now explain the 48-hour rule instead of saying payment always starts at once. A declined upgrade now shows its error on the billing page.

- **Custom domain lifecycle behind two flags (CD-9, #327).** A coop admin with `canManageSettings` on a Pro coop with the alias switched on can register one custom host (`/admin/coops/:coopId/custom-domain`: GET, PUT, POST `check`, DELETE), sees the `CNAME <host> -> <slug>.opencoop.be` and `_opencoop-challenge` TXT records to add, and checks or removes it from a new card in coop settings. Status follows the Cloudflare hostname, certificate and TXT proof (`PENDING_DNS`, `PENDING_CERT`, `ACTIVE`, `FAILED`), with a compare-and-swap on `customDomainRevision`. A claim that is not `ACTIVE` for 7 days is released (migration `20261202150000_custom_domain_pending_since`). A scheduler rechecks pending claims every 30 minutes and all claims nightly. Every change writes an audit entry and clears the host resolver cache. Everything answers 404 and does nothing unless `CUSTOM_DOMAINS_ENABLED` and `CLOUDFLARE_SAAS_ENABLED` are both `true`. Coop create and update responses no longer return the custom domain internals. `forCoop()` now also requires an active Pro coop, like the resolver.

- **EU reverse charge needs a system-admin approval (#366).** VIES proves that a VAT number exists, not that it belongs to the coop. A non-Belgian EU checkout with a VIES-valid number now gets reverse charge (0%) only when a system admin approved that exact normalised number for the coop. Otherwise the checkout pays 21% Belgian VAT, like an EU customer without a number, with the new treatment `EU_PENDING_APPROVAL`, and the coop records the number as a request. VIES still runs on every checkout, also for an approved number. New `PUT` and `DELETE /system/coops/:id/reverse-charge-approval` (SYSTEM_ADMIN only, no VIES call); the system coops page shows the requested and approved number with Approve and Revoke buttons, and the billing page explains the 21% while approval is pending (NL, EN, FR, DE). Open Stripe subscriptions keep their tax rate. Migration `20261203120000_coop_reverse_charge_approval` adds five nullable columns to `coops`; existing coops start unapproved.

### Changed

- **Feedback lives in the app rail.** In the logged-in app the floating feedback button at the bottom right is gone. Desktop and tablet show a feedback icon in the bottom group of the rail, above the settings gear; on phones the Meer sheet has a Feedback item. Both open the same form as before. The Dutch form text now uses u.

- **Compact language choice in the account menu.** The account menu in the app rail no longer has a Taal section with four rows. One small row at the bottom shows NL EN FR DE, the active language underlined, like Energy Fleet. Each code is a menu item with the full language name as its label, reachable with the arrow keys, and 44px wide and tall on touch screens. Switching language works as before. The Meer sheet on phones is unchanged.

- **Logo B.** The OpenCoop logo is now logo B, a ring of four segments in two blues. It replaces the two interlocking rings in the site header and footer, the app rail and mobile top bar, the login and registration cards, the favicon, the Apple touch icon, the PWA and app icons, the share image, and the `logo.png` / `logo-icon.png` files for email clients. Only the logo changed; text and layout stay the same.

- **Node 24 LTS, pinned by digest (TE-32).** The api, web, docs and migrate images now build `FROM node:24-alpine@sha256:<digest>` instead of the floating `node:20-alpine` (Node 20 reaches end of life in April 2026). CI reads the version from `.nvmrc` (now `24`) and `package.json` requires Node >= 24. Dependabot keeps the digest current and no longer proposes a new Node major; the next LTS move is by hand.

- **Bronsgroen assets removed from the repo (TE-32).** `uploads/signatures/bronsgroen-signature.png` and `packages/database/scripts/bronsgroen-volunteer-board.sql` are gone from the tree. The certificate signature is served from the `api_uploads` volume, never from the repo. `.gitignore` no longer lets signature images into git.

- **Platform mail From is now `OpenCoop <noreply@mail.opencoop.be>` (AP-01).** The root domain `opencoop.be` is for human mail only; transactional platform mail goes from the Brevo-authenticated `mail.` subdomain. Mail sent as OpenCoop itself (no coop, no sender name) now carries Reply-To `support@opencoop.be`, configurable with the new optional `SMTP_REPLY_TO`. Coop mail through the platform relay keeps the coop's name and the coop's email as Reply-To; only the address domain changes. A verified coop sender domain, a coop's own SMTP server and Microsoft Graph are unchanged. `SMTP_FROM` still overrides the default: an environment that sets it explicitly keeps its value. `deploy/docker-compose.yml` passes `SMTP_REPLY_TO` to the api service. See `docs/sender-domain.md`.

### Fixed

- **Dashboard opened zoomed in on iPhone after login.** The login and other form fields were 14px. iOS Safari zooms in when a field under 16px gets focus (the login email field autofocuses), and the client-side redirect to the dashboard kept that zoom: labels, KPIs, the period tabs and the cookie banner were cut off until a reload. `Input`, `Textarea` and the claim page's date field are now 16px on phones and 14px from 640px up. E2E: form fields on the login and register pages and the admin dashboard are at least 16px at 390px, and the page and cookie banner fit the screen.

- **The shareholder list showed shares that were already sold or transferred.** `list_shareholders` and the admin shareholder list summed the quantity of every ACTIVE/COMPLETED buy and ignored sells, so a member who bought 1 share and transferred it showed 1 share with status INACTIVE. The list now uses the same rule as the shareholder detail page: per held buy, the paid shares minus the shares committed to sells (pending or completed). One shared helper computes this for the list, the detail page and the minors view. Behaviour change: a partly paid buy now counts only its paid shares in the list, as it already did on the detail page.
- **Two sales of the same shares at the same moment could both succeed.** `createSell` (admin, MCP `sell_shares_for_shareholder`, member self-service) and `createTransfer` (admin, MCP `create_transfer`, channels) checked available shares outside a transaction, so two requests, or one of them and `transfer_shares`, could sell more shares than the buy held. Both now lock the shareholder rows in one transaction, in the same order as `transfer_shares`, re-check available shares and the EcoPower minimum inside it, and only then write. Error messages and the side effects after commit (status recompute, admin notification) are unchanged.
- **Index on `registrations.sellsRegistrationId`.** Holdings and availability checks filter sells by this column, and the availability check now runs under a row lock. Requires migration `20261117090000_registrations_sells_index` (one index, no data change).
- **Cross-tenant ids in three admin writes (TE-32).** `POST /admin/coops/:coopId/conversations` and `POST .../conversations/:conversationId/messages` (MCP `create_conversation`, `reply_to_conversation`) now refuse an `existingDocumentIds` entry that is not a document of one of the coop's shareholders: 404 "Document not found", nothing written. `PUT /admin/coops/:coopId/shareholders/:id` (MCP `update_shareholder`) refuses a `registeredByUserId` that is not the user or guardian of one of the coop's shareholders: 400 "Parent/guardian user not found", the same answer as an unknown id. The cross-tenant contract test has no known findings left.
- **Reverse-charge revoke follow-ups (#366, #372).** Revoking a reverse-charge approval now expires the coop's open Stripe Checkout sessions that carry `vatTreatment: REVERSE_CHARGE`, after the approval is cleared; 21% and pending sessions stay open, and a failed expire is logged without undoing the revoke. Approve and revoke each write a `Coop` `UPDATE` audit row, in the same transaction as the change, with the old and new `reverseChargeApprovedVat`, `reverseChargeApprovedAt` and `reverseChargeApprovedById`, so the previous approver stays visible after a revoke. A checkout that is being created at the moment of the revoke can still open at 0%. The system-admin Approve and Revoke buttons, confirm texts and requested/approved lines are now translated (NL, EN, FR, DE).
- **Onboarding is refused on a coop host (#367, #316).** `POST /auth/onboarding` creates a new user and a new coop. On a coop custom domain or alias it minted an unscoped session that did not work on that host. It now answers 403 `ONBOARDING_ON_PLATFORM_ONLY` before it reads or writes anything, so no partial account is left. The scope comes from the `Host` header only, as for login. Sign-up stays on the platform host, where nothing changes: new user, new coop, unscoped session, and 409 for a taken e-mail or slug. With `CUSTOM_DOMAINS_ENABLED` not exactly `true`, nothing changes.
- **OAuth relay host checks and prefill URL (#316, follow-up to #350).** The OAuth buttons and `/oauth-callback` now treat the `FRONTEND_URL` host as a platform host, as the middleware does. The new `PlatformHostsProvider` reads it per request (`connection()`) and hands it to the browser, because `FRONTEND_URL` is a server-only runtime value. Before, a non-default `FRONTEND_URL` host started a relay the API refused, and its callback refused the platform `data` and `mfaToken` params. The `(auth)` routes and the coop and demo login and register pages now render per request. `POST /auth/oauth/relay/confirm` builds the prefill redirect with `URL`, so a prefill path with its own query or hash keeps both and gets one `?`, with the params before the `#`. `/oauth-callback` strips `?relay=` once more after hydration and on every outcome that keeps the user on the page, never after the login navigation starts, so Next's router cannot write the used code back into the address bar.
- **Host resolver cache follows billing changes and cannot keep a stale result (#347).** The Stripe webhooks that change a subscription or plan (checkout completed and its async results, invoice paid, invoice failed, subscription updated, subscription deleted) now clear the coop's cached hosts after the write, so a lapse or recovery applies at once instead of after up to 60 s. A failed clear is logged without values and never fails the webhook. A trial end and the end of the 14-day `PAST_DUE` grace have no event and keep the TTL bound (up to 60 s, a recovery after at most 15 s). The cache now tags each entry with a per-host generation that every invalidation replaces, so a resolve that read the database before a change can no longer write its stale result back after the clear. Cache keys moved to `host-resolve:v2:`. On prod the resolver now refuses `acc-<slug>.opencoop.<zone>` hosts and on acc it refuses plain `<slug>.opencoop.<zone>` hosts (environment read from `FRONTEND_URL`; local and CI accept both, as before), so a coop slug starting with `acc-` can no longer be shadowed by another coop's acc alias. No code renames a slug or deactivates a coop today; the design doc and `retireSlug` now say such a writer must clear the cache. With `CUSTOM_DOMAINS_ENABLED` off nothing reads the resolver, so nothing changes for users; the webhooks still clear the unused keys (one coop read and a few Redis writes each), as `PUT /system/coops/:id/billing` already did.
- **A late `invoice.payment_failed` no longer undoes a recovered subscription.** When Stripe still calls the subscription active, the webhook stores `PAST_DUE` only if a fresh read of the invoice shows it unpaid (not `paid` or `void`) and it is still the subscription's `latest_invoice`. A failure delivered after the customer paid, or for an older invoice, keeps the row `ACTIVE` with no lapse. If the invoice read fails, the webhook errors and Stripe retries.
- **Stripe webhook hardening and billing page (#357, #358).** `checkout.session.completed` stores the mapped Stripe subscription status instead of `ACTIVE`. Stripe's subscription status is the only source of truth in every handler. `checkout.session.async_payment_succeeded` re-syncs the status; `async_payment_failed` stores `PAST_DUE` with the 14-day grace. Stripe `incomplete_expired` now maps to `CANCELED`, so such a coop can subscribe again. The coop plan changes only when the result is `ACTIVE`. The checkout handler upserts the subscription row, so a missing row no longer answers 500. `customer.subscription.updated`, `invoice.paid` and `invoice.payment_failed` read the subscription fresh from Stripe, so a late event cannot overwrite a newer state: a late invoice on a canceled subscription keeps it `CANCELED`. A re-subscribe clears the old cancel flags. `invoice.payment_action_required` (3-D Secure renewal) emails every coop admin a link to confirm the payment; FREE, invoiced and demo coops get none. The link is Stripe's hosted invoice page; without one it opens Billing with `?action=confirm-payment`, which calls the new `POST /admin/coops/:coopId/billing/confirm-payment` (`canManageSettings`) and redirects to the newest open invoice's hosted page, or to the Stripe portal when there is none. Each Stripe event id runs once: a Redis marker holds a run for 120 seconds (a parallel delivery gets 409, so Stripe retries), then marks the event done for 7 days. A failed run releases the marker; Redis errors fail open. A new checkout asks Stripe for the customer's subscriptions, answers 409 if one is live, and expires every open checkout session, so two paid checkouts can no longer create two subscriptions; the webhook also refuses to overwrite a different live subscription and reports it to Sentry. POST `checkout`, `portal` and `upgrade` now require `canManageSettings`. Billing hides the trial line and badge when the subscription is `ACTIVE` (also a paid Stripe trial). After a checkout it shows "processing" and polls for up to 20 seconds until the subscription is `ACTIVE` before it shows success. Admins without `canManageSettings` see the status but no billing actions. New copy (the payment-action email and three Billing lines) is Olaf's final text in NL/EN/FR/DE. **After merge:** add `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed` and `invoice.payment_action_required` to the live Stripe webhook endpoint.

- **Custom domain lifecycle follow-ups (CD-9, #327).** An expired claim is now released before the recheck calls Cloudflare, so a claim whose Cloudflare calls keep failing is still released. A failed create, or a Cloudflare 409 with no match, now records the check time, so a failing claim no longer stays first in the scheduler batch. A release that loses a race forgets the deleted Cloudflare id, so the next check creates the hostname again. A host cache failure after a committed change no longer answers 500. DELETE is rate-limited like PUT. Coop create and update now return the admin settings shape (an explicit column list) instead of the whole row minus a list of private columns. The custom domain card keeps showing the DNS records when the domain is active, with a note that they must stay in place.
- **Pro-only custom domain features follow the EE-75 entitlement (#316).** The custom domain, the `<slug>.opencoop.be` alias, hidden OpenCoop branding, the host resolver and `forCoop()` now need the Professional plan _and_ good billing standing, by the same rule as read-only mode (`computeIsReadOnly`): an ACTIVE subscription, a running trial, or invoiced billing. A lapsed, unpaid or cancelled Pro subscription, or an expired trial, turns these features off; the stored switches stay and work again once the coop pays. Legacy FREE, grandfathered and demo coops stay without them, as before. The admin settings response gains `hideBrandingAllowed`, and the settings page uses it instead of the plan. The host resolver cache is not cleared on billing changes; a resolved host can stay up to 60 s after a lapse.
- **Boolean switches no longer read the string `"false"` as true.** `PUT .../alias {enabled}` and `hideBranding` on the coop settings routes accept only `true`, `false`, `"true"` and `"false"`; anything else is a 400. Before, the global implicit conversion turned `"false"` and any other string into `true`.

## [2026.49.5] - 2026-12-02

### Added

- **30-day Essentials trial instead of a Free plan, and plan limits in code (EE-75).** The pricing page drops the Free card. A bar above the plans offers 30 days of Essentials without a credit card, both plan buttons go to `/[locale]/onboarding?plan=essentials`, and new text covers the REScoop Vlaanderen discount, read-only mode after the trial, and two new FAQ answers. Both plan cards now show the same dividend line ("Dividenduitkering met automatische roerende voorheffing") instead of "1 per year" versus "unlimited", because every plan allows one dividend period per year. FAQ 1 no longer mentions dividends, and FAQ 5 says payment starts when you choose a plan, during or after the trial. The new dashboard notices in Dutch use the formal "u". Onboarding refuses `plan: 'free'` (400, any case); every other or missing value starts the trial, so every new coop starts on ESSENTIALS with `trialEndsAt` 30 days out. `?plan=free`, `?plan=professional` and unknown values redirect to `?plan=essentials`. Plan limits now live in one place (`apps/api/src/modules/billing/plan-entitlements.ts`). Essentials and the trial allow 1 share class, no bank import or OGM matching (CSV, manual match, rematch, Ponto connect), and no own branding (colors, logo). On a limit the API answers 403 `PLAN_LIMIT` with the feature, and the dashboard shows an "Upgrade to Professional" dialog. Limits apply only to coops created by the new onboarding (`planLimitsEnforced`); FREE coops, the demo coop, invoiced coops and every existing coop keep what they have. The dashboard shows a notice from 7 days before the trial ends and while the coop is read-only, with a button to Billing. A coop whose trial ended unpaid no longer accepts public shareholder signups. A Stripe checkout now sets the coop's plan, so a trial coop that buys Professional gets Professional. Migration `20261202150000_coop_billing_mode_plan_limits` adds `billingMode` (STRIPE/INVOICE, default STRIPE) and `planLimitsEnforced` (default false) and changes no existing row. A system admin can mark a coop paid by invoice (`billingMode: INVOICE`): it is never read-only, never limited, and cannot start a Stripe checkout. A legacy FREE coop cannot start a Stripe checkout either; a system admin changes its plan. A billing override that would make a writable coop read-only at once is refused.

### Changed

- **Google and Apple login relayed through the platform host for coop hosts (CD-7, #329).** With `CUSTOM_DOMAINS_ENABLED=true`, a Google or Apple login that starts on a coop host (an ACTIVE custom domain or an enabled alias) carries a signed, single-use `state` that expires after 10 minutes. The central callback checks it and sends the browser to a confirmation page on the platform host (`/oauth-confirm`), which names the coop host and the email ("Continue to <host> as <email>?"). Nothing about the account changes, and nothing reaches the coop host, until the user confirms. Only then does the browser go back to the coop host with a one-time code (60 seconds, single use). Cancel uses the single-use ticket (5 minutes) up. The coop host redeems the code with `POST /auth/oauth/relay/exchange` and a verifier that only its own browser tab holds. Tokens never appear in a redirect URL on this path. The code is bound to the host, the coop and the user. The session it gives is host-scoped (CD-6): it works only for that coop on that host, and a platform administrator is refused at the confirmation step. On a coop host, `/oauth-callback` accepts only the relay code, not `data` or `mfaToken`. The OAuth failure log line no longer includes the query string. With the flag off, nothing changes.

- **Per-host passkeys and CORS behind a flag (CD-6, #326).** With `CUSTOM_DOMAINS_ENABLED=true`, a passkey registered on a coop's ACTIVE custom domain or enabled alias is bound to that host (RP ID = the host, origin `https://<host>`), and only a member of that coop (shareholder, guardian or coop admin) can register one or log in with one there. The RP comes from the request `Host` after the host-to-coop resolver confirms it; challenges on a coop host are stored per host, so a challenge from one host fails on another. Platform hosts and their existing passkeys keep working unchanged. CORS then allows the platform origins on both zones plus origins whose host resolves to a coop; any other origin gets no CORS headers. Sessions minted on a coop host are bound to that coop and host (`scopeCoopId` / `scopeHost` claims, scope stored on the refresh token, new nullable columns): the API refuses such a token on the platform, on another host, on another coop's routes and on `/system`, a refresh cannot move it, and `SYSTEM_ADMIN` cannot log in on a coop host (`PLATFORM_ROLE_ON_TENANT_HOST`). A coop-host session cannot change a password, MFA, passkeys, e-mail, API keys or accept an invitation (`ACCOUNT_CHANGE_ON_PLATFORM_ONLY`); that is done on opencoop.be or opencoop.eu. Tenant passkeys count only ACTIVE, not deceased shareholders. Responses vary on `Origin`. With the flag off nothing changes.

- **Host-to-coop resolver behind a flag (CD-5, #323).** New internal API route `GET /hosts/resolve?host=` maps an ACTIVE custom domain, or an enabled `<slug>` / `acc-<slug>` alias (retired slugs included), to the coop's current slug, with a Redis cache. A custom domain resolves only while the coop is Pro (`isProEntitled`). An alias resolves only while the coop is Pro (`effectiveAliasEnabled`) and only on its own zone: opencoop.be for BE coops, opencoop.eu otherwise. It needs `CUSTOM_DOMAINS_ENABLED=true` and the `HOST_RESOLVER_SECRET` header; otherwise it answers 404. With the flag on, the web middleware rewrites custom and alias hosts onto the existing `/<locale>/<coopSlug>/...` pages, answers 404 for an unknown host and 503 when the resolver fails, and never falls back to a default coop. `forCoop()` returns the ACTIVE custom host only with the flag on. The flag is off by default, and with it off nothing changes.

- **Coop country (CD-2 follow-up, #318).** Each coop has a `country` (ISO 3166-1 alpha-2, upper-case, default `BE`; migration `20261202141000_coop_country`, DB CHECK `coops_country_iso_alpha2`). Existing coops get `BE`; nothing is read from the free-text `coopAddress.country`. `cnameTargetFor` now uses it: `BE` or a missing or invalid code gives `<slug>.opencoop.be`, any other valid code gives `<slug>.opencoop.eu`. A system admin sets it on create and edit in the system coops dialog; signup has an optional country select that defaults to `BE`. Coop admins see it in `GET .../settings` but cannot change it: the settings route refuses the field. The system coops edit dialog no longer sends the slug, which the API refused.

- **Reserved coop slugs for platform hosts (CD-2, #318).** A new coop slug (signup or system create) can no longer be a platform host name on opencoop.be or opencoop.eu (`acc`, `docs`, `www`, `mail`, `app`, `proxy-fallback`, `nieuws`, `admin`, `status` and others) or start with `acc-`, `api-` or `mcp-`. System create now uses the same slug pattern as signup (no leading, trailing or double dashes), and the system coops form shows a specific message for a reserved or malformed new slug. Existing coops keep their slug. New pure helpers in `@opencoop/shared` (`coop-hosts.ts`) build and parse coop alias hosts and the CNAME target; nothing routes on them yet.

- **Docs refresh.** The docs site (all four languages) has step-by-step procedures, Note/Tip/Important callouts, zoomable screenshots, and new pages for Volunteers and Charge cards; the Ecopower API page is no longer in the sidebar, and the billing page says the billing portal button appears once a checkout has started.

## [2026.49.4] - 2026-12-02

### Added

- **Read-only platform API key (EE-71).** A system admin can create an `oc_` key that spans all coops: `POST /system/api-keys` (name only; the raw key is returned once), `GET /system/api-keys`, `DELETE /system/api-keys/:id`. The key is always `READ_ONLY`: the API forces it, and migration `20261202120000_platform_api_keys` makes `api_keys.coopId` nullable and adds a CHECK that refuses a writable platform key. The key works only while its owner is a `SYSTEM_ADMIN`. It can call three new MCP tools only: `list_coops_overview`, `get_platform_stats` and `get_registration_activity` (plans, subscriptions, registration counts; no Stripe ids, e-mails or names). Every coop tool refuses it, and coop keys cannot call the platform tools. `GET /system/stats` keeps its response.

## [2026.49.3] - 2026-12-02

### Fixed

- **Member dividends table is sorted by year.** `GET /auth/me` returned a member's dividend payouts (own and registered minors) without an order, so the member portal's dividends table showed years in the order the coop calculated them, for example 2024, 2022, 2025, 2023. The query now orders them by dividend year, newest first, like the admin dividends list. One row is one year, because a coop has one dividend period per year. `profile-dividends-order.db.spec.ts` checks the order.

## [2026.49.2] - 2026-12-01

### Added

- **Home page: hero, proof and contact.** The hero has one primary button ("Aan de slag"), one secondary button ("Probeer de demo") and a text link to the new contact page; the badge and the GitHub button are gone ("Bekijk op GitHub" stays in the Community card). The H1 sizes to the viewport under 640px, so "Aandeelhoudersbeheer" fits on one line at 360px. A new block under the hero shows Bronsgroen (official logo, shareholder count in `apps/web/src/config/marketing.ts`). New page `/[locale]/contact` ("Plan een gesprek") sends to the same place as the migration form (`POST /migration-requests` with a new optional `topic`; migration `20261201150000_migration_request_topic` adds a nullable `topic` column). The contact page shows the Armlab BV company details. The marketing nav has "Plan een gesprek" next to "Inloggen" (desktop links from 1024px, menu below). The footer lists its links without separators, adds "Contact", and adds a company line. On phones the cookie banner is a full-width bar on the bottom edge, and the page reserves its height, so it no longer covers the Bronsgroen block or the footer. French footer labels use sentence case ("Conditions générales").
- **SEO: guides hub, real 404s, sitemap.** `/[locale]/blog` is an indexable guides hub ("Gidsen voor coöperaties"); guides live in `apps/web/src/content/guides` with their own title, description, canonical, Article and BreadcrumbList JSON-LD, and hreflang only for the languages they exist in. One test guide (`/nl/blog/testgids`) is `noindex` and stays out of the hub and the sitemap until a real guide is approved. An unknown `/[locale]/<slug>` is now a 404 instead of a redirect to a coop login. `/[locale]/features` and `/[locale]/signup` redirect (301) to the home page and onboarding. The sitemap lists every public page in all four languages with hreflang (including x-default) and a fixed `lastmod`. Titles no longer repeat the brand ("Prijzen voor coöperaties | OpenCoop"). Onboarding and register have their own titles and `noindex`; register has an H1.
- **Reserved coop slugs.** `RESERVED_COOP_SLUGS` in `@opencoop/shared` (blog, contact, partners, cases, about, over-ons, features, gidsen, nieuwsbrief, and every existing top-level route) are refused at onboarding and when a system admin creates a coop. A unit test fails when a new top-level route is not reserved.
- **"excl. btw" next to every plan price.** The pricing page shows "excl. btw" / "excl. VAT" / "HTVA" / "zzgl. MwSt." next to the monthly price, the per-month price when billed yearly, and the yearly total. The admin billing plan buttons show it too. Free (€0) has no mention. Amounts, plans and billing are unchanged.
- **Newsletter signup with double opt-in.** A form in the footer of the public pages and under each guide signs up for the OpenCoop newsletter (Armlab Brevo account, list 8 by default). New endpoint `POST /newsletter/subscriptions` calls only Brevo's double opt-in endpoint, so a contact joins the list only after the confirmation click. The consent box is not pre-ticked and links the privacy policy in the page language. `LANGUAGE` and `SOURCE` (`website-gids` / `website-footer`) are set. New `noindex` pages `/[locale]/nieuwsbrief/bevestig` and `/[locale]/nieuwsbrief/bevestigd`. Needs `NEWSLETTER_BREVO_*` variables (see `docs/OPERATIONS.md`). Without them `GET /newsletter/status` reports the signup as disabled and the form stays hidden; a signup call answers 503.

### Changed

- **UI polish pass.** Marketing hero titles get 1.15x line-height and hyphenate long Dutch and German words on phones; `<html lang>` now follows the page locale. Money and share figures use tabular numbers. Buttons, the theme toggle, and the mobile menu button have a 44px touch area and a short press effect. Motion is shorter (under 250ms, ease-out), never uses `transition: all`, scopes hover effects to devices with a mouse, and respects reduced motion. In dark mode, cards and popovers are lighter than the page. Menus, popovers, and selects grow from their trigger.

### Fixed

- **Marketing background no longer ends in a hard line.** The hero glow and grid (`AnimatedGridBg`) fade out toward the bottom of the hero instead of being cut off by its `overflow-hidden` edge, so the pricing toggle and the Bronsgroen block no longer sit on a seam. The CTA glow on home, pricing and migration is now a radial gradient that fades inside its section (`CtaGlow`), so it is no longer clipped at the section's top and bottom.
- **Billing checkout charges 21% BTW.** `BillingService.createCheckoutSession` puts the Stripe tax rate from the new `STRIPE_TAX_RATE_ID` on the line item and on `subscription_data.default_tax_rates`, so the first invoice and every renewal carry VAT. It does not use `automatic_tax`. Without `STRIPE_TAX_RATE_ID` checkout returns 400 and makes no Stripe call. The variable is wired through `deploy/docker-compose.yml` and both `.env.example` files.
- **Admin billing page shows the real yearly amounts.** The subscribe buttons said €390 and €890 a year; the pricing page and Stripe charge €399 and €899. Both pages now read the amounts from `apps/web/src/lib/plan-pricing.ts`, and `plan-pricing.spec.ts` checks that the `pricing.*` amounts in all four message files match it.

## [2026.49.1] - 2026-12-01

### Changed

- **Privacy policy covers the OpenCoop newsletter and product updates to coop administrators.** The four `/privacy` pages (NL/EN/FR/DE) get the approved sentences in sections 3 (data), 4 (purposes), 5 (legal basis: legitimate interests for product updates to administrators, next to the existing legitimate-interests and marketing-consent bullets) and 6 (retention). In the section 8 table only the Brevo purpose cell changes. For these mailings Armlab is the controller, so the DPA, its PDFs and the terms are unchanged. `PRIVACY_VERSION` stays `2026-12-01`, the date of the changed text; nothing asks users to accept the privacy policy again. `legal-content.spec.ts` checks each new line in its section in all four languages.

## [2026.49.0] - 2026-12-01

### Added

- **New legal texts and DPA acceptance at sign-up (now live in v2026.49.0).** The 12 pages `/{nl,en,fr,de}/{terms,privacy,dpa}` now show the lawyer-approved texts dated 1 December 2026, copied without edits into `apps/web/src/content/legal/*.md`. The page and the PDF use one parser in `@opencoop/shared`. `TERMS_VERSION`, `PRIVACY_VERSION` and `DPA_VERSION` are now `2026-12-01`. The DPA is downloadable as one PDF per language (`/legal/opencoop-dpa-<locale>-2026-12-01.pdf`), linked from each `/dpa` page and from sign-up. The coop sign-up form (`/onboarding`) has one unticked checkbox: the person accepts the terms and the DPA and declares authority to bind the cooperative. `POST /auth/onboarding` requires `termsAccepted` and `dpaAccepted` (both `true`, else `400`) and stores `termsAcceptedAt`, `termsVersion`, `dpaAcceptedAt` and `dpaVersion` on the user, and both versions in the coop-creation audit entry. Migration `20261201120000_user_dpa_acceptance` adds `users.dpaAcceptedAt` and `users.dpaVersion`: nullable, no backfill, rollback in a comment. Existing coops are not asked to accept again in the app; they get an announcement email. See `docs/legal/README.md`.

- **Formal share register (WVV art. 6:24 / 6:25), off by default.** New table `register_entries`: an append-only log of register acts per coop (issue, payment, transfer, withdrawal, exclusion, repayment, correction). Each entry has a per-coop sequence number without gaps or reuse, an author (user, system, or `UNKNOWN_BACKFILL`), the day of the legal fact, the moment of inscription, a lot reference, and a link in a per-coop sha256 hash chain. Database triggers reject every update, reject deletes while the coop exists, and check tenant, numbering and chain on insert. A mistake is fixed with a correction entry. A coop's register starts with an explicit backfill by an operator (`register:backfill`: dry run, idempotent, ends with a hash-chain check and a reconciliation). After that, entries are derived from registrations, payments and transfers after each operation and by a nightly catch-up, whether or not the screens are turned on. Before the backfill, nothing is written for that coop. Existing screens and results do not change while the setting is off, except the shareholder register report (see Security).
- **Register review fixes (PR #292).** The live register write after a payment, purchase, sale or transfer now gives up after 5 seconds when the coop's register lock is busy (nightly job, extract), per write; before, it waited without a limit. The nightly catch-up writes the skipped entry. The reconciliation no longer reports a mismatch for a former member whose payments exceeded the subscribed amount. In a member's timeline, an incoming transfer now shows the transferor as the other party, not the member. New database tests cover the insert trigger (tenant, numbering, chain, corrections), the constraints, and `register_extracts`. Docs: write policy, migration rollback, and the agreement with the withdrawal design that `paidInAmount` of an exit is the paid-in capital that lapses.
- **Register gate fixes, round 2 (PR #292).** `Coop.registerInitialisedAt` (nullable, additive migration) now marks an initialised register instead of "has at least one entry". The backfill CLI sets it after a clean run (never on `--dry-run`), and a coop created in the app gets it at creation, so a new coop needs no manual backfill. Live writes, the nightly job, extracts and the `formalRegisterEnabled` switch follow the marker. `register_extracts` are kept 10 years; the new operator job `register:extracts` deletes older rows (`--purge-expired`) and pseudonymises one member's personal data in all extracts of a coop (`--pseudonymise-shareholder`), keeping amounts, dates, numbers and the printed fingerprint verifiable. Nothing runs at deploy. The shareholder-register report (JSON, CSV, PDF, dated or not) and MCP `get_shareholder_register` mask names and emails without `canViewPII`. A bank import, re-match or Ponto run takes the coop's register lock once and syncs the register once, after the run, instead of once per row; each live sync call now takes the lock once for all members it touches. CI runs the `*.db.spec.ts` suites against PostgreSQL 16. See `docs/register/extract-retention.md` and `docs/register/formal-register.md`.
- **Register backfill stays strict (PR #292).** A reconciliation mismatch blocks the backfill for that coop: no `registerInitialisedAt`, so no live writes and no extracts. There is no `--force` flag, by decision. The operator corrects the source data through the normal flows and runs the backfill again; the sync appends the `CORRECTION` entries. The backfill does not run on production data until Wouter approves. A test pins the rerun after a fix and the rejection of override flags. See `docs/register/formal-register.md` ("A reconciliation mismatch").
- **Dated shareholder register report checks the register marker (PR #292).** With `formalRegisterEnabled` on and no `Coop.registerInitialisedAt`, `reports/shareholder-register?date=` and MCP `get_shareholder_register` no longer read the empty or partial register: they return the figures from the registrations with `registerNotInitialised: true`. The CSV and PDF answer `409 Conflict`. Names stay masked without `canViewPII`. Same rule as the capital statement (#295). See `docs/register/holdings-as-of.md`.
- **Holdings as of a date.** `HoldingsAsOfService` rebuilds, from the register only, who held which shares per class on any day (Europe/Brussels), with subscribed and paid-in capital, membership periods, and the raw input for vote weighting (`getVotingBasisAsOf`). Vote weighting does not use it yet. See `docs/register/holdings-as-of.md`.
- **Register screens and PDF extracts behind `formalRegisterEnabled`.** With the coop setting on, admins with the shareholder-register permission get an "Aandelenregister" page: the register on a reference date and PDF extracts per member and for the full register (NL, FR, DE, EN) with the art. 6:25 items, a sha256 fingerprint that can be verified later, and the statement that an extract binds the coop only once a director signs it. With the setting on, the shareholder-register report on a date is computed from the register. The setting can only be turned on after the backfill; before that, saving it answers `409 Conflict` and saves nothing. See `docs/register/formal-register.md`.

### Security

- **Member names hidden without `canViewPII` in the capital statement and dividend screens.** A coop admin whose role has `canViewPII` off saw members' names in the capital statement (screen, CSV and PDF), the dividend summary (screen and CSV), and the dividend period detail `GET dividends/:id`, which also showed email addresses. These now show a member label (`Aandeelhouder #<member number>`, or the end of the shareholder id) and `***`, like the shareholder list. The responses of `POST dividends/:id/calculate` and `mark-paid` and the payout CSV `GET dividends/:id/export` are masked the same way, because they carry the same data. Amounts, share counts, ids and payment references do not change. Admins with `canViewPII` and system admins see no change. See `docs/security/pii-masking.md`.
- **Shareholders per project, transactions and bank matching hidden without `canViewPII`.** The same admin saw members' names and emails in `reports/shareholders-per-project` (screen and CSV), member names in `GET registrations`, `GET payments/unlinked` and the bank transaction lists, the payer's name (`counterparty`) and free reference text on bank lines (only the structured reference stays), and the member's email, IBAN and BIC in the buy and sell responses. These now show the member label and `***`. On a refund, the payment details leave out the member's IBAN and the dialog says the bank details are hidden (NL/FR/DE/EN); the coop's own IBAN on a purchase stays, so the QR code still works. `resend-payment-email` no longer returns the address it mailed (REST and MCP). Without `canViewPII`, the shareholder detail (`GET` and the record `PUT shareholders/:id` returns) now also hides bank details, birth date, national number, VAT number, the login email and the beneficial owners.
- **No blind writes of personal data.** An admin without `canViewPII` saw `***` and the member label in the shareholder edit form. Saving that form, or a partial REST or MCP update, could write those placeholders, or an unchecked new bank account, over the member's real data. `PUT shareholders/:id` and MCP `update_shareholder` now refuse changes to personal fields, the shareholder type and the guardian from such an admin with `403` and the list of fields. The form shows those fields read-only (NL/FR/DE/EN) and does not send them.
- **Member label uses the member number everywhere.** `maskShareholderPII` read a `shareholderNumber` field that a shareholder record does not have, so masked rows showed the end of the shareholder id. It now reads `memberNumber`.
- **Formal register reads hide member data without `canViewPII` (PR #292).** `GET register` and `GET register/entries` show the member label and `***`. The shareholder register report (`reports/shareholder-register`: screen, CSV, PDF, MCP `get_shareholder_register`) now does the same for every coop, whether `formalRegisterEnabled` is on or off: an admin without `canViewPII` sees `Aandeelhouder #<member number>` instead of the name and `***` instead of the email. Its JSON rows also gain `id` and `shareholderNumber`; the CSV columns do not change. The PDF register extract is not masked: it requires `canViewPII`. Masked report rows keep their member number label when MCP masks them again. See `docs/security/pii-masking.md`.
- **GlitchTip scrubbing** also masks `counterparty`, `beneficiaryName`, `shareholderName`, `companyName` and `sentTo` keys.
- **GlitchTip scrubbing catches Ponto bank names and reference text.** Ponto writes the payer as `counterpartName` and the free reference as `counterpartReference`; the key rule only knew `counterparty`, so a Ponto transaction in an error report kept the name. These keys, `remittanceInformation`, and the names of people in mails and PDFs (`buyerName`, `delegateName`, `adminName`, `referrerName`, `referredName`, `volunteerName`, `signedByName`, `signDirectorName`, `signatoryName`, `accountHolder`, `payerName`, `debtorName`, `creditorName`, `userName`, `municipality`) are now masked. Ids, counts and column indexes stay readable. CI now runs the `@opencoop/shared` tests (`unit-shared`), which hold the scrubber tests. See `docs/security/pii-masking.md`.

### Changed

- **NOTICE names Armlab BV as the copyright holder.**

### Fixed

- **Migrations now produce the full schema.** Migration `20261123120000_catch_up_schema_drift` adds what `schema.prisma` had without a migration: the tables `audit_logs` and `refresh_tokens`, the columns `coops.apiKeyHash`/`apiKeyPrefix` and the four gift columns on `registrations`, and the `DocumentType` value `CORRESPONDENCE`. It renames the table `"WebAuthnCredential"` to `webauthn_credentials` in place (passkeys are kept), renames an old foreign key on `shareholder_emancipation_tokens`, drops four join-table indexes that the schema does not declare, and gives six role foreign keys the schema's actions. Every statement is idempotent. On acc and prod it changes only those foreign keys, indexes, and the name: deleting a role that only the legacy `coop_admins.roleId` or `admin_invitations.roleId` column still points to now clears that column instead of failing. The CI drift check now allows no drift at all; `prisma/migration-drift.baseline.sql` is gone.

## [2026.47.3] - 2026-11-19

### Added

- **MCP tool `submit_feedback`.** An agent can report a failing tool, wrong data, a missing capability, or wrong docs. The tool files a GitHub issue in `opencoophq/opencoop` (labels `mcp-feedback`, `source:agent`, `kind:<kind>`), or adds a comment when an open issue has the same kind, tool, and title. It removes secrets and personal data (names and addresses in payloads, display names before emails, emails, phones, IBANs, national register numbers) before posting and identifies the reporter only by a hashed id. It works with read-only keys. It reads the key owner's permissions, writes nothing to the database; its only write is the GitHub issue/comment. Limits: 5 reports per user per hour and 30 per day, counted in Redis. It stays disabled until `MCP_FEEDBACK_GITHUB_TOKEN` is set; see `docs/OPERATIONS.md`.

## [2026.47.2] - 2026-11-16

### Added

- **Permission `canManageChargeCards` (Laadpassen beheren).** A coop admin role with this permission can mark a requested charge card as paid and issue a paid card (record the card number, activate it, email the shareholder). It also sees the charge card list. Block, unblock, mark lost, provider sync and cancel still need `canManageShareholders`. The permission is off on every default role; admins with `canManageShareholders` keep all actions. The MCP tool `list_charge_cards` accepts it too.

### Fixed

- **Migration for the EcoPower columns.** The `EcoPowerThresholdType` enum and the columns `coops.ecoPowerEnabled`, `ecoPowerMinThreshold`, `ecoPowerMinThresholdType`, `shareholders.isEcoPowerClient` and `ecoPowerId` were in the schema without a migration. Migration `20261116180000_ecopower_columns` adds them with `IF NOT EXISTS`. Prod and acc already have them, so it changes nothing there.

## [2026.47.1] - 2026-11-16

### Added

- **Permission `canViewChargeCards` (Laadpassen bekijken).** A coop admin role with this permission sees the charge card list, including who registered each card: name, email, and member number. The role cannot issue, block, unblock, cancel, or mark cards lost; those actions still need `canManageShareholders`. Without `canViewPII` the name and email are masked, as on the shareholder list. The permission is off on every default role and no existing role gets it, the same as `canViewVolunteers`. Admins with `canManageShareholders` keep their current access, so no migration is needed. New read-only MCP tool `list_charge_cards` with the same gate and masking.
- **Mark a charge card as paid by hand.** For a payment that did not come through the bank import (cash, another account, a transfer without the OGM), an admin with `canManageShareholders` clicks "Als betaald markeren" on a requested card and enters the date, the method (cash, transfer, other) and an optional note. The card becomes PAID and gets one payment for the open part of the fee, without a bank transaction. The method and note go to the audit log. A card that is not requested returns 409, and a date in the future returns 400. A later bank transfer with the card's OGM stays unmatched for an admin to refund, so no second payment is booked. No migration.

## [2026.47.0] - 2026-11-16

### Added

- **Share transfers between existing shareholders, starting with inheritance (erfopvolging).** Two new MCP tools move shares of one class from one shareholder to another shareholder of the same coop. `preview_share_transfer` writes nothing: it lists every validation error and shows the value, the FIFO allocation over the source's buys, and both holdings and statuses before and after. `transfer_shares` needs a `READ_WRITE` key and `canManageTransactions`. It writes one COMPLETED SELL and one COMPLETED BUY with synthetic payments per consumed buy, dated on the transfer date, so total capital does not change. All rows link to a new `ShareTransfer` record with the reason (`INHERITANCE`, `SALE`, `GIFT`, `OTHER`) and an optional note, and the transfer is written to the audit log. For an inheritance, the source is recorded as deceased (`Shareholder.deceasedAt`) when asked or when no shares remain; the status stays derived and becomes INACTIVE at 0 shares. A repeated request with the same parameters, or the same `idempotencyKey`, returns the first transfer and writes nothing. Only shares paid on or before the transfer day can move, and the transfer date is stored as its Brussels calendar day, so a backdated transfer pays a dividend to exactly one party. The EcoPower minimum applies to sales, gifts and other transfers, not to an inheritance. Requires migration `20261116120000_share_transfers` (new table and enum, two nullable columns).

## Shipped in 2026.42.0 – 2026.46.3

These entries were released in weeks 42 to 46 but were not split by release.

### Added

- **Per-coop sender domain for platform mail.** A cooperative can register its own domain (for example `noreply@bronsgroen.be`) for login codes, magic links, password resets and other `sendPlatformEmail` mail. The address is used only after Brevo reports the domain verified and authenticated AND the cooperative proves DNS control with its own TXT token; otherwise mail stays on `noreply@opencoop.be` with the cooperative's name. Auth-critical mail retries the platform sender if the custom From is refused. Requires `BREVO_API_KEY` on the API, for the same Brevo account as the SMTP relay. See `docs/sender-domain.md`.
- **Charge-card entry from a coop website.** `/{locale}/{coopSlug}/laadpas` asks whether the visitor is already a member. Members log in and land on the request form. Others buy a share first; until the membership is active, the page explains what happens next. For Bronsgroen the Dutch button should point at `https://opencoop.be/nl/bronsgroen/laadpas`.
- **Volunteer registration.** A cooperative turns this on in Settings (off by default). Members opt in from the dashboard. Anyone else uses `/{locale}/{coopSlug}/vrijwilligers`, confirms by email, and can withdraw from the link in that email. A public sign-up is linked to a shareholder only when the visitor is logged in and the email matches that user. The board sees only people who opted in, filtered by municipality, postcode and interest, and never the share register. `canViewVolunteers` gates the list, the CSV export and messages to volunteers. It is not granted to existing roles or to the Admin role of a new cooperative; assign it under Team → Roles. An admin with that permission can withdraw a registration or delete it. Every CSV export is written to the audit log. Unconfirmed sign-ups are removed after 30 days. Dutch volunteer text uses the formal “u”.

### Security

- **A coop admin can no longer change a team member's login email.** The team page let an admin with `canManageAdmins` rewrite another person's login email, request a magic link to that address and sign in as them. The API now rejects a different email from a coop admin with `403`. A system admin can request a change, but it stays pending until the new address confirms through the existing verify-email link; the old address gets a notice, and the request and the switch are written to the audit log. On the switch, links mailed to the old address stop working and the account is signed out everywhere. A coop admin also cannot edit a system admin's account, and removing a system admin from a team no longer demotes them. Requires migration `20261111200000_user_pending_email` (one nullable column). Name and language stay editable; the email field on the team page is read-only.

## [2026.41.1] - 2026-10-06

### Added

- **Public API and MCP hostnames.** The API is now also served at `https://api.opencoop.be` and the MCP server at `https://mcp.opencoop.be/mcp` (acc: `api-acc.opencoop.be`, `mcp-acc.opencoop.be`). The old `opencoop.be/api` paths keep working.

### Changed

- **Admin settings show the new MCP URL.** The MCP config snippet now uses `https://mcp.opencoop.be/mcp`, set at runtime by `MCP_PUBLIC_URL`.

## [2026.41.0] - 2026-10-06

### Added

- **Charge cards (laadpassen).** A coop can turn on charge cards in Settings and set the card fee and the replacement fee (incl. VAT). Active shareholders request a card in the dashboard, see the IBAN, amount and OGM, and pay by bank transfer. A CSV import, Ponto or a rematch matches the payment and marks the card paid; an admin can also match a bank row to a card by hand on the bank-import page. Admins issue the card with its number, block and unblock it, and see how many working days each open card has waited; cards older than 5 working days are highlighted. Cards block themselves when the shareholder no longer holds shares and unblock when they do again. Each block or unblock shows up under "To do in provider portal" until an admin confirms the same change there.
- **Login returns you to the page you asked for.** A deep link such as `/nl/dashboard/charge-cards`, or a coop login link with `?redirect=`, survives the login.

### Changed

- **OGM codes come from one counter per coop.** Registrations and charge cards share it, so codes never collide, and two simultaneous registrations no longer risk the same code.

## [2026.39.5] - 2026-09-25

### Added

- **Admins can record an RSVP for a shareholder.** The RSVP tracker has an inline edit
  control for phone-in replies: set the status and, when needed, the proxy holder. It uses the
  same RSVP logic as shareholders, so proxy rules still apply.

### Fixed

- **AGM kiosk check-in accepts signatures.** The API rejected the iPad signature image as
  too large (413) before the kiosk's own 2 MB limit applied. A signature error on the kiosk
  page no longer crashes the page.
- **Kiosk sessions expire.** A kiosk link stops working 6 hours after the meeting's
  scheduled time.
- **PER_SHARE vote weights count real ownership.** Incoming transfers now count, transfer
  pairs no longer count twice, and a voter with zero shares gets weight 0 instead of 1.
- **AGM emails use the shareholder's language.** Convocations and reminders (scheduled and
  manual) follow the shareholder's preferred language, with Dutch as fallback.
- **Ponto settings reach the API container.** No `PONTO_*` variable was passed to the
  deployed API, so Ponto could not run. Missing client ID or mTLS certificates now fail with
  an error that names the setting, before any connection is changed. To enable Ponto, set the
  `PONTO_*` values and mount the certificates (see `deploy/.env.example`).

## [2026.39.4] - 2026-09-25

### Fixed

- **Bank rows link to payments that already exist.** Registrations marked paid by hand
  already have a payment without a bank line. Their bank rows stayed "unmatched" and the
  link dialog could not reach them. Auto-matching (CSV and Ponto) now attaches such a row to
  the unlinked payment of the same registration with the same amount, without creating a
  second payment. Linking a registration that is already fully paid is refused.
- **Concurrent links cannot overwrite each other.** A payment or bank row is only claimed
  while it is still free; a manual link that lost the race returns 409.

### Added

- **"Relink automatically" button** on the bank import page. It re-runs matching on all
  unmatched rows, including rows imported before this release and older Ponto rows.
- **Link dialog with two lists:** existing unlinked payments and open registrations,
  searchable by name and amount.
- **Ignore non-share rows.** Outgoing transfers are ignored on import. Incoming rows that are
  not share payments (invoices, refunds) can be ignored one by one or in bulk, and restored.
  The unmatched list and counter leave ignored rows out; a status filter shows them.

## [2026.39.3] - 2026-09-25

### Added

- **Full admin access over MCP.** The MCP endpoint (`POST /api/mcp`) now offers 112 tools
  covering what a coop admin can do in the dashboard: shareholders and households,
  registrations, payments and transfers, share classes, projects and channels, coop
  settings, bank transactions and matching, dividends, messages (draft, schedule, send,
  reply), general meetings (convocation, agenda, proxies, votes, check-in, minutes), and
  reports, documents and audit logs.
- **Read-only and read-write API keys.** Choose the scope when you create a key under
  Settings → API keys. Every tool checks the key owner's current coop permissions, and
  personal data is masked for admins without permission to view it.
- **Message drafts, audiences and scheduling.** Broadcast messages can target all
  shareholders, one project or selected shareholders, can be saved as a draft and can be
  scheduled. The messages list shows drafts and scheduled messages, with Send now and
  Cancel schedule.

### Changed

- **Existing API keys are now read-only.** Create a new read-write key if an integration
  needs to change data.
- Bank details, e-mail settings, the reply-to address and audience sync can only be
  changed in the dashboard, not over MCP.

### Fixed

- A dividend period created with 0% withholding tax stored 30%.
- Household linking now requires the shareholder-management permission and an active
  subscription.
- A scheduled message is only sent if its author may still send messages and the coop's
  subscription allows it.
- If some notification e-mails fail after a message was sent, the send no longer reports
  an error, so a retry cannot e-mail everyone twice.

## [2026.39.2] - 2026-09-25

### Security

- **Documents stay inside their coop.** Generating a share certificate or a dividend
  statement looked the shareholder up by id alone, so an admin of one coop could generate
  these documents for a shareholder of another coop. The shareholder, and for statements
  the dividend payout, must now belong to the admin's coop; anything else returns 404.

### Fixed

- **Manual bank matching works again.** The bank-import screen encoded the match request
  twice, so the API rejected every manual match with a 400.
- **Re-importing a bank export no longer duplicates payments.** Rows already imported for
  the coop (same date, amount, counterparty and reference) are skipped, and the upload
  result shows how many were skipped.

## [2026.39.1] - 2026-09-24

### Fixed

- **Belfius bank import works.** The Belfius preset used column names that the real
  Belfius Web export does not have, so every upload failed. It now reads `Boekingsdatum`,
  `Naam tegenpartij bevat` and `Mededelingen`. Bank presets find their header row by its
  column names, so extra or blank metadata lines above the header no longer break an import.
- **Bank import shows what happened.** Upload and match errors appear on the page, and a
  successful upload shows how many rows were imported, matched and left unmatched.
- **Ponto payments match their registration.** Ponto looked up the structured
  communication as 12 raw digits, while registrations store it as `+++XXX/XXXX/XXXXX+++`,
  so no Ponto payment ever matched. It now validates and formats the code first, and also
  finds a `+++…+++` or `***…***` code typed in a free-text message.

### Security

- **Manual bank matching stays inside the coop.** A coop admin could match a bank
  transaction or registration of another coop by id. Both now must belong to the coop in
  the URL; anything else returns 404.

## [2026.39.0] - 2026-09-21

### Fixed

- **Gift purchases no longer create nameless shareholders.** The public purchase form's
  gift option asked the buyer for an email only. The buyer holds the shares until the
  recipient claims the gift code, so the buyer must be a complete register entry. The
  gift form now asks for name, birth date, email, phone and address, and the API rejects
  a new individual without a first and last name, or a company without a company name.
- **Admin shareholder list rows are always clickable.** When the name is empty, the link
  shows the email instead of nothing.

### Added

- **Gift icon in the admin shareholder list.** Shareholders who bought shares as a gift
  get a gift icon next to their type badge.

## [2026.37.1] - 2026-09-10

Note: tag `v2026.37.0` points at the same commit as `v2026.31.0` and shipped nothing new.

### Changed

- **Shareholder status is now derived from paid shares.** A shareholder is ACTIVE when
  paid BUY shares minus completed SELL shares is above zero. INACTIVE means they once
  held shares and now hold none. PENDING means they never held paid shares. Admins can
  no longer set the status by hand. The detail page shows it as a read-only badge, the
  update endpoint rejects it, and the CSV import no longer accepts a status column. New
  shareholders start as PENDING until their first payment lands. The status is recomputed
  after every payment, bank match, completion, and transfer. A nightly job at 02:30
  (Europe/Brussels) reconciles every row before the Brevo audience sync runs.
- **Brevo sync removes PENDING shareholders from the members list.** Before, a contact
  added while ACTIVE stayed on the list forever.
- **Backfill.** A data migration recomputes the status of every existing shareholder on
  deploy. On production, 28 Bronsgroen records move from ACTIVE to PENDING because they
  hold no paid shares. 6 move from ACTIVE to INACTIVE because they sold everything in 2026. 1 moves from INACTIVE to ACTIVE because the sale still awaits payout. The
  dashboard's "active shareholders" tile and the growth chart now agree.

## [2026.31.0] - 2026-08-01

### Fixed

- **Passkeys now work in deployed environments.** Sign-in with a passkey, and
  registering one, failed on both acceptance and production: the relying-party ID and
  expected origin were documented in the deployment templates but never passed through
  to the API container, so the server checked every response against `localhost` and
  rejected it. Both values are now derived from `FRONTEND_URL`, which every environment
  already sets correctly — a passkey is bound to the hostname you actually visit, so
  there is no longer a second setting that can drift out of step with the first. No
  existing passkeys were affected: registration had never succeeded in a deployed
  environment, so none had been stored.
- A missing or malformed `FRONTEND_URL` now stops the API at startup with an explicit
  message instead of quietly falling back to `localhost`.
- **AGM kiosk check-in could not submit signatures.** NestJS Express body-parser
  defaulted to a 100KB JSON limit, but signature PNGs from an iPad routinely exceed
  that. The `KioskService`'s own 2MB cap was unreachable: requests were rejected
  with HTTP 413 before the controller ran. Bumped the JSON/urlencoded limit to 5MB
  so the service-level limit is the binding constraint. Hardened the kiosk submit
  handler to wrap `signaturePad.toDataURL()` inside the existing try/catch — a
  synchronous throw there previously escaped as an unhandled rejection and surfaced
  as a Next.js "Application error".

## [2026.30.1] - 2026-07-21

### Fixed

- Admins can now clear a shareholder's email address (explicit `null` in the update
  API previously left the stored email unchanged, making bad addresses impossible
  to remove from the dashboard or API).

## [2026.30.0] - 2026-07-21

First CalVer release.

### Added

- **Brevo audience sync** (per coop, opt-in): keeps a cooperative's Brevo marketing
  list in sync with its shareholders. Active members are upserted into the configured
  members list (identity anchor `EXT_ID` = shareholder id); resigned members are
  removed (and optionally moved to a "resigned" list), never re-created and never
  force-resubscribed — existing unsubscribe/blacklist state in Brevo is always
  preserved. Sync runs per change (best-effort, queued) with a nightly full
  reconcile at 03:00 as backstop, and every run is recorded with counters for
  auditability.
- **Audience-sync admin panel** in coop settings: provider toggle, write-only API
  key (AES-256-GCM encrypted at rest, never returned to the client, masked in audit
  logs), list pickers, test-connection and sync-now buttons, last-sync status.
  Available in all four languages.
- New admin endpoints: trigger sync, test connection, list Brevo lists — all
  coop-scoped and admin-guarded.

Statutory communications (AV convocations, dividend notices) are unaffected and
stay on OpenCoop's own transactional email.

## [0.9.0] - 2026-06-12

Repo-wide hardening release from a full audit of the codebase. Broad security,
performance, reliability and tooling improvements; one framework upgrade. No
breaking changes for cooperatives or members — most of this is invisible by design.

### Security

- **Closed two cross-tenant data-exposure holes (IDOR).** The dividends and payments
  endpoints could be addressed with another cooperative's record IDs; they now scope
  every lookup to the caller's `coopId` and return a generic not-found rather than
  confirming a foreign resource exists.
- **Fixed shareholder-list PII masking.** Coop admins without the view-PII permission
  were still seeing member names/emails because the mask checked the wrong response
  shape — it was a silent no-op. Names, emails and company data are now masked.
- **HTML-escaped user-controlled values in emails**, removing an injection vector in
  transactional email templates.
- **Validated 9 endpoints** that previously accepted inline-typed request bodies with
  proper DTOs, and added DTO validation across the public submit surface.
- **Rate-limited the public submit endpoints** (3/min) and dropped the address field
  from the kiosk check-in search projection.
- **Containers now run as a non-privileged user** (api, web, migrate) instead of root.
- **Dependency burn-down**: bumped multer, nodemailer, the MCP SDK, undici and Next
  14.2; `pnpm audit` now runs in CI.

### Performance

- **Bank import** no longer does an N+1 query per CSV row — OGM lookups are batched
  into a single query (parity with the per-row behaviour preserved, including
  same-OGM rows in one file).
- **Shareholder import** batches independent rows into one `createMany`, and the
  large-import transaction timeout was raised so big files no longer abort midway.
- **Leaner admin lists**: the shareholders and transactions lists precompute their
  derived fields server-side and drop heavy nested includes / list-time decryption.
- **New database indexes** on `BankTransaction(coopId, matchStatus)`,
  `DividendPayout(shareholderId)` and `EmailLog(coopId)`.
- **AGM convocations** send through a Bull queue (fast request + automatic retries),
  and failed email jobs retry 3× with completed jobs auto-cleaned from Redis.

### Added

- **Next.js 15** (web), retaining React 18 — closes the Next-only security advisories.
- **Dashboard pages now show a load error with a retry** instead of a silently empty
  table when a request fails.
- **Inline error in the registration funnel.** A failed share purchase now shows a
  clear inline message next to the button instead of a jarring browser pop-up.
- **Daily data-retention job** prunes expired tokens and old email logs.
- **Sentry error tracking** (no-op when no DSN is configured).
- **Post-deploy health gate + operations runbook** (deploy / rollback / restore).

### Changed

- **Auth module refactor.** The large auth service was split into focused services
  (token issuance/refresh, MFA, OAuth, magic-link, transactional email) with no
  behavioural change. Email template copy moved into per-locale JSON files
  (byte-identical, snapshot-locked).
- **Unified the two HTTP client helpers** (`api()` / `apiFetch()`) onto one core, and
  **consolidated date formatting** into the shared package.
- **Period-level dividend rounding** so withholding-tax remainders apportion correctly
  across a payout period.
- Truthed-up `CLAUDE.md` / `README` / `.env.example` to match the codebase.

### Fixed

- Handled or explicitly annotated the remaining silent `catch()` sites so failures
  surface instead of vanishing.
- Removed dead Belgian IBAN/VAT/national-ID validators that were never wired in.

### Internal

- **CI now gates every PR on lint + unit tests and requires the e2e + test suites to
  pass before any deploy.** Added test coverage for tenant-isolation guards, the
  shared OGM/dividend/vesting math, the registration lifecycle and bank-import
  matching. Hardened `.gitignore` and removed committed PII from git history.

## [0.8.38] - 2026-05-08

### Fixed

- **Stembiljetten download gaf 400 "Meeting has no RESOLUTION agenda items"** voor agenda's waar de items waren aangemaakt met default `type: INFORMATIONAL` maar wél een `Resolution` opgehangen kregen. De voting-pagina handelde dit al correct af; de ballot-generator nu ook. Match: `agendaItem.type === 'RESOLUTION'` OR `agendaItem.resolution != null`.

## [0.8.37] - 2026-05-08

### Added

- **Paper-ballot PDF generator** for the AGM. Admins click "Stembiljetten downloaden" on the Voting page and get a print-ready PDF with **3 anonymous ballots per A4**, stacked vertically with dashed cut-lines. Each ballot lists every `RESOLUTION`-type agenda item with VOOR / TEGEN / ONTHOUDING checkboxes. Quantity auto-sizes from RSVP'd attendees + 10% buffer (admin can override). Print, cut, distribute on the day; tally the results back into the system afterwards via the existing voting flow.

## [0.8.36] - 2026-05-08

### Added

- **Documents page back-link.** Top of `/dashboard/admin/meetings/:id/documents` now shows a "← Terug naar vergadering" link, matching convocation/agenda/minutes pages.
- **Sortable + filterable recipients status table.** Each column (recipient, sent, opened, downloaded) has a sort toggle and a filter input. Click a header to sort, type in the row below to narrow.
- **Stat cards above the recipients table** showing live counters for Sent / Opened / Downloaded / Failed with N/total and percentage. Quick-glance summary; the table below remains for drill-down.

### Changed

- **Reply-To source switched from the new `replyTo` column (introduced in v0.8.35) to the existing `coopEmail` field.** The settings page already had a `coopEmail` input under coop info; that's the natural place to set the contact address. Member replies now route to `coopEmail` automatically. The `replyTo` schema column is annotated `@deprecated` and stays in place for now to avoid a destructive migration.

## [0.8.35] - 2026-05-08

### Added

- **Per-coop Reply-To address.** Coop admins can now configure a `Reply-To` address from the admin settings page. When set, every outgoing email for that coop carries a `Reply-To:` header — member replies route to the configured mailbox instead of the generic `noreply@opencoop.be`. Wired through all three send paths (platform SMTP, custom SMTP, Microsoft Graph). DKIM/SPF unaffected since alignment is on the From-address domain.

### Migration notes

- Adds nullable `replyTo TEXT` column to `coops`. No backfill needed — coops without a Reply-To configured fall back to the From address (existing behavior).

## [0.8.34] - 2026-05-08

### Fixed

- **Status table headers showing as raw keys** (`MEETINGS.DOCUMENTS.STATUS.SENT` etc.). The locale JSON had flat dotted keys but `next-intl` interprets dots as path navigation, so lookup silently failed. All four locale files now use a nested `status` object.
- **Email shows wrong meeting time** (8:00 instead of 10:00 for a 10:00 Belgian AGM). Server formatted with the container's UTC timezone. Both `toLocaleString` calls in the documents email path now pass `timeZone: 'Europe/Brussels'`.
- **Sender display name shows "OpenCoop" instead of the coop's name** for any email going through platform SMTP. Cause: `process.env.SMTP_FROM` was used as a complete `From:` override (display name + address), which shadowed the coop's name. Fix parses just the address from the env var and always uses the coop's name as the display name. Affects all platform-SMTP emails on the platform — convocation, dividend notices, magic-link, registration mails, etc. — not just AGM documents. DKIM/SPF alignment is on the address domain, so deliverability is unchanged.
- **iframe title leaking as a visible badge** in some browsers/extensions on the documents-email preview. Title now uses the localized `previewTitle` key instead of the hardcoded English placeholder.

## [0.8.33] - 2026-05-08

### Added

- **HTML editor for AGM documents email body.** The plain textarea is replaced with a `contentEditable` WYSIWYG editor (same pattern as the convocation flow). Admins can paste rich HTML — `<strong>`, `<a>`, `<p>`, formatted tables, etc. — and it renders as-is in the outgoing email.
- **Live email preview** for AGM documents. A new endpoint `GET /admin/coops/:coopId/meetings/:id/documents-email/preview?shareholderId=…` returns the rendered HTML for one recipient; the documents page shows it inline in an iframe and refreshes after every save.
- **Explicit "Save draft" button** with "Saving..." / "Saved at HH:MM:SS" indicator. The blur-autosave on subject/intro is removed so admins always see whether their edits were persisted.

### Fixed

- **"Unexpected end of JSON input" on document delete.** The `api()` helper now reads the response body as text first and only parses JSON when there's content. Our DELETE and `PATCH /documents-email` endpoints return `void`, which NestJS serves as `200` with an empty body — `response.json()` was throwing for any caller of those endpoints, surfacing as a confusing alert on delete and a silent failure on draft save. Fix is in the helper, so any other endpoint in the codebase that returns void benefits too.

## [0.8.32] - 2026-05-08

### Added

- **Multi-file upload for AGM documents.** The picker on the AGM documents page now accepts multiple files at once. Uploads run sequentially with per-file error reporting — a single bad file (wrong type, oversize) doesn't block the rest.
- **Excel file support (`.xlsx` and legacy `.xls`)** alongside `.pdf` for AGM documents — useful for sharing the jaarrekening spreadsheet directly. 10MB per-file limit unchanged. Replace-in-place semantics unchanged (matches on display name regardless of extension).

## [0.8.31] - 2026-05-08

### Added

- **Share AGM agenda documents with members ahead of the meeting.** Coop admins can upload PDFs (jaarverslag, jaarrekening, begroting, etc.) per AGM, edit a per-meeting mailing (subject + intro), and send token-protected download links to every attendance via the existing email queue. Documents are reorderable (drag-and-drop) and replace-in-place when re-uploaded with the same display name, so links from already-sent mails keep working.
- **Per-recipient email tracking.** A 1×1 transparent tracking pixel embedded in the mail records `documentsEmailOpenedAt` per attendance. The download endpoint records `documentsDownloadedAt` on first hit. Send failures land in `documentsEmailError`. The admin status table polls every 10 seconds.
- **30-day post-AGM download window.** Download links remain valid until `meeting.scheduledAt + 30 days`, separate from the RSVP token expiry — members who couldn't attend can still review the documents afterwards.

### Security

- **Token-scoped public download endpoint.** `GET /public/meetings/rsvp/:token/documents/:docId` validates the token, checks the document belongs to the token's meeting, and enforces the 30-day window before streaming the PDF. Cross-meeting access returns 403.
- **HTML escaping on email template.** All admin-supplied or DB-stored fields (meeting title, document filenames, URLs) are escaped before interpolation into the `agenda-documents` template.
- **Single-send concurrency lock.** `documentsEmailSentAt` set within the last 60 seconds rejects further send attempts on the same meeting to prevent double-sends.

### API

- New (admin, COOP_ADMIN + canManageMeetings): `POST/GET /admin/coops/:coopId/meetings/:id/documents`, `PATCH/DELETE /admin/coops/:coopId/meetings/:id/documents/:docId`, `GET/PATCH /admin/coops/:coopId/meetings/:id/documents-email`, `POST /admin/coops/:coopId/meetings/:id/documents-email/send`, `GET /admin/coops/:coopId/meetings/:id/rsvp/attendance-statuses`.
- New (public, token-auth): `GET /public/meetings/rsvp/:token/documents/:docId` (PDF stream), `GET /public/meetings/rsvp/:token/pixel.gif` (open tracking).

### Migration notes

- Adds one new table (`meeting_documents`) and seven nullable columns across `meetings` and `meeting_attendances`. Additive only — safe rollback.
- Stores PDFs at `<UPLOAD_DIR>/meeting-documents/<meetingId>/<uuid>.pdf` on the API container's filesystem. Bronsgroen-scale workload (~50 attendances × few MB PDFs) is well within current Docker volume capacity.

### Privacy

- The tracking pixel must be disclosed in the coop's privacy policy. For Bronsgroen specifically, this requires an update to bronsgroen.be/privacy before the first send (manual step).

## [0.8.30] - 2026-05-08

### Changed

- **Proxy assignment now uses typed-name resolution instead of a member-list dropdown.** Both the public RSVP page and the logged-in dashboard meeting page replace the searchable list of all coop shareholders with two text inputs (first name + last name) and a confirmation card. The server fuzzy-matches the typed name against active shareholders (case + diacritic insensitive, Levenshtein-bounded with a runner-up gap rule) and either returns the single match for confirmation, reports `not_found`/`ambiguous`, or rejects the attempt if the candidate has already reached `maxProxiesPerPerson`.

### Fixed

- **GDPR: RSVP token holders no longer receive the full member directory.** The previous flow returned every active shareholder's first name, last name, and member number to anyone holding a valid RSVP token (one per coop member). The list endpoint is removed; the new resolver only ever surfaces a single name — and only one the requester typed themselves.
- **iPad: "Ik geef volmacht" no longer appears unresponsive.** Tapping the proxy CTA mounts a small input form rather than rendering 1000+ list items inside a scrollable card (which stalled iPad Safari). The page also auto-scrolls to the new section.
- **Generic proxy errors surface their own message.** Server errors and unparseable responses no longer fall through to the "no shareholder found with that name" copy.

### Security

- **Per-token rate limit on proxy resolution.** New `MeetingAttendance.proxyResolveAttempts` counter caps each RSVP token at 20 lifetime resolve attempts to bound enumeration risk. The increment is atomic via Prisma's `{ increment: 1 }` op so concurrent calls can't bypass it.

### API

- New: `POST /public/meetings/rsvp/:token/proxy/resolve` with `{ firstName, lastName }` → `{ delegateShareholderId, displayName }` on success, or `{ code }` (`not_found` | `ambiguous` | `cap_reached` | `rate_limited`) on failure.
- Removed: `GET /public/meetings/rsvp/:token/eligible-delegates`.

### Migration notes

- Adds nullable-default column `proxyResolveAttempts INTEGER NOT NULL DEFAULT 0` on `meeting_attendances`. No backfill required; existing rows pick up the default.

## [0.8.29] - 2026-05-07

### Added

- **Manual partial payments for savings share registrations.** Coop admins can now record individual installment payments against any `PENDING_PAYMENT` or `ACTIVE` BUY registration directly from the Transactions page — no bank import required. A new `+` button opens a dialog with amount and date fields. The system automatically advances the registration from `PENDING_PAYMENT → ACTIVE` on the first payment and to `COMPLETED` once fully paid.
- **Savings share payment progress indicator.** The Transactions admin list now shows "€X paid of €Y" under the total amount for incomplete savings registrations, giving admins an at-a-glance view of how far along each installment plan is. The same indicator appears on the shareholder's own Shares page under the status badge.

### Fixed

- **Holding period uses earliest payment date for savings shares.** When checking whether a shareholder can sell, the minimum hold date is now anchored to the first payment's `bankDate` rather than the registration's `registerDate` — correctly reflecting when the shareholder actually started investing.

### API

- `POST /admin/coops/:coopId/registrations/:id/payments` — add a manual partial payment (`amount`, `bankDate`) to a registration.

## [0.8.28] - 2026-05-05

### Added

- **Multi-role admin invitations.** New invitations can attach N roles via the same multi-select dropdown used for accepted admins. New `admin_invitation_roles` join table; existing pending invitations are migrated from the legacy single `roleId` without behavior change. On acceptance every invitation role becomes a `CoopAdminRole` for the new admin.
- **Edit roles on a pending invitation.** New `PUT /admin/coops/:coopId/team/invitations/:invitationId/roles`; the pending invitation row's static role badge is now the same multi-select dropdown as accepted admins.
- **Edit a team member's user profile.** New `PATCH /admin/coops/:coopId/team/:adminId/user`; pencil icon on each admin row opens a dialog to update name, email, and preferred language. Changing the email clears `emailVerified` so the new owner has to re-verify the address — mitigates the change-email → password-reset → account-takeover pattern.

### Migration notes

- `AdminInvitation.roleId` is kept (now nullable) for rollback safety; will be dropped in a follow-up.

## [0.8.27] - 2026-05-05

### Added

- **Resend pending admin invitations.** A Send-icon button beside every pending invitation row re-fires the invitation email with a rotated token and a fresh 7-day expiry — handy when the original message ended up in spam or the invitee asks for a new link without the admin having to revoke + re-invite. Old links stop working after a resend (token is rotated).

### Fixed

- Seed scripts (`seed.ts`, `seed-demo.ts`) now write CoopAdmin role assignments through the `coop_admin_roles` join table introduced in v0.8.26 — fixes the 26 e2e admin test failures from PR #110. No prod impact (seeds don't run on prod; real admins were migrated by the SQL backfill).

## [0.8.26] - 2026-05-04

### Added

- **Multiple roles per CoopAdmin.** A single admin can now hold N roles (e.g. "Project Manager" + "Meeting Admin"). Effective permissions are the union (OR-merge) of every assigned role's permissions, with `permissionOverrides` applied on top. New `coop_admin_roles` join table; existing one-role admins are migrated into it without behavior change. Team page replaces the per-row role dropdown with a multi-select; the last role is non-removable (backend also enforces ≥1 role per admin). Override dialog's "base permission" is now the OR-merge across roles, mirroring backend logic.
- **Bonus: onboarding now sources default roles from the shared `DEFAULT_ROLES` constant** instead of duplicated inline literals — fixes the drift where new coops weren't getting `canManageMeetings: true` on their seeded Admin role.

### API

- `PUT /admin/coops/:coopId/team/:adminId/role` (single `roleId`) → `PUT /admin/coops/:coopId/team/:adminId/roles` with `roleIds: string[]`.

### Migration notes

- `CoopAdmin.roleId` is kept (now nullable) for rollback safety; will be dropped in a follow-up after the rollout has stuck.

## [0.8.25] - 2026-05-04

### Added

- **`canManageMeetings` permission and "Meeting Admin" role.** The meetings admin controller previously had no `@RequirePermission` gate, so any user with a `CoopAdmin` row could administer the AGM regardless of their role. Now there's a fine-grained permission. The new "Meeting Admin" preset role grants only meeting access + view PII + view shareholder register — for users who should run an AGM without seeing or changing financial data. Existing `CoopRole` rows are migrated with `canManageMeetings: true` so today's admins keep their access; coop admins can later edit roles like "Viewer" to drop meeting access.

### Fixed

- **Backward-compat in `PermissionGuard` for in-flight access tokens.** Tokens issued before this deploy don't have `canManageMeetings` in their payload — guard treats missing entries in `LEGACY_DEFAULT_TRUE` as `true` so the 15-min refresh window doesn't lock anyone out. Drop the entry in a follow-up once all sessions have rotated past this deploy.

## [0.8.24] - 2026-05-04

### Fixed

- **Printable attendance sheet header looked disconnected from the new tall body rows.** v0.8.23 made body rows ~50pt with text pinned to flex-start, but the header stayed ~18pt with default vertical alignment — so reading down a column gave inconsistent positioning between header text and the first body row. Header now also pins to `flex-start` and gets `paddingVertical: 7` (was 4) for visual weight matching the body. The walk-in section header inherits the same style and updates together.

## [0.8.23] - 2026-05-04

### Fixed

- **Printable attendance sheet rows were too cramped to actually sign.** The signature column shared the row's ~34pt height with the text above it — fine for printed name + member number, not enough for a wet signature, especially on the 20 blank walk-in rows. Bumped row `minHeight` to 38 (≈50pt total) and pinned non-signature cells to `flex-start` so name/member#/via stay top-aligned and the new headroom all goes to the signature box.

## [0.8.22] - 2026-05-04

### Fixed

- **RSVP-status filter on the RSVP list and check-in attendance list didn't match displayed labels.** The free-text filter input compared against the column accessor's output (raw enum: `ATTENDING`/`ABSENT`/etc.) while the cell rendered the translated label (`Aanwezig`/`Afwezig`/etc.) — so typing "aanwezig" never hit a row. Replaced the text input with a multi-select dropdown using `DropdownMenuCheckboxItem`: tick one or more statuses to filter, untick all to show every row. Selected statuses are listed comma-separated in the trigger button. The sort accessor still returns the translated label so column-sort orders by what the user sees.

## [0.8.21] - 2026-05-04

### Added

- **Printable attendance sheet from the check-in page.** The `AttendanceSheetPdf` template already had a per-row signature column and 20 blank rows for walk-ins; this release wires it up to a "Printbare lijst" button that opens the PDF in a new tab, ready to print on the morning of the AGM. The endpoint (`GET /admin/coops/:coopId/meetings/:id/attendance-sheet`) is auth-guarded — fetched via bearer token + blob URL.
- **Per-column sort + filter on the RSVP list and the check-in attendance list.** Replaces the previous single status dropdown with the same two-row sort/filter header used by admin transactions/team. Columns on the RSVP list: shareholder, email, RSVP status, delegate, RSVP timestamp. Columns on the check-in list: name, member #, RSVP status, ballots, proxy-for, checked-in time.
- **Check-in row converted to sortable `<Table>`** while preserving the tap-to-check-in semantics — clicking any cell on the row still toggles the attendance.

## [0.8.20] - 2026-05-04

### Added

- **Ballot count visible at the AGM check-in desk.** When a shareholder holds active proxies, their attendance row now shows an amber "+N stembiljetten" badge (count = 1 self + N proxies) and a sub-line "Volmacht van: …" listing the grantor names. The registration desk reads the ballot count straight off the row instead of cross-referencing a separate proxy list. Backend `GET /admin/coops/:coopId/meetings/:id/attendance` now includes `proxiesHeld` per row — single extra query per request, grouped by delegate in-memory (not N+1). Translations updated for nl/en/fr/de.

### Added

- **Shareholders per project report** for coop admins. New report tab in Dashboard > Admin > Reports with a project selector that lists shareholder rows (name, type, share class, share count, capital, registration date) plus totals.
- **Backend endpoint** `GET /admin/coops/:coopId/reports/shareholders-per-project?projectId=...` with aggregation across multiple BUY registrations for the same shareholder/share class pair.
- **CSV export support** for the new report via the existing export flow (`shareholders-per-project` report type).
- **Translations** for the new report UI in NL/EN/FR/DE.

### Fixed

- **Shareholder sell action hidden for old holdings despite passing the holding period.** Sell eligibility in the shareholder dashboard and self-service sell endpoint now uses the earliest known acquisition date (`min(registerDate, firstPayment.bankDate)`) instead of only `registerDate`, preventing migrated registrations with newer register timestamps from being incorrectly blocked (e.g. 60-month coops).

## [0.8.13] - 2026-04-25

### Fixed

- **Admin "RSVPs" counter on the meeting overview always showed 0.** The GET endpoint behind that card never included `attendances` in its Prisma query, so the page's `meeting.attendances?.length` always landed on undefined. Now included, filtered to rows where `rsvpStatus != UNKNOWN` so the count reflects actual responses (not "everyone who got the convocation"). Selects only the fields the page uses, so payload stays light on 750-shareholder coops.

## [0.8.12] - 2026-04-25

### Added

- **Confirmation email after every RSVP**, with the meeting `.ics` attached for ATTENDING / PROXY responses (no attachment for ABSENT). Reuses the existing `meeting-rsvp-confirmation` template, now styled to match the convocation: coop logo, brand color from default `Channel.primaryColor`, human-readable date, signoff with the coop name, and a "Wijzig uw antwoord" button using the same magic-link token. Send is fire-and-forget — the RSVP itself is already persisted so an email failure (no inbox, ICS write error, queue down) only emits a warning. Postal-only shareholders are skipped.
- ICS title now prefixed with the coop name (e.g. `Bronsgroen — Algemene Vergadering 2026`) so events are identifiable in a busy calendar. Applied to both the new confirmation email attachment and the existing `/public/meetings/rsvp/:token/ics` download.

### Fixed

- **Coop logos didn't render in convocation/confirmation emails.** Email clients (Gmail, Outlook, Apple Mail) render messages standalone with no base URL, so a relative `<img src="/uploads/logos/x.png">` silently fails. Both email flows now resolve `coop.logoUrl` through a `toAbsoluteUrl` helper that prepends `NEXT_PUBLIC_WEB_URL`.
- `meeting-rsvp-confirmation` template now reads `coopPrimaryColor` from template data (was hardcoded platform blue), matching the convocation behaviour.

## [0.8.11] - 2026-04-25

### Added

- **Inline RSVP from the dashboard meeting page.** Logged-in shareholders no longer need to dig through their inbox to find the convocation email — the dashboard meeting detail page now shows their current RSVP status (if set, with timestamp), three RSVP buttons (Ik kom / Ik kom niet / Volmacht) with an inline delegate picker for proxy, and a "Toevoegen aan agenda" button that downloads the meeting as `.ics` (works with Apple Calendar, Google, Outlook, Thunderbird). All four locales updated.
- `GET /meetings/:id` (shareholder context) now returns `myAttendance: { rsvpStatus, rsvpAt, rsvpToken }` so the frontend can drive the existing public RSVP endpoints — same trust boundary as the magic-link flow.

## [0.8.10] - 2026-04-25

### Fixed

- **RSVP click recorded correctly but showed "Link verlopen" page.** After a shareholder clicked an RSVP option, the PATCH actually persisted their response, but `router.push('./thanks?...')` from `/<locale>/meetings/rsvp/<token>` resolved per the URL spec to `/<locale>/meetings/rsvp/thanks` (the trailing `<token>` segment got treated as a "file" and replaced). The dynamic `[token]` route then matched `thanks` as the token, the API GET 404'd, and the page rendered the expired card. Replaced with an absolute path containing both locale and token.

## [0.8.9] - 2026-04-25

### Fixed

- **WYSIWYG editor stayed empty despite the v0.8.8 starter pre-fill.** The starter HTML landed in `customBody` state but never reached the contentEditable DOM — the inline `editorRef.current.replaceChildren(...)` ran synchronously inside `fetchAll`, but the editor div is conditionally rendered on `meeting` being non-null and `meeting` is set in the same commit. The ref was null at write time and the call silently no-op'd. Moved the DOM sync into a dedicated `useEffect` keyed on `customBody` so it fires after render when the ref is live, with focus + content-equality guards so mid-edit refetches don't stomp on the user.

## [0.8.8] - 2026-04-25

### Fixed

- **WYSIWYG editor opened to a blank box.** The contentEditable convocation editor shipped in v0.8.7 had no starter content, so admins saw a bare cursor instead of the email content they could adapt. Editor now pre-fills with a localized starter template (greeting + intro with coop name + agenda placeholder + RSVP link + signoff) when no `customBody` has been saved yet, mirroring the server-default. Variables stay as `{{...}}` text and substitute at send time. New "Reset to default copy" button replaces editor content with a fresh starter. Truly-empty editor now shows a muted placeholder hint via CSS.

## [0.8.7] - 2026-04-25

### Added

- **Coop branding on convocation emails.** Emails now render with the coop logo at the top, the coop name in the title/salutation/signoff, and the brand-coloured CTA button (pulled from the default `Channel.primaryColor`, falling back to platform blue if no default channel is configured). Subject line is now `{coopName} — {title}` instead of `Oproeping - {title}`. New `{{coopName}}` placeholder for admins authoring custom bodies.
- **Human-readable meeting date.** Email body now formats `meetingDate` via `Intl.DateTimeFormat` using the recipient's language locale (`nl-BE` / `en-US` / `fr-BE` / `de-DE`), so what used to read `"2026-05-09T08:00:00.000Z"` now reads `"zaterdag 9 mei 2026 om 10:00"`.
- **WYSIWYG editor for the custom email body.** The HTML-source textarea on the admin convocation page is replaced with a `contentEditable` div that shows the email content rendered (paragraphs, headings, formatting). Variables like `{{rsvpUrl}}` remain visible as text so admins can position them by typing prose around them. Initial content loads via `DOMParser` + `replaceChildren` (only when the editor isn't focused, so refetches don't stomp on in-progress edits); `innerHTML` captured on blur.

## [0.8.6] - 2026-04-25

### Added

- **Personalized convocation PDF attached to every outgoing email.** Each shareholder now receives the official AGM letter as a PDF in their inbox (filename `oproeping-{First}-{Last}.pdf`). The PDF is rendered per shareholder via `MeetingPdfService.convocation()` and persisted to `UPLOAD_DIR/convocations/<meetingId>/<shareholderId>.pdf` so the Bull email worker can attach it by path. Shared-inbox households get one email with one attachment per named family member, so each person has their own personalized letter. Same attachment shows up in the `[TEST]` email when admins use "Send a test to me", so what they see in their own inbox matches what real recipients will get.

### Changed

- **Convocation email copy emphasizes the RSVP link covers all three responses (NL/EN/FR/DE).** The CTA button is renamed from "RSVP hier" to "Reageer op de oproeping" and the body explicitly calls out attend / decline / proxy as one-click options under the same link. Lowers the cognitive load when a shareholder is deciding what to do — proxy is no longer hidden behind the "if you can't attend" framing.

### Fixed

- PDF render failures for a single shareholder no longer block the entire convocation email. The flow now warns and sends the email without that one attachment instead of failing the whole inbox group.

## [0.8.5] - 2026-04-25

### Added

- **Per-coop convocation notice period.** New `Coop.minConvocationDays` setting (default 15, the WVV norm). Migration sets Bronsgroen to 14 to match their statuten, so their 2026-05-09 AGM doesn't trigger a "short notice" override even though convocations go out exactly 14 days prior. Replaces the previously-hardcoded 15-day check in the convocation flow.
- **Editable convocation email per meeting.** `Meeting.customSubject` and `Meeting.customBody` columns. Admins can now write a custom subject and HTML body with `{{rsvpUrl}}`, `{{shareholderName}}`, `{{meetingTitle}}`, `{{meetingDate}}`, `{{meetingLocation}}`, `{{agendaList}}` placeholders. Default RSVP CTA is auto-appended when the body has no link reference, so the link can never be silently dropped.
- **Real email-body preview in admin UI.** New `GET /admin/coops/:c/meetings/:m/convocation/email-preview?shareholderId=X` endpoint returns `{subject, html, recipientEmail}` rendered exactly as that shareholder would receive it. Convocation page now shows a sandboxed iframe live-previewing the email before send.
- **"Send a test to me" button.** New `POST /convocation/send-test` endpoint sends the actual convocation flow to the current admin's email (subject prefixed `[TEST]`). Lets an admin verify the rendered email + subject + RSVP link in their own inbox before blasting all shareholders.

### Changed

- **Retry-safe convocation send.** `MeetingAttendance.convocationSentAt` is now stamped per inbox group on each successful email send. The `send()` filter targets only attendances where `convocationSentAt IS NULL`, so calling Send again after a partial failure mails only the previously-failed shareholders — no duplicates. Existing RSVP tokens are preserved on retry, so emails already in flight keep working links. Drops the previous meeting-status-based `alreadySent` early-return in favour of attendance-level truth. Uses `upsert` for the attendance create so two concurrent send() calls don't race on the unique constraint.
- **Convocation `BadRequestException` wording**: error no longer cites "statuten Art. 22 requires 15 days" since the threshold is now per-coop. Reads "Meeting is less than {n} days away (this coop's configured minimum convocation notice). Set confirmShortNotice=true to override."

### Fixed

- **Admin PDF preview button returned 401.** The "preview convocation" button on the admin convocation page was a bare `<a href>` that opened a new tab, so the browser never sent the localStorage JWT. Switched to `fetch` with `Bearer` auth + `URL.createObjectURL` to open the PDF as a blob URL.

## [0.8.4] - 2026-04-23

### Fixed

- **Historical shareholders could no longer register or pay.** The public register flow (`POST /coops/:slug/register` and its channel-scoped sibling) threw a hard 409 `"A shareholder with this email already exists in this cooperative"` whenever the email matched a row in the coop's register — even when that row was a migration leftover with no linked `User` account. For Bronsgroen that's 98.8% of shareholders (751 of 760); anyone in that group trying to buy their first online share bounced. Triggered by an Els Rinkes complaint: she was in our register since May 2015 (LED groepsaankoop invoice on her name) but had never paid her €125 share, so the new "buy a share" flow refused her with no recovery path.

  The magic-link auth flow (`/auth/magic-link/request`) already knew how to claim orphan shareholders (auto-create `User` + link row), so the register flow now routes there instead of failing. Adds a preflight email lookup in `publicRegister` that returns a soft `{ status: 'existing_shareholder', email, hasUserAccount }` response; the frontend opens a dialog offering to send a one-time login link via the existing `/auth/magic-link/request` endpoint rather than the previous browser alert.

  Gift purchases (`isGift: true`) skip the preflight entirely — the email on a gift belongs to the recipient, not the buyer, so "already a shareholder" is not a blocker and surfacing it would leak the recipient's membership to an anonymous gift-buyer.

### Changed

- Frontend dialog surfaces magic-link send failures (429/500/network) via an i18n'd red-banner instead of silently resetting the button. Translation keys `registration.existingShareholder.*` added in NL/EN/FR/DE.

## [0.8.3] - 2026-04-23

### Changed

- **Redesigned the step-3 payment confirmation page to read unambiguously as success.** Prod DB analysis found 5 duplicate registrations out of 47 organic post-migration registrations (21%) — logged-in shareholders re-submitting the form 40s–5min after the first success because the payment-instructions page didn't look confirmed. Two pairs led to double bank transfers before users noticed. The page now leads with a large ✓ + "Je bestelling is bevestigd" + order summary, shows the email address we just sent the details to (reassuring users they can close the page), adds a 3-step "what happens next" timeline so the payment step is clearly the _next_ step not a re-submit trigger, and ends with an "Ik ben klaar" exit link instead of dead-ending.
- **Responsive payment-details layout.** Mobile (<md) now puts copy-to-clipboard tiles (IBAN / amount / OGM) primary and collapses the EPC QR behind a toggle — the QR was structurally useless there since you can't self-scan a code on the same device. Desktop keeps the QR as the hero (cross-device scan use case). A "Kopieer alle gegevens" button puts a formatted block on the clipboard for pasting into a banking app or messaging a partner. Every copy tile includes a `Copied ✓` / `Select and copy manually` feedback state with `aria-live` announcements for screen readers.
- **Share-purchase confirmation email rewritten in NL/EN/FR/DE.** "Order confirmed" framing, explicit "nothing more to do on our website" reassurance, matching 3-step timeline, "no rush" closer. Dropped BIC (not needed for Belgian transfers), added a beneficiary row.

### Fixed

- **`onSubmit` re-entrancy guard.** `disabled={submitting}` on the submit button relied on a React re-render that could miss a rapid double-click during the preceding `form.trigger()` await. Added an `if (submitting) return` short-circuit before the async validation. Belt + braces for the same double-submit class the UX redesign targets.
- **`publicRegister` now resolves `recipientEmail` inside a `try/catch`.** A throw in the post-creation email lookup would have rejected the whole request _after_ the registration and confirmation email had already succeeded, producing exactly the duplicate-retry scenario the PR addresses. The email is cosmetic UI reassurance and must never fail the flow.

### Research note

- No public deep-link URI schemes exist for Belgian banking apps (BNP Easy Banking, Belfius, KBC Mobile, Argenta, ING) for arbitrary SEPA transfers as of 2026-04. Payconiq/Wero require merchant integration. Clipboard + EPC QR remains the pragmatic standard.

## [0.8.2] - 2026-04-22

### Fixed

- **Coop-branded magic-link login silently bounced users back to `/login`.** The channel-scoped magic-link page (`coop-magic-link-content.tsx`) called `saveSession()` after a successful verify, but `saveSession()` only wrote to the `savedSessions[]` multi-account store — not to the top-level `accessToken`/`refreshToken`/`user` localStorage keys that `dashboard/layout.tsx` checks on mount. So shareholders verified their token successfully (audit log confirmed every attempt), got JWTs issued, then the dashboard redirect immediately sent them back to `/login` because the keys it reads were never populated. Fixed by mirroring inside `saveSession()`/`updateActiveSessionToken()` so no callsite can forget. Triggered by Jef de Bie's Bronsgroen login complaint — his audit log showed 5 successful magic-link verifies across 6 weeks, none of which landed him in the dashboard.
- **Emancipation claim page had the same bug.** `emancipate/[token]/page.tsx` wrote tokens but not `user`, so any minor turning 18 and claiming their account would bounce to `/login` the same way. Now uses `saveSession()`.
- **Hourly `AdminNotificationsService` Prisma error on prod** — `shareholder_emancipation_tokens.recipientUserId does not exist`. The v0.8.0 migration created the column as snake_case (`recipient_user_id`) but the Prisma schema field has no `@map`, so every scheduled query errored. Renames the column + FK constraint to match the camelCase convention used by every other column in the table.
- **API audit logs recorded the Docker internal proxy IP (`::ffff:172.18.0.2`) instead of the real client IP.** Added `app.set('trust proxy', 2)` for the Cloudflare → Caddy → API chain so `req.ip` resolves to the actual client.

### Changed

- Centralized the top-level-key mirror inside `sessions.ts` and removed 10 duplicated `localStorage.setItem` triplets from the call sites (`magic-link`, `oauth-callback`, `register`, `onboarding`, `email-first-login`, `invite`, `api.ts` refresh). New callers only need `saveSession({ accessToken, refreshToken, user })` — no more foot-guns.

### Migration

- `20260422120000_fix_recipient_user_id_column_name` — idempotent rename of the stray snake_case column and its FK constraint. Guarded with `DO $$ ... END $$` existence checks so re-running after a partial failure is safe. 1 row affected on prod; rename is instant.

## [0.8.1] - 2026-04-17

### Fixed

- **Household linking now works when neither shareholder has a login yet.** The admin dialog's search previously required an existing `User` account for the target, leaving the dropdown empty when both members of a household were pure imports (the common case for cooperatives migrating from spreadsheets). The search is now shareholder-keyed; when the picked target has no `User`, the backend auto-creates a passwordless one from the target's email inside the same transaction as the link. UI unchanged from the admin's perspective. Triggered by the Laurette Beusen / Jan Stevens case in prod (both imported, neither ever logged in).

## [0.8.0] - 2026-04-14

### Added

- **Shared-email households** — couples, guardians with minor children, and elderly shareholders with caregivers can now share one login/inbox while each remains a distinct shareholder with their own voting rights. Generalizes the existing minor/parent pattern: a Shareholder with `email=null` and `userId=<primary-user-id>` routes all communications through that User's inbox. Triggered by a real Bronsgroen case (husband + internet-illiterate wife sharing one email) surfaced ahead of the 2026-05-09 AGM.
- **Admin household linking UI** — on the shareholder detail page, admins can search an existing User by email and link a shareholder to that User's household. Linked shareholders inherit comms routing; `shareholder.email` is cleared to NULL.
- **Emancipation flow** — any linked shareholder can be graduated to their own login via a token-based flow. Generalizes the existing minor-turning-18 upgrade to also serve household splits. Reuses the renamed `ShareholderEmancipationToken` table with a `reason` enum (`MINOR_COMING_OF_AGE` | `HOUSEHOLD_SPLIT`). New public claim page at `/emancipate/[token]`.
- **Email resolver helper** — single source of truth `resolveShareholderEmail(shareholder)` returning `user.email ?? shareholder.email ?? null`. Every outbound email-send site in the API now routes through it. Convocation sender dedupes by inbox so a household sharing one email gets ONE invite enumerating all household shareholders.
- **CSV import `linkedTo` column** — optional column lets bulk imports create household members by referencing the primary's email. Validation gated: duplicate emails without `linkedTo` still rejected.
- **Audit script** — `packages/database/prisma/audit-household-data.ts` reports data inconsistencies (orphans, email divergences, existing multi-shareholder Users) before prod deploy.

### Changed

- **BREAKING (external API):** `POST /external-api/shareholders/query` response shape changed from `[{email, found, ...}]` to `[{email, shareholders: [...]}]`. The `found` boolean is gone — consumers use `shareholders.length > 0`. Fan-out: `POST /external-api/shareholders/status` now applies updates to all household matches. See `docs/migrations/2026-04-14-ecopower-api-breaking-change.md` for the upgrade path. EcoPower integration contacts must be notified before prod deploy.
- **Email uniqueness is no longer strict within a coop** — the `@@unique([coopId, email])` constraint stays (nullable column allows multiple nulls), but application-layer dedup in shareholder create/update now permits the same non-null email across shareholders that share a `userId` (household). Cross-household collisions still reject.
- **Dividend CSV export gained an "Email source" column** — indicates whether the exported email came from `user`, `shareholder`, or `none`, for bank-upload diagnostics.

### Fixed

- **Convocation & reminder sends dedupe by inbox** — previously a household sharing one email would receive one reminder per shareholder; now one per inbox enumerating all members.
- **Gift certificate send respects household routing** — `onRegistrationCompleted` gift path also uses the resolver (was missed in the initial Task 2 sweep, fixed before the feature shipped).
- **Cross-tenant shareholder access in household link endpoint** — the admin link endpoint now scopes the shareholder lookup by the route `coopId`, preventing a COOP_ADMIN in coop A from touching a shareholder in coop B.
- **Magic-link orphan fallback hardened** — linked shareholders (userId set, email null) can never trigger auto-User-creation during magic-link lookup (already defensively correct; test coverage added to prevent regressions).

### Migration

- Renames the Prisma table `minor_upgrade_tokens` → `shareholder_emancipation_tokens` in place, backfills `reason = 'MINOR_COMING_OF_AGE'` for existing rows, adds the `recipient_user_id` column. Data-preserving — no existing minor tokens lost.

## [0.7.67] - 2026-04-14

### Fixed

- **AGM edit page client error** — used `use(params)` (React 19 async-params pattern) but the project is Next.js 14 + React 18. Swapped to `useParams()` matching the sibling detail page.

## [0.7.66] - 2026-04-14

### Fixed

- **AGM date input showed MM/DD/YYYY on EN-browser OSes** — native `<input type="datetime-local">` uses the browser OS locale, not the app UI language. Replaced with two text inputs (`Datum DD/MM/JJJJ` + `Tijd HH:MM`) that always use European format regardless of OS.
- **Reminder days selector was a fixed checkbox set** (14/7/3/1) — now a free-text field accepting any comma-separated numbers.

### Added

- **Edit meeting settings after creation** — AGM settings (type/title/date/location/format/voting weight/max proxies/reminder days) are now editable from the meeting detail page via a new "Vergadering bewerken" button. Reuses the create form in PATCH mode.

## [0.7.65] - 2026-04-14

### Added

- **Algemene Vergadering (AGM) feature** — end-to-end workflow for Belgian coop annual general meetings.
  - Admin: create meetings, build agendas (informational / resolution / election items), send convocations via email with personalized PDF attachment + RSVP magic link, track RSVPs, manage proxies (volmachten), live check-in at the door, record votes, generate and sign minutes.
  - Shareholders: public magic-link RSVP page (no login required) with ATTENDING / ABSENT / PROXY flows, `.ics` calendar download, signed volmacht upload.
  - Self-service kiosk: admin starts a kiosk session, iPad at the door lets shareholders search their name and sign in with a signature pad.
  - PDF templates: convocation, volmacht form, attendance sheet (RSVP-filtered with walk-in block), minutes — all NL/EN/FR/DE.
  - Statuten-compliant voting math: configurable SIMPLE / TWO_THIRDS / THREE_QUARTERS majority per resolution, with abstentions correctly excluded per Belgian WVV + coop bylaws.
  - Art. 23 proxy enforcement: self-delegation blocked, cross-coop blocked, per-delegate max configurable per meeting (default 1).
  - Daily reminder Bull job (09:00 Europe/Brussels) fires configurable reminders (`reminderDaysBefore`, default `[3]`) to shareholders still marked UNKNOWN.
  - 9 new Prisma models: Meeting, AgendaItem, AgendaAttachment, Resolution, Vote, Proxy, MeetingAttendance, MeetingMinutes, MeetingKioskSession.

## [0.7.64] - 2026-04-14

### Fixed

- **Emails now respect user language preference with NL fallback** — share purchase, welcome, dividend statement, password reset, magic link, and gift certificate emails were hardcoded English, ignoring `User.preferredLanguage`. All templates now render in NL/EN/FR/DE with Dutch as the fallback. Fixes Bronsgroen complaint that `nl_BE` browser users were receiving English emails.
- **Payment confirmation and message notification fallback flipped from EN to NL** — the two already-multilingual templates were falling back to English for unknown languages; now fall back to Dutch for consistency.

### Changed

- **Shareholder registration and coop onboarding persist current UI locale** — the language users are browsing in (`nl`/`en`/`fr`/`de`) is now saved as their `preferredLanguage`, so future emails match the language they signed up in.

## [0.7.63] - 2026-04-14

### Fixed

- **MCP API key dialog config snippet background overflow** — the JSON config block in the "API key created" dialog cut off its background mid-line when the long `Authorization: Bearer ...` line overflowed horizontally. The `<pre>` now grows to its content width with `inline-block` inside a scroll wrapper, so the muted background spans the full snippet.

## [0.7.62] - 2026-04-13

### Fixed

- **Missing migration for `api_keys` table** — the `ApiKey` model was added to the schema in 0.7.61 but no Prisma migration file was generated. Prod and acc deployments use `prisma migrate deploy` which requires migration files, so the table wasn't being created. Added the missing migration.

## [0.7.61] - 2026-04-13

### Added

- **Authenticated admin MCP server** — coop admins can now connect Claude or other AI assistants to query their cooperative's data via MCP. 13 read-only tools cover shareholders, transactions, analytics, share classes, projects, and annual overviews. Date range and channel filtering support campaign attribution analysis.
- **Per-user API keys** — admins generate personal API keys in dashboard Settings → AI API Keys. Keys are SHA-256 hashed, revocable, and scoped to one cooperative. The creation dialog shows a ready-to-paste Claude MCP config snippet.
- **Key management REST API** — `GET/POST/DELETE /admin/coops/:coopId/api-keys` for creating, listing, and revoking API keys programmatically.

### Removed

- **Public MCP endpoint** — the unauthenticated `POST /mcp` endpoint that exposed coop info, bank details, and investment stats has been replaced by the authenticated version.
- **llms.txt endpoints** — `GET /llms.txt` and `GET /llms-full.txt` removed (exposed sensitive data without authentication).

## [0.7.59] - 2026-04-10

### Fixed

- **Payment dialog date picker respects user locale** — replaced native `<input type="date">` (which shows mm/dd/yyyy on US-configured systems) with the existing locale-aware DatePicker component in both the transactions and shareholder detail payment dialogs.
- **Clarified payment dialog dismiss button** — the "Confirm" button that only closed the dialog was confusing next to the "Mark as completed" action. Now shows "Cancel" when mark-complete is available, and "Close" when just viewing payment info.

## [0.7.58] - 2026-04-10

### Added

- **Participant names in admin messages overview** — the Participants column in the admin Postvak now shows actual names instead of a count. Broadcast messages display "All shareholders"; direct messages show up to 2 participant names with an ellipsis for overflow.

## [0.7.57] - 2026-04-10

### Changed

- **Removed Payconiq/Bancontact link from payment dialogs** — the link to `payconiq.com` has been removed as the site is outdated and unhelpful. The EPC QR code and copy-OGM button remain the primary payment tools.

## [0.7.56] - 2026-04-10

### Fixed

- **Payconiq/Bancontact link works on iOS Safari** — replaced the `payconiq://` custom URL scheme with `https://payconiq.com` (HTTPS universal link). iOS Safari blocks custom schemes with "address is invalid" when the app is not installed; the HTTPS link opens the Payconiq website as a fallback instead.
- **Copy OGM reference button in payment dialogs** — a clipboard icon now appears next to the structured reference (OGM) in all payment dialogs. Tapping it copies the reference and briefly shows a checkmark, making it easy to paste into any banking app on mobile.

## [0.7.55] - 2026-04-10

### Fixed

- **Message notification email deep-links to conversation** — the "View message" button in shareholder notification emails now links directly to the specific conversation (`/dashboard/inbox/{conversationId}`) instead of the generic inbox. Previously shareholders would land on the inbox list and sometimes start a new thread instead of replying in-place.

## [0.7.54] - 2026-04-10

### Added

- **Payconiq/Bancontact deep link in payment dialogs** — a "Pay via Payconiq / Bancontact" link now appears below the EPC QR code in all payment dialogs (admin transaction view and shareholder share purchase/pending-payment screens). On mobile, tapping opens the Payconiq or Bancontact app pre-filled with the amount, currency, and OGM structured reference.
- **Participant names in admin messages overview** — the Participants column in the admin Postvak now shows actual names instead of a count. Broadcast messages display "All shareholders"; direct messages show up to 2 participant names with an ellipsis for overflow.

## [0.7.53] - 2026-04-09

### Fixed

- **E2E test alignment** — updated shareholder dashboard E2E test to reflect settings being in the user dropdown instead of the sidebar.

## [0.7.52] - 2026-04-09

### Changed

- **User settings moved to user dropdown** — the "Settings" link previously shown in the sidebar under "My Account" is now accessible directly from the user dropdown at the bottom of the sidebar. This follows standard SaaS UX patterns (Linear, GitHub, Notion) and reduces sidebar clutter.

## [0.7.51] - 2026-04-09

### Added

- **Configurable notification digest time** — coop admins can now set the hour (UTC) at which their daily or weekly email digest is delivered. Previously hardcoded to 09:00 UTC; now each admin picks their preferred time in the notification settings.

### Fixed

- **Notification settings unreachable for admins** — the "Settings" link was missing from the admin sidebar, making notification preferences inaccessible for coop admins. A "My Account" section with a Settings link is now visible in the admin navigation.

## [0.7.50] - 2026-04-09

### Added

- **Cancel transactions for coop admins** — coop admins can now cancel erroneous or duplicate transactions directly from the transaction list. A cancel button (ban icon) appears for `PENDING` and `PENDING_PAYMENT` transactions. Clicking opens a confirmation dialog with an optional reason field. Cancellation is blocked for transactions that have already been completed or are in active payment processing.

## [0.7.49] - 2026-04-09

### Added

- **Email notifications for coop admins** — coop admins can now configure per-coop email notification preferences in their account settings. Choose which events trigger a notification (new shareholder registered, share purchase, share sale, payment received) and the frequency: immediate (every event), daily digest, or weekly digest. Each admin's settings are independent per cooperative.

## [0.7.43] - 2026-04-04

### Fixed

- **Sold-back shares no longer appear in Aandelenbezit table** — when a shareholder sells shares back, the sold registration was previously listed as extra "owned shares" in the Shareholdings table. The table now correctly shows only active BUY registrations with remaining share count, computed as vested shares minus sold quantity. The sell dialog also correctly limits the sellable quantity to actually-owned shares.

## [0.7.42] - 2026-04-04

### Added

- **Send message button in shareholder detail** — coop admins can now send a direct message to a shareholder directly from the shareholder detail page, without navigating to the Inbox compose page. A "New Message" button in the header opens an inline dialog with subject and body fields.
- **Multilingual message notification emails** — shareholder email notifications for new inbox messages are now sent in the shareholder's preferred language (NL/EN/FR/DE), consistent with other transactional emails.

## [0.7.41] - 2026-04-04

### Improved

- **Clickable shareholder names in admin transaction list** — shareholder names in the Transactions overview are now links that navigate directly to the shareholder detail page, making it easy to verify share age and history before processing buybacks.

## [0.7.40] - 2026-03-23

### Added

- **Payment confirmation email with share certificate** — when a share purchase payment is completed (via Ponto auto-match, admin manual complete, CSV import, or manual match), the shareholder now receives an automatic email confirmation with their share certificate PDF attached and a link to their dashboard. The email is translated in all 4 supported languages (NL/EN/FR/DE) based on the shareholder's preferred language setting.

## [0.7.39] - 2026-03-23

### Added

- **Signature image upload in admin settings** — coop admins can now upload a PNG/JPG signature image directly from the admin settings page (under Certificate Signatory). The image is stored per-coop and rendered on share certificates above the signature line.

## [0.7.37] - 2026-03-23

### Added

- **Signature image on share certificate** — coops can now configure a signature image (`certificateSignatureUrl`) that appears above the signatory name on generated share certificates. Wouter's signature has been configured for Bronsgroen.

## [0.7.35] - 2026-03-21

### Fixed

- **MFA login lockout resolved** — users who enabled 2FA (password + authenticator app) were permanently locked out after setup. The MFA verification endpoint correctly validated the TOTP code but then re-issued an mfa-pending challenge token instead of the real access token, making login impossible. Fixed for both password+MFA and magic link login flows. Also fixed coop-branded magic link pages which had no MFA step at all, silently storing undefined tokens.

## [0.7.34] - 2026-03-16

### Fixed

- **Admin transactions: "Type" column header now shows translated text** — the Type column header in the coop admin Transactions overview was displaying the raw translation key `transactions.type` instead of the label "Type". Fixed by using the correct `transactions.typeLabel` key, which is properly translated in all 4 supported languages (EN/NL/FR/DE).

## [0.7.33] - 2026-03-15

### Added

- **Multi-bank CSV import** — bank import now supports Belfius, KBC, ING, and BNP Paribas Fortis CSV formats in addition to the generic format. Select your bank from the dropdown before uploading.
- **Manual transaction matching** — clicking "Match" on an unmatched bank transaction now opens a dialog listing pending registrations (shareholder name, OGM code, amount) for one-click matching.

## [0.7.32] - 2026-03-15

### Added

- **Changelog page for coop admins** — a "What's New" page is now available in the admin sidebar (Megaphone icon). Shows all platform releases with version, date, and categorized changes (Added/Fixed/Changed etc.) in a timeline layout with color-coded badges.

## [0.7.31] - 2026-03-15

### Fixed

- **Account switcher: sidebar now updates after switching** — switching to another account in the sidebar dropdown now correctly updates the displayed name, email, role, and navigation items. Previously the sidebar kept showing the old account's info until a manual page refresh.

## [0.7.30] - 2026-03-15

### Added

- **Multi-account switching** — users can now log in with multiple accounts and switch between them from the sidebar. Clicking the user area at the bottom of the dashboard opens a dropdown showing all saved accounts, an "Add account" link, and logout. Useful for switching between coop admin and shareholder views without re-entering credentials.

## [0.7.29] - 2026-03-15

### Fixed

- **Coop admin homepage redirect** — coop admins landing on `/dashboard` are now immediately redirected to `/dashboard/admin` instead of seeing the shareholder overview (which showed all zeros). System admins are redirected to `/dashboard/system`.

## [0.7.28] - 2026-03-15

### Added

- **Referral links use coop website URL** — referral links now use the per-coop configured website URL instead of the generic opencoop.be domain.

## [0.7.27] - 2026-03-15

### Changed

- **Referral code format** — referral codes now use a `firstname1234` style format for a friendlier, more recognizable code.

## [0.7.26] - 2026-03-13

### Added

- **Favicon** — OpenCoop now has a browser favicon based on the logo: a rounded blue square with the building icon. Shows in browser tabs and bookmarks.

## [0.7.25] - 2026-03-13

### Added

- **EPC QR code: share count in description** — QR payment descriptions now include the number of shares, e.g. "Aankoop 3 aandelen" or "Terugbetaling 1 aandelen". Available in EN/NL/FR/DE.

## [0.7.24] - 2026-03-13

### Added

- **EPC QR code: payment description** — QR codes now include a human-readable description ("Share purchase" / "Share refund") in the unstructured remittance field, so banking apps display what the payment is for when scanned. The same description also appears as a label below the QR code in the UI. Available in EN/NL/FR/DE.

## [0.7.23] - 2026-03-13

### Fixed

- **EPC QR code: BIC guard in transactions page** — the admin transactions page still showed "IBAN is missing" error for shareholders with IBAN but no BIC. Missed location from the v0.7.22 fix.

## [0.7.22] - 2026-03-13

### Fixed

- **EPC QR code: BIC no longer required** — shareholders with a valid IBAN but no BIC can now generate QR codes for share transactions. Per the EPC QR standard (version 002), BIC has been optional since SEPA dropped the requirement in November 2016. The QR code renders with an empty BIC field, which is fully valid and accepted by banking apps.

## [0.7.21] - 2026-03-13

### Fixed

- **IBAN/BIC placeholder clarity** — updated placeholder text to explicit `e.g.` format and added helper copy below each field ("Example format only. Enter the shareholder's own IBAN/BIC.") so admins no longer mistake the example values for the shareholder's actual saved data. Also improved mobile layout with single-column stacking.

## [0.7.16] - 2026-03-12

### Fixed

- **Certificate dates** — certificates now show the payment date (date of registration in shareholder register) instead of the signup date
- **Certificate placement** — moved certificate download button from "Registration History" to "Shareholdings" table on the admin shareholder detail page
- **Certificates restricted to completed registrations** — certificate generation now requires COMPLETED status (payment confirmed) instead of allowing ACTIVE registrations

## [0.7.15] - 2026-03-12

### Changed

- **Transaction tables: separate date columns** — split single "Date" column into "Registration Date" and "Payment Date" in both the transactions page and shareholder detail page, so dividend-relevant payment dates are clearly visible
- **Inline payment date editing** — click the payment date on any completed registration to edit it directly in the table (replaces the previous modal approach)

## [0.7.14] - 2026-03-12

### Fixed

- **Admin: shareholder type change error display** — show actual backend error messages instead of generic "Something went wrong" when saving shareholder changes fails
- **Admin: parent/guardian warning** — show a clear warning when the selected parent/guardian has no user account, explaining they need an account before they can be linked as parent

## [0.7.13] - 2026-03-12

### Added

- **Payment confirmation on shareholder detail page** — coop admins can now mark registrations as complete and view QR payment details directly from a shareholder's detail page (previously only available on the transactions page)
- **Payment date picker** — when marking a registration as complete, admins can set the actual payment date (defaults to today) in both the transactions page and shareholder detail page
- **Edit payment date** — coop admins can edit the payment date on completed registrations via a calendar icon button, useful for correcting dates after the fact

## [0.7.12] - 2026-03-12

### Added

- **Admin: shareholder type management** — coop admins can now change shareholder type (Individual/Company/Minor) and set parent/guardian relationships directly from the admin shareholder detail page
- **Data fix script** — `fix-jasmine-maurice-email-swap.ts` corrects email swap between Maurice and Jasmine Verriet from migration

## [0.7.11] - 2026-03-12

### Added

- **Referral link system** — cooperators can share referral links to invite new shareholders, with tracking and referral success email notifications to the referrer

### Fixed

- **Code review fixes** — addressed review issues in referral system (cookie notice click blocking, E2E test stability)

## [0.7.10] - 2026-03-11

### Added

- **Data Processing Agreement (DPA)** — new `/dpa` page with full GDPR Article 28 compliant DPA content in 4 languages (EN, NL, FR, DE), covering sub-processors, data retention, breach notification, audit rights
- **Cookie notice banner** — informational cookie banner for essential cookies, dismissible via localStorage, all 4 languages
- **Legal footer links** — Terms & Conditions, Privacy Policy, and DPA links added to marketing footer

## [0.7.9] - 2026-03-10

### Added

- **Shareholder bulk import** — import shareholders from CSV or Excel (.xlsx) files via the admin dashboard
  - Two-step flow: dry-run validation first, then commit on confirmation
  - Validates required fields per shareholder type (INDIVIDUAL, COMPANY, MINOR)
  - Email uniqueness checks (per-coop), date format validation, 5000 row limit
  - Encrypts nationalId fields before storage
  - CSV template download for easy onboarding
  - Frontend import dialog with file upload, preview stats, and per-row error details
  - i18n support in all 4 languages (EN, NL, FR, DE)
  - MIME type validation on file upload
  - Audit log written atomically inside the same database transaction

## [0.7.8] - 2026-03-10

### Added

- **Token refresh mechanism** — JWT access tokens now expire after 15 minutes and are silently refreshed using 30-day refresh tokens, eliminating session loss on page navigation
- **Logout endpoint** — `POST /auth/logout` revokes all refresh tokens server-side
- **Refresh token model** — new `RefreshToken` database table with hashed tokens, expiry, and soft revocation

### Changed

- **Frontend API client** — on 401, automatically attempts token refresh and retries the original request before redirecting to login (singleton pattern prevents concurrent refresh races)
- **All auth flows** — login, register, onboarding, magic link, OAuth, passkey, MFA, and invite accept now issue and store refresh tokens

## [0.7.7] - 2026-03-10

### Fixed

- **Dashboard: parent sees only minor's shares** — sort shareholders by type priority (INDIVIDUAL > COMPANY > MINOR) so the parent's own record always appears first
- **Data fix script** — `fix-minor-shareholder.ts` corrects minor shareholders that share a userId with their parent

## [0.7.6] - 2026-03-10

### Fixed

- **Security: open redirect in OAuth callbacks** — validate `state.redirect` starts with `/` and has no `//` to prevent redirect to external domains
- **Security: Swagger docs production exposure** — restored `NODE_ENV !== 'production'` guard on Swagger setup
- **Security: permission guard bypass** — old JWTs missing `coopPermissions` claim now get `ForbiddenException` instead of full access
- **Admin: canManageMessages permission** — added to admin UI and role defaults
- **E2E: flaky sell-shares test** — added bankIban to seed data

### Changed

- `.gitignore` updated to block stale build artifacts, PII exports, and `.claire/` directory

## [0.7.3] - 2026-03-10

### Fixed

- **Ecopower card on shareholder detail** — squash merge also lost the Ecopower client checkbox and ID field on the shareholder detail page

## [0.7.2] - 2026-03-10

### Fixed

- **API key generation endpoint missing** — squash merge of Ecopower PR lost the `POST api-key/regenerate` admin endpoint
- **Ecopower shareholder filter missing** — squash merge also lost the `ecoPowerClient` query parameter on the shareholders list

## [0.7.1] - 2026-03-10

### Fixed

- **Settings save failing** — `termsUrl` (a Channel field) was sent to the coop update endpoint, rejected by `forbidNonWhitelisted` validation
- **Ecopower null enum validation** — sending `ecoPowerMinThresholdType: null` when Ecopower is disabled now passes validation
- **Payment email timing** — send payment confirmation email regardless of registration status

## [0.7.0] - 2026-03-10

### Added

- **Redesigned share certificate** — Bronsgroen-style layout with coop name, legal form, signatory, table with name+city, member number, shares, amount, registration date
- **Coop info fields** — legalForm, foundedDate, certificateSignatory, address, phone, email, website, VAT number, logo URL (admin settings)
- **Shareholder member number** — vennotennummer field on shareholder model
- **Per-registration certificate generation** — button in admin shareholder detail to generate certificate for individual transactions
- **FR/DE certificate translations** — certificate PDF template now supports all 4 languages

### Fixed

- **Tenant isolation** on new certificate endpoint — validates registrationId belongs to the coop

## [0.6.2] - 2026-03-10

### Added

- **Share purchase confirmation email** — automatically sends payment details (IBAN, BIC, OGM code, amount) to shareholders after registration when status is PENDING_PAYMENT
- **Resend payment email endpoint** — admins can resend the payment info email for any registration

## [0.6.1] - 2026-03-10

### Fixed

- **Personal data form not saving phone/IBAN correctly** — bank account (IBAN/BIC) fields were silently dropped when cleared due to falsy check; empty optional fields (phone, etc.) stored as empty strings instead of null

## [0.6.0] - 2026-03-10

### Added

- **Ecopower shareholder integration** — track which shareholders are Ecopower energy clients and enforce minimum shareholding requirements
  - Coop settings: enable/disable Ecopower integration, configure threshold type (euro or shares) and minimum value
  - Shareholder fields: Ecopower client flag and optional Ecopower ID
  - Exit guard: prevents Ecopower clients from selling shares below the configured minimum threshold (enforced on sales and transfers)
  - External API with API key authentication for batch querying shareholders and updating Ecopower client status (rate limited at 60 req/min per key)
  - API key management: generate/regenerate keys with bcrypt hashing (plaintext shown once, never stored)
  - Ecopower column and filter on shareholder list page
  - Full i18n support (EN, NL, FR, DE)

## [0.5.2] - 2026-03-10

### Fixed

- **Shareholdings not showing for COMPLETED registrations** — admin shareholder detail and shareholders list only filtered for ACTIVE status, missing COMPLETED registrations (affected Bronsgroen imports)
- **Raw status string in shareholdings table** — status column showed "COMPLETED" instead of translated "Voltooid"

## [0.5.0] - 2026-03-10

### Added

- **Platform terms & conditions** — coop admins must accept T&C during onboarding; acceptance is versioned and timestamped on the user record
- **Privacy policy acceptance** — shareholders must accept the OpenCoop privacy policy when registering via a public channel; versioned and stored on the registration record
- **Cooperative terms acceptance** — shareholders accept coop-specific terms (when a channel has a `termsUrl`); conditionally shown and stored on registration
- **Static legal pages** — `/terms` and `/privacy` pages with full i18n support (EN, NL, FR, DE)
- **Version-stamped legal consent** — `TERMS_VERSION` and `PRIVACY_VERSION` constants in shared package, set server-side (never from client)

### Fixed

- **E2E registration tests** — updated to handle conditional coop terms checkbox and new required privacy checkbox

## [0.4.0] - 2026-03-09

### Added

- **Messaging inbox** — bank-style messaging system for coop-shareholder communication
  - Coop admins can send broadcasts (all shareholders) or direct messages to individuals
  - Shareholders can start conversations and reply to messages
  - Document attachments — upload files or reference existing documents; uploads also appear in shareholder's Documents page
  - Email notifications via existing Bull queue for both shareholders and admins
  - Unread message badge in shareholder sidebar navigation
  - Full i18n support (EN, NL, FR, DE)
- **New permission** `canManageMessages` for admin role configuration

## [0.3.7] - 2026-03-09

### Fixed

- **Birthdate picker navigation** — birthdate fields now show year/month dropdowns for quick navigation (1920-present) instead of requiring month-by-month clicking
- **E2E registration test** — updated test to work with new calendar popover date picker

## [0.3.6] - 2026-03-09

### Fixed

- **Date picker locale** — replaced native `<input type="date">` (which uses OS locale) with a proper calendar popover that respects the user's app locale setting
- **Dividend period default date** — ex-dividend date now defaults to December 31 of the selected year when creating a new dividend period

## [0.3.5] - 2026-03-09

### Changed

- **Pricing page yearly display** — yearly plans now show monthly-equivalent price (€33/mo, €75/mo) with annual total in subtitle, matching common SaaS pricing patterns for better conversion

## [0.3.4] - 2026-03-09

### Fixed

- **Share sell button showing when holding period not met** — the `/auth/me` endpoint was missing `minimumHoldingPeriod` in the shareholder's coop data, causing the frontend to always show the sell button regardless of the configured holding period (e.g. 60 months for Bronsgroen)

## [0.3.3] - 2026-03-08

### Added

- **Admin audit logging** — comprehensive audit trail for all auth events (login, register, MFA, password reset) and admin CRUD actions (channels, share classes, projects, dividends, logo uploads)
- **IP + user-agent tracking** — all audit log entries now capture IP address and user-agent string for security investigations
- **Auth activity in system audit page** — system admins can filter audit logs by Auth entity to see all login attempts, including failed ones with the attempted email
- **New audit entity filters** — audit log page supports filtering by Auth, Channel, ShareClass, Project, and DividendPeriod entities

## [0.3.2] - 2026-03-08

### Added

- **ESLint CI integration** — `next lint` runs in CI pipeline to catch lint errors before deploy
- **E2E test expansion** — 10 new Playwright tests: public registration (individual, company, existing user), admin dashboard/settings/transactions/share-classes, shareholder transactions/settings
- **Public Playwright project** — new `public` project for unauthenticated E2E test scenarios
- **Demo coop seeding in CI** — E2E tests now seed demo coop data for channel-dependent tests

### Fixed

- **Flaky admin E2E tests** — tests now search shareholders by email instead of clicking by name (handles paginated data)
- **Duplicate test files** — removed stale `.js`/`.d.ts` compiled test files that caused double execution
- **Invalid ESLint disable comments** — removed `@typescript-eslint/no-explicit-any` disables in report preview files (rule not loaded)

## [0.3.1] - 2026-03-08

### Added

- **Umami analytics** — self-hosted privacy-friendly pageview analytics via analytics.armlab.com

## [0.3.0] - 2026-03-08

### Added

- **Ponto Connect integration** — automatic bank payment reconciliation via PSD2 Open Banking. Coop admins connect their bank account through OAuth, and incoming payments are automatically matched to registrations using OGM codes.
- **Webhook-driven transaction processing** — Ponto webhooks trigger Bull queue jobs that fetch new transactions and create payments for matching registrations.
- **Bank connection management** — admin settings page with connect/disconnect/reauthorize flow, auto-match toggle, and connection health status.
- **Unmatched payments tab** — transactions page shows unmatched bank payments with manual match dialog to link payments to registrations.
- **System admin Ponto controls** — system admins can enable/disable Ponto per coop.
- **Connection health monitoring** — daily cron checks for PSD2 90-day re-authorization expiry with warning emails 7 days before.
- **Encrypted token storage** — OAuth tokens stored with AES-256-GCM encryption at rest.

## [0.2.10] - 2026-03-08

### Fixed

- **Gift claim page validation** — fixed Zod schema blocking gift code validation by making step-2 fields optional (same fix as registration form)
- **Gift claim FK error** — claim endpoint was passing shareholder ID as user ID for `processedByUserId`, causing foreign key constraint violation
- **Registration form per-step validation** — made step-3 schema fields optional so `trigger()` works correctly per step

## [0.2.9] - 2026-03-08

### Added

- **Gift badge on buyer dashboard** — gift registrations show an amber badge with status (awaiting payment / awaiting claim / claimed by [name])
- **Gift certificate download** — buyers can download the gift certificate PDF from their shares page while the gift is unclaimed
- **Gift claim recipient info** — `/auth/me` now returns the claimed-by shareholder name for gift registrations

## [0.2.8] - 2026-03-08

### Added

- **Gift certificates** — buyers can purchase shares as a gift. When payment clears, a gift code (XXXX-XXXX) is generated, a PDF certificate with QR code is created, and emailed to the buyer. Recipients claim their shares at `/{coop}/{channel}/claim` by entering the code and their personal details. Shares transfer from buyer to recipient via a TRANSFER registration.
- **Gift claim page** — public page where recipients enter their gift code, see the gift details (share class, quantity, value), fill in shareholder information, and claim their shares.
- **Rate limiting on gift endpoints** — validation and claim endpoints are limited to 5 requests per IP per 15 minutes.

## [0.2.7] - 2026-03-08

### Changed

- **Registration flow redesign** — replaced dark colored header with a light/white header showing the coop logo. Registration now uses 4 steps for new users (Welcome → Details → Order → Payment) and 3 steps for logged-in users (skipping the welcome gate).

### Added

- **Welcome gate** — new users see "I'm new" and "I already have an account" cards as their first step. The login card embeds an inline email-first login so returning shareholders can authenticate without leaving the registration page.
- **Smart beneficiary filtering** — when a logged-in user registers someone else, "for myself" is hidden. Gift flow skips email collection for logged-in buyers.

### Fixed

- **Native date picker** — replaced custom date picker with native `<input type="date">` and enforced holding period in share sell UI

## [0.2.4] - 2026-03-07

### Fixed

- **Dashboard shows 0 shares** — overview now counts both ACTIVE and COMPLETED registrations
- **Status badges in English** — shares page now shows translated status (e.g., "Voltooid") instead of raw "COMPLETED"
- **"transactions.type" literal** — transaction column header now uses a dedicated translation key instead of resolving to an object
- **Email sender name** — magic link emails now show the coop name (e.g., "Bronsgroen") as sender instead of generic "OpenCoop"
- **Date picker range** — year dropdown now starts at 1920 instead of 2000, allowing selection of older birth dates

## [0.2.3] - 2026-03-07

### Fixed

- **Coop-branded magic link emails** — magic link email subject, heading, body and button text now show the coop name and use the coop's brand color instead of generic OpenCoop branding

## [0.2.2] - 2026-03-07

### Added

- **Auto-create user accounts for shareholders** — when an existing shareholder requests a magic link login but has no user account, one is automatically created and linked. Enables imported shareholders to self-service login.

## [0.2.1] - 2026-03-07

### Fixed

- **Coop login page centered** — coop-branded login page is now properly centered on screen instead of being stuck to the left
- **Coop root URL redirects to login** — `/{coopSlug}` now shows the login page instead of a combined login/register/share-classes landing page
- **Logged-in users redirected** — visiting coop login while already authenticated redirects to dashboard

## [0.2.0] - 2026-03-07

### Changed

- **Registration/Payment data model** — replaced Share + Transaction tables with a unified Registration + Payment model. Registrations are a ledger of BUY/SELL intents; Payments track actual bank activity. Data-preserving SQL migration converts all existing data in-place.

### Added

- **Daily chart filter** — admin dashboard charts now have a "Dagelijks" (Daily) period showing the last 90 days with daily granularity

### Fixed

- **SELL payment dates** — migration correctly uses payment creation date for SELL transactions instead of the original share purchase date
- **Timeline chart future dates** — timeline chart now includes future-dated payments instead of cutting off at the current month
- **COMPLETED status in shares page** — shares page and sell dialogs now correctly show COMPLETED registrations

## [0.1.78] - 2026-03-06

### Fixed

- **Capital timeline uses transaction log** — capital chart now correctly subtracts sold-back shares using the transaction log (PURCHASE adds, SALE subtracts) instead of only counting active shares
- **Shareholder growth tracks exits** — shareholder growth chart now shows exits (red bars below zero) for shareholders who sold all shares, with cumulative line adjusted accordingly
- **Dashboard charts fill gaps to current month** — charts now fill all intermediate empty months (no more jumping from Dec to Mar)
- **Reports use transaction log for historical capital** — annual overview and capital statement reports were showing flat capital because they filtered by current share status; now use transaction running balance for accurate history
- **Admin stats use purchase price** — dashboard KPI and system coop list now use `purchasePricePerShare` (actual invested amount) instead of current share class price

## [0.1.77] - 2026-03-06

### Fixed

- **Dashboard charts extend to current month** — capital timeline and shareholder growth charts no longer stop at the last month with activity; they now always include the current month

## [0.1.76] - 2026-03-06

### Added

- **Onboarding channels** — coops can now have multiple branded entry points for share registration (e.g., a partnership "Onze Energie" branding alongside the coop's own)
- **Channel management UI** — new Settings → Channels page to create, edit, and delete channels with custom logo, colors, name, description, and terms URL
- **Per-channel share class/project filtering** — each channel can show only a subset of share classes and projects
- **Acquisition tracking** — transactions and shareholders record which channel they came through
- **Backward-compatible URLs** — old `/{coopSlug}/register` URLs redirect to `/{coopSlug}/default/register`
- **Auto-linking** — new share classes and projects are automatically linked to the default channel

### Changed

- Coop branding (logo, colors, terms URL) migrated from the Coop model to the default Channel
- Public pages now use `/{coopSlug}/{channelSlug}/` URL structure

## [0.1.74] - 2026-03-06

### Added

- **Coop admin management** — admins can now invite, manage, and remove other coop admins
- **Granular permissions** — 4 default roles (Admin, Viewer, GDPR Viewer, GDPR Admin) with 10 configurable permission flags
- **Custom roles** — create custom named roles with individually toggled permissions per coop
- **Email-based admin invitations** — invite new admins via email with token-based acceptance flow
- **PII masking** — GDPR-restricted roles see masked names, emails, phone numbers, and addresses
- **Permission-gated navigation** — sidebar items hidden based on the admin's permissions
- **Report access control** — shareholder register hidden from roles without `canViewShareholderRegister`
- **Team management UI** — new Team page to manage admins, roles, and invitations
- **Role management UI** — create, edit, and delete custom roles with permission toggle grid

## [0.1.73] - 2026-04-06

### Fixed

- **PDF/CSV exports respect project filter** — exporting now includes only the selected projects, not all
- **Project type labels translated** — "SOLAR" and "WIND" now show as localized labels (e.g. "Zonne-energie", "Windenergie" in Dutch) in reports and PDFs

## [0.1.72] - 2026-04-06

### Added

- **Auto-load reports** — all reports load automatically when the tab is selected, no more "Generate" button
- **Multi-select project filter** — project investment report has a dropdown with checkboxes; typing auto-selects matching projects, manual toggle for individual projects

## [0.1.71] - 2026-04-06

### Added

- **Project investment filter** — search box to filter projects by name in the project investment report (e.g., filter by "lommel", "solar", "wind")

### Fixed

- **Coop logo broken image** — dashboard sidebar now correctly resolves logo URLs (was showing broken image for coops with uploaded logos like Bronsgroen)

## [0.1.70] - 2026-04-06

### Added

- **Coop logo in sidebar** — dashboard sidebar shows the coop's uploaded logo (or name) instead of "OpenCoop", for both admin and shareholder dashboards

## [0.1.69] - 2026-04-06

### Added

- **Bronsgroen data import** — migrated 751 shareholders, 992 shares, and 16 projects from CSV into production
- **Shared chart period filter** — all dashboard charts now sync when changing the time filter (monthly/quarterly/yearly/all)
- **Unassigned capital in reports** — shares without a project now show as "Niet toegewezen" in project investment reports

### Fixed

- Capital timeline and shareholder growth charts now start at the correct pre-period total instead of 0
- Pie chart (capital by project) legend moved below chart so it's fully visible with many projects
- Report donut chart layout: legend on the left, chart on the right for better readability
- Shareholdings section only shows active shares (sold/awaiting shares hidden, still visible in transaction history)
- Upgraded web app to Zod 4, fixing CI build failures since March 3rd

## [0.1.68] - 2026-03-05

### Added

- **Audit history** — all data changes are now logged to an append-only audit trail
  - Tracks changes to shareholders (profile, bank details, status), users (password, MFA, preferences), and coop settings (branding, email config, bank details)
  - Sensitive fields (passwords, MFA secrets, national IDs) are masked in the log
  - Shareholder detail page shows "Change History" section for coop admins
  - New system-wide audit log page at `/dashboard/system/audit` with entity filters and pagination
  - API endpoints: `GET /admin/coops/:coopId/audit-logs` (coop-scoped) and `GET /system/audit-logs` (global)
  - Translations in all 4 languages (EN/NL/FR/DE)

## [0.1.67] - 2026-03-02

### Added

- **CSV import for projects and share classes** — admins can now bulk-import projects and share classes from semicolon-delimited CSV files
- Import buttons on both admin pages (Projects and Share Classes) with uploaded/skipped count feedback
- Duplicate detection: skips projects with existing names and share classes with existing codes
- Translations for import UI in all 4 languages (EN/NL/FR/DE)

## [0.1.66] - 2026-03-02

### Added

- **Payment date tracking** — new `paymentDate` field on shares, set when bank import matches a payment or admin manually completes a transaction
- Dividend eligibility now calculated from `paymentDate` instead of `purchaseDate` (order date), ensuring only paid shares qualify
- Bank import passes the actual bank transaction date through as the payment date (both auto-match and manual match)
- Transferred shares get `paymentDate` set immediately (already paid)
- Frontend displays `paymentDate` (with `purchaseDate` fallback) in admin shareholder detail, shareholder shares page, and shareholders list "member since"

## [0.1.65] - 2026-03-01

### Fixed

- Docs sidebar no longer shows redundant section headers above each page link

## [0.1.64] - 2026-03-01

### Changed

- **Docs site theming** — aligned docs.opencoop.be color palette with the marketing site (primary blue, dark mode, brand colors)
- Added Building2 icon to docs nav title to match marketing site branding
- Fixed docs language switcher not showing available languages (EN/NL/FR/DE)

## [0.1.63] - 2026-03-01

### Added

- **Shareholder registration docs** — new documentation section covering the public share purchase flow (3-step registration, beneficiary types, gift certificates, OAuth prefill, URL parameters) in all 4 languages
- Updated README with docs app, current auth methods, and i18n languages

## [0.1.62] - 2026-03-01

### Added

- **Share buying flow** — members can purchase shares directly from their dashboard: select share class, choose quantity, and pay via EPC QR code bank transfer
- **AWAITING_PAYMENT status** — new transaction/share status for purchases waiting on bank payment
- Approval-aware flow: coops with `requiresApproval` route purchases through admin approval before payment; others go directly to awaiting payment
- Auto-complete on bank import: when a CSV import matches an OGM code, the transaction is automatically completed and shares activated
- New member API endpoints: `POST /shareholders/:id/purchase`, `GET /shareholders/:id/share-classes`, `GET /shareholders/:id/transactions`

## [0.1.61] - 2026-03-01

### Added

- **Documentation site** — new Fumadocs-based docs app (`apps/docs`) with i18n support (EN/NL/FR/DE), deployed at `docs.opencoop.be`
- Starter content: Welcome page, Getting Started guide, and Coop Administration guide in all 4 languages
- Full-text search across all documentation pages
- "Docs" link in marketing navbar and dashboard sidebar

## [0.1.60] - 2026-03-01

### Added

- **Passkeys (WebAuthn)** — passwordless login via biometrics or security keys
- **Google OAuth & Apple Sign In** — social login options on registration and login
- **MFA/TOTP** — two-factor authentication with authenticator apps
- **OAuth prefill** — registration form auto-fills name/email from OAuth profile
- **Auto-link orphan shareholders** — when a user registers with an email matching an existing shareholder, they are automatically linked

## [0.1.59] - 2026-02-28

### Added

- **Gift certificate flow** — selecting "As a gift" on registration now shows a simplified form (buyer email only) and generates a gift code + QR code on confirmation that the recipient can use to claim their shares
- **Gift claim page** — new public page at `/{coopSlug}/claim` where gift recipients enter their code and fill in their own details to claim shares
- **Beneficiary helper text** — family and company beneficiary types now show contextual guidance about whose details to enter
- **"Already a member?" link** — non-logged-in users on the registration page now see a link to the login page

## [0.1.58] - 2026-02-28

### Changed

- **Consolidated settings page** — merged shareholder links, branding (logo & colors), and general settings into a single settings page; removed separate branding nav item

## [0.1.57] - 2026-02-28

### Added

- **Shareholder links card** — admin dashboard overview now shows copyable URLs for the coop's public page, registration, and login, so admins can easily share them with shareholders

## [0.1.56] - 2026-02-28

### Changed

- **Streamlined registration flow** — compressed shareholder registration from 5 steps to 3 (Details → Order → Confirmation) for better conversion
- Step 1 now combines beneficiary type selection with the personal/company details form inline
- Step 2 merges share class selection, payment method, order summary, and terms acceptance

### Added

- **EPC QR code on confirmation** — the registration confirmation step now displays a scannable EPC QR code that banking apps can use to initiate a SEPA payment with the correct OGM reference pre-filled

## [0.1.55] - 2026-02-26

### Added

- **Free early access plan** — new "Early Access (Free)" tier on the pricing page, allowing cooperatives to sign up without payment
- **Email verification flow** — users must verify their email before accessing the dashboard; verification email sent on register and onboarding
- **Verify email page** — `/verify-email?token=...` validates the token and shows success or error
- **Dashboard verification gate** — unverified users see a "Check your email" card with resend button instead of dashboard content
- **Resend verification endpoint** — `POST /auth/resend-verification` (JWT-guarded, throttled 3/min)
- **Verification email templates** — multi-language (NL/EN/FR/DE) email with verify button

### Changed

- Onboarding accepts `plan=free`; billing period is now optional
- Free plan sets `coop.active = true` immediately (no admin review needed)
- Pricing page grid changed from 2 to 3 columns to accommodate the free tier
- Bottom CTA on pricing page links to free plan instead of essentials
- Legacy users (created before verification was required) are treated as verified

## [0.1.54] - 2026-02-26

### Added

- **SEO metadata** — localized page titles and descriptions for all marketing pages (NL/EN/FR/DE)
- **Open Graph & Twitter Cards** — social sharing meta tags on every public page
- **Hreflang alternates** — cross-language links in HTML head and sitemap for multi-language SEO
- **Canonical URLs** — proper `rel=canonical` on all marketing pages
- **robots.txt** — blocks `/dashboard/` and `/api/` from search engine crawlers
- **XML sitemap** — `/sitemap.xml` with all public pages and hreflang alternates
- **JSON-LD structured data** — `SoftwareApplication` schema on the landing page

### Changed

- Marketing pages split into server/client components to enable server-side metadata generation
- Root layout enhanced with title template (`%s | OpenCoop`), `metadataBase`, and default OG/Twitter config

## [0.1.53] - 2026-02-26

### Added

- **Personal Data page** — shareholders can view and edit their profile (name, company, address, bank details) from a dedicated page
- **PDF document downloads** — shareholders can download their certificates and statements directly from the documents page
- **Self-service certificate generation** — shareholders can generate share certificates themselves
- **Self-service dividend statement generation** — shareholders can generate dividend statements per payout period
- **Admin dividend statement endpoint** — admins can generate dividend statements for any shareholder

### Changed

- Bank details (IBAN/BIC) moved from Settings to the new Personal Data page
- Documents page now has a working download button and a "Generate Certificate" action
- Dividends page now has a "Generate Statement" action per payout row
- Navigation: added "Personal Data" item with UserCog icon before Settings

## [0.1.52] - 2026-02-26

### Fixed

- Demo coop routes (/demo/login, /demo/register, /demo/magic-link) returning 404 due to Next.js static/dynamic route conflict
- Extracted coop login, register, and magic-link page logic into shared components to avoid duplication

## [0.1.51] - 2026-02-25

### Fixed

- Reject transaction dialog now uses a proper styled modal instead of native browser prompt()
- Sell shares dialog now shows EPC QR code with payment details after confirming the sale

## [0.1.50] - 2026-02-25

### Fixed

- `shares.perUnit` i18n key was in wrong namespace (common instead of shares), causing literal key to display

## [0.1.49] - 2026-02-25

### Fixed

- Hardcoded "ea" (each) in sell shares dialog replaced with i18n translation (ea/stuk/pièce/Stück)

## [0.1.48] - 2026-02-25

### Fixed

- Dark mode on auth pages (login, register, forgot-password, reset-password, magic-link)
- Auth pages no longer show white background in dark mode

## [0.1.44] - 2026-02-25

### Fixed

- Password reset and magic link emails no longer require a coopId — works for all users regardless of coop membership or emailEnabled flag
- Password reset and magic link emails now respect user's preferred language (NL/EN/FR/DE)

### Changed

- Waitlist confirmation email consolidated through EmailService (removed raw nodemailer from auth service)

## [0.1.43] - 2026-02-25

### Fixed

- Password reset and magic link emails were silently skipped when user had no shareholder record or coop had emailEnabled=false

## [0.1.46] - 2026-02-25

### Added

- Helmet security headers on API and Next.js (X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy)
- Global rate limiting (100 req/min) with stricter limits on auth endpoints (3-5/min)
- Stronger password policy: min 8, max 128, requires uppercase + lowercase + digit
- SHA-256 hashing of password reset and email verification tokens stored in DB
- Email verification token expiry (24 hours)
- AES-256-GCM encryption for nationalId fields at rest (requires FIELD_ENCRYPTION_KEY env var)
- Input validation DTOs for profile update and user role update endpoints
- Migration script for encrypting existing nationalId data

### Fixed

- Password reset tokens now cleared when password is changed via settings
- Swagger API docs disabled in production (NODE_ENV=production)

## [0.1.45] - 2026-02-25

### Fixed

- Dividend date picker: added dropdown year/month navigation so users can quickly select dates in past years (e.g. 2024) instead of clicking arrows dozens of times
- Dividend date pickers now open to the correct month (ex-dividend → Dec of selected year, payment → Jan of next year)
- Dividend percentage input now accepts comma as decimal separator for NL/BE locale (e.g. `2,5` works alongside `2.5`)

## [0.1.41] - 2026-02-25

### Fixed

- Consolidated all email sending through EmailService (migration requests, feature requests, waitlist no longer bypass queue with raw nodemailer)
- Added 5 missing minor-related email templates used by the birthday scheduler (minor-turned-adult, parent notification, upgrade notification/reminder, email setup reminder)

### Changed

- Form notifications (migration requests, feature requests, waitlist signups) now sent to hello@opencoop.be

## [0.1.38] - 2026-02-25

### Added

- Stacked area chart showing capital growth by project in Annual Overview and Capital Statement PDF reports
- Interactive stacked area chart in on-screen report previews (Annual Overview + Capital Statement)
- Backend `computeCapitalTimelineByProject` helper generating monthly per-project capital timeline data

## [0.1.37] - 2026-02-25

### Added

- Migration service CTA section on homepage, linking to `/migration` page
- Full i18n support for migration CTA (EN, NL, FR, DE)

## [0.1.35] - 2026-02-25

### Added

- Migration service marketing page (`/migration`) with contact form for cooperatives switching to OpenCoop
- Migration request API endpoint (`POST /migration-requests`) with email notification
- Navigation link to migration page in marketing header (desktop + mobile)
- Full i18n support for migration page (EN, NL, FR, DE)

## [0.1.34] - 2026-02-25

### Added

- Charts in PDF reports: horizontal bar (capital comparison) and donut chart (share class breakdown) in annual overview PDF
- Project investment PDF report with donut chart showing capital distribution across projects
- Copy-to-clipboard for charts (PNG image) and tables (formatted HTML) for easy PowerPoint/Keynote use
- Chart action menu on report previews: copy as image, download PNG, download SVG
- Copy table button on all 5 report previews

## [0.1.33] - 2026-02-25

### Fixed

- Shareholder edit crash: updating shareholder info as admin caused client-side exception because the API returned incomplete data (missing shares, transactions)

## [0.1.28] - 2026-02-25

### Added

- Admin buy/sell on behalf of shareholders — coop admins can create purchase and sale transactions for shareholders
- Shareholder self-service sell — shareholders can request to sell shares back with bank account confirmation
- EPC QR codes for SEPA payments — purchase QR (shareholder pays coop) and refund QR (coop pays shareholder)
- Payment details dialog on admin transactions page with QR code and "Mark Complete" action
- Bank details (IBAN/BIC) on shareholder profile, editable by both admin and shareholder
- Minimum holding period setting per coop (prevents selling shares before the holding period expires)
- Double-sell prevention — checks pending sell quantities before allowing new sell requests

## [0.1.27] - 2026-02-25

### Fixed

- Shareholder counts in annual overview, shareholder growth chart, and shareholder register now use earliest share purchase date instead of DB record creation date
- Shareholder register join date reflects actual first share purchase, not account creation timestamp
- Admin shareholders list shows "Member since" (earliest share purchase) instead of DB record creation date

## [0.1.26] - 2026-02-25

### Added

- PDF export for reports (annual overview, shareholder register, capital statement)

## [0.1.25] - 2026-02-25

### Added

- Admin analytics dashboard with interactive charts (capital timeline, capital by project, shareholder growth, transaction activity)
- Reports page with 5 pre-built reports: annual overview, capital statement, shareholder register, dividend summary, project investment
- On-screen report preview with CSV export for all reports
- 3 PDF report templates (annual overview, shareholder register, capital statement)
- Period filter tabs (monthly/quarterly/yearly/all) on all chart components

## [0.1.24] - 2026-02-25

### Fixed

- Translation key references for transaction types and statuses on shareholder detail and transactions pages

## [0.1.23] - 2026-02-25

### Fixed

- Currency formatting now respects user locale across all pages — Dutch shows `€ 2.000,00` instead of `€ 2000.00`
- Date formatting respects user locale preference (was hardcoded to `nl-BE` in several admin pages)
- PDF templates (dividend statement, share certificate) now use `Intl.NumberFormat` for proper thousands separators

## [0.1.22] - 2026-02-25

### Added

- CHANGELOG.md covering all releases
- Release workflow conventions in project docs

## [0.1.21] - 2026-02-25

### Added

- Approve/reject actions on shareholder detail transaction history (admins no longer need to navigate to the transactions panel)

## [0.1.20] - 2026-02-25

### Added

- Attention badges with counters on admin sidebar nav items (pending shareholders, pending transactions, unmatched bank imports)

## [0.1.19] - 2026-02-25

### Fixed

- Pagination crash (500 Internal Server Error) on transactions and shareholders endpoints when query params are omitted (NestJS `enableImplicitConversion` converts missing params to `NaN`)

## [0.1.18] - 2026-02-24

### Added

- Language switcher and theme toggle to dashboard portal (shared components with marketing pages)

### Fixed

- Dark mode in coop portal using hardcoded colors instead of theme-aware CSS variables

## [0.1.17] - 2026-02-24

### Changed

- Hero demo button scrolls to demo section instead of navigating away

## [0.1.16] - 2026-02-24

### Changed

- Added GitHub button back to hero, demo button in the middle

## [0.1.15] - 2026-02-24

### Added

- Demo CTA section on homepage with hero button linking to it

## [0.1.14] - 2026-02-24

### Added

- Demo page with credentials for test-driving the platform

## [0.1.13] - 2026-02-23

### Improved

- User email in sidebar links to account settings

## [0.1.12] - 2026-02-23

### Changed

- Set `emailEnabled=false` for demo coop via migration

## [0.1.11] - 2026-02-23

### Added

- Per-coop email provider settings with disable toggle (allows SYSTEM_ADMIN to control email sending per tenant)

## [0.1.10] - 2026-02-23

### Changed

- Hide shareholder nav section for admin users (admins see only admin and system nav)

## [0.1.9] - 2026-02-23

### Added

- Responsive mobile hamburger menu to marketing nav

## [0.1.8] - 2026-02-23

### Changed

- Use Building2 icon as default logo on coop login page

## [0.1.7] - 2026-02-23

### Changed

- Revised pricing tiers from Starter/Growth to Essentials/Professional

## [0.1.6] - 2026-02-23

### Changed

- Replaced theme toggle button with animated slider switch

## [0.1.5] - 2026-02-23

### Added

- Dark mode support with system preference detection and manual toggle

## [0.1.4] - 2026-02-23

### Changed

- Default pricing page to monthly billing toggle

## [0.1.3] - 2026-02-23

### Fixed

- Production deploy race condition by building images on tag push

## [0.1.2] - 2026-02-23

### Added

- French and German locales with flag-based language switcher (NL, EN, FR, DE)
