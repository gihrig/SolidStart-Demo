#!/usr/bin/env bash
#
# Test for the dependency-cruiser checks (#334, spec #343, ADR-0035). Proves:
#   1. Clean         — the guard and the report pass on the real tree.
#   2. Planted cycle — two files that import each other show as `no-circular`
#                      in the report, which still passes (a cycle is
#                      report-only), and the guard still passes.
#   3. Tool error    — a missing config fails the report.
#   4. 0 modules     — a config that reads 0 modules fails the guard.
#   5. swc missing   — with @swc/core moved away, the guard fails.
#   6. swc unused    — a config without `parser: "swc"` fails the guard.
#   7. Guard error   — a missing config fails the guard as a tool error.
#
# The trap removes the planted files and puts @swc/core back.
#
# Run from the repo root after `bun install` in frontend/:
#   scripts/depcruise.test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN="$ROOT/scripts/depcruise.sh"
FE="$ROOT/frontend"
PLANT_A="$FE/src/lib/zz-cycle-a.ts"
PLANT_B="$FE/src/lib/zz-cycle-b.ts"
SWC="$FE/node_modules/@swc/core"
SAVE="$(mktemp -d)"

cleanup() {
  rm -f "$PLANT_A" "$PLANT_B"
  if [[ -d "$SAVE/core" ]]; then mv "$SAVE/core" "$SWC"; fi
  rm -rf "$SAVE"
}
trap cleanup EXIT

# $1 = mode. Sets OUT (stdout+stderr) and RC.
run() { if OUT="$("$RUN" "$1" 2>&1)"; then RC=0; else RC=$?; fi; }
fail() { echo "FAIL: $1 (rc=$RC)." >&2; echo "$OUT" >&2; exit 1; }

echo "1/7 clean: the guard and the report pass"
run guard;  [[ "$RC" -eq 0 ]] || fail "the guard failed on the real tree"
run report; [[ "$RC" -eq 0 ]] || fail "the report failed on the real tree"
echo "  ok — clean tree passes"

echo "2/7 planted cycle: the report shows no-circular and passes; the guard passes"
printf 'import { b } from "./zz-cycle-b";\nexport const a = () => b;\n' >"$PLANT_A"
printf 'import { a } from "./zz-cycle-a";\nexport const b = () => a;\n' >"$PLANT_B"
run report
[[ "$RC" -eq 0 ]] || fail "a cycle failed the report (cycles are report-only)"
grep -q "no-circular" <<<"$OUT" && grep -q "zz-cycle-a" <<<"$OUT" ||
  fail "the planted cycle is not in the report"
run guard; [[ "$RC" -eq 0 ]] || fail "a cycle failed the guard"
rm -f "$PLANT_A" "$PLANT_B"
echo "  ok — cycle reported; report and guard green"

echo "3/7 tool error: the report fails"
if OUT="$(DEPCRUISE_CONFIG=../scripts/fixtures/depcruise/no-such-config.cjs "$RUN" report 2>&1)"; then
  RC=0
else
  RC=$?
fi
[[ "$RC" -ne 0 ]] || fail "a tool error passed the report"
echo "  ok — a tool error fails the report"

echo "4/7 0 modules: the guard fails"
if OUT="$(DEPCRUISE_CONFIG=../scripts/fixtures/depcruise/zero-modules.cjs "$RUN" guard 2>&1)"; then
  RC=0
else
  RC=$?
fi
[[ "$RC" -ne 0 ]] && grep -q "0 modules" <<<"$OUT" || fail "a 0-module run passed the guard"
echo "  ok — 0 modules fails the guard"

echo "5/7 swc missing: the guard fails"
mv "$SWC" "$SAVE/core"
run guard
mv "$SAVE/core" "$SWC"
[[ "$RC" -ne 0 ]] && grep -q "@swc/core is missing" <<<"$OUT" || fail "a missing swc passed the guard"
echo "  ok — missing swc fails the guard"

echo "6/7 swc unused: the guard fails"
if OUT="$(DEPCRUISE_CONFIG=../scripts/fixtures/depcruise/no-parser.cjs "$RUN" guard 2>&1)"; then
  RC=0
else
  RC=$?
fi
[[ "$RC" -ne 0 ]] && grep -q "not swc" <<<"$OUT" || fail "a config without swc passed the guard"
echo "  ok — a config without swc fails the guard"

echo "7/7 guard error: the guard reports a tool failure"
if OUT="$(DEPCRUISE_CONFIG=../scripts/fixtures/depcruise/no-such-config.cjs "$RUN" guard 2>&1)"; then
  RC=0
else
  RC=$?
fi
[[ "$RC" -ne 0 ]] && grep -q "dependency-cruiser failed" <<<"$OUT" || fail "a guard tool error was not reported as one"
echo "  ok — a tool error fails the guard as one"

echo "PASS"
