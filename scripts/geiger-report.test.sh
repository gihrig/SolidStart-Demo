#!/usr/bin/env bash
#
# Test for the unsafe-code report (#442, ADR-0035). Proves the properties that
# `cgs geiger` depends on:
#   1. Report        — the real tool writes its report, and the run passes.
#      cargo-geiger exits 1 on this good run.
#   2. Tool error    — a crash with no report (exit 1), or after the report
#      header (exit 101), fails the run and shows the error.
#   3. Not installed — cargo without cargo-geiger fails the run, and the
#      message gives the install command.
#
# Case 1 compiles web-server in a temporary folder: about 20 s, 600 MB. Local
# only, like the report itself. Needs rustup.
#   scripts/geiger-report.test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPORT="$ROOT/scripts/geiger-report.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# Runs the report. Sets RC and OUT (stdout + stderr).
run_report() { if OUT="$("$REPORT" 2>&1)"; then RC=0; else RC=$?; fi; }
fail() { echo "FAIL: $1 (rc=$RC)." >&2; echo "$OUT" | tail -40 >&2; exit 1; }

echo "1/3 report: the real tool writes its report; the run passes"
run_report
[[ "$RC" -eq 0 ]] || fail "a good report failed the run"
grep -q "Metric output format" <<<"$OUT" || fail "the report has no header"
grep -qE '├── axum [0-9]' <<<"$OUT" || fail "the report does not list axum"
echo "  ok — report written, run green"

echo "2/3 tool error: a crash fails the run, before and after the report header"
mkdir -p "$TMP/crash"
# The stub reports the pinned version, so that a bump changes only the script.
STUB_VERSION="$(sed -n 's/^CARGO_GEIGER_VERSION="\(.*\)"$/\1/p' "$REPORT")"
export STUB_VERSION
cat >"$TMP/crash/cargo" <<'STUB'
#!/bin/sh
[ "$2" = --version ] && echo "cargo-geiger $STUB_VERSION" && exit 0
[ -n "$STUB_HEADER" ] && echo "$STUB_HEADER"
echo "error: planted crash" >&2
exit "$STUB_RC"
STUB
chmod +x "$TMP/crash/cargo"
for crash in "1:" "101:Metric output format: x/y"; do
  STUB_RC="${crash%%:*}" STUB_HEADER="${crash#*:}" PATH="$TMP/crash:$PATH" run_report
  [[ "$RC" -ne 0 ]] || fail "a crash with exit code ${crash%%:*} did not fail the run"
  grep -q "planted crash" <<<"$OUT" || fail "the run hides the tool's error"
done
echo "  ok — crash fails the run and shows the error"

echo "3/3 not installed: the run fails and gives the install command"
# The toolchain folder holds cargo but no installed subcommand. cargo also
# looks for subcommands in $CARGO_HOME/bin, so both must change.
PATH="$(dirname "$(rustup which cargo)"):/usr/bin:/bin" CARGO_HOME="$TMP/bare" run_report
[[ "$RC" -ne 0 ]] || fail "a missing tool did not fail the run"
grep -q "cargo install cargo-geiger" <<<"$OUT" || fail "no install command in the message"
echo "  ok — missing tool fails the run"
echo "PASS"
