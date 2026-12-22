// Shared helpers for the guardrail tests. Built-ins only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const git = (...args) =>
  execFileSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

// The commit a test compares the working tree with. In a PR, CI sets GUARDRAILS_BASE_SHA to
// the first parent of the merge commit it checked out: the exact base the merge was built
// on. The tip of the base branch can be newer by then. Outside a PR the branch can be behind
// origin/main, so the base is the commit the branch started from. In a PR an unreadable base
// fails the test. Outside a PR it skips the test with a reason and returns null.
export function baseCommit(t) {
  const sha = process.env.GUARDRAILS_BASE_SHA;
  const inPr = sha || process.env.GITHUB_EVENT_NAME === 'pull_request';
  try {
    assert.ok(sha || !inPr, 'GUARDRAILS_BASE_SHA is not set in a pull_request run');
    const commit = sha || git('merge-base', 'HEAD', 'origin/main').trim();
    git('cat-file', '-e', `${commit}^{commit}`);
    return commit;
  } catch (err) {
    const why = String(err.stderr || err.message).trim();
    if (!inPr) {
      t.skip(`no base to compare with (run \`git fetch origin main\`): ${why}`);
      return null;
    }
    assert.fail(
      `The PR base (${sha ?? 'not set'}) cannot be read, so this check cannot compare with it.\n` +
        `Fix: set GUARDRAILS_BASE_SHA and fetch that commit before this test, as the "Repo guardrails" step in .github/workflows/build-deploy.yml does.\n` +
        `git said: ${why}`,
    );
  }
}

export const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
export const readJson = (rel) => JSON.parse(read(rel));

// Source files under `rel`, as repo-relative paths with forward slashes.
export function sourceFiles(rel, { exts = /\.(ts|tsx|js|jsx|mjs)$/, skipSpecs = false } = {}) {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name !== 'node_modules' && e.name !== '.next') walk(p);
      } else if (exts.test(e.name) && !(skipSpecs && /\.spec\.[jt]sx?$/.test(e.name))) {
        out.push(p);
      }
    }
  };
  walk(rel);
  return out;
}

// Flatten a JSON object into Map<'a.b.c', 'string' | 'object' | 'array' | ...>.
export function flattenKeys(obj, prefix = '', out = new Map()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    const type = Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v;
    out.set(key, type);
    if (type === 'object') flattenKeys(v, key, out);
  }
  return out;
}

// Ratchet: `found` maps violation -> count. `allowlist` maps violation -> { count?, reason }.
// Fails on a new violation, on a count above the allowed count, and on a stale entry
// (fixed, or count now lower), so the allowlist can only shrink.
export function assertRatchet({ found, allowlist, mistake, fix, file }) {
  const problems = [];
  for (const [key, count] of found) {
    const allowed = allowlist[key];
    if (!allowed) problems.push(`NEW   ${key}${count > 1 ? ` (x${count})` : ''}`);
    else if (allowed.count !== undefined && count > allowed.count)
      problems.push(`MORE  ${key}: ${count} found, allowlist permits ${allowed.count}`);
  }
  const stale = [];
  for (const [key, allowed] of Object.entries(allowlist)) {
    const count = found.get(key) ?? 0;
    if (count === 0) stale.push(`STALE ${key}: fixed, delete it from the allowlist`);
    else if (allowed.count !== undefined && count < allowed.count)
      stale.push(`STALE ${key}: ${count} left, lower the allowlist count to ${count}`);
  }
  const msg = [];
  if (problems.length) msg.push(`Mistake: ${mistake}`, ...problems, `Fix: ${fix}`);
  if (stale.length) msg.push(`Allowlist in ${file} is out of date:`, ...stale);
  assert.ok(msg.length === 0, msg.join('\n'));
}

// Count occurrences into a Map.
export const tally = (items) => {
  const m = new Map();
  for (const i of items) m.set(i, (m.get(i) ?? 0) + 1);
  return m;
};
