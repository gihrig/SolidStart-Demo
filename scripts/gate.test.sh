#!/usr/bin/env bash
#
# Test for the gate recipe (scripts/gate.sh; #292, ADR-0035).
#   1. All    — each check runs, also after a failure, and the failure fails the
#               gate and shows its output.
#   2. Fast   — `fast` runs only the fast checks.
#   3. Named  — only the named checks run, also after a failure, and the failure
#               fails the gate; an unknown name fails.
#   4. Clean  — passing checks pass.
#   5. CI     — ci.yml runs each check that is not `local`, and no `local` one.
#   6. Inputs — in a checkout without a repo file, a check that reads the file
#               fails with a message that names the file and BACKEND_INPUTS.
#
# Cases 1-4 and 6 replace the list of checks through GATE_CHECKS, so they are fast.
#
#   scripts/gate.test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GATE="$ROOT/scripts/gate.sh"
CI="$ROOT/.github/workflows/ci.yml"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export GATE_LOGS="$TMP/logs"

# Run the gate over the list $1; the other arguments go to gate.sh. Each stub
# check writes its name to $TMP/ran. Sets REPORT, RC and RAN.
run_gate() {
  local list="$1"
  shift
  : >"$TMP/ran"
  if REPORT="$(GATE_CHECKS="$list" "$GATE" "$@" 2>&1)"; then RC=0; else RC=$?; fi
  RAN="$(tr '\n' ' ' <"$TMP/ran")"
}
fail() { echo "FAIL: $1 (rc=$RC, ran: $RAN)." >&2; echo "$REPORT" >&2; exit 1; }

BAD="one   fast  echo one >>$TMP/ran
two   ci    echo two >>$TMP/ran; echo reason-for-two; exit 3
three local echo three >>$TMP/ran"

echo "1/6 all: each check must run, and one failure must fail the gate"
run_gate "$BAD"
[[ "$RC" -ne 0 && "$RAN" == "one two three " ]] || fail "the gate did not run each check and fail"
[[ "$REPORT" == *reason-for-two* && "$REPORT" == *"failed: two"* ]] || fail "the failure is not shown"
echo "  ok — all checks run, the failure is shown"

echo "2/6 fast: only the fast checks must run"
run_gate "$BAD" fast
[[ "$RC" -eq 0 && "$RAN" == "one " ]] || fail "'fast' ran the wrong checks"
echo "  ok — only the fast check runs"

echo "3/6 named: only the named checks must run, and an unknown name must fail"
run_gate "$BAD" three
[[ "$RC" -eq 0 && "$RAN" == "three " ]] || fail "a named check did not run alone"
run_gate "$BAD" two one
[[ "$RC" -ne 0 && "$RAN" == "two one " && "$REPORT" == *"failed: two"* ]] || fail "a failed check hid the next one"
run_gate "$BAD" one typo
[[ "$RC" -ne 0 && "$RAN" == "" ]] || fail "an unknown name passed"
echo "  ok — only the named checks run, also after a failure; an unknown name fails"

echo "4/6 clean: passing checks must pass"
run_gate "one fast echo one >>$TMP/ran"
[[ "$RC" -eq 0 && "$RAN" == "one " ]] || fail "a clean gate failed"
echo "  ok — a clean gate passes"

echo "5/6 CI: ci.yml must run the same checks as the gate"
"$GATE" list | awk '$2 != "local" { print $1 }' | sort >"$TMP/want"
grep -v '^ *#' "$CI" | grep -oE 'scripts/gate\.sh [a-z -]+' | cut -d' ' -f2- | tr ' ' '\n' | sort >"$TMP/got" || true # no match: diff reports it
diff "$TMP/want" "$TMP/got" >&2 || {
  echo "FAIL: ci.yml (>) and scripts/gate.sh (<) list different checks." >&2
  exit 1
}
echo "  ok — the lists match"

echo "6/6 inputs: a read of a repo file that is not checked out must name BACKEND_INPUTS"
REPO="$TMP/repo"
mkdir -p "$REPO/scripts" "$REPO/docs/adr" "$REPO/web"
cp "$GATE" "$REPO/scripts/"
touch "$REPO/GUIDE.md" "$REPO/README.md" "$REPO/docs/adr/README.md" "$REPO/web/README.md"
git -C "$REPO" init -q
git -C "$REPO" add .
git -C "$REPO" -c user.name=test -c user.email=test@example.com -c commit.gpgsign=false commit -q --no-verify -m test
FULL_GATE="$GATE"
GATE="$REPO/scripts/gate.sh"
LIST=".github/workflows/ci.yml:BACKEND_INPUTS."

# The check $1 must fail. Its advice must be exactly $2 (empty: no advice).
expect_advice() {
  run_gate "one fast $1" one
  [[ "$RC" -ne 0 && "$(grep BACKEND_INPUTS <<<"$REPORT" | sed 's/^::error title=[^:]*:://')" == "$2" ]] || fail "'$1' must give the advice '$2'"
}
expect_advice "cat GUIDE.md none.md" "" # a full checkout
git -C "$REPO" sparse-checkout set --no-cone 'scripts/**'
expect_advice "cat docs/adr/README.md" "Add docs/adr/README.md to $LIST"
expect_advice "cat scripts/../GUIDE.md" "Add GUIDE.md to $LIST"
expect_advice "cat $(cd "$REPO" && pwd)/README.md" "Add README.md to $LIST"
expect_advice "cd scripts && cat ../README.md" "Add one of: README.md, docs/adr/README.md, web/README.md to $LIST"
expect_advice "cat GUIDE.md web/README.md" "Add GUIDE.md to $LIST
Add web/README.md to $LIST"
expect_advice "ls ./docs" "Add docs to $LIST"
expect_advice "printf 'read GUIDE.md\n\nCaused by:\n  No such file or directory (os error 2)\n'; exit 1" "Add GUIDE.md to $LIST"
expect_advice "cat none.md" "If the missing file is in the repo, add it to $LIST"
expect_advice "echo docs/adr/README.md; exit 3" "" # another failure
GATE="$FULL_GATE"
echo "  ok — the message names the path and the list, and only for this error"

echo "PASS"
