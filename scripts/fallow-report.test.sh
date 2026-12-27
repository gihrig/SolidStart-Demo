#!/usr/bin/env bash
#
# Test for the report-only fallow reports (#332, #442, #453, #457, #482,
# #483, spec #343, ADR-0035).
# Proves the properties that `cgs fallow:fe`, `cgs fallow:fe:all`,
# `cgs fallow:be` and `cgs fallow:be:all` depend on:
#   frontend:
#     1. Planted export, complex function, clone and cycle — an unused export,
#        a function over `maxCyclomatic` (20), two copies of one function and an
#        import cycle with a new file, added to a real module, all show in the
#        report, and the run passes.
#     2. Clean          — the real tree passes, and the plants are gone.
#     3. Tool error     — a broken fallow config fails the run.
#     4. Not installed  — a missing fallow fails the run.
#     5. No report      — exit code 1 with no report fails the run.
#     6. Old version    — a tool that is not the pinned version fails the run.
#   frontend-all:
#     1. Planted gap    — a new module that only `src/router.ts` imports shows as a
#        coverage gap in the report, and the run passes.
#     2. Clean          — the real tree passes with each section and a score, but
#        no file scores, and the plant is gone.
#     3. Tool error     — a broken fallow config fails the run.
#     4. Old version    — a tool that is not the pinned version fails the run.
#   backend:
#     1. Planted dep    — an unused crate dependency added to lib-utils shows
#        in the report, and the run passes.
#     2. Clean          — the real tree passes, and the planted dep is gone.
#     3. Tool error     — a broken Cargo.toml fails the run.
#     4. Not installed  — cargo without cargo-fallow fails the run.
#     5. No report      — exit code 1 with no report fails the run.
#     6. Old version    — a tool that is not the pinned version fails the run.
#   backend-all:
#     1. Planted clone  — two copies of one function, added to a real module,
#        show in the report, and the run passes.
#     2. Clean          — the real tree passes with all the analyses and a
#        health score, and the plant is gone.
#     3. Tool error     — a broken Cargo.toml fails the run.
#     4. Old version    — a tool that is not the pinned version fails the run.
#
# A file with the `zz-` prefix is a temporary test file. Never keep work in one:
# this test overwrites and deletes its `zz-` files on each run, also one that a
# forced stop left behind. If you find one in the tree, delete it.
#
# Each plant edits a real file, so the config and the wiring are both tested.
# The trap puts back each saved file and removes the new files of the plants. A
# final check proves both.
# Run one side at a time: each run puts back the files of all sides.
#
# Local only, like the reports. The "not installed" case needs rustup.
# Needs the pinned tool for the side (scripts/fallow-install.sh); the
# front-end also needs `bun install`.
#   scripts/fallow-report.test.sh <frontend|frontend-all|backend|backend-all>
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPORT="$ROOT/scripts/fallow-report.sh"
side="${1:-}"
SAVE="$(mktemp -d)"
FE_MODULE="$ROOT/frontend/src/lib/theme.ts"
FE_CYCLE="$ROOT/frontend/src/lib/zz-cycle.ts" # the plant creates it
FE_ROUTER="$ROOT/frontend/src/router.ts"
FE_GAP="$ROOT/frontend/src/lib/zz-gap.ts" # the plant creates it
FE_CONFIG="$ROOT/frontend/.fallowrc.jsonc"
BE_MANIFEST="$ROOT/backend/crates/libs/lib-utils/Cargo.toml"
BE_LOCK="$ROOT/backend/Cargo.lock"
BE_MODULE="$ROOT/backend/crates/libs/lib-utils/src/time.rs"
SAVED=("$FE_MODULE" "$FE_ROUTER" "$FE_CONFIG" "$BE_MANIFEST" "$BE_LOCK" "$BE_MODULE")

for f in "${SAVED[@]}"; do cp "$f" "$SAVE/$(basename "$f").$(echo "$f" | cksum | cut -d' ' -f1)"; done
saved_copy() { echo "$SAVE/$(basename "$1").$(echo "$1" | cksum | cut -d' ' -f1)"; }
restore() {
  for f in "${SAVED[@]}"; do cp "$(saved_copy "$f")" "$f"; done
  rm -f "$FE_CYCLE" "$FE_GAP"
}
trap 'restore; rm -rf "$SAVE"' EXIT

# $1 = side. Sets SUMMARY (the report on stdout) and RC.
run_report() {
  if SUMMARY="$("$REPORT" "$1" 2>"$SAVE/log")"; then RC=0; else RC=$?; fi
}

# As run_report, but no fallow tool is on PATH. The toolchain folder holds
# cargo but no installed subcommand. cargo also looks for subcommands in
# $CARGO_HOME/bin, so both must change.
run_report_not_installed() {
  PATH="$(dirname "$(rustup which cargo)"):/usr/bin:/bin" CARGO_HOME="$SAVE/bare" run_report "$1"
}

# $1 = side, $2 = command, $3 = the version line it prints. As run_report, but
# the command exits 1 with no report. Exit code 1 also means "findings", so the
# code alone is not proof.
run_report_no_output() {
  mkdir -p "$SAVE/stub"
  cat >"$SAVE/stub/$2" <<'STUB'
#!/bin/sh
case "$*" in *--version) echo "$STUB_VERSION"; exit 0 ;; esac
echo "error: planted crash" >&2
exit 1
STUB
  chmod +x "$SAVE/stub/$2"
  STUB_VERSION="$3" PATH="$SAVE/stub:$PATH" run_report "$1"
}

# The run failed because the report script saw a tool failure, not for another
# reason. $1 = the failure message.
tool_failed() {
  [[ "$RC" -ne 0 ]] && grep -q "the tool failed or wrote no report" "$SAVE/log" || fail "$1"
}

# The run failed because the pinned version is not installed.
wrong_version() {
  [[ "$RC" -ne 0 ]] && grep -qF '`cgs fallow:ins`' "$SAVE/log" || fail "$1"
}

fail() { echo "FAIL: $1 (rc=$RC)." >&2; echo "$SUMMARY" >&2; cat "$SAVE/log" >&2; exit 1; }

case "$side" in
  frontend)
    # The report row's cyclomatic cell is bold when it is over the limit.
    complex_plant() { grep -qE '`zzComplexPlant` \| [a-z]+ \| \*\*[0-9]+\*\*' <<<"$SUMMARY"; }
    # The duplication report puts the two instances of a clone group on one line.
    # Match the planted start lines, so a real clone in the module is not a plant.
    clone_starts=()
    clone_plant() {
      grep -qE "\`src/lib/theme\.ts:${clone_starts[0]}-[0-9]+\`, \`src/lib/theme\.ts:${clone_starts[1]}-" <<<"$SUMMARY"
    }

    # The report puts the files of a cycle on one line, with an arrow between them.
    cycle_plant() { grep -qF '`src/lib/theme.ts` → `src/lib/zz-cycle.ts`' <<<"$SUMMARY"; }

    echo "1/6 planted export, complex function, clone and cycle: must show in the report; the run passes"
    printf '\nexport const zzFallowPlant = 1;\n' >>"$FE_MODULE"
    # 21 branches: cyclomatic 22, over maxCyclomatic 20. `void` keeps it used.
    {
      printf '\nfunction zzComplexPlant(n: number): number {\n'
      for i in $(seq 0 20); do printf '  if (n === %d) return %d;\n' "$i" "$i"; done
      printf '  return -1;\n}\nvoid zzComplexPlant;\n'
    } >>"$FE_MODULE"
    # Two copies of one function, over the limits of 50 tokens and 5 lines.
    for c in A B; do
      clone_starts+=("$(($(wc -l <"$FE_MODULE") + 2))") # after the blank line
      cat >>"$FE_MODULE" <<PLANT

function zzClonePlant$c(items: number[]): number {
  let total = 0;
  for (const item of items) {
    if (item > 10) total += item * 2;
    else if (item < 0) total -= item;
    else total += 1;
  }
  return Math.max(total, items.length);
}
void zzClonePlant$c;
PLANT
    done
    printf '\nimport { zzCycle } from "./zz-cycle";\nvoid zzCycle;\n' >>"$FE_MODULE"
    printf 'import { parseTheme } from "./theme";\n\nexport const zzCycle = () => parseTheme(null);\n' >"$FE_CYCLE"
    run_report frontend
    restore
    [[ "$RC" -eq 0 ]] || fail "the report failed on a finding"
    grep -q "zzFallowPlant" <<<"$SUMMARY" || fail "the planted export is not in the report"
    complex_plant || fail "the planted complex function is not in the report"
    clone_plant || fail "the planted clone is not in the report"
    cycle_plant || fail "the planted import cycle is not in the report"
    echo "  ok — zzFallowPlant, zzComplexPlant, the clone and the cycle reported, run green"

    echo "2/6 clean: the real tree passes; the plants are gone"
    run_report frontend
    [[ "$RC" -eq 0 ]] || fail "the report failed on the real tree"
    ! grep -q "zzFallowPlant" <<<"$SUMMARY" || fail "the planted export leaked into the clean run"
    ! complex_plant || fail "the planted complex function leaked into the clean run"
    ! clone_plant || fail "the planted clone leaked into the clean run"
    ! cycle_plant || fail "the planted import cycle leaked into the clean run"
    echo "  ok — clean tree passes"

    echo "3/6 tool error: a broken fallow config must fail the run"
    echo "{ not json" >"$FE_CONFIG"
    run_report frontend
    restore
    tool_failed "a broken config did not fail the run"
    echo "  ok — tool error fails the run"

    echo "4/6 not installed: a missing fallow must fail the run"
    run_report_not_installed frontend
    wrong_version "a missing fallow did not fail the run"
    echo "  ok — missing tool fails the run"

    echo "5/6 no report: exit code 1 with no report must fail the run"
    run_report_no_output frontend fallow "$(fallow --version)"
    tool_failed "exit code 1 with no report did not fail the run"
    echo "  ok — no report fails the run"

    echo "6/6 old version: a fallow that is not the pinned version must fail the run"
    run_report_no_output frontend fallow "fallow 0.0.1"
    wrong_version "an old fallow did not fail the run"
    echo "  ok — old version fails the run"
    ;;
  frontend-all)
    # The coverage-gap list shows an untested export as `file`:line `name`.
    gap_plant() { grep -qF '`src/lib/zz-gap.ts`:1 `zzGap`' <<<"$SUMMARY"; }

    echo "1/4 planted gap: must show in the report; the run passes"
    # No test reaches the router. An export that nothing imports is not a gap.
    printf 'export const zzGap = 1;\n' >"$FE_GAP"
    printf '\nimport { zzGap } from "./lib/zz-gap";\nvoid zzGap;\n' >>"$FE_ROUTER"
    run_report frontend-all
    restore
    [[ "$RC" -eq 0 ]] || fail "the report failed on a finding"
    gap_plant || fail "the planted coverage gap is not in the report"
    echo "  ok — zz-gap.ts reported, run green"

    echo "2/4 clean: the real tree passes with each section; the plant is gone"
    run_report frontend-all
    [[ "$RC" -eq 0 ]] || fail "the report failed on the real tree"
    ! gap_plant || fail "the planted coverage gap leaked into the clean run"
    grep -qE '^> \*\*Health: [A-F] \([0-9]' <<<"$SUMMARY" || fail "the report has no health score"
    for section in "## Fallow codebase report" "## Fallow health report" "## Fallow duplication report" \
      "## Vital Signs" "### Coverage Gaps" "### Hotspots (10 files" "### Refactoring Targets"; do
      grep -qF "$section" <<<"$SUMMARY" || fail "the section '$section' is not in the report"
    done
    # The file scores use CRAP, which #338 rejected.
    ! grep -q "File Health Scores" <<<"$SUMMARY" || fail "the file scores are in the report"
    echo "  ok — clean tree passes"

    echo "3/4 tool error: a broken fallow config must fail the run"
    echo "{ not json" >"$FE_CONFIG"
    run_report frontend-all
    restore
    tool_failed "a broken config did not fail the run"
    echo "  ok — tool error fails the run"

    echo "4/4 old version: a fallow that is not the pinned version must fail the run"
    run_report_no_output frontend-all fallow "fallow 0.0.1"
    wrong_version "an old fallow did not fail the run"
    echo "  ok — old version fails the run"
    ;;
  backend)
    # `grep -A3` reads only the lib-utils block of the unused-dependency list.
    planted_dep() { grep -A3 "lib-utils/Cargo.toml" <<<"$SUMMARY" | grep -q "tokio"; }

    echo "1/6 planted dep: must show in the report; the run passes"
    sed -i.bak '/^\[dependencies\]$/a\
tokio = { workspace = true }
' "$BE_MANIFEST" && rm -f "$BE_MANIFEST.bak"
    run_report backend
    restore
    [[ "$RC" -eq 0 ]] || fail "the report failed on a finding"
    planted_dep || fail "the planted lib-utils dependency is not in the report"
    echo "  ok — lib-utils tokio reported, run green"

    echo "2/6 clean: the real tree passes; the planted dep is gone"
    run_report backend
    [[ "$RC" -eq 0 ]] || fail "the report failed on the real tree"
    ! planted_dep || fail "the planted dependency leaked into the clean run"
    echo "  ok — clean tree passes"

    echo "3/6 tool error: a broken Cargo.toml must fail the run"
    echo "not toml" >"$BE_MANIFEST"
    run_report backend
    restore
    tool_failed "a broken Cargo.toml did not fail the run"
    echo "  ok — tool error fails the run"

    echo "4/6 not installed: a missing cargo-fallow must fail the run"
    run_report_not_installed backend
    wrong_version "a missing cargo-fallow did not fail the run"
    echo "  ok — missing tool fails the run"

    echo "5/6 no report: exit code 1 with no report must fail the run"
    run_report_no_output backend cargo "$(cargo fallow --version)"
    tool_failed "exit code 1 with no report did not fail the run"
    echo "  ok — no report fails the run"

    echo "6/6 old version: a cargo-fallow that is not the pinned version must fail the run"
    run_report_no_output backend cargo "cargo-fallow 0.0.1"
    wrong_version "an old cargo-fallow did not fail the run"
    echo "  ok — old version fails the run"
    ;;
  backend-all)
    # The report puts each instance of a clone group on its own line. Match the
    # planted start lines, so a real clone in the module is not a plant.
    clone_starts=()
    clone_plant() {
      grep -A1 "lib-utils/src/time\.rs:${clone_starts[0]}-" <<<"$SUMMARY" |
        grep -q "lib-utils/src/time\.rs:${clone_starts[1]}-"
    }

    echo "1/4 planted clone: must show in the report; the run passes"
    # Two copies of one function, over the default limits.
    for c in a b; do
      clone_starts+=("$(($(wc -l <"$BE_MODULE") + 2))") # after the blank line
      cat >>"$BE_MODULE" <<PLANT

fn zz_clone_plant_$c(items: &[i64]) -> i64 {
	let mut total = 0;
	for item in items {
		if *item > 10 {
			total += item * 2;
		} else if *item < 0 {
			total -= item;
		} else {
			total += 1;
		}
	}
	total.max(items.len() as i64)
}
PLANT
    done
    run_report backend-all
    restore
    [[ "$RC" -eq 0 ]] || fail "the report failed on a finding"
    clone_plant || fail "the planted clone is not in the report"
    echo "  ok — the clone reported, run green"

    echo "2/4 clean: the real tree passes with all the analyses; the plant is gone"
    run_report backend-all
    [[ "$RC" -eq 0 ]] || fail "the report failed on the real tree"
    ! clone_plant || fail "the planted clone leaked into the clean run"
    for check in deps files visibility boundaries size complexity dupes; do
      grep -q "^== $check ==" <<<"$SUMMARY" || fail "the $check analysis is not in the report"
    done
    grep -qE "^Health \(rust\): [0-9]" <<<"$SUMMARY" || fail "the report has no health score"
    echo "  ok — clean tree passes"

    echo "3/4 tool error: a broken Cargo.toml must fail the run"
    echo "not toml" >"$BE_MANIFEST"
    run_report backend-all
    restore
    tool_failed "a broken Cargo.toml did not fail the run"
    echo "  ok — tool error fails the run"

    echo "4/4 old version: a cargo-fallow that is not the pinned version must fail the run"
    run_report_no_output backend-all cargo "cargo-fallow 0.0.1"
    wrong_version "an old cargo-fallow did not fail the run"
    echo "  ok — old version fails the run"
    ;;
  *)
    echo "usage: scripts/fallow-report.test.sh <frontend|frontend-all|backend|backend-all>" >&2
    exit 2
    ;;
esac

for f in "${SAVED[@]}"; do
  cmp -s "$f" "$(saved_copy "$f")" || { echo "FAIL: $f was not restored." >&2; exit 1; }
done
for f in "$FE_CYCLE" "$FE_GAP"; do
  [[ ! -e "$f" ]] || { echo "FAIL: $f was not removed." >&2; exit 1; }
done
echo "PASS"
