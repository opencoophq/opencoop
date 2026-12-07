# Guardrails

Static checks that fail on mistakes this repo has made before. Node built-ins only, no install.

Run from the repo root (takes about a second; CI runs the same command in the `test` job):

```bash
node --test scripts/guardrails/*.test.mjs
```

The migration check lives in `packages/database/scripts/check-migration-drift.sh` (needs a
throwaway Postgres; CI runs it in the `e2e` job). It allows no drift: applying
`prisma/migrations` to an empty database must produce exactly `schema.prisma`.

| Check                            | Prevents                                                                                     |
| -------------------------------- | -------------------------------------------------------------------------------------------- |
| `env-wiring.test.mjs`            | API reads an env var that `deploy/docker-compose.yml` does not pass to `api` (#182, #183)    |
| `locale-parity.test.mjs`         | A key missing, or a different type, in one of `apps/web/messages/{en,nl,fr,de}.json`         |
| `t-keys.test.mjs`                | `t('literal.key')` that does not exist in `en.json` under the translator's namespace         |
| `no-bearer-outside-api.test.mjs` | Hand-built `Authorization: Bearer` headers in `apps/web/src` outside `src/lib/api.ts`        |
| `declared-deps.test.mjs`         | Importing a package the app does not declare (hidden by `shamefully-hoist`); zod majors      |
| `changelog.test.mjs`             | `[Unreleased]` not first, a duplicated version heading, versions not newest first            |
| `changelog.test.mjs`             | A PR that changes a `## [<version>]` section its base already has (#311, #334)               |
| `frontend-url-reads.test.mjs`    | `apps/api` reading `FRONTEND_URL` outside `src/common/urls/frontend-url.ts` (#317)           |
| `frontend-url-reads.test.mjs`    | `apps/api` reading `process.env[...]` / `env[...]` with a computed key outside `common/urls` |
| `frontend-url-reads.test.mjs`    | `apps/api` hardcoding `localhost:3002` outside `src/common/urls/frontend-url.ts`             |
| `migration-timestamps.test.mjs`  | Two migrations, one timestamp; a new one that sorts before the base's last (#334, #348)      |

## Allowlists

Each test has an `ALLOWLIST` of violations that already existed when it was added, each with
a reason. It is a ratchet: a new violation fails, and so does an entry that no longer occurs
(or a count that dropped). When you fix one, delete its entry or lower its `count`. Do not
add entries for new code; fix the code instead.

## Prettier baseline

`scripts/prettier-check.sh` runs `prettier --list-different` on every tracked
`*.{ts,tsx,js,mjs,json,md}` file. CI runs it in the `test` job, in the parallel step. Before
it existed, Prettier ran only in the lefthook pre-push hook, and 16 PRs needed a
prettier-only fix commit.

`scripts/prettier-baseline.txt` lists the files that were not formatted when the check was
added. The check fails on an unformatted file that is not in the list, and
on a listed file that is formatted now or no longer exists. When you touch a baseline file,
format it and delete its line:

```bash
pnpm exec prettier --ignore-path .prettierignore --write -- <file>
bash scripts/prettier-check.sh
```

Do not add lines for new files; format them instead. The check compares with a base commit:
`GUARDRAILS_BASE_SHA` in a PR, the merge base with `origin/main` on your machine. A new
baseline line fails, and so does a change to a file that is still unformatted. Format a
baseline file in a commit of its own, so the review diff stays readable. The pre-push hook
in `lefthook.yml` checks the same files with the same ignore file. Only `.prettierignore` excludes files; `.gitignore` does not.

## Limits

- `env-wiring` checks the `api` service only. Runtime vars of `web` (`LAUNCH_MODE`,
  `MCP_PUBLIC_URL`) are not checked.
- `changelog` compares released sections with the base commit, so on main it compares
  nothing. It cannot see an edit that lands by direct push to main. It does not compare the
  heading line, so a release date can still change. A correction to a released entry fails
  too; there is no exception, so write the correction under `[Unreleased]`.
- The checks that need a base (`changelog`, `migration-timestamps`, Prettier) skip that part
  on a clone that never fetched `origin/main`, and say so. In a PR run they fail instead.
- `migration-timestamps` reads directory names only. It does not know which migrations acc
  or prod has applied.
- The migration check compares `prisma/migrations` with `schema.prisma` only. It does not
  read acc or prod; a change made there by hand or by `db push` stays invisible to it.
- `frontend-url-reads` scans each file with a small tokenizer, so a `/*` or `//` inside a
  string, template literal, or regex is text. It decides regex versus division from the
  previous token only; an unusual `/` placement can still confuse it. It flags the
  `FRONTEND_URL` identifier anywhere in code (member access, destructuring, parameters) and
  any string that is exactly `FRONTEND_URL`. It cannot follow a name built at runtime, which
  is why computed env keys are a separate ratchet. Spec files are not scanned.
