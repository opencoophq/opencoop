// CHANGELOG.md `## [x]` headings: [Unreleased] first, each version once, newest first.
// Two PRs once both added `## [2026.39.3]` (#197); another added a pre-CalVer `0.8.39`
// heading above CalVer ones (#135). Plain `##` headings without brackets are ignored.
//
// Released sections: the body of a `## [<version>]` section that exists on the PR base must
// not change. A merge of main twice put new entries under a version that was already
// released (#311, #334); reviewers caught it by hand. The check compares with the PR base
// (`GUARDRAILS_BASE_SHA`), so it cannot see an edit that lands by direct push to main.
// Outside a PR it uses the merge base of HEAD and origin/main.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { ROOT, assertRatchet, read } from './lib.mjs';

// Known breaks in today's file. Delete an entry if the history is reordered.
const ALLOWLIST = {
  '[0.1.46] comes after [0.1.43] but is not lower': {
    reason: 'historical: 0.1.46/0.1.45 were inserted below 0.1.44/0.1.43 in Feb 2026',
  },
};

const cmp = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

test('CHANGELOG headings: Unreleased first, unique, strictly descending', () => {
  const headings = [...read('CHANGELOG.md').matchAll(/^## \[([^\]]+)\]/gm)].map((m) => m[1]);
  assert.ok(headings.length > 10, 'Found almost no `## [x]` headings; fix the scanner.');
  const found = new Map();
  if (headings[0] !== 'Unreleased')
    found.set(`first heading is [${headings[0]}], not [Unreleased]`, 1);
  const versions = headings.slice(1);
  for (const [i, v] of versions.entries()) {
    const problem = !/^\d+(\.\d+){2,3}$/.test(v)
      ? `[${v}] is not a version (or is a second [Unreleased])`
      : versions.indexOf(v) !== i
        ? `[${v}] appears more than once`
        : i > 0 && /^\d/.test(versions[i - 1]) && cmp(versions[i - 1], v) <= 0
          ? `[${v}] comes after [${versions[i - 1]}] but is not lower`
          : null;
    if (problem) found.set(problem, 1);
  }
  assertRatchet({
    found,
    allowlist: ALLOWLIST,
    mistake: 'CHANGELOG.md `## [x]` headings are not [Unreleased] first, unique, and newest first.',
    fix: 'put new entries under `## [Unreleased]` at the top; at release, keep an empty `## [Unreleased]` and move its entries under a new version heading below it, higher than every version further down and not already present.',
    file: 'scripts/guardrails/changelog.test.mjs',
  });
});

// Map<version, body> of the `## [x]` sections, without [Unreleased]. A body runs from the
// end of its heading line to the next `## [x]` heading or the end of the file. The heading
// line itself is not compared, so a corrected release date is allowed.
function releasedSections(text) {
  const marks = [...text.matchAll(/^## \[([^\]]+)\].*$/gm)];
  const out = new Map();
  for (const [i, m] of marks.entries()) {
    if (m[1] === 'Unreleased' || out.has(m[1])) continue; // a duplicate fails the test above
    out.set(m[1], text.slice(m.index + m[0].length, marks[i + 1]?.index ?? text.length));
  }
  return out;
}

// Versions that exist in `base` and whose body differs, or is gone, in `head`.
export function changedReleasedVersions(base, head) {
  const now = releasedSections(head);
  return [...releasedSections(base)].filter(([v, body]) => now.get(v) !== body).map(([v]) => v);
}

const git = (...args) =>
  execFileSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

// In a PR, CI sets GUARDRAILS_BASE_SHA to the first parent of the merge commit it checked
// out: the exact base the merge was built on. The tip of the base branch can be newer by
// then, and a release made in between would look like a change. Outside a PR the branch can
// be behind origin/main, so compare with the commit the branch started from.
test('CHANGELOG released sections are identical to the base', (t) => {
  const inPr = process.env.GITHUB_EVENT_NAME === 'pull_request';
  const sha = process.env.GUARDRAILS_BASE_SHA;
  const ref = sha || 'origin/main';
  let base;
  try {
    assert.ok(sha || !inPr, 'GUARDRAILS_BASE_SHA is not set in a pull_request run');
    const commit = sha || git('merge-base', 'HEAD', ref).trim();
    base = git('show', `${commit}:CHANGELOG.md`);
  } catch (err) {
    const why = String(err.stderr || err.message).trim();
    if (!sha && !inPr) {
      t.skip(`cannot read CHANGELOG.md from ${ref} (run \`git fetch origin main\`): ${why}`);
      return;
    }
    assert.fail(
      `The PR base (${ref}) cannot be read, so released CHANGELOG sections cannot be compared.\n` +
        `Fix: set GUARDRAILS_BASE_SHA and fetch that commit before this test, as the "Repo guardrails" step in .github/workflows/build-deploy.yml does.\n` +
        `git said: ${why}`,
    );
  }
  assert.ok(releasedSections(base).size > 10, `Found almost no versions in ${ref}:CHANGELOG.md.`);
  const changed = changedReleasedVersions(base, read('CHANGELOG.md'));
  assert.ok(
    changed.length === 0,
    [
      `Mistake: CHANGELOG.md changes a section that is already released on ${ref}.`,
      ...changed.map((v) => `CHANGED [${v}]`),
      'Fix: put new entries under `## [Unreleased]`. After you merge main, move entries that ended up under a released version back up to `## [Unreleased]`.',
    ].join('\n'),
  );
});

test('changedReleasedVersions: fixtures', () => {
  const base =
    '# Changelog\n\n## [Unreleased]\n\n- a\n\n## [2.0.0] - 2026-02-01\n\n- b\n\n## [1.0.0]\n\n- c\n';
  assert.deepEqual(changedReleasedVersions(base, base), [], 'unchanged');
  assert.deepEqual(
    changedReleasedVersions(base, base.replace('- b\n', '- b\n- new\n')),
    ['2.0.0'],
    'entry added under a released version',
  );
  assert.deepEqual(
    changedReleasedVersions(base, base.replace('- c\n', '- c\n- new\n')),
    ['1.0.0'],
    'entry added under the last version',
  );
  assert.deepEqual(
    changedReleasedVersions(
      base,
      base.replace(
        '## [Unreleased]\n\n- a\n',
        '## [Unreleased]\n\n## [3.0.0] - 2026-03-01\n\n- a\n',
      ),
    ),
    [],
    'new version section inserted (release PR)',
  );
  assert.deepEqual(
    changedReleasedVersions(base, base.replace('- a\n', '- a\n- a2\n')),
    [],
    'Unreleased changed',
  );
  assert.deepEqual(
    changedReleasedVersions(base, base.replace('## [2.0.0] - 2026-02-01\n\n- b\n\n', '')),
    ['2.0.0'],
    'released section removed',
  );
});
