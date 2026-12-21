#!/usr/bin/env bash
#
# Test for the workflow gate (zizmor, #438, ADR-0035).
#   1. Planted — a workflow without `permissions` fails with the audit id.
#   2. Clean   — the same workflow with `permissions` passes.
#   3. Broken  — a workflow that does not parse fails; it is not skipped.
#
# A fail-case asserts the audit id, not only the exit code, so a tool error
# cannot pass as a detection.
#
#   scripts/zizmor.test.sh
# `fail` exits, so `A && B || fail` is safe here.
# shellcheck disable=SC2015
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GATE="$ROOT/scripts/zizmor.sh"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/.github/workflows"

# Write the probe workflow. $1 = extra top-level lines.
workflow() {
  cat >"$work/.github/workflows/probe.yml" <<YML
name: probe
on: push
$1
jobs:
  probe:
    runs-on: ubuntu-latest
    steps:
      - run: "true"
YML
}
run() { if REPORT="$("$GATE" "$work" 2>&1)"; then RC=0; else RC=$?; fi; }
fail() { echo "FAIL: $1 (rc=$RC)." >&2; echo "$REPORT" >&2; exit 1; }

echo "1/3 planted: a workflow without permissions must fail"
workflow ""
run
[[ "$RC" -ne 0 ]] && grep -q "excessive-permissions" <<<"$REPORT" || fail "missing permissions passed"
echo "  ok — missing permissions caught"

echo "2/3 clean: the same workflow with permissions must pass"
workflow "permissions: {}"
run
[[ "$RC" -eq 0 ]] || fail "a clean workflow tripped the gate"
echo "  ok — clean workflow passes"

echo "3/3 broken: a workflow that does not parse must fail"
workflow "permissions: ["
run
[[ "$RC" -ne 0 ]] || fail "a broken workflow passed"
echo "  ok — broken workflow fails"

echo "PASS"
