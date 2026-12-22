#!/usr/bin/env bash
#
# Test for the clippy test-hygiene lints (#335, spec #343, ADR-0035). The lints
# live in backend/Cargo.toml `[workspace.lints.clippy]` at `warn`; clippy runs
# with `-D warnings`, so they block. Proves two properties:
#   1. Planted — each banned pattern, alone in a test file, fails clippy with
#      its own lint name.
#   2. Clean   — lib-utils, with no planted file, passes clippy.
#
# Each fixture is copied in as an integration test of lib-utils
# (`crates/libs/lib-utils/tests/`). Cargo finds it with no `mod` edit, and
# lib-utils inherits the workspace lints (`[lints] workspace = true`), so the
# test proves the workspace config. The check asserts the lint name, not only
# a non-zero exit, so a compile error cannot pass as detection.
#
#   scripts/clippy-test-lints.test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FIX="$ROOT/scripts/fixtures/clippy-test-lints"
BE="$ROOT/backend"
PLANT="$BE/crates/libs/lib-utils/tests/zz_lint_plant.rs"

cleanup() {
  rm -f "$PLANT"
  rmdir "$(dirname "$PLANT")" 2>/dev/null || true
}
trap cleanup EXIT

# Sets REPORT (stdout+stderr) and RC.
run_clippy() {
  if REPORT="$(cd "$BE" && cargo clippy --locked -p lib-utils --tests -- -D warnings 2>&1)"; then
    RC=0
  else
    RC=$?
  fi
}

echo "1/2 planted: each banned pattern must fail with its lint name"
for lint in assertions_on_result_states ignore_without_reason; do
  mkdir -p "$(dirname "$PLANT")"
  cp "$FIX/$lint.rs.fixture" "$PLANT"
  run_clippy
  cleanup
  if [[ "$RC" -eq 0 ]] || ! grep -q "$lint" <<<"$REPORT"; then
    echo "FAIL: the $lint fixture did not report $lint (rc=$RC)." >&2
    echo "$REPORT" >&2
    exit 1
  fi
  echo "  ok — clippy::$lint"
done

echo "2/2 clean: lib-utils with no planted file must pass"
run_clippy
if [[ "$RC" -ne 0 ]]; then
  echo "FAIL: the clean crate tripped clippy (rc=$RC)." >&2
  echo "$REPORT" >&2
  exit 1
fi
echo "  ok — clean crate passes"

echo "PASS"
