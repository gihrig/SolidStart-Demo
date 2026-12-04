#!/usr/bin/env bash
#
# Test for the report-only dead-code jobs (#332, spec #343, ADR-0035). Proves
# the properties the CI `fallow` and `cargo-fallow` jobs depend on:
#   frontend:
#     1. Planted export and complex function — an unused export and a function
#        over `maxCyclomatic` (20) added to a real module both show in the
#        summary, and the run passes.
#     2. Clean          — the real tree passes, and the planted names are gone.
#     3. Tool error     — a broken fallow config fails the run.
#   backend:
#     1. Planted dep    — an unused crate dependency added to lib-utils shows
#        in the summary, and the run passes.
#     2. Clean          — the real tree passes, and the planted dep is gone.
#
# Each plant edits a real file, so the config and the wiring are both tested.
# The trap puts back each saved file, and a final `cmp` proves the restore.
#
# Needs the pinned tool for the side (scripts/fallow-install.sh); the
# front-end also needs `bun install`.
#   scripts/fallow-report.test.sh <frontend|backend>
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPORT="$ROOT/scripts/fallow-report.sh"
side="${1:-}"
SAVE="$(mktemp -d)"
FE_MODULE="$ROOT/frontend/src/lib/theme.ts"
FE_CONFIG="$ROOT/frontend/.fallowrc.jsonc"
BE_MANIFEST="$ROOT/backend/crates/libs/lib-utils/Cargo.toml"
BE_LOCK="$ROOT/backend/Cargo.lock"
SAVED=("$FE_MODULE" "$FE_CONFIG" "$BE_MANIFEST" "$BE_LOCK")

for f in "${SAVED[@]}"; do cp "$f" "$SAVE/$(basename "$f").$(echo "$f" | cksum | cut -d' ' -f1)"; done
saved_copy() { echo "$SAVE/$(basename "$1").$(echo "$1" | cksum | cut -d' ' -f1)"; }
restore() { for f in "${SAVED[@]}"; do cp "$(saved_copy "$f")" "$f"; done; }
trap 'restore; rm -rf "$SAVE"' EXIT

# $1 = side. Sets SUMMARY (the job-summary text) and RC.
run_report() {
  local summary="$SAVE/summary.md"
  : >"$summary"
  if GITHUB_STEP_SUMMARY="$summary" "$REPORT" "$1" >"$SAVE/log" 2>&1; then RC=0; else RC=$?; fi
  SUMMARY="$(cat "$summary")"
}

fail() { echo "FAIL: $1 (rc=$RC)." >&2; echo "$SUMMARY" >&2; cat "$SAVE/log" >&2; exit 1; }

case "$side" in
  frontend)
    # The summary row's cyclomatic cell is bold when it is over the limit.
    complex_plant() { grep -qE '`zzComplexPlant` \| [a-z]+ \| \*\*[0-9]+\*\*' <<<"$SUMMARY"; }

    echo "1/3 planted export and complex function: must show in the summary; the run passes"
    printf '\nexport const zzFallowPlant = 1;\n' >>"$FE_MODULE"
    # 21 branches: cyclomatic 22, over maxCyclomatic 20. `void` keeps it used.
    {
      printf '\nfunction zzComplexPlant(n: number): number {\n'
      for i in $(seq 0 20); do printf '  if (n === %d) return %d;\n' "$i" "$i"; done
      printf '  return -1;\n}\nvoid zzComplexPlant;\n'
    } >>"$FE_MODULE"
    run_report frontend
    restore
    [[ "$RC" -eq 0 ]] || fail "the report failed on a finding"
    grep -q "zzFallowPlant" <<<"$SUMMARY" || fail "the planted export is not in the summary"
    complex_plant || fail "the planted complex function is not in the summary"
    echo "  ok — zzFallowPlant and zzComplexPlant reported, run green"

    echo "2/3 clean: the real tree passes; the planted names are gone"
    run_report frontend
    [[ "$RC" -eq 0 ]] || fail "the report failed on the real tree"
    ! grep -q "zzFallowPlant" <<<"$SUMMARY" || fail "the planted export leaked into the clean run"
    ! complex_plant || fail "the planted complex function leaked into the clean run"
    echo "  ok — clean tree passes"

    echo "3/3 tool error: a broken fallow config must fail the run"
    echo "{ not json" >"$FE_CONFIG"
    run_report frontend
    restore
    [[ "$RC" -ne 0 ]] || fail "a broken config did not fail the run"
    echo "  ok — tool error fails the run"
    ;;
  backend)
    # `grep -A3` reads only the lib-utils block of the unused-dependency list.
    planted_dep() { grep -A3 "lib-utils/Cargo.toml" <<<"$SUMMARY" | grep -q "tokio"; }

    echo "1/2 planted dep: must show in the summary; the run passes"
    sed -i.bak '/^\[dependencies\]$/a\
tokio = { workspace = true }
' "$BE_MANIFEST" && rm -f "$BE_MANIFEST.bak"
    run_report backend
    restore
    [[ "$RC" -eq 0 ]] || fail "the report failed on a finding"
    planted_dep || fail "the planted lib-utils dependency is not in the summary"
    echo "  ok — lib-utils tokio reported, run green"

    echo "2/2 clean: the real tree passes; the planted dep is gone"
    run_report backend
    [[ "$RC" -eq 0 ]] || fail "the report failed on the real tree"
    ! planted_dep || fail "the planted dependency leaked into the clean run"
    echo "  ok — clean tree passes"
    ;;
  *)
    echo "usage: scripts/fallow-report.test.sh <frontend|backend>" >&2
    exit 2
    ;;
esac

for f in "${SAVED[@]}"; do
  cmp -s "$f" "$(saved_copy "$f")" || { echo "FAIL: $f was not restored." >&2; exit 1; }
done
echo "PASS"
