#!/usr/bin/env bash
#
# The local scheduled run (#443, #475, ADR-0035): each report, the mutation tests
# and the dependency update, on `origin/main`. SuperDuper's backup scheduler runs
# it through ~/.config/arkScripts/proj-check.sh, a script outside the repo.
# Nothing here installs a schedule.
#
#   cgs scheduled
#
# - The reports and the mutation tests run only if `main` changed since their last
#   run that passed. `cgs update` runs each time (#444): new versions do not
#   depend on `main`.
# - A failed step does not stop the others, and the run then exits 0: the report page
#   shows the failure. A backup tool would show exit 1 as a failed backup.
# - It exits 1 only if the page cannot show the problem: the run cannot start, it
#   stops early, or the page has no result of a step.
# - It never changes the working tree: the steps use scripts/main-checkout.sh.
# - The gate, the back-end coverage and Lighthouse rebuild the database from the
#   seed. Each one gets a temporary Postgres server, not the development one.
# - It opens no browser window.
# - It can start with an empty environment (`env -i`).
# - It starts Docker Desktop if Docker is not running, and leaves it running.
# - It turns on the display and keeps the Mac awake until it ends.
#
# Output, in the git-ignored reports/. Open index.html: it shows each report.
#   scheduled/summary.txt   the result of each step
#   scheduled/<step>.log    the log of the last run of the step
#   scheduled/<step>.txt    the log of its last run that passed
#   the other folders       the last good reports. A failed step does not change them,
#                           but a failed gate publishes each report that it wrote.
#
# macOS only (lockf). Needs Docker Desktop, the network, the tools of each recipe,
# Brave Browser, and free ports 3000, 3443 and 8080.
# Test: scripts/scheduled-run.test.sh
set -euo pipefail

# With `env -i`, HOME is not set, and `~` comes from the user database.
export HOME="${HOME:-$(cd ~ && pwd)}"
export PATH="$HOME/.vite-plus/bin:$HOME/.local/bin:$HOME/.bun/bin:$HOME/.cargo/bin:/opt/homebrew/opt/rustup/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/reports/scheduled"
LAST="$ROOT/.checkout/scheduled.last"
LABEL="scheduled-checkout=$ROOT/.checkout/main"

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

# A backup can start in dark wake (display off). There, macOS can sleep during a
# step, and it forces sleep if the Mac gets hot: a 1-hour run took 7 hours. `-u` starts
# a full wake, and `-s` prevents sleep until this run ends, also after a crash.
caffeinate -u -t 5 9>&- &
caffeinate -s -w $$ 9>&- &

if ! docker info >/dev/null 2>&1; then
  say "Docker is not running. Starting Docker Desktop."
  # Docker Desktop outlives this run, so it must not inherit the lock (9).
  docker desktop start --timeout 180 >/dev/null 9>&- || stop "Docker Desktop did not start."
  docker info >/dev/null 2>&1 || stop "Docker Desktop started, but Docker does not respond."
fi
origin="$(git -C "$ROOT" remote get-url origin)"
main="$(git ls-remote --exit-code "$origin" refs/heads/main | cut -f1)" ||
  stop "cannot read main from $origin. Is the network up?"

remove_postgres() { "$ROOT/scripts/test-postgres.sh" remove "$LABEL"; }
# Updates the report page. $1 = step name, $2 = ok or failed, $3 = seconds.
record() { bun "$ROOT/scripts/report-summary.mjs" "$1" "$2" "$main" "$3" 2>>"$OUT/summary.txt"; }

# The mutation and update recipes get the newest `main`, which can be newer than the
# one of the reports. The page must not go back to the older one. $1 = step name.
follow_main() {
  local newest
  [[ "$1" == mutation || "$1" == update ]] || return 0
  # Without a checkout, the recipe stopped before it read `main`.
  newest="$(git -C "$ROOT/.checkout/main" rev-parse origin/main)" || return 0
  main="$newest"
}

# Each step is a process group, so a stopped run also stops the recipe's tools.
step_pid=""
step_name=""
step_start=0
cleanup() {
  if [[ -n "$step_pid" ]]; then
    kill -TERM -- "-$step_pid" 2>/dev/null || true
    say "stopped during $step_name."
    follow_main "$step_name" || true
    record "$step_name" failed "$((SECONDS - step_start))" || true
  fi
  remove_postgres || true
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# Copies a report folder of the checkout to reports/. $1 = source, $2 = target.
publish() {
  local target="$ROOT/reports/$2"
  rm -rf "$target.new"
  cp -R "$1" "$target.new" && rm -rf "$target" && mv "$target.new" "$target"
}

failed=""
# The steps whose result is not on the report page.
unrecorded=""
# $1 = step name, $2 = folder, $3 = command. Each other argument is a report that
# the step writes: <folder in the checkout>=<folder in reports/>.
step() {
  local name="$1" dir="$2" command="$3" rc=0 result=ok report
  shift 3
  step_name="$name"
  step_start=$SECONDS
  # An old report must not pass as the report of this run.
  for report in "$@"; do rm -rf "${checkout:?}/${report%=*}"; done
  set -m
  (cd "$dir" && exec bash -c "$command") </dev/null >"$OUT/$name.log" 2>&1 &
  step_pid=$!
  set +m
  wait "$step_pid" || rc=$?
  step_pid=""
  follow_main "$name"
  if [[ "$rc" -eq 0 ]]; then
    for report in "$@"; do
      publish "$checkout/${report%=*}" "${report#*=}" 2>>"$OUT/$name.log" || rc=1
    done
  elif [[ "$name" == gate ]]; then
    # Its reports show why it failed. All of them are from this run.
    for report in "$@"; do
      [[ ! -d "$checkout/${report%=*}" ]] ||
        publish "$checkout/${report%=*}" "${report#*=}" 2>>"$OUT/$name.log" || true
    done
  fi
  local seconds=$((SECONDS - step_start))
  if [[ "$rc" -eq 0 ]]; then
    cp "$OUT/$name.log" "$OUT/$name.txt"
    record "$name" ok "$seconds" || unrecorded+=" $name"
  else
    result="FAILED (exit $rc)"
    failed+=" $name"
    record "$name" failed "$seconds" || unrecorded+=" $name"
  fi
  say "$(printf '%-10s %5d s  %s' "$name" "$seconds" "$result")"
}
# A step with its own Postgres server. If the server does not start, the command
# does not run, so it cannot use the development database.
db_step() {
  local name="$1" dir="$2" command="$3"
  shift 3
  step "$name" "$dir" "PGPORT=\"\$('$ROOT/scripts/test-postgres.sh' start '$LABEL')\" && export PGPORT && $command" "$@"
  remove_postgres || true
}

if [[ "$main" == "$(cat "$LAST" 2>/dev/null)" ]]; then
  say "main is still ${main:0:7}. No mutation test and no report."
else
  # The reports read the checkout that `cgs mutation` changes, so hold its lock.
  exec 8>"$ROOT/.checkout/mutation.lock"
  lockf -s -t 0 8 || stop "a mutation or update run is already in progress. This start did nothing."
  checkout="$("$ROOT/scripts/main-checkout.sh")" || stop "the checkout of main failed."
  # A run that got SIGKILL leaves its container. The lock proves that it is stale.
  remove_postgres || stop "cannot remove an old Postgres container."
  # `main` can move after `ls-remote`: use the commit that the reports read.
  main="$(git -C "$checkout" rev-parse HEAD)"
  say "main is ${main:0:7}."
  # Each commit has one line, then one line for each file (scripts/report-git.mjs).
  # Then the job times of GitHub Actions. The last good log has the earlier ones.
  step git "$checkout" "git log -M --numstat --format='commit %H %cI [%P] %s' &&
    bun '$ROOT/scripts/report-actions.mjs' '$OUT/git.txt'"
  step geiger "$checkout/backend" "cgs geiger"
  step fallow-be "$checkout" "cgs fallow:be"
  step fallow-fe "$checkout" "(cd frontend && bun install --frozen-lockfile) && cgs fallow:fe"
  # Each step from here uses the front-end packages that `fallow-fe` installed.
  db_step gate "$checkout" "cgs gate" reports/gate=gate \
    frontend/reports/playwright-report=playwright-report \
    frontend/reports/playwright-test-results=playwright-test-results
  step cover-fe "$checkout/frontend" "cgs test:cover" frontend/reports/coverage=coverage
  # Not `cgs cover`: it opens a browser.
  db_step cover-be "$checkout/backend" \
    "cargo llvm-cov --html && cargo llvm-cov report --json --summary-only --output-path target/llvm-cov/html/summary.json" \
    backend/target/llvm-cov/html=coverage-backend
  db_step lighthouse "$checkout/frontend" "LIGHTHOUSE_HEADLESS=1 cgs lighthouse" frontend/reports/lighthouse=lighthouse
  exec 8>&-
  reported="$main"
  # From the working tree: it finds the checkout itself.
  step mutation "$ROOT" "MUTATION_NO_RECORD=1 cgs mutation"
  # A failed step above does not count: the next start tries again.
  [[ -n "$failed$unrecorded" ]] || echo "$reported" >"$LAST"
fi

step update "$ROOT" "cgs update"

[[ -z "$failed" ]] || say "failed:$failed. See the logs in $OUT."
[[ -z "$unrecorded" ]] || stop "the report page does not have the result of:$unrecorded."
[[ -n "$failed" ]] || say "no step failed; $SECONDS s."
