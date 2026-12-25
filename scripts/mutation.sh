#!/usr/bin/env bash
#
# The local mutation run (#441, ADR-0035): Stryker and cargo-mutants side by
# side, then one score for each. REPORT-ONLY: a surviving mutant never fails
# the run. A tool error does.
#
#   cgs mutation
#
# - It tests `origin/main` in its own checkout (scripts/main-checkout.sh).
# - Each back-end job is one cargo-mutants shard with its own temporary Postgres
#   container (scripts/test-postgres.sh). The tests drop and recreate `app_db`
#   and `app_user`, so jobs cannot share a server, or use the development one.
# - Only one run at a time, and none during `cgs update` (same checkout). The
#   lock is on an open file, so it ends with the run, also after a crash.
#
# Output, in the git-ignored reports/mutation/: summary.md (the scores),
# run.log, stryker/index.html, cargo-mutants/shard-*/mutants.out/. It then updates
# the page reports/index.html (#475). A failed run does not change
# reports/mutation/: its output stays in .checkout/mutation/.
#
# macOS only (lockf). Needs Docker, bun, jq, cargo-nextest and cargo-mutants.
set -euo pipefail

# cargo-mutants pin. To bump: change it here, then install that version.
CARGO_MUTANTS_VERSION="27.1.0"
BACKEND_JOBS=4

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPORT="$ROOT/reports/mutation"
OUT="$ROOT/.checkout/mutation"
LABEL="mutation-checkout=$ROOT/.checkout/main"

die() { echo "mutation.sh: $1" >&2; exit 1; }

mkdir -p "$ROOT/.checkout"
exec 9>"$ROOT/.checkout/mutation.lock"
lockf -s -t 0 9 || die "a mutation or update run is already in progress. This start did nothing."

for tool in docker bun jq cargo; do
  command -v "$tool" >/dev/null || die "$tool not found."
done
docker info >/dev/null 2>&1 || die "Docker is not running."
cargo nextest --version >/dev/null 2>&1 || die "cargo-nextest not found."
[[ "$(cargo mutants --version 2>/dev/null)" == "cargo-mutants $CARGO_MUTANTS_VERSION" ]] ||
  die "needs cargo-mutants $CARGO_MUTANTS_VERSION: cargo install cargo-mutants --version =$CARGO_MUTANTS_VERSION --locked"

remove_containers() { "$ROOT/scripts/test-postgres.sh" remove "$LABEL"; }
# Updates the report page. $1 = ok or failed. `cgs scheduled` sets
# MUTATION_NO_RECORD, because it records each step itself.
record() { [[ -n "${MUTATION_NO_RECORD:-}" ]] || bun "$ROOT/scripts/report-summary.mjs" mutation "$1" "$(git -C "$CHECKOUT" rev-parse origin/main)" "$SECONDS"; }
tools_pid=""
CHECKOUT=""
passed=""
cleanup() {
  if [[ -n "$tools_pid" ]]; then
    kill -TERM "$tools_pid" 2>/dev/null || true
    wait "$tools_pid" 2>/dev/null || true
  fi
  remove_containers
  # Also a stopped run. Without a checkout, the run tested no commit.
  [[ -n "$passed" || -z "$CHECKOUT" ]] || record failed || true
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# A run that got SIGKILL leaves its containers. The lock proves they are stale.
remove_containers

CHECKOUT="$("$ROOT/scripts/main-checkout.sh")"
echo "Mutation run on main $(git -C "$CHECKOUT" rev-parse --short HEAD); output: $REPORT"
cd "$CHECKOUT/frontend"
bun install --frozen-lockfile

rm -rf "$OUT"
mkdir -p "$OUT"

report="$ROOT/scripts/mutation-report.sh"
names="stryker"
commands=("'$report' stryker '$CHECKOUT' '$OUT'")
for ((k = 0; k < BACKEND_JOBS; k++)); do
  port="$("$ROOT/scripts/test-postgres.sh" start "$LABEL")"
  names+=",mutants-$k"
  commands+=("PGPORT=$port RUST_LOG=warn '$report' cargo-mutants '$CHECKOUT' '$OUT' $k/$BACKEND_JOBS")
done

# In the background, so that a signal stops the run at once (`wait` returns).
rc=0
node_modules/.bin/concurrently --names "$names" "${commands[@]}" > >(tee "$OUT/run.log") 2>&1 &
tools_pid=$!
wait "$tools_pid" || rc=$?
tools_pid=""

"$report" total "$OUT" "$BACKEND_JOBS" || rc=1
[[ "$rc" -eq 0 ]] || die "a tool failed. See $OUT/run.log and $OUT/summary.md."

mkdir -p "$ROOT/reports"
rm -rf "$REPORT"
mv "$OUT" "$REPORT"
passed=1
record ok || die "the report is in $REPORT, but the page reports/index.html is not updated."
