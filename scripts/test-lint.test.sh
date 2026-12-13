#!/usr/bin/env bash
#
# Test for the test-hygiene lint gate (#335, spec #343, ADR-0035). The rules
# live in frontend/vite.config.ts (`lint.overrides`) and block through
# `vp check` (the front-end half of `cgs check`, and the PR CI step). Proves
# two properties:
#   1. Planted — each banned pattern, alone in a test file, fails `vp check`
#      with its own rule id: 5 Oxlint `vitest` rules + 5 `playwright` rules
#      from the local plugin `frontend/lint/playwright.js` (#363).
#   2. Clean   — the real tree passes `vp check`.
#
# Each fixture is copied to a path that the rule's override glob matches
# (`src/**/*.test.ts` or `e2e/**/*.ts`), checked, then removed. A fail-case
# asserts the exact rule id, not only a non-zero exit, so a config error or a
# renamed rule cannot pass as detection.
#
# Run from the repo root after `bun install` in frontend/:
#   scripts/test-lint.test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FIX="$ROOT/scripts/fixtures/test-lint"
FE="$ROOT/frontend"
PLANT=""

cleanup() { [[ -n "$PLANT" ]] && rm -f "$PLANT"; return 0; }
trap cleanup EXIT

# Run `vp check` (no --fix) from frontend/, on the given paths or on the whole
# tree. Sets REPORT (stdout+stderr) and RC.
run_check() {
  if REPORT="$(cd "$FE" && vp check "$@" 2>&1)"; then RC=0; else RC=$?; fi
}

# $1 = fixture file name, $2 = plant path (relative to frontend/), $3 = rule id.
expect_rule() {
  PLANT="$FE/$2"
  cp "$FIX/$1" "$PLANT"
  run_check "$2"
  rm -f "$PLANT"
  PLANT=""
  if [[ "$RC" -eq 0 ]] || ! grep -qF "$3" <<<"$REPORT"; then
    echo "FAIL: $1 did not report $3 (rc=$RC)." >&2
    echo "$REPORT" >&2
    exit 1
  fi
  echo "  ok — $3"
}

echo "1/2 planted: each banned pattern must fail with its rule id"
for rule in expect-expect no-disabled-tests no-focused-tests no-identical-title \
  no-conditional-expect; do
  expect_rule "vitest-$rule.test.ts.fixture" "src/zz-lint-plant.test.ts" "vitest($rule)"
done
for rule in expect-expect no-skipped-test no-focused-test no-wait-for-timeout \
  no-networkidle; do
  expect_rule "playwright-$rule.spec.ts.fixture" "e2e/zz-lint-plant.spec.ts" "playwright($rule)"
done

echo "2/2 clean: the real tree must pass"
run_check
if [[ "$RC" -ne 0 ]]; then
  echo "FAIL: the clean tree tripped the check gate (rc=$RC)." >&2
  echo "$REPORT" >&2
  exit 1
fi
echo "  ok — clean tree passes"

echo "PASS"
