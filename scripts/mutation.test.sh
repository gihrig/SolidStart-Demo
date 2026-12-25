#!/usr/bin/env bash
#
# Test for the local mutation run (#441, ADR-0035). Proves the properties that
# `cgs mutation` depends on:
#   1. Survivors  — a run with surviving mutants passes and writes one score
#      for each tool. Each back-end job gets its own Postgres port, never 5432.
#      The run tests `main` and leaves the working tree unchanged.
#   2. Tool error — a crash of one tool fails the run; the other tool still
#      gets its score, in .checkout/mutation/. The last good report stays.
#   3. Second start — it exits with a message, and the first run finishes.
#   4. Stopped run — SIGTERM stops the tools and removes the containers.
#   5. Changed remote — a run follows a new `origin` of the working repo.
# After each run, no container of the run stays. The report page shows the result
# of the run (#475).
#
# The scripts run in a temporary repo with stub mutation tools. Git, Docker,
# concurrently and the lock are real. Needs macOS, Docker and `bun install` in
# frontend/. Local only, like the run itself.
#   scripts/mutation.test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(cd "$(mktemp -d)" && pwd -P)"
REPO="$TMP/repo"
OUT="$REPO/reports/mutation"
FAILED_OUT="$REPO/.checkout/mutation"
LABEL="mutation-checkout=$REPO/.checkout/main"
export STUB_LOG="$TMP/stub.log" STUB_CONCURRENTLY="$ROOT/frontend/node_modules/.bin/concurrently"
REAL_BUN="$(command -v bun)"
export REAL_BUN

cleanup() {
  docker ps -aq --filter "label=$LABEL" | xargs -r docker rm -f >/dev/null
  rm -rf "$TMP"
}
trap cleanup EXIT

fail() { echo "FAIL: $1" >&2; cat "$TMP"/*.out >&2; exit 1; }

# -- Stub tools. STUB_STRYKER / STUB_CARGO = survive | crash | slow.
mkdir -p "$TMP/bin"
cat >"$TMP/bin/cargo" <<'STUB'
#!/usr/bin/env bash
if [[ "$*" == "mutants --version" ]]; then echo "cargo-mutants 27.1.0"; exit; fi
if [[ "$1" == "nextest" ]]; then echo "cargo-nextest 0"; exit; fi
out=""
while [[ $# -gt 0 ]]; do [[ "$1" == "--output" ]] && out="$2"; shift; done
echo "cargo port=${PGPORT:-none} in=$(cat ../marker)" >>"$STUB_LOG"
[[ "${STUB_CARGO:-}" == "slow" ]] && sleep 8 && echo "slow job finished" >>"$STUB_LOG"
mkdir -p "$out/mutants.out"
echo '{"caught":3,"missed":1,"timeout":0,"unviable":1,"total_mutants":5}' >"$out/mutants.out/outcomes.json"
# As the real tool: the outcomes so far are on disk when it crashes.
[[ "${STUB_CARGO:-}" == "crash" ]] && exit 70
echo "src/lib.rs:1: a survivor" >"$out/mutants.out/missed.txt"
exit 2
STUB
cat >"$TMP/bin/bun" <<'STUB'
#!/usr/bin/env bash
[[ "$1" == "install" ]] || exec "$REAL_BUN" "$@"
mkdir -p node_modules/.bin
ln -sf "$STUB_CONCURRENTLY" node_modules/.bin/concurrently
cp "$(dirname "$0")/stryker-stub" node_modules/.bin/stryker
STUB
cat >"$TMP/bin/stryker-stub" <<'STUB'
#!/usr/bin/env bash
echo "stryker in=$(cat ../marker)" >>"$STUB_LOG"
[[ "${STUB_STRYKER:-}" == "crash" ]] && exit 1
mkdir -p reports/mutation
echo '{"files":{"a.ts":{"mutants":[{"status":"Killed"},{"status":"Survived"}]}}}' >reports/mutation/mutation.json
echo '<h1>stryker</h1>' >reports/mutation/index.html
STUB
chmod +x "$TMP"/bin/*
export PATH="$TMP/bin:$PATH"

# -- A repo whose `main` differs from the maintainer's dirty working tree.
export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
git init -q -b main "$TMP/origin"
mkdir -p "$TMP"/origin/{backend,frontend/src,scripts}
cp "$ROOT"/scripts/{mutation,mutation-report,main-checkout,test-postgres}.sh "$ROOT"/scripts/report-{summary.mjs,summary.html,git.mjs,pages.mjs} "$TMP/origin/scripts/"
cp "$ROOT/backend/Scripts.toml" "$TMP/origin/backend/"
printf '/reports/\n/.checkout/\n' >"$TMP/origin/.gitignore"
printf 'node_modules/\n/reports/\n' >"$TMP/origin/frontend/.gitignore"
echo "main" >"$TMP/origin/marker"
echo "export {}" >"$TMP/origin/frontend/src/a.ts"
git -C "$TMP/origin" add -A
git -C "$TMP/origin" commit -qm init
git clone -q "$TMP/origin" "$REPO"
git -C "$REPO" switch -qc feature
echo "dirty" >"$REPO/marker"
echo "untracked" >"$REPO/frontend/src/b.ts"
state() { git -C "$REPO" status --porcelain --branch; git -C "$REPO" rev-parse HEAD; git -C "$REPO" diff; cat "$REPO/.git/config"; }
before="$(state)"

# Sets RC. Extra arguments are environment settings for the run.
run() {
  : >"$STUB_LOG"
  if env "$@" "$REPO/scripts/mutation.sh" >"$TMP/run.out" 2>&1; then RC=0; else RC=$?; fi
}
# $1 = the status of the mutation cards on the report page.
check_page() {
  sed 's/^window.reportSummary = //; s/;$//' "$REPO/reports/summary.js" |
    jq -e --arg status "$1" '[.reports[] | select(.id == "stryker" or .id == "cargo-mutants") | .status] == [$status, $status]' >/dev/null ||
    fail "the report page does not show: $1"
}
containers() { docker ps -aq --filter "label=$LABEL"; }
check_unchanged() {
  [[ -z "$(containers)" ]] || fail "a container of the run stayed"
  [[ "$(state)" == "$before" ]] || fail "the working tree changed"
}

echo "1/5 survivors: the run passes with one score for each tool"
run
[[ "$RC" -eq 0 ]] || fail "a surviving mutant failed the run (rc=$RC)"
# Stryker stub: 1 of 2. cargo stub: 3 of 4 in each shard.
[[ "$(grep -c 'Score:' "$OUT/summary.md")" -eq 2 ]] || fail "not one score for each tool"
grep -q 'Score: 50.0%' "$OUT/summary.md" || fail "no Stryker score"
grep -q 'Score: 75.0%' "$OUT/summary.md" || fail "no cargo-mutants score"
check_page passed
grep -q 'in=dirty' "$STUB_LOG" && fail "a tool ran in the working tree"
ports="$(sed -n 's/^cargo port=\([^ ]*\) .*/\1/p' "$STUB_LOG")"
[[ "$(wc -l <<<"$ports")" -gt 1 ]] || fail "no parallel back-end jobs"
[[ "$(sort -u <<<"$ports" | wc -l)" -eq "$(wc -l <<<"$ports")" ]] || fail "two jobs shared a port"
grep -qE '^(none|5432)$' <<<"$ports" && fail "a job used the development database"
check_unchanged
echo "  ok"

echo "2/5 tool error: the run fails; the other tool keeps its score"
check_last_report() {
  [[ "$(grep -c 'Score:' "$OUT/summary.md")" -eq 2 ]] || fail "a failed run changed the last good report"
  check_page failed
}
run STUB_STRYKER=crash
[[ "$RC" -ne 0 ]] || fail "a Stryker crash did not fail the run"
grep -q 'Score: 75.0%' "$FAILED_OUT/summary.md" || fail "the cargo-mutants score is missing"
grep -q 'Score: 50.0%' "$FAILED_OUT/summary.md" && fail "a Stryker score from the last run stayed"
check_last_report
check_unchanged
run STUB_CARGO=crash
[[ "$RC" -ne 0 ]] || fail "a cargo-mutants crash did not fail the run"
grep -q 'Score: 50.0%' "$FAILED_OUT/summary.md" || fail "the Stryker score is missing"
grep -q 'Score: 75.0%' "$FAILED_OUT/summary.md" && fail "a crashed shard gave a cargo-mutants score"
check_last_report
check_unchanged
echo "  ok"

# Starts a slow run and waits until its back-end jobs work. Sets PID.
start_slow() {
  : >"$STUB_LOG"
  STUB_CARGO=slow "$REPO/scripts/mutation.sh" >"$TMP/first.out" 2>&1 &
  PID=$!
  for _ in $(seq 120); do grep -q '^cargo port' "$STUB_LOG" && return; sleep 0.5; done
  fail "the slow run did not start"
}

echo "3/5 second start: it exits with a message; the first run finishes"
start_slow
if "$REPO/scripts/mutation.sh" >"$TMP/run.out" 2>&1; then fail "the second start passed"; fi
grep -q 'already in progress' "$TMP/run.out" || fail "the second start gave no clear message"
wait "$PID" || fail "the second start disturbed the first run"
grep -q 'slow job finished' "$STUB_LOG" || fail "the slow jobs did not finish"
grep -q 'Score: 75.0%' "$OUT/summary.md" || fail "the first run lost its score"
check_unchanged
echo "  ok"

echo "4/5 stopped run: SIGTERM removes the containers and stops the tools"
start_slow
[[ -n "$(containers)" ]] || fail "the slow run has no containers"
kill -TERM "$PID"
if wait "$PID"; then fail "a stopped run passed"; fi
grep -q 'slow job finished' "$STUB_LOG" && fail "the stopped run waited for its tools"
check_last_report
check_unchanged
run
[[ "$RC" -eq 0 ]] || fail "the next run cannot start: a tool of the stopped run still holds the lock"
echo "  ok"

echo "5/5 changed remote: the run tests the main of the new origin"
git clone -q "$TMP/origin" "$TMP/origin2"
echo "main2" >"$TMP/origin2/marker"
git -C "$TMP/origin2" commit -qam main2
git -C "$REPO" remote set-url origin "$TMP/origin2"
before="$(state)"
run
[[ "$RC" -eq 0 ]] || fail "the run failed after a remote change (rc=$RC)"
grep -q 'in=main2' "$STUB_LOG" || fail "the run tested the main of the old origin"
check_unchanged
echo "  ok"
echo "PASS"
