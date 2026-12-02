// apps/api reads FRONTEND_URL in one place only: apps/api/src/common/urls/frontend-url.ts.
// Everything else asks AppUrlService (or, before Nest DI exists, the plain functions in that
// file) for its base URL. About 45 scattered reads, each with its own fallback and slash
// handling, made per-coop custom domains (#316) impossible to add in one place (#317).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertRatchet, read, sourceFiles } from './lib.mjs';

const HELPER = 'apps/api/src/common/urls/frontend-url.ts';

// No known violations. Do not add entries; call AppUrlService instead.
const ALLOWLIST = {};

// process.env.FRONTEND_URL, env.FRONTEND_URL, env['FRONTEND_URL'], config.get('FRONTEND_URL'),
// config.getOrThrow<string>("FRONTEND_URL"), and `const { FRONTEND_URL } = process.env`.
// Matched on the whole file with comments removed, so a call split over lines still counts.
const READ = new RegExp(
  [
    String.raw`\.FRONTEND_URL\b`,
    String.raw`\[\s*['"${'`'}]FRONTEND_URL['"${'`'}]\s*\]`,
    String.raw`\bget(?:OrThrow)?\s*(?:<[^>]*>)?\(\s*['"${'`'}]FRONTEND_URL['"${'`'}]`,
    String.raw`\{[^{}]*\bFRONTEND_URL\b[^{}]*\}\s*=`,
  ].join('|'),
  'g',
);

const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const violations = (src) => [...stripComments(src).matchAll(READ)].length;

test('the scanner recognises each way of reading FRONTEND_URL', () => {
  for (const line of [
    "const a = process.env.FRONTEND_URL || 'http://localhost:3002';",
    'const b = env.FRONTEND_URL;',
    "const c = process.env['FRONTEND_URL'];",
    "const d = this.config.get<string>('FRONTEND_URL') || 'x';",
    "const e = this.configService.get('FRONTEND_URL', 'http://localhost:3002');",
    "const f = this.config.getOrThrow<string>('FRONTEND_URL');",
    'const { FRONTEND_URL } = process.env;',
    "const g = this.config.get(\n  'FRONTEND_URL',\n);",
  ])
    assert.equal(violations(line), 1, line);
  for (const line of [
    '// prepend FRONTEND_URL when relative',
    ' * from FRONTEND_URL',
    "throw new Error('FRONTEND_URL must be an absolute URL');",
    '/* reads FRONTEND_URL\n * via config.get("FRONTEND_URL") */',
    "const msg = { reason: 'FRONTEND_URL is not set' };",
  ])
    assert.equal(violations(line), 0, line);
});

test('apps/api reads FRONTEND_URL only in common/urls/frontend-url.ts', () => {
  const found = new Map();
  for (const file of sourceFiles('apps/api/src', { exts: /\.ts$/, skipSpecs: true })) {
    if (file === HELPER) continue;
    const n = violations(read(file));
    if (n) found.set(file, n);
  }
  assert.ok(
    violations(read(HELPER)) > 0,
    `${HELPER} no longer reads FRONTEND_URL; fix the scanner.`,
  );
  assertRatchet({
    found,
    allowlist: ALLOWLIST,
    mistake: 'an API file reads FRONTEND_URL directly instead of going through the URL service.',
    fix: "inject AppUrlService from 'common/urls/app-url.service' and call forCoop(coop) / link(coop, path) / platformBaseUrl(); code that runs before Nest DI imports the plain functions from 'common/urls/frontend-url'.",
    file: 'scripts/guardrails/frontend-url-reads.test.mjs',
  });
});
