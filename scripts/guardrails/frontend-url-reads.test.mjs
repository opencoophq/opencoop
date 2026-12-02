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

// A computed env key hides which variable is read, so this scanner cannot see a FRONTEND_URL
// read behind it. These existed before the check. None can produce FRONTEND_URL.
const DYNAMIC_ENV_ALLOWLIST = {
  'apps/api/src/modules/ponto/ponto.client.ts': {
    reason: 'requireEnv(name) is called with PONTO_CLIENT_ID and PONTO_CLIENT_SECRET only.',
  },
  'apps/api/src/modules/newsletter/newsletter.config.ts': {
    reason: 'Reads NEWSLETTER_BREVO_DOI_TEMPLATE_ID_<LOCALE> for each newsletter locale.',
  },
  'apps/api/src/modules/billing/billing.service.ts': {
    reason: 'Reads one of four fixed STRIPE_*_PRICE_ID names from a lookup table.',
  },
};

const REGEX_KEYWORDS = new Set([
  'return',
  'typeof',
  'instanceof',
  'case',
  'do',
  'else',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'yield',
  'await',
]);

// Split TypeScript source into what the rules below need:
//   bare    - the code with comments removed and the text of strings, template literals and
//             regex literals blanked (template `${...}` expressions stay, they are code);
//   strings - the text of every string literal and every static part of a template literal.
// A `/*` or `//` inside a string, template or regex is text, not a comment start.
function tokenize(src) {
  let bare = '';
  const strings = [];
  const braces = []; // one entry per open `{`: true when it opened a template `${`
  let lastSig = ''; // last significant code character, for regex-vs-division
  let lastWord = '';
  let i = 0;
  const n = src.length;
  const blank = (s) => s.replace(/[^\n]/g, ' ');

  // Read template text from i (just after ` or }) up to the closing ` or a `${`.
  const templateText = () => {
    let text = '';
    while (i < n) {
      const c = src[i];
      if (c === '\\') {
        text += src.slice(i, i + 2);
        i += 2;
      } else if (c === '`') {
        i++;
        strings.push(text);
        bare += blank(text) + '`';
        lastSig = '`';
        lastWord = '';
        return;
      } else if (c === '$' && src[i + 1] === '{') {
        i += 2;
        strings.push(text);
        bare += blank(text) + '${';
        braces.push(true);
        lastSig = '{';
        lastWord = '';
        return;
      } else {
        text += c;
        i++;
      }
    }
    strings.push(text);
    bare += blank(text);
  };

  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '/' && next === '/') {
      const end = src.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      bare += blank(src.slice(i, stop));
      i = stop;
    } else if (c === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      bare += blank(src.slice(i, stop));
      i = stop;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      let text = '';
      while (j < n && src[j] !== c && src[j] !== '\n') {
        if (src[j] === '\\') {
          text += src.slice(j, j + 2);
          j += 2;
        } else {
          text += src[j++];
        }
      }
      strings.push(text);
      bare += c + blank(text) + c;
      i = j + 1;
      lastSig = c;
      lastWord = '';
    } else if (c === '`') {
      bare += '`';
      i++;
      templateText();
    } else if (c === '}' && braces.length && braces[braces.length - 1]) {
      braces.pop();
      bare += '}';
      i++;
      templateText();
    } else if (
      c === '/' &&
      (lastSig === '' || '(,=:[!&|?{};+-*%<>~^'.includes(lastSig) || REGEX_KEYWORDS.has(lastWord))
    ) {
      let j = i + 1;
      let inClass = false;
      while (j < n && src[j] !== '\n') {
        const d = src[j];
        if (d === '\\') j++;
        else if (d === '[') inClass = true;
        else if (d === ']') inClass = false;
        else if (d === '/' && !inClass) break;
        j++;
      }
      if (j >= n || src[j] !== '/') {
        // No closing `/` on this line: it was a division (e.g. `n! / 2`), not a regex.
        bare += '/';
        i++;
        lastSig = '/';
        lastWord = '';
        continue;
      }
      j++;
      while (j < n && /[a-z]/i.test(src[j])) j++;
      bare += '/' + blank(src.slice(i + 1, j - 1)) + src.slice(j - 1, j);
      i = j;
      lastSig = '/';
      lastWord = '';
    } else {
      if (c === '{') braces.push(false);
      else if (c === '}') braces.pop();
      if (/[A-Za-z0-9_$]/.test(c)) {
        let j = i;
        while (j < n && /[A-Za-z0-9_$]/.test(src[j])) j++;
        lastWord = src.slice(i, j);
        lastSig = 'a';
        bare += lastWord;
        i = j;
        continue;
      }
      if (!/\s/.test(c)) {
        lastSig = c;
        lastWord = '';
      }
      bare += c;
      i++;
    }
  }
  return { bare, strings };
}

// A FRONTEND_URL read is either the identifier in code (`process.env.FRONTEND_URL`,
// `const { FRONTEND_URL } = env`, `({ FRONTEND_URL }: Env) =>`) or a string that is exactly
// the name (`env['FRONTEND_URL']`, `config.get<Foo<Bar>>('FRONTEND_URL')`).
// The identifier is matched on `bare`, so a mention in a comment or a message is not a read.
const IDENT = /\bFRONTEND_URL\b/g;
// `process.env[...]`, `env[...]`, `this.env?.[...]` with a key that is not a plain literal.
const DYNAMIC_ENV = /\benv\s*(?:\?\.)?\[(?!\s*(['"])\s*\1\s*\]|\s*`\s*`\s*\])/g;
const LOCALHOST = 'localhost:3002';

function scan(src) {
  const { bare, strings } = tokenize(src);
  return {
    frontendUrl:
      [...bare.matchAll(IDENT)].length + strings.filter((s) => s === 'FRONTEND_URL').length,
    dynamicEnv: [...bare.matchAll(DYNAMIC_ENV)].length,
    localhost: strings.filter((s) => s.includes(LOCALHOST)).length,
  };
}

const violations = (src) => scan(src).frontendUrl;

test('the scanner recognises each way of reading FRONTEND_URL', () => {
  for (const line of [
    "const a = process.env.FRONTEND_URL || 'http://example.test';",
    'const b = env.FRONTEND_URL;',
    "const c = process.env['FRONTEND_URL'];",
    "const d = this.config.get<string>('FRONTEND_URL') || 'x';",
    "const e = this.configService.get('FRONTEND_URL', 'http://example.test');",
    "const f = this.config.getOrThrow<string>('FRONTEND_URL');",
    'const { FRONTEND_URL } = process.env;',
    "const g = this.config.get(\n  'FRONTEND_URL',\n);",
    // parameter destructuring
    'const h = ({ FRONTEND_URL }: Env) => 1;',
    'function i({ FRONTEND_URL }) { return 1; }',
    'function j({ FRONTEND_URL = "x" }: Partial<Env>) { return 1; }',
    // nested generics
    "const k = this.config.get<Foo<Bar>>('FRONTEND_URL');",
    "const l = this.config.getOrThrow<Record<string, Array<string>>>('FRONTEND_URL');",
    // template literal key, and a read inside a template expression
    'const m = process.env[`FRONTEND_URL`];',
    'const o = `${process.env.FRONTEND_URL}/x`;',
    // a comment start inside a string must not hide the read after it
    "const p = '**/*.ts'; const q = process.env.FRONTEND_URL; const r = '*/';",
    'const s = "a // b"; const t = env.FRONTEND_URL;',
    'const u = `/*`; const v = env.FRONTEND_URL; // */',
    'const w = /\\/*/.test(x); const y = env.FRONTEND_URL; /x*/.test(z);',
    'const a = n! / 2; const b = env.FRONTEND_URL;',
    'const a = n! / 2; const t = `x`;\nconst b = env.FRONTEND_URL;',
  ])
    assert.equal(violations(line), 1, line);
  for (const line of [
    '// prepend FRONTEND_URL when relative',
    '/**\n * from FRONTEND_URL\n */',
    "throw new Error('FRONTEND_URL must be an absolute URL');",
    '/* reads FRONTEND_URL\n * via config.get("FRONTEND_URL") */',
    "const msg = { reason: 'FRONTEND_URL is not set' };",
    'const x = `see FRONTEND_URL docs`;',
    'if (!/^https?:\\/\\//.test(origin)) return { reason: "FRONTEND_URL is not set" };',
    'const half = total / 2; // FRONTEND_URL',
  ])
    assert.equal(violations(line), 0, line);
});

test('the scanner flags env reads with a computed key', () => {
  for (const line of [
    'const a = process.env[name];',
    'const b = env[name];',
    'const c = this.env?.[key];',
    'const d = process.env[`${prefix}_URL`];',
    "const e = process.env['FRONTEND' + '_URL'];",
  ])
    assert.equal(scan(line).dynamicEnv, 1, line);
  for (const line of [
    "const a = process.env['PORT'];",
    'const b = env[`PORT`];',
    'const c = envByKey[key];',
    'const d = myenv[key];',
    '// process.env[name]',
    "const e = 'process.env[name]';",
  ])
    assert.equal(scan(line).dynamicEnv, 0, line);
});

test('the scanner flags a hardcoded http://localhost:3002', () => {
  for (const line of [
    "const a = process.env.X || 'http://localhost:3002';",
    'const b = `http://localhost:3002/verify?t=${t}`;',
    'const c = "http://localhost:3002";',
  ])
    assert.equal(scan(line).localhost, 1, line);
  for (const line of [
    '// defaults to http://localhost:3002',
    "const a = 'http://localhost:3001';",
    '/* http://localhost:3002 */',
  ])
    assert.equal(scan(line).localhost, 0, line);
});

const apiFiles = () =>
  sourceFiles('apps/api/src', { exts: /\.ts$/, skipSpecs: true }).filter((f) => f !== HELPER);

const found = (key, files) => {
  const out = new Map();
  for (const file of files) {
    const count = scan(read(file))[key];
    if (count) out.set(file, count);
  }
  return out;
};

test('apps/api reads FRONTEND_URL only in common/urls/frontend-url.ts', () => {
  assert.ok(
    violations(read(HELPER)) > 0,
    `${HELPER} no longer reads FRONTEND_URL; fix the scanner.`,
  );
  assertRatchet({
    found: found('frontendUrl', apiFiles()),
    allowlist: ALLOWLIST,
    mistake: 'an API file reads FRONTEND_URL directly instead of going through the URL service.',
    fix: "inject AppUrlService from 'common/urls/app-url.service' and call forCoop(coop) / link(coop, path) / platformBaseUrl(); code that runs before Nest DI imports the plain functions from 'common/urls/frontend-url'.",
    file: 'scripts/guardrails/frontend-url-reads.test.mjs',
  });
});

test('apps/api reads env vars by literal name outside common/urls', () => {
  const files = apiFiles().filter((f) => !f.startsWith('apps/api/src/common/urls/'));
  assertRatchet({
    found: found('dynamicEnv', files),
    allowlist: DYNAMIC_ENV_ALLOWLIST,
    mistake:
      'an API file reads process.env[...] or env[...] with a computed key, which can hide a FRONTEND_URL read from this check.',
    fix: "read each variable by its literal name (process.env.NAME). For FRONTEND_URL use AppUrlService or the functions in 'common/urls/frontend-url'.",
    file: 'scripts/guardrails/frontend-url-reads.test.mjs',
  });
});

test('apps/api hardcodes http://localhost:3002 only in common/urls/frontend-url.ts', () => {
  assert.ok(
    scan(read(HELPER)).localhost > 0,
    `${HELPER} no longer holds the localhost default; fix the scanner.`,
  );
  assertRatchet({
    found: found('localhost', apiFiles()),
    allowlist: {},
    mistake: 'an API file hardcodes the local frontend URL instead of using the URL service.',
    fix: "use AppUrlService.platformBaseUrl(), or DEFAULT_PLATFORM_URL from 'common/urls/frontend-url'.",
    file: 'scripts/guardrails/frontend-url-reads.test.mjs',
  });
});
