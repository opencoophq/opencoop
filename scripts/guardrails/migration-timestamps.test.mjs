// packages/database/prisma/migrations: each directory is `<14-digit timestamp>_<name>`, and
// two directories do not share a timestamp. #334 renamed its migration twice because its
// timestamp collided with one on main; #348 then merged a second `20261202150000_*`.
// Prisma applies migrations in directory-name order, so with equal timestamps the name
// decides the order, and nobody chose that order. A new migration also sorts after every
// migration on the base: acc and prod have applied those, and Prisma refuses a migration
// that sorts before one it has applied.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { ROOT, assertRatchet, baseCommit, git } from './lib.mjs';

const DIR = 'packages/database/prisma/migrations';
const FILE = 'scripts/guardrails/migration-timestamps.test.mjs';

// Shared timestamps that exist today. Do not add entries for a new migration; rename it.
const ALLOWLIST = {
  '20261202150000 is shared by coop_billing_mode_plan_limits, custom_domain_pending_since': {
    reason:
      'both merged to main, so acc has applied them; renaming an applied migration breaks `prisma migrate deploy`, so the pair stays',
  },
};

const migrations = () =>
  fs
    .readdirSync(path.join(ROOT, DIR), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();

test('migration directories are named <14 digits>_<snake_case>', () => {
  const names = migrations();
  assert.ok(names.length > 10, `Found almost no directories in ${DIR}; fix the scanner.`);
  const found = new Map(
    names.filter((n) => !/^\d{14}_[a-z0-9]+(_[a-z0-9]+)*$/.test(n)).map((n) => [`${DIR}/${n}`, 1]),
  );
  assertRatchet({
    found,
    allowlist: {},
    mistake: 'a migration directory is not named `<YYYYMMDDHHMMSS>_<lowercase_snake_case>`.',
    fix: 'rename the directory before it merges, for example `20261207093000_add_invoice_number`. `prisma migrate dev --name <name>` produces this form.',
    file: FILE,
  });
});

test('migration timestamps are unique', () => {
  const names = migrations();
  assert.ok(names.length > 10, `Found almost no directories in ${DIR}; fix the scanner.`);
  const byTimestamp = new Map();
  for (const n of names) {
    const m = /^(\d{14})_(.+)$/.exec(n);
    if (!m) continue; // the naming test reports it
    byTimestamp.set(m[1], [...(byTimestamp.get(m[1]) ?? []), m[2]]);
  }
  const found = new Map(
    [...byTimestamp]
      .filter(([, list]) => list.length > 1)
      .map(([ts, list]) => [`${ts} is shared by ${list.join(', ')}`, 1]),
  );
  assertRatchet({
    found,
    allowlist: ALLOWLIST,
    mistake: 'two migration directories share a timestamp, so their order depends on the name.',
    fix: 'rename the migration that is not merged yet to a timestamp later than every migration on main. Never rename a migration that acc or prod has applied.',
    file: FILE,
  });
});

test('new migrations sort after every migration on the base', (t) => {
  const ref = baseCommit(t);
  if (!ref) return;
  const onBase = new Set(
    git('ls-tree', '--name-only', `${ref}:${DIR}`)
      .split('\n')
      .filter((n) => /^\d{14}_/.test(n)),
  );
  assert.ok(onBase.size > 10, `Found almost no migrations in ${ref}:${DIR}; fix the scanner.`);
  const last = [...onBase].sort().at(-1);
  const early = migrations().filter((n) => /^\d{14}_/.test(n) && !onBase.has(n) && n < last);
  assert.ok(
    early.length === 0,
    [
      `Mistake: a new migration sorts before ${last}, the last migration on the base.`,
      ...early.map((n) => `EARLY ${DIR}/${n}`),
      'Fix: rename the new directory to a timestamp later than that one. After you merge main, check again.',
    ].join('\n'),
  );
});
