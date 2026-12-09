# OpenCoop — Operations Runbook

The deploy/rollback/restore procedures for OpenCoop. This is the in-repo bus-factor doc:
enough for a second operator to deploy, roll back, and recover.

> **Sensitive details** (server hostnames, Tailscale names, SSH keys, backup server IPs,
> Telegram tokens) are **not** in this repo — they live in the private infra notes and
> 1Password. This file documents the _process_; connection specifics are referenced, not duplicated.

---

## Environments

| Env      | Trigger         | Domain          | Server dir        |
| -------- | --------------- | --------------- | ----------------- |
| **acc**  | push to `main`  | acc.opencoop.be | `~/opencoop/acc`  |
| **prod** | push a `v*` tag | opencoop.be     | `~/opencoop/prod` |

Both run on **fsn1** (Hetzner), reached over **Tailscale SSH** as user `wouter` (host + key in the
private infra notes). **Caddy** is the reverse proxy (in the `proxy` Docker network); it terminates
TLS and routes by container name. App containers join `proxy`; `postgres`/`redis` stay on an internal
network with **no host ports exposed**.

---

## Deploy flow (automated)

`.github/workflows/build-deploy.yml`:

1. **test** — script tests (remote deploy, CI changes, e2e select), typecheck, lint and Jest for api and web, plus the workspace dep build. Gates merge. `pnpm audit --prod` is a separate `audit` job that runs only on schedule or manual dispatch and only reports.
2. **e2e** — Playwright against a seeded Postgres+Redis. Gates merge + deploy.
3. **build** — builds & pushes 3 GHCR images (`opencoop-{api,web,migrate}:<sha>`), immutable, SHA-tagged.
   On PRs the images build but are **not** pushed and **no deploy runs** (`github.event_name == 'push'` guard).
4. **deploy-acc** / **deploy-prod** (`needs: [build, e2e, test]`) — SSH to fsn1 and run
   `deploy/remote-deploy.sh` with `set -euo pipefail`. The script retries
   `docker compose pull migrate api web` (backoff 10s, 20s, 40s, 80s) while the candidate `TAG` is set
   only on that command, **not** in `.env`. It then runs `docker compose up -d --no-deps migrate`, waits
   up to 10 minutes (300 attempts, 2s apart) until that container has exited 0, and runs
   `docker compose up -d --no-deps api web`. Postgres, redis,
   and the docs container are not pulled and not recreated. It writes `TAG=<sha>` only after api, web,
   and migrate are present locally and each has a registry digest. If `up` or the image check fails, it
   restores the previous `TAG` **in `.env` only**. That restore does not stop or recreate containers and
   does not roll back a migration that already ran; use the manual rollback below for that. After the
   app containers are up it `docker inspect`s api (running), web (running), and migrate (exited 0) and
   fails unless the container image id matches that tag. **Only then** it polls `/api/health` (30
   attempts, 2s apart, 5s curl cap). A failed pull, a tag/digest mismatch, or an unhealthy API fails the
   workflow. The script never prints `.env`.

   **Secrets scan** (`.github/workflows/secrets-scan.yml`) runs gitleaks on every PR to `main` and
   every push to `main`. It scans the commits that the PR or push adds (`base..head`, merge commits
   included) and redacts any match in the log. A push with no usable base commit scans all history up
   to the new head. CI reads `.gitleaks.toml` from the base commit, so a PR cannot allowlist its own
   findings. CI ignores a `.gitleaksignore` file and inline `gitleaks:allow` comments. Run a full scan
   locally with `gitleaks git --redact --log-opts='--all --full-history --diff-merges=first-parent --text --no-textconv' .`.
   Add to `.gitleaks.toml` only to allow a proven false positive. An allowlist entry works only once
   it is on `main`, so merge the allowlist PR before the PR that adds the fixture. The scan trusts the
   workflow file itself: review any PR that edits `secrets-scan.yml` by hand. The check is advisory,
   not required on `main`.

   **Docs** (`.github/workflows/docs-deploy.yml`) uses the same script for `DOCS_TAG` and only the `docs`
   service (`docker compose pull docs` / `up -d --no-deps docs`). There is no HTTP healthcheck; the image
   inspect is the gate. A failed pull leaves `DOCS_TAG` unchanged. A failed `up` or image check restores
   `DOCS_TAG` in `.env` only.

A one-shot **migrate** container runs `prisma migrate deploy` before the API starts
(`api.depends_on.migrate: service_completed_successfully`). The deploy script enforces that
order itself (`up --no-deps migrate`, then api and web) because `--no-deps` does not wait
on `depends_on`. If a migration fails, the new API is not started — see Rollback.

---

## Infra images (Postgres, Redis, nginx)

Infra images are pinned to an exact tag in every compose file in this repo
(`deploy/docker-compose.yml`, plus `docker-compose.yml`, `docker-compose.dev.yml`, and
`docker-compose.test.yml`). The e2e job in `.github/workflows/build-deploy.yml` uses the
same Postgres and Redis tags. Dependabot does not edit that workflow, so an infra PR
should bump those two lines with the compose files.

An app deploy never pulls or recreates `postgres` or `redis`. Merging a pin change,
including a Dependabot PR, only ships app images. The deploy job does not edit the compose
file on the server. Replacing `postgres:16-alpine` with `postgres:16.15-alpine` in git does
not restart the database.

**Host compose files are managed by hand and differ from this repo.** Each one sets
`name: opencoop-<env>` and local values such as `SENTRY_ENVIRONMENT`. Never copy
`deploy/docker-compose.yml` from the repo onto the host. Without `name:`, Compose takes
the directory name (`acc` or `prod`) as the project name and starts on **new empty
volumes**.

Known compose drift, not fixed in this PR: the host file is behind the repo on `PONTO_*`,
`WEBAUTHN_RP_NAME`, `COOP_SIGNUP_NOTIFY_EMAIL`, the web `SENTRY_DSN`, the api healthcheck,
and logging.

`.github/dependabot.yml` uses the `docker-compose` ecosystem (supported for Compose v2/v3)
on `/` and `/deploy`, weekly, at most 5 open pull requests, grouped as `infra-images`.
Major Postgres and Redis bumps are ignored (`version-update:semver-major`): a major
Postgres upgrade cannot reuse the existing data directory and needs an encrypted dump plus
a restore into a new volume. Minor and patch bumps are opened. Dockerfiles (`node` base
images, including `deploy/migrate.Dockerfile`) are the separate `docker` ecosystem, also
weekly.

To apply a newer pinned image, change **only the image line** on the host. Acc first, then
prod. Do this only when the new tag is not the image the container is already running. The
pins in this change match the images already running (`postgres:16.15-alpine`,
`redis:7.4.11-alpine`); do not recreate them just to adopt that tag string. A later
Dependabot bump is when the command below runs.

```bash
# SSH to fsn1 (Tailscale) as wouter. Acc first.
cd ~/opencoop/acc
cp docker-compose.yml "docker-compose.yml.pre-infra-$(date -u +%Y%m%dT%H%M%SZ)"
sed -i -E 's#^(\s*image:\s*)postgres:[0-9.]+-alpine#\1postgres:<NEW>-alpine#; s#^(\s*image:\s*)redis:[0-9.]+-alpine#\1redis:<NEW>-alpine#' docker-compose.yml
grep -nE '^name:|image: (postgres|redis)' docker-compose.yml   # name must be opencoop-acc
docker compose pull postgres redis
docker compose up -d --no-deps postgres redis
curl -fsS https://acc.opencoop.be/api/health

# Prod, only after acc is healthy. Encrypted dump first (same as ~/opencoop/backup/backup.sh):
set -o pipefail
cd ~/opencoop/prod
( umask 077; mkdir -p ~/backups/opencoop
  F=~/backups/opencoop/opencoop_prod-pre-infra-$(date -u +%Y%m%dT%H%MZ).dump.age
  docker exec opencoop-prod-postgres-1 pg_dump -U opencoop -Fc opencoop \
    | age -R ~/.age-recipients -o "$F.partial" && mv "$F.partial" "$F" && chmod 600 "$F" \
    && [ "$(stat -c %s "$F")" -gt 102400 ] && ls -l "$F" )   # stop if this fails
# then the same cp/sed/grep (name must be opencoop-prod), pull, up -d --no-deps postgres redis, health check.
```

Never write a plaintext dump, in `/tmp` or anywhere else. Restore with
`age -d -i <identity> F | docker exec -i … pg_restore`. The age identity is in 1Password.

> Never `docker compose down`. `up -d --no-deps postgres redis` recreates those containers
> when the image tag changes and leaves the named volumes in place. A **major** Postgres
> upgrade (for example 16 to 17) will not start on the old data directory. Take the
> encrypted dump above, restore into a new volume, and change the pin by hand. Dependabot
> will not open that PR.

`nginx:1.31.8-alpine` is only in the local `docker-compose.yml`. It is not on acc or prod
(Caddy terminates TLS there).

---

## Rollback (manual, ~2 min)

Images are immutable and SHA-tagged, so rollback = repoint `TAG` to the last good SHA and recreate
the app containers.

The deploy script's automatic failure path only writes the previous `TAG` or `DOCS_TAG` back into
`.env`. It does not recreate containers and does not undo a migration. If the new containers are
already running, or `migrate` already applied SQL, run the steps below (and check the database).

```bash
# SSH to fsn1 (Tailscale) as wouter, then:
cd ~/opencoop/prod                 # or ~/opencoop/acc
grep TAG= .env                     # note the current (bad) TAG
# find the previous good sha: `git log --oneline` on main, or the prior successful deploy run
sed -i 's/^TAG=.*/TAG=<previous-good-sha>/' .env
docker compose pull migrate api web
docker compose up --no-deps --force-recreate migrate   # foreground; wait for exit 0
docker compose up -d --no-deps --force-recreate api web
curl -fsS https://opencoop.be/api/health   # confirm healthy (acc.opencoop.be for acc)
```

> ⚠️ **NEVER run `docker compose down` on prod.** The prod project name is `opencoop-prod`
> (volumes `opencoop-prod_postgres_data`); a `down && up` can create a _new empty_ volume and you
> lose the database. Recreate app containers with `docker compose up -d --no-deps --force-recreate`.
> To replace a single stuck container, `docker rm -f <name>` it, never `down`. Infra upgrades are
> the separate image-line edit above, and on prod only after the encrypted `age` dump.

### If a migration failed mid-deploy

The new API won't have started. Either fix-forward (push a corrected migration) or roll the `TAG`
back to the prior image **and** assess whether the partial migration left the DB in a bad state
(check `_prisma_migrations`). If unsure, restore from backup (below) before retrying.

---

## Backups (3-2-1) & restore

- **fra1** (OVH) pulls fsn1 **nightly ~03:00 UTC**: DB dumps + volume/config rsync → **BorgBackup**.
  Full runbook on the box: `fra1:~/backup/README.md`.
- **stanford** (on-prem QNAP) pulls the Borg repo replica from fra1 **daily ~06:30 CEST** (read-only).
- Both send a **daily Telegram status — read it**: a ✅ can still contain `⚠️ Failed dumps`.
- **When adding a new service/DB on fsn1, add its dump + config dir to `fra1:~/backup/backup-fsn1.sh`** —
  nothing is auto-discovered.

### Restore (outline — rehearse before relying on it)

1. On fra1, list archives: `borg list <repo>` and pick the target date.
2. Extract the Postgres dump for the env from that archive (`borg extract` the dump path).
3. Copy the dump to fsn1, then restore into the running Postgres container:
   `cat dump.sql | docker compose exec -T postgres psql -U <user> <db>` (creds in the env's `.env`).
4. `docker compose up -d --no-deps --force-recreate api web` and verify `/api/health` + a known record.
   Do not recreate `postgres` or `redis` as part of an app restore.

> **Restore has not been routinely rehearsed** (`docs/TECHNICAL_DEBT.md`). Do one drill on **acc**
> before each AGM season and record the timing/steps here.

---

## Monitoring

- `/api/health` does real **Postgres `SELECT 1` + Redis ping** (Terminus). Used by the Docker
  healthcheck and the post-deploy gate.
- **External uptime monitor** (e.g. UptimeRobot / Better Stack) should watch
  `https://opencoop.be/api/health` and alert (Telegram/email). _(Set this up — it is the one piece
  not enforceable from the repo; without it, the first signal of a dead box is a user email.)_
- **Sentry**: The API reports through `apps/api/src/instrument.ts` (global filter). The web app reports through `apps/web/sentry.client.config.ts`, `sentry.server.config.ts` and `sentry.edge.config.ts`.

---

## MCP feedback (`submit_feedback`) GitHub token

The MCP tool `submit_feedback` files agent bug reports as issues in `opencoophq/opencoop`. It
uses its own token, not `GITHUB_TOKEN`. Without `MCP_FEEDBACK_GITHUB_TOKEN` the tool returns
`status: "disabled"` and calls neither Redis nor GitHub.

**`opencoophq/opencoop` is a PUBLIC repository.** Before anyone provisions a token, set
`MCP_FEEDBACK_GITHUB_REPO` to a private repository. The maintainer decides which one. Until a token
exists, the tool stays disabled and returns `status: "disabled"`.

1. Create a fine-grained personal access token at
   https://github.com/settings/personal-access-tokens/new:
   - Resource owner: `opencoophq`.
   - Repository access: "Only select repositories" → the private target repository.
   - Permissions: Issues → Read and write. (Metadata → Read-only is added automatically.)
   - Expiration: 1 year or less. Put a calendar reminder a week before it expires.
2. Store it in secret-broker / 1Password as `opencoop/mcp-feedback-github-token`.
3. On fsn1, add it to `~/opencoop/acc/.env` and `~/opencoop/prod/.env`:

   ```bash
   MCP_FEEDBACK_GITHUB_TOKEN=github_pat_...
   # the private target repository (the default, opencoophq/opencoop, is public):
   MCP_FEEDBACK_GITHUB_REPO=opencoophq/<private-repo>
   ```

4. In that directory, recreate the API only. Never run `docker compose down`:

   ```bash
   docker compose up -d --force-recreate api
   ```

5. Verify on acc: call `submit_feedback` with an `oc_` key, then check that the issue exists with
   the labels `mcp-feedback`, `source:agent` and `kind:<kind>`.

Notes:

- The tool creates its labels on first use.
- Rate limits live in Redis: 5 reports per user per hour, 30 per day for the whole server. When
  Redis is down, the tool refuses reports (`status: "rate_limited"`).
- A report with the same kind, tool and title as an open issue becomes a comment on that issue
  (fingerprint marker in the issue body).
- `APP_VERSION` comes from `TAG` in the compose file and shows as the commit in each issue.
- The rate limiter uses `EXPIRE ... NX`, which needs Redis 7 or later. The compose file pins
  `redis:7.4`.

Risk:

- `opencoophq/opencoop` is a **public** repository. The scrubber removes secrets, emails, phones,
  IBANs, national register numbers and names in structured payloads. It cannot catch a name in
  free prose ("Jan Peeters' shares are wrong"), so an issue can still hold personal data. To keep
  reports private, set `MCP_FEEDBACK_GITHUB_REPO` to a private repository.
- The token owner needs at least triage rights on the repository. Without them, GitHub drops the
  labels without an error, and deduplication stops working because it searches by the
  `mcp-feedback` label. A fine-grained PAT with Issues: Read and write meets this when its owner
  is an `opencoophq` member with write access to the repository.

## Platform API keys (read-only, all coops)

A platform key is an `oc_` MCP key with no coop. It reads aggregates across all coops: plans,
subscriptions, registration counts. It can call only the platform tools `list_coops_overview`,
`get_platform_stats` and `get_registration_activity`. Every coop tool refuses it. There is no UI;
a system admin uses the API with their own JWT.

- **Create:** `POST /system/api-keys` with body `{ "name": "<label>" }` (JWT + `SYSTEM_ADMIN`).
  The body takes a name only; the scope is always `READ_ONLY`. The response holds the raw key
  (`rawKey`) **once**. OpenCoop stores only its hash and cannot show it again.
- **List:** `GET /system/api-keys` returns the live platform keys (prefix, name, owner id, last use).
- **Revoke:** `DELETE /system/api-keys/:id`.

Rules:

- The key is always `READ_ONLY`. The API forces it, and the database CHECK
  `api_keys_platform_read_only` refuses a writable platform key.
- The key works only while its owner is a live `SYSTEM_ADMIN`. Demote the owner and the key stops
  working at once. Promote them again and it works again, so revoke the key when that matters.
  Delete the owner and the key is deleted with them.
- Never commit, log, paste into a ticket, or send the raw key in chat. Hand it over through
  1Password or secret-broker, and store it there.
- Do not make the person who uses the key (for example Marcom) a `SYSTEM_ADMIN`. A system admin
  creates the key for them, owns it, and names it after them (for example `Marcom - <name>`).
  That person gets the read-only key, not a system admin account.

## Newsletter signup (Brevo, Armlab account)

The newsletter form in the site footer and under each guide posts to `POST /newsletter/subscriptions`.
The API calls only Brevo's double opt-in endpoint (`POST /v3/contacts/doubleOptinConfirmation`).
Brevo sends the confirmation mail and adds the contact to the list only after the click. The API
never creates a contact directly, so a direct API call cannot skip the confirmation.

Use the **Armlab** Brevo account. Never the Bronsgroen account, never a coop's `brevoApiKey`, and
not `BREVO_API_KEY` (transactional mail). Without `NEWSLETTER_BREVO_API_KEY` the endpoint returns
`503 {"status":"disabled"}` and calls nothing.

| Variable                                                      | Value                                                                                                                                                                   |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEWSLETTER_BREVO_API_KEY`                                    | Armlab Brevo API key. Server only.                                                                                                                                      |
| `NEWSLETTER_BREVO_LIST_ID`                                    | Prod: `8` ("OpenCoop - Nieuwsbrief", also the default). Acc: a **test list** id.                                                                                        |
| `NEWSLETTER_BREVO_DOI_TEMPLATE_ID_NL` / `_EN` / `_FR` / `_DE` | Brevo double opt-in template per language, with the confirmation text from the newsletter copy, sender `OpenCoop <nieuws@opencoop.be>`, Reply-To `support@opencoop.be`. |
| `FRONTEND_URL`                                                | Already set. The confirmation link returns to `<FRONTEND_URL>/<locale>/nieuwsbrief/bevestigd`.                                                                          |

Guard: list `8` works only when `FRONTEND_URL` is `https://opencoop.be`. On acc, or anywhere else,
list 8 disables the signup, so acc tests cannot reach the production list.

Brevo setup (Olaf or Wouter, not the code):

1. Contact attributes `LANGUAGE` and `SOURCE` (text). `FIRSTNAME` is the standard attribute.
2. Four DOI templates (NL/EN/FR/DE) with the `{{ doubleoptin }}` link, sender and Reply-To above.
3. A test list for acc.

Set the variables in `~/opencoop/acc/.env` and `~/opencoop/prod/.env` on fsn1, then recreate the API
only: `docker compose up -d --force-recreate api`. Never `docker compose down`.

Attributes sent: email, `FIRSTNAME` (when given), `LANGUAGE` (page language), `SOURCE`
(`website-gids` or `website-footer`). Logs hold HTTP status codes only.

---

## Quick reference

```bash
# tail logs (last ~30MB retained per container)
cd ~/opencoop/prod && docker compose logs -f --tail=200 api

# restart one app service without touching volumes or infra
docker compose up -d --no-deps --force-recreate api

# what's deployed
grep TAG= ~/opencoop/prod/.env
```
