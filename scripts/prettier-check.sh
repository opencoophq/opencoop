#!/usr/bin/env bash
# Prettier check with a baseline. See "Prettier baseline" in scripts/guardrails/README.md.
#
# Checks every tracked *.{ts,tsx,js,mjs,json,md} file (.prettierignore applies). Fails when
#   - a file that is not in scripts/prettier-baseline.txt is not formatted, or
#   - a baseline line names a file that is formatted now, or that is no longer checked
#     (deleted, renamed, untracked, ignored).
# So the baseline can only shrink.
#
# Paths go to Prettier as literal arguments. Prettier tries each argument as a file name
# first, so Next.js route directories such as `[locale]` and `(auth)` are not read as globs.
set -uo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.." || { echo "FAIL: cannot cd to the repo root"; exit 1; }

baseline_file=scripts/prettier-baseline.txt
[ -f "$baseline_file" ] || { echo "FAIL: $baseline_file is missing. Restore it from git; an empty baseline keeps its comment header."; exit 1; }

tmp=$(mktemp -d) || { echo "FAIL: mktemp -d failed"; exit 1; }
trap 'rm -rf "$tmp"' EXIT
export LC_ALL=C

# Tracked files in scope, NUL-separated. A file deleted in the working tree is left out.
git ls-files -z -- '*.ts' '*.tsx' '*.js' '*.mjs' '*.json' '*.md' >"$tmp/tracked0" ||
  { echo "FAIL: git ls-files failed"; exit 1; }
while IFS= read -r -d '' f; do
  [ -f "$f" ] && printf '%s\0' "$f"
done <"$tmp/tracked0" >"$tmp/files0"
count=$(tr -cd '\0' <"$tmp/files0" | wc -c | tr -d ' ')
[ "$count" -gt 100 ] || { echo "FAIL: found only $count files to check; fix the file list in scripts/prettier-check.sh"; exit 1; }

# `prettier --list-different` prints the unformatted files and exits 1 when there are any.
# Exit 2 is a real error (syntax error, bad config): turn it into 255 so xargs stops.
# xargs splits the list, so the argument length limit is never reached.
xargs -0 -n 200 -P 4 bash -c '
  pnpm exec prettier --list-different "$@"
  rc=$?
  [ "$rc" -le 1 ] || exit 255
' prettier-batch <"$tmp/files0" >"$tmp/unformatted.raw" 2>"$tmp/stderr" ||
  { echo "FAIL: prettier did not run cleanly:"; cat "$tmp/stderr"; exit 1; }
[ ! -s "$tmp/stderr" ] || { echo "FAIL: prettier wrote to stderr:"; cat "$tmp/stderr"; exit 1; }

sort -u "$tmp/unformatted.raw" >"$tmp/unformatted" || { echo "FAIL: sort failed"; exit 1; }
grep -v -e '^#' -e '^[[:space:]]*$' "$baseline_file" >"$tmp/baseline.raw"
[ $? -le 1 ] || { echo "FAIL: cannot read $baseline_file"; exit 1; }
sort -u "$tmp/baseline.raw" >"$tmp/baseline" || { echo "FAIL: sort failed"; exit 1; }

comm -23 "$tmp/unformatted" "$tmp/baseline" >"$tmp/new" || { echo "FAIL: comm failed"; exit 1; }
comm -13 "$tmp/unformatted" "$tmp/baseline" >"$tmp/stale" || { echo "FAIL: comm failed"; exit 1; }

status=0
if [ -s "$tmp/new" ]; then
  status=1
  echo "FAIL: these files are not formatted with Prettier:"
  sed 's/^/  /' "$tmp/new"
  echo "Fix: run this, then commit the result:"
  printf '  pnpm exec prettier --write'
  while IFS= read -r f; do printf ' %q' "$f"; done <"$tmp/new"
  printf '\n'
fi
if [ -s "$tmp/stale" ]; then
  status=1
  echo "FAIL: these baseline files are formatted now, or are no longer checked (deleted, renamed, ignored)."
  echo "Fix: remove these lines from $baseline_file:"
  sed 's/^/  /' "$tmp/stale"
fi
[ "$status" -eq 0 ] || exit 1

echo "prettier: $count files checked, $(wc -l <"$tmp/baseline" | tr -d ' ') still in the baseline, 0 new."
