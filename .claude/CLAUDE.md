# OpenCoop - Claude Code Configuration

## Project Overview

OpenCoop is a **multi-tenant SaaS platform** for managing cooperative shareholding. It enables cooperatives to manage shareholders, share classes, transactions, dividends, and document generation.

**Key domain concepts:**

- **Coop**: A cooperative organization (tenant) with its own branding, settings, and shareholders
- **Shareholder**: Member of a coop (INDIVIDUAL, COMPANY, or MINOR type)
- **Share**: Equity unit owned by shareholders, organized by ShareClass
- **Transaction**: Purchase, sale, or transfer of shares
- **OGM**: Belgian structured communication code for payment matching

## Tech Stack

| Layer        | Technology                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------- |
| **Monorepo** | pnpm workspaces + Turbo                                                                           |
| **Backend**  | NestJS 10, Prisma 6, PostgreSQL 16                                                                |
| **Frontend** | Next.js 14 (App Router), React 18, Tailwind CSS                                                   |
| **Auth**     | JWT (Passport.js) on the API; access/refresh tokens in localStorage on the web (see `lib/api.ts`) |
| **Queue**    | Bull + Redis                                                                                      |
| **i18n**     | next-intl (EN/NL/FR/DE)                                                                           |
| **PDF**      | @react-pdf/renderer                                                                               |

## Project Structure

```
opencoop/
├── apps/
│   ├── api/                 # NestJS backend (port 3001)
│   │   └── src/modules/     # Feature modules (auth, coops, shareholders, etc.)
│   └── web/                 # Next.js frontend (port 3002)
│       └── src/app/[locale]/# i18n routes
├── packages/
│   ├── database/            # Prisma schema & client
│   ├── shared/              # Types, utils, i18n keys
│   └── pdf-templates/       # React PDF components
├── docker-compose.yml       # Production stack
└── turbo.json               # Build pipeline
```

## Essential Commands

```bash
# Development
pnpm install          # Install dependencies
pnpm dev              # Start all dev servers
pnpm build            # Build all packages

# Database
pnpm db:generate      # Generate Prisma client
pnpm db:push          # Push schema changes
pnpm db:migrate       # Run migrations
pnpm db:studio        # Open Prisma Studio

# Docker (dev)
docker-compose -f docker-compose.yml -f docker-compose.dev.yml up -d
```

## Architecture Patterns

### Backend (NestJS)

- **Module structure**: `modules/<feature>/` contains controller, service, DTOs, guards
- **Multi-tenancy**: `CoopGuard` ensures tenant isolation via `coopId` parameter
- **Auth flow**: JWT tokens, role-based access (SYSTEM_ADMIN, COOP_ADMIN, SHAREHOLDER)
- **Decorators**: `@CurrentUser()`, `@Roles()`, `@Public()`

```typescript
// Typical controller pattern
@Controller('admin/coops/:coopId/shareholders')
@UseGuards(JwtAuthGuard, RolesGuard, CoopGuard)
@Roles(Role.COOP_ADMIN)
export class ShareholdersController {
  @Get()
  findAll(@Param('coopId') coopId: string) {}
}
```

**Pagination gotcha**: NestJS `ValidationPipe` with `enableImplicitConversion: true` converts omitted query params to `NaN`, not `undefined`. Always use `Number(params.page) || 1` instead of destructuring defaults like `{ page = 1 }` which don't trigger for `NaN`.

### Frontend (Next.js)

- **Routing**: App Router with `[locale]` dynamic segment for i18n
- **Auth**: custom JWT — access/refresh tokens stored in localStorage and attached by the `api()` helper in `lib/api.ts` (no next-auth)
- **State**: client components fetch via `useEffect` + the `api()` helper into React state (no React Query); React Context for shared UI state
- **Components**: Radix UI primitives wrapped in `components/ui/`
- **API calls**: Use `api()` helper from `@/lib/api` (handles auth, JSON, 401 redirect) instead of raw `fetch`
- **Public site look (Day + Night)**: every public, legal, auth and error page renders inside a shell from `components/site/site-shell.tsx`: `SiteShell` (header, footer; marketing and legal), `FocusShell` (logo, theme switch, legal links; auth, invite, onboarding, 404) or `CoopShell` (white-label coop pages: palette and switch, no OpenCoop logo). The approved tokens are in `src/styles/oc-tokens.css`, the shell CSS in `src/styles/oc-site.css`. Inside a shell the shadcn variables (`--background`, `--primary`, ...) map to the approved palette, so Tailwind and `components/ui` follow it. The logged-in dashboard uses the same palette through `.oc-app` (see the next bullet). Use `text-success` for positive status text, not `text-green-*`. Auth and invite layouts use `HostShell` (`components/site/host-shell.tsx`): `FocusShell` on the platform host, `CoopShell` when a coop custom domain passes the route through. Coop colours go through `brandFill` / `brandText` (`lib/coop-color.ts`) so they stay AA in Night. The OpenCoop manifest and share image come from `pageMetadata` (marketing pages only), not the locale layout.
- **App shell (dashboard, TE-34 Slice B)**: `dashboard/layout.tsx` renders `AppShell` (`components/app/app-shell.tsx`): icon rail, contextual sidebar, top bar with breadcrumb and Cmd+K, inspector column, status bar, phone tab bar. Navigation comes from `components/app/nav-model.ts` (keep permission rules there). Pages put actions in the top bar with `<PageActions>` (exactly one filled primary), detail panels in `<Inspector>`, extra sidebar content in `<SidebarSlot>` (`components/app/shell-context.tsx`); status pills via `StatusPill` + `statusTone(enum)`. Tokens and CSS: `src/styles/oc-app.css`. Details and deviations: `docs/app-shell.md`.
- **Theme**: one preference for the whole app, kept by next-themes with storage key `oc-theme` and `attribute={['class', 'data-theme']}`. It follows `prefers-color-scheme` until someone uses a switch, and next-themes applies it before first paint. Logos are `public/home/lockup-horizontal-{light,dark}.svg` (`Logo` in `components/site/brand.tsx` renders both; CSS shows the right one). Root `not-found.tsx` and `global-error.tsx` sit outside the locale layout and apply the theme with `THEME_INIT_SCRIPT` from `lib/theme.ts`.

```
app/[locale]/
├── [coopSlug]/        # Public coop pages
├── (auth)/            # Login, register
└── dashboard/         # Protected routes
```

### Database (Prisma)

- **Schema location**: `packages/database/prisma/schema.prisma`
- **48 models** with multi-tenant isolation via `coopId` foreign key
- **Key enums**: `Role`, `ShareholderType`, `TransactionStatus`, `PaymentStatus`

## Key Files Reference

| Purpose       | Location                                 |
| ------------- | ---------------------------------------- |
| Prisma schema | `packages/database/prisma/schema.prisma` |
| API entry     | `apps/api/src/main.ts`                   |
| API modules   | `apps/api/src/modules/`                  |
| Auth guards   | `apps/api/src/common/guards/`            |
| Web routes    | `apps/web/src/app/[locale]/`             |
| UI components | `apps/web/src/components/ui/`            |
| Translations  | `apps/web/messages/{en,nl,fr,de}.json`   |
| PDF templates | `packages/pdf-templates/src/templates/`  |
| Shared types  | `packages/shared/src/types.ts`           |
| Changelog     | `CHANGELOG.md`                           |
| API helper    | `apps/web/src/lib/api.ts`                |

## Environment Variables

Required in `.env`:

```
DATABASE_URL=postgresql://...
REDIS_URL=redis://...
JWT_SECRET=<secret>
NEXTAUTH_SECRET=<secret>
API_URL=http://localhost:3001
NEXT_PUBLIC_API_URL=http://localhost:3001
```

Optional:

```
LAUNCH_MODE=waitlist    # Set on prod to show waitlist dialog instead of onboarding links
SENTRY_DSN=https://...  # Sentry error tracking DSN (API only, no-op if unset)
MCP_PUBLIC_URL=https://mcp.opencoop.be/mcp  # Web, runtime: MCP URL shown in admin settings snippet
MCP_FEEDBACK_GITHUB_TOKEN=github_pat_...    # API: enables the MCP submit_feedback tool (Issues: write on opencoophq/opencoop)
MCP_FEEDBACK_GITHUB_REPO=opencoophq/opencoop  # API: target repo for submit_feedback (default shown)
CUSTOM_DOMAINS_ENABLED=false  # API + web: custom domains, coop host resolution, per-host passkeys and CORS (modules/hosts/request-host.service.ts); only "true" enables
HOST_RESOLVER_SECRET=<32+ random chars>  # API + web: shared secret for GET /hosts/resolve (404 without it)
SMTP_FROM=OpenCoop <noreply@mail.opencoop.be>  # API: platform From; unset = this default (AP-01). An explicit value wins over the default
SMTP_REPLY_TO=support@opencoop.be  # API: Reply-To on mail sent as OpenCoop itself; unset = this default. Coop mail keeps the coop's email
```

## Feature Flags

### `LAUNCH_MODE` (server-side, runtime)

Controls whether the pricing page CTAs link to `/onboarding` or open a waitlist email collection dialog.

- **Not set / `live`**: CTAs link to `/onboarding` (full signup flow)
- **`waitlist`**: CTAs open a dialog that collects email + plan via `POST /auth/waitlist`

This is a server-side env var (not `NEXT_PUBLIC_*`) because acc and prod share the same Docker image. The pricing page uses a server/client component split (`page.tsx` reads the env at runtime, passes it as a prop to `pricing-page.tsx`).

## API Documentation

Swagger UI available at: `http://localhost:3001/docs` (mounted via `SwaggerModule.setup('docs', ...)` in `main.ts`). Disabled when `NODE_ENV=production`, so there is no Swagger in prod.

## AI Integration

- **MCP endpoint:** `POST /mcp` is the only MCP endpoint. It uses stateless Streamable HTTP transport with JSON responses, not SSE streaming. `GET` and `DELETE` on `/mcp` return `405`.
- **Public URLs:** Give external clients `https://mcp.opencoop.be/mcp` (acc: `https://mcp-acc.opencoop.be/mcp`). The old path `https://opencoop.be/api/mcp` still works.
- **Authentication:** Send `Authorization: Bearer oc_<key>`. Each API key belongs to exactly one user and one coop, except a read-only platform key (null coop; see **Platform tools** below). It is not a session token.
- **Key scope:** Keys use `READ_ONLY` by default or `READ_WRITE` when selected during creation in the dashboard.
- Every tool call re-checks the key owner's live coop permissions at call time. It uses the same permission checks as the REST API's `@RequirePermission` decorator and applies the same `canViewPII` masking logic to returned data.
- Write tools require both `READ_WRITE` key scope and a coop subscription tier that is not read-only.
- All tool calls go through `McpToolkit.run()` in `apps/api/src/modules/mcp/mcp-toolkit.ts`. This method centrally enforces the permission, PII, and scope checks above.
- Tools live in `apps/api/src/modules/mcp/tools/`. See `tools/*.tools.ts` for the current tool list.
- **Volunteer tools** (`mcp-volunteer.tools.ts`) are scoped to the API key's coop. Reads, `list_volunteer_interests`, and `update_volunteer` require `canViewVolunteers`, the same permission as the matching admin volunteer routes. `update_volunteer_interests` requires both `canViewVolunteers` and `canManageSettings`, the same pair as `PATCH /admin/coops/:coopId/volunteers/interests`. `SYSTEM_ADMIN` bypasses those checks, as `PermissionGuard` does.
  - `list_volunteers` — volunteers and unconfirmed sign-ups. Filter by `status` (`ACTIVE`, `PENDING_CONFIRMATION`, `WITHDRAWN`, `ALL`), `interest` or `tag`, municipality, postcode. Paginated.
  - `get_volunteer` — one row. An id from another coop is not found.
  - `list_volunteer_interests` — this coop's sign-up tags in form order, with `nl` / `fr` / `de` / `en` labels. Known tags are `flyers`, `stands`, `workshops`, `technical`, `admin`, `board`, and `ambassador`. Any other tag is returned as itself in every language. An empty configuration returns the five defaults and does **not** include `board` or `ambassador`.
  - `update_volunteer` — replace tags with tags from this coop's form, and/or set `status` to `WITHDRAWN`. A sign-up becomes active only through the confirmation email. A withdrawal is not undone. `READ_WRITE` key required. `canViewVolunteers` only.
  - `update_volunteer_interests` — add, rename, reorder, deactivate, or replace the form's tag list for this coop. Deactivate removes a tag from the form and leaves tags already stored on sign-ups unchanged. Rename does not rewrite those tags either. Requires `canViewVolunteers` and `canManageSettings`, plus a `READ_WRITE` key.
- **Share transfer tools** (`mcp-share-transfer.tools.ts`) move shares of one class between two existing shareholders of the key's coop, for example an inheritance (erfopvolging). Both require `canManageTransactions`.
  - `preview_share_transfer` — writes nothing and works with a `READ_ONLY` key. Returns every validation error, the FIFO allocation, the value, and both holdings and statuses before and after. Names are masked without `canViewPII`.
  - `transfer_shares` — irreversible; needs a `READ_WRITE` key. Writes a COMPLETED SELL and BUY with synthetic payments per consumed buy, linked to one `ShareTransfer` row, so capital does not change. An inheritance sets `Shareholder.deceasedAt` when asked or when the source keeps no shares. A repeat with the same parameters or `idempotencyKey` returns the first transfer.
- **Charge card tool** (`mcp-charge-card.tools.ts`): `list_charge_cards` is read-only and works with a `READ_ONLY` key. It needs `canViewChargeCards`, `canManageChargeCards`, or `canManageShareholders`, the same rule as `GET /admin/coops/:coopId/charge-cards`. Each card shows who registered it: name, email, and member number. Without `canViewPII`, the name becomes `Aandeelhouder #<member number>` and the email becomes `***`. Filter by `status` or `todo` (pending provider-portal change). Card changes stay on the REST API. Issue and mark-paid need `canManageChargeCards` or `canManageShareholders`. Block, unblock, mark-lost, cancel, and provider-sync-done need `canManageShareholders`. The REST list (not MCP) also returns phone and delivery address; `canManageChargeCards` shows that shipping contact unmasked even without `canViewPII` (`docs/security/pii-masking.md`).
- **Shareholder note tools** (`mcp-shareholder-note.tools.ts`, logic in `shareholder-notes/shareholder-notes.service.ts`): `list_shareholder_notes` and `add_shareholder_note` for internal admin notes about one shareholder (contract: `docs/api/shareholder-notes.md`). Both need a `READ_WRITE` key, the list too (`McpToolkit.run({ requireWriteKey: true })`): a `READ_ONLY` key never sees notes. Both need `canManageShareholders` and `canViewPII`. Adding also needs a subscription that is not read-only. An MCP note has `source: 'mcp'` and `authorLabel` = the key's name; `authorUserId` is the key owner. Edit and delete are REST only (author, or an admin with `canManageAdmins`). `update_shareholder` has no notes field.
- **Feedback tool** (`mcp-feedback.tools.ts`, logic in `mcp/feedback/`): `submit_feedback` files a bug, missing capability, or docs problem as a GitHub issue in `MCP_FEEDBACK_GITHUB_REPO` (default `opencoophq/opencoop`). It works with a `READ_ONLY` key, and needs no permission. It reads the key owner's permissions, writes nothing to the database; its only write is the GitHub issue/comment. Text is scrubbed of secrets and personal data before posting; the reporter is a hashed `anon-` id. A report with the same kind, tool, and title as an open issue becomes a comment (fingerprint marker in the issue body). Limits: 5 per user per hour, 30 per day globally, counted in Redis; Redis down refuses reports. Without `MCP_FEEDBACK_GITHUB_TOKEN` the tool returns `status: "disabled"`. Token setup: `docs/OPERATIONS.md`.
- **Platform tools** (`mcp-platform.tools.ts`, logic in `system/platform-stats.service.ts`): `list_coops_overview`, `get_platform_stats`, `get_registration_activity`. Read-only aggregates across all coops: plan, subscription, counts. No Stripe ids, e-mails, or names. They need a **platform key**: an `ApiKey` with a null `coopId`, created by a system admin with `POST /system/api-keys` (name only, raw key shown once). A platform key is always `READ_ONLY` (DB CHECK `api_keys_platform_read_only`) and is valid only while its owner is a live `SYSTEM_ADMIN`. `McpToolkit.run({ platform: true })` refuses a coop key; every coop tool refuses a platform key.
- `update_coop_settings` also accepts `volunteerInterests` (same ordered list; empty restores the defaults). That tool still requires `canManageSettings`, matching the settings screen. Tags cannot contain an apostrophe; the French label `Conseil d'administration` is a translation of the tag `board`, not a tag.
- Coop-specific tags (for example `technisch`, `administratie`) show untranslated on the form until an admin remaps them with `update_volunteer_interests` (rename to a known tag). Tenant-specific scripts and assets do not live in this public repo.

## Testing

```bash
cd apps/api
pnpm test             # Run tests
pnpm test:watch       # Watch mode
pnpm test:cov         # Coverage
```

Test files use `*.spec.ts` naming convention.

## Code Style

- **Prettier**: 2-space indent, single quotes, semicolons, 100 char width
- **Imports**: Use workspace aliases (`@opencoop/database`, `@opencoop/shared`)
- **Types**: Full TypeScript, avoid `any`

## Belgian-Specific Features

- **OGM codes**: Structured communication for payment matching (+++XXX/XXXX/XXXXX+++)
- **Withholding tax**: 30% on dividends (roerende voorheffing)
- **IBAN/BIC**: Belgian bank account validation
- **KBO/BCE**: Company registration number (ondernemingsnummer) stored in `companyId`

## Localization System

The app has two separate localization concepts:

1. **UI Language** (`preferredLanguage`): Controls which translation file is used (nl, en, fr, de)
2. **Formatting Locale** (`locale`): Controls date/number formatting (nl-BE, en-US, etc.)

### Key Files

- `apps/web/src/contexts/locale-context.tsx` - Locale provider with `useLocale()` hook
- `apps/web/src/app/[locale]/dashboard/settings/page.tsx` - User settings page

### Date Formatting

Use `toLocaleDateString()` with the user's locale from `useLocale()`:

```typescript
const { locale } = useLocale();
const formatted = new Date(dateString).toLocaleDateString(locale);
```

### Currency Formatting

Use `formatCurrency` from the shared package with the user's locale:

```typescript
import { formatCurrency } from '@opencoop/shared';
const { locale } = useLocale();
const formatted = formatCurrency(amount, locale); // e.g., "€ 25,00"
```

Do **not** use hardcoded `€ ${amount.toFixed(2)}` or `new Intl.NumberFormat('nl-BE', ...)`.

### Shared Components

Reusable components shared between marketing and dashboard:

- `apps/web/src/components/language-switcher.tsx` - Flag-based language switcher
- `apps/web/src/components/theme-toggle.tsx` - Animated day/night theme toggle

Marketing-specific wrappers re-export from shared location for backward compatibility.

### Known Limitation

HTML5 `<input type="date">` ignores JavaScript locale settings and displays dates according to the browser's OS locale. To properly respect user locale preferences for date inputs, use a custom date picker component instead of native `<input type="date">`.

## Common Tasks

- **API endpoint**: route in `apps/api/src/modules/<feature>/<feature>.controller.ts`, logic in `<feature>.service.ts`, DTOs and guards in the same module.
- **Frontend page**: `apps/web/src/app/[locale]/dashboard/<route>/page.tsx`. Add every new key to all 4 locale files in `apps/web/messages/`.
- **Schema change**: edit `packages/database/prisma/schema.prisma`, run `pnpm db:generate`, then `pnpm db:push` (dev) or add a migration (acc/prod).
- **Changelog**: add entries under `## [Unreleased]` in `CHANGELOG.md`.

### Releasing changes

1. Merge to `main`. That deploys to acc.opencoop.be.
2. A `v*` tag deploys to prod (CalVer, prefix from `date +v%G.%V.`, see `CHANGELOG.md`). Prod needs Wouter's OK.
3. At release, move the `## [Unreleased]` entries under the new version heading in `CHANGELOG.md`.

## Review and merge

- Every PR gets one completion check: CI green with real test counts (no drop vs `main`), tests added or a stated reason why not, no secrets, scope matches the PR description.
- Low-risk PRs (docs, copy, CSS, config, isolated fixes) need no separate reviewer.
- Risky PRs (concurrency, background jobs, sync, money, migrations, auth, API contracts) get one independent review. It sends all findings in one batch and blocks only on real defects; nits are notes.
- At most 2 review rounds. Still blocked after that: stop and escalate to Wouter.
- A clean rebase only needs green CI.
- Lint, typecheck, secret scan, test counts and migration safety belong in CI, not in review.
- Needs Wouter's OK: anything in the prod env (including `v*` tags), destructive prod data changes, emailing people, spending money, auth/billing/security settings.

## Demo Coop (Production)

A demo coop exists in production for showcasing the platform:

- **Coop**: Zonnecoöperatie Vlaanderen (slug: `demo`, `emailEnabled: false`)
- **Coop admin login**: `admin@zonnecooperatie.be` / `demo1234`
- **Shareholder login**: `jan.peeters@email.be` / `demo1234`
- **Seed script**: `packages/database/prisma/seed-demo.ts` (idempotent, safe to re-run)

### Internal shareholder notes

`shareholder_notes` holds admin-only notes per shareholder (contract and rules: `docs/api/shareholder-notes.md`). It is the first table with forced RLS (ADR 0001): every query goes through `withCoopTransaction` (`apps/api/src/common/rls/coop-context.ts`), which sets `app.coop_id` for that transaction. A query outside it reads nothing once the runtime role is no longer superuser. Notes never reach a shareholder: member-facing shareholder responses go through the allowlist in `shareholders/member-shareholder.serializer.ts` (a new field must be added there on purpose), and no email, PDF, export or `/external` route reads the table. Erasure: `register-extracts-retention --pseudonymise-shareholder` also deletes the member's notes and blanks their text in `audit_logs` (`docs/register/extract-retention.md`).

### Demo account protection

Every visitor shares the demo logins, so their credentials are read-only (TE-32). One visitor must not lock out the next.

- **Marker**: `DEMO_ACCOUNT_EMAILS` in `apps/api/src/common/demo/demo-account.ts` (the admin, Jan and Els logins). The check reads the login email from the database by user id, never from the request or a token claim. Keep the list in step with the seed scripts.
- **Refusal**: 403 `{ code: 'DEMO_ACCOUNT_READ_ONLY', message: 'Demo account credentials cannot be modified' }` from `demoAccountReadOnly()`.
- **Authenticated routes**: add `DemoAccountGuard` after `JwtAuthGuard` (`@UseGuards(JwtAuthGuard, DemoAccountGuard)`, or a method-level `@UseGuards(DemoAccountGuard)` under class guards). It is on change password, MFA setup/enable/disable/recovery codes, passkey register/rename/delete, `/admin/coops/:coopId/api-keys` create/revoke and the coop API key regenerate. A new credential route needs it too, and a line in `common/guards/demo-account.guard.spec.ts`.
- **Public or targeted flows** call `assertNotDemoAccount(email)` in the service: forgot password, reset password (also refuses a token issued before this check), and a system admin's login email change in `CoopAdminsService.updateAdminUser`.
- **Web**: `GET /auth/me` returns `isDemo`. The settings page, MFA and passkey cards and the admin API key controls disable themselves and show `demoAccount.readOnly`.
- **Not covered**: there is no delete-account route. Demo data (shareholders, transactions, settings, team roles) stays editable; the seed script restores it.

## Deployment

CI/CD builds GHCR Docker images via GitHub Actions, then deploys them over SSH to fsn1
(push to `main` → acc, tag `v*` → prod). The stack runs under Docker Compose:

- PostgreSQL 16
- Redis 7
- NestJS API (multi-stage build)
- Next.js Web (standalone output)
- A dedicated one-shot migrate container that runs `prisma migrate deploy` **before** the API starts
- Caddy reverse proxy on fsn1 (shared `proxy` network, not bundled in this compose file)

Caddy routes these hostnames to the containers (DNS is in Cloudflare, proxied):

| Host                                     | Target                                                        |
| ---------------------------------------- | ------------------------------------------------------------- |
| `opencoop.be`, `acc.opencoop.be`         | web; `/api/*` goes to the API with the `/api` prefix stripped |
| `api.opencoop.be`, `api-acc.opencoop.be` | API, no path prefix (e.g. `/health`)                          |
| `mcp.opencoop.be`, `mcp-acc.opencoop.be` | API `/mcp*` only; every other path returns `404`              |

The web app keeps calling `/api` on its own origin, so it needs no CORS change.

Deploys recreate containers without touching volumes (`--force-recreate`); the migrate
container applies pending migrations, so there is no manual `docker compose exec api ...`
migrate step.
