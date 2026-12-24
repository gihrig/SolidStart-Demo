#!/usr/bin/env bash
#
# The local scheduled run (#443, ADR-0035): cargo-geiger, fallow, cargo-fallow,
# the mutation tests and the dependency update, on `origin/main`. The maintainer
# starts it after the backup. Nothing here installs a schedule.
#
#   cgs scheduled
#
# - The reports and the mutation tests run only if `main` changed since their last
#   run that passed. `cgs update` runs each time (#444): new versions do not
#   depend on `main`.
# - A failed step does not stop the others. The run then exits 1.
# - It never changes the working tree: the steps use scripts/main-checkout.sh.
# - It can start with an empty environment (`env -i`).
# - It starts Docker Desktop if Docker is not running, and leaves it running.
#
# Output, in the git-ignored reports/scheduled/: summary.txt and one log for each
# step. A report is the log of its step. The mutation scores are in
# reports/mutation/.
#
# macOS only (lockf). Needs Docker Desktop, the network and the tools of each recipe.
# Test: scripts/scheduled-run.test.sh
set -euo pipefail

# With `env -i`, HOME is not set, and `~` comes from the user database.
export HOME="${HOME:-$(cd ~ && pwd)}"
export PATH="$HOME/.vite-plus/bin:$HOME/.local/bin:$HOME/.bun/bin:$HOME/.cargo/bin:/opt/homebrew/opt/rustup/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/reports/scheduled"
LAST="$ROOT/.checkout/scheduled.last"

die() { echo "scheduled: $1" >&2; exit 1; }

# First: root would leave files that the maintainer cannot change.
[[ "$(id -u)" -ne 0 ]] || die "do not run it as root. Start it as the user that owns the repo."

mkdir -p "$OUT" "$ROOT/.checkout"
# Each lock is on an open file, so it ends with the run and its tools, also after
# a crash.
exec 9>"$ROOT/.checkout/scheduled.lock"
lockf -s -t 0 9 || die "a scheduled run is already in progress. This start did nothing."

# From here, the summary file also gets each message: a backup tool can hide the
# output.
: >"$OUT/summary.txt"
say() { echo "scheduled: $1" | tee -a "$OUT/summary.txt"; }
stop() { say "$1" >&2; exit 1; }

if ! docker info >/dev/null 2>&1; then
  say "Docker is not running. Starting Docker Desktop."
  # Docker Desktop outlives this run, so it must not inherit the lock (9).
  docker desktop start --timeout 180 >/dev/null 9>&- || stop "Docker Desktop did not start."
  docker info >/dev/null 2>&1 || stop "Docker Desktop started, but Docker does not respond."
fi
origin="$(git -C "$ROOT" remote get-url origin)"
main="$(git ls-remote --exit-code "$origin" refs/heads/main | cut -f1)" ||
  stop "cannot read main from $origin. Is the network up?"

# Each step is a process group, so a stopped run also stops the recipe's tools.
step_pid=""
step_name=""
cleanup() {
  [[ -n "$step_pid" ]] || return 0
  kill -TERM -- "-$step_pid" 2>/dev/null || true
  say "stopped during $step_name."
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

failed=""
# $1 = step name, $2 = folder, $3 = command.
step() {
  local name="$1" dir="$2" command="$3" start=$SECONDS rc=0 result=ok
  step_name="$name"
  set -m
  (cd "$dir" && exec bash -c "$command") </dev/null >"$OUT/$name.log" 2>&1 &
  step_pid=$!
  set +m
  wait "$step_pid" || rc=$?
  step_pid=""
  if [[ "$rc" -ne 0 ]]; then
    result="FAILED (exit $rc)"
    failed+=" $name"
  fi
  say "$(printf '%-10s %5d s  %s' "$name" "$((SECONDS - start))" "$result")"
}

if [[ "$main" == "$(cat "$LAST" 2>/dev/null)" ]]; then
  say "main is still ${main:0:7}. No mutation test and no report."
else
  # The reports read the checkout that `cgs mutation` changes, so hold its lock.
  exec 8>"$ROOT/.checkout/mutation.lock"
  lockf -s -t 0 8 || stop "a mutation or update run is already in progress. This start did nothing."
  checkout="$("$ROOT/scripts/main-checkout.sh")" || stop "the checkout of main failed."
  # `main` can move after `ls-remote`: use the commit that the reports read.
  main="$(git -C "$checkout" rev-parse HEAD)"
  say "main is ${main:0:7}."
  step geiger "$checkout/backend" "cgs geiger"
  step fallow-be "$checkout" "cgs fallow:be"
  step fallow-fe "$checkout" "(cd frontend && bun install --frozen-lockfile) && cgs fallow:fe"
  exec 8>&-
  # From the working tree: it finds the checkout itself.
  step mutation "$ROOT" "cgs mutation"
  # A failed step above does not count: the next start tries again.
  [[ -n "$failed" ]] || echo "$main" >"$LAST"
fi

step update "$ROOT" "cgs update"

[[ -z "$failed" ]] || stop "failed:$failed. See the logs in $OUT."
say "no step failed; $SECONDS s."
