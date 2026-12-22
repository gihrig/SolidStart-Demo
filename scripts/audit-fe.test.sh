#!/usr/bin/env bash
#
# Test for the front-end audit gate (scripts/audit-fe.sh; #292):
#   1. Accepted — a finding with a `not_affected` statement passes.
#   2. Other    — a finding with no statement fails.
#   3. Status   — an `affected` statement does not hide its finding.
#   4. Error    — a bun failure fails.
#
# bun is a STUB on PATH, so the run needs no network. It reports the findings in
# STUB_FINDINGS that no `--ignore` names, and exits 1 if one is left, as the real
# `bun audit` does.
#
#   scripts/audit-fe.test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cat >"$TMP/bun" <<'STUB'
#!/usr/bin/env bash
[[ "$1" == audit ]] || { echo "stub bun: unexpected: $*" >&2; exit 9; }
[[ -z "${STUB_ERROR:-}" ]] || { echo "error: ConnectionRefused" >&2; exit 1; }
rc=0
for id in $STUB_FINDINGS; do
  case " $* " in *" --ignore=$id "*) ;; *) echo "finding: $id"; rc=1 ;; esac
done
exit "$rc"
STUB
chmod +x "$TMP/bun"

cat >"$TMP/vex.json" <<'VEX'
{ "statements": [
  { "vulnerability": { "name": "GHSA-aaaa-aaaa-aaaa" }, "status": "not_affected",
    "products": [{ "@id": "pkg:npm/one@1.0.0" }] },
  { "vulnerability": { "name": "GHSA-bbbb-bbbb-bbbb" }, "status": "not_affected",
    "products": [{ "@id": "pkg:npm/two@1.0.0" }] },
  { "vulnerability": { "name": "GHSA-cccc-cccc-cccc" }, "status": "affected",
    "products": [{ "@id": "pkg:npm/three@1.0.0" }] }
] }
VEX

# $1 = the findings bun reports. Sets REPORT and RC.
run_audit() {
  if REPORT="$(STUB_FINDINGS="$1" PATH="$TMP:$PATH" GRYPE_VEX_FILE="$TMP/vex.json" \
    "$ROOT/scripts/audit-fe.sh" 2>&1)"; then RC=0; else RC=$?; fi
}
fail() { echo "FAIL: $1 (rc=$RC)." >&2; echo "$REPORT" >&2; exit 1; }

echo "1/4 accepted: findings marked not_affected must pass"
run_audit "GHSA-aaaa-aaaa-aaaa GHSA-bbbb-bbbb-bbbb"
[[ "$RC" -eq 0 ]] || fail "an accepted finding blocked"
echo "  ok — accepted findings pass"

echo "2/4 other: a finding with no statement must fail"
run_audit "GHSA-aaaa-aaaa-aaaa GHSA-dddd-dddd-dddd"
[[ "$RC" -ne 0 && "$REPORT" == *"finding: GHSA-dddd-dddd-dddd"* ]] || fail "a new finding did not block"
echo "  ok — a new finding fails"

echo "3/4 status: an 'affected' statement must not hide its finding"
run_audit "GHSA-cccc-cccc-cccc"
[[ "$RC" -ne 0 ]] || fail "an affected finding passed"
echo "  ok — an affected finding fails"

echo "4/4 error: a bun failure must fail"
STUB_ERROR=1 run_audit ""
[[ "$RC" -ne 0 ]] || fail "a bun failure passed"
echo "  ok — a bun failure fails"

echo "PASS"
