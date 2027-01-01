#!/usr/bin/env bash
#
# Test for the local scheduled run (#443, ADR-0035). Proves the properties that
# `cgs scheduled` depends on:
#   1. Bare start — with `env -i`, each step runs on `main` and has a log. If
#      Docker is not running, the run starts it. The Mac stays awake until the
#      run ends.
#   2. Unchanged main — a second start runs only the update. A new commit runs
#      each step.
#   3. Failed step — the other steps run, and the summary and the page name the
#      step. The run exits 0, or 1 if the page cannot show the result. The last good
#      report stays, but a failed gate publishes its own. The next start tries again.
#   4. Start checks — as root, if Docker does not start or without the network,
#      it exits with a clear message and runs no step.
#   5. One at a time — a second start exits, also during a `cgs mutation` by
#      hand. SIGTERM stops the running step.
# After each run, the working tree is unchanged and no Postgres server stays. Each
# step that rebuilds the database has its own server. The report page shows each
# result (#475; scripts/report-summary.test.mjs tests the page itself).
#
# The scripts run in a temporary repo and a temporary home folder with stub
# tools and stub recipe scripts. Git, cgs, Scripts.toml and the locks are real.
# Needs macOS, cgs, bun, jq, sqlite3 and `bun install` in frontend/. Local only, like the run itself.
#   scripts/scheduled-run.test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(cd "$(mktemp -d)" && pwd -P)"
PID=""
cleanup() {
  [[ -z "$PID" ]] || kill -TERM "$PID" 2>/dev/null || true
  rm -rf "$TMP"
}
trap cleanup EXIT
REPO="$TMP/repo"
OUT="$REPO/reports/scheduled"
# The run sets PATH from HOME, and `env -i` removes all other variables. So the
# stubs are in $FAKE_HOME/.local/bin, and files in $FAKE_HOME control them.
FAKE_HOME="$TMP/home"
BIN="$FAKE_HOME/.local/bin"
RAN="$FAKE_HOME/ran"

fail() { echo "FAIL: $1 (rc=${RC:-})." >&2; cat "$TMP"/*.out "$OUT"/*.log >&2 || true; exit 1; }

mkdir -p "$BIN"
ln -s "$(command -v cgs)" "$BIN/cgs"
# Docker is down until `docker desktop start`. That leaves a process that runs
# longer than the scheduled run, as Docker Desktop does.
cat >"$BIN/docker" <<'STUB'
#!/bin/sh
case "$1" in
info) [ -e "$HOME/docker-up" ] ;;
run) [ ! -e "$HOME/fail-postgres" ] && touch "$HOME/postgres" && echo container ;;
port) echo "127.0.0.1:54321" ;;
ps) [ ! -e "$HOME/postgres" ] || echo container ;;
rm) rm "$HOME/postgres" ;;
desktop) [ ! -e "$HOME/fail-docker" ] && touch "$HOME/docker-up" && { sleep 60 & } ;;
esac
STUB
# Logs its options and the run that it waits for. The real one turns on the display.
# shellcheck disable=SC2016 # the stub expands them
printf '#!/bin/sh\necho "$* run=$PPID" >>"$HOME/awake"\n' >"$BIN/caffeinate"
# Bun installs nothing, but it runs the summary script.
# shellcheck disable=SC2016 # the stub expands them
printf '#!/bin/sh\n[ "$1" = install ] || exec "%s" "$@"\n' "$(command -v bun)" >"$BIN/bun"
# One GitHub Actions run with one job of 2 minutes, which ended now.
cat >"$BIN/gh" <<'STUB'
#!/bin/sh
now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
case "$3" in
*/jobs*) echo "job $now 120 Security" ;;
*/runs*) echo "run 1 $now" ;;
*) exit 9 ;;
esac
STUB
# The coverage tools and the front-end recipes write their reports, as the real
# ones do. Each logs the version that it reads and its Postgres port.
cat >"$BIN/cargo" <<'STUB'
#!/bin/sh
case "$*" in
"llvm-cov --html")
  echo "cover-be $(cat ../marker) port=${PGPORT:-none}" >>"$HOME/ran"
  mkdir -p target/llvm-cov/html
  cp ../marker target/llvm-cov/html/index.html
  ;;
"llvm-cov report "*) echo '{}' >target/llvm-cov/html/summary.json ;;
*) exit 9 ;;
esac
STUB
cat >"$BIN/vpr" <<'STUB'
#!/bin/sh
case "$1" in
test:cover) name=cover-fe; out=reports/coverage; file=index.html ;;
lighthouse) name=lighthouse; out=reports/lighthouse; file=lighthouse-report.html ;;
*) exit 9 ;;
esac
echo "$name $(cat ../marker) port=${PGPORT:-none} headless=${LIGHTHOUSE_HEADLESS:-0}" >>"$HOME/ran"
[ ! -e "$HOME/no-report-$name" ] || exit 0
mkdir -p "$out"
cp ../marker "$out/$file"
[ ! -e "$HOME/fail-$name" ]
STUB
chmod +x "$BIN"/{docker,caffeinate,bun,gh,cargo,vpr}

# A stub recipe script logs its name, its argument and the version it tests.
# If $HOME/fail-<name> exists, it fails. If $HOME/slow exists, it takes 4 s.
export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
git init -q -b main "$TMP/origin"
mkdir -p "$TMP"/origin/{backend,frontend,scripts}
cp "$ROOT/Scripts.toml" "$TMP/origin/"
cp "$ROOT/backend/Scripts.toml" "$TMP/origin/backend/"
cp "$ROOT/frontend/Scripts.toml" "$TMP/origin/frontend/"
cp "$ROOT"/scripts/{scheduled-run,main-checkout,test-postgres}.sh "$ROOT"/scripts/report-{summary.mjs,summary.html,history.mjs,git.mjs,actions.mjs,pages.mjs} "$TMP/origin/scripts/"
for name in mutation geiger-report fallow-report update-pr; do
  cat >"$TMP/origin/scripts/$name.sh" <<'STUB'
#!/usr/bin/env bash
name="$(basename "$0" .sh)${1:+-$1}"
echo "$name $(cat "$(dirname "$0")/../marker")" >>"$HOME/ran"
echo "report of $name"
# As the real one, the mutation run gets the newest main. It must not record its
# result, because the scheduled run does: two records give two history rows.
if [[ "$name" == mutation ]]; then
  "$(dirname "$0")/main-checkout.sh" >/dev/null
  [[ -n "${MUTATION_NO_RECORD:-}" ]] || echo "second-record" >>"$HOME/ran"
fi
if [[ "$name" == update-pr ]]; then
  [[ ! -e "$HOME/move-main-late" ]] || git -C "$(git remote get-url origin)" -c user.name=t -c user.email=t@t commit -q --allow-empty -m moved-late
  "$(dirname "$0")/main-checkout.sh" >/dev/null
fi
if [[ "$name" == geiger-report && -e "$HOME/move-main" ]]; then
  git -C "$(git remote get-url origin)" -c user.name=t -c user.email=t@t commit -q --allow-empty -m moved
fi
[[ ! -e "$HOME/slow" ]] || { sleep 4; echo "$name finished" >>"$HOME/ran"; }
[[ ! -e "$HOME/fail-$name" ]]
STUB
  chmod +x "$TMP/origin/scripts/$name.sh"
done
# The gate also writes the Playwright report, before it fails.
cat >"$TMP/origin/scripts/gate.sh" <<'STUB'
#!/usr/bin/env bash
cd "$(dirname "$0")/.."
echo "gate $(cat marker) port=${PGPORT:-none}" >>"$HOME/ran"
mkdir -p reports/gate frontend/reports/playwright-{report,test-results}
cp marker reports/gate/e2e.log
cp marker frontend/reports/playwright-report/index.html
cp marker frontend/reports/playwright-test-results/last-run
echo "gate: e2e                52 s  ok"
[[ ! -e "$HOME/fail-gate" ]] || { echo "gate: failed: grype. Run one again: x" >&2; exit 1; }
STUB
chmod +x "$TMP/origin/scripts/gate.sh"
printf '/reports/\n/.checkout/\n/frontend/reports/\n/frontend/node_modules\n/backend/target/\n' >"$TMP/origin/.gitignore"
echo "main" | tee "$TMP/origin/marker" >"$TMP/origin/frontend/a.ts"
git -C "$TMP/origin" add -A
git -C "$TMP/origin" commit -qm init

# The maintainer's working tree: another branch, with changes.
git clone -q "$TMP/origin" "$REPO"
git -C "$REPO" switch -qc feature
echo "dirty" >"$REPO/marker"
ln -s "$ROOT/frontend/node_modules" "$REPO/frontend/node_modules"
echo "untracked" >"$REPO/frontend/new.ts"
state() { git -C "$REPO" status --porcelain --branch; git -C "$REPO" rev-parse HEAD; git -C "$REPO" diff; cat "$REPO/frontend/new.ts"; cat "$REPO/.git/config"; }
before="$(state)"

# Sets RC. The output is in $TMP/run.out.
run() {
  : >"$RAN"
  if env -i HOME="$FAKE_HOME" "$REPO/scripts/scheduled-run.sh" >"$TMP/run.out" 2>&1; then RC=0; else RC=$?; fi
  [[ "$(state)" == "$before" ]] || fail "the working tree changed"
  [[ ! -e "$FAKE_HOME/postgres" ]] || fail "a Postgres server stayed"
}
# The stub scripts that ran, as one line. The mutation and update stubs run from
# the working tree: the real ones make their own checkout.
ran() { sed '/ finished$/d; s/ .*//' "$RAN" | sort | tr '\n' ' '; }
ALL="cover-be cover-fe fallow-report-backend fallow-report-frontend gate geiger-report lighthouse mutation update-pr "
# Prints the version of `main` in each published report, as one line.
published() {
  (cd "$REPO/reports" && cat gate/e2e.log playwright-report/index.html playwright-test-results/last-run \
    coverage/index.html coverage-backend/index.html lighthouse/lighthouse-report.html) | tr '\n' ' '
}
# Prints the results of a report in the history, oldest first, as one line.
history() { sqlite3 "$REPO/reports/reports.db" "SELECT result FROM results WHERE report = '$1' ORDER BY id" | tr '\n' ' '; }
# $1 = card, $2 = field.
page() { sed 's/^window.reportSummary = //; s/;$//' "$REPO/reports/summary.js" | jq -r ".reports[] | select(.id == \"$1\") | $2"; }

echo "1/5 bare start: Docker starts; each step runs with env -i, on main, and has a log"
run
[[ "$RC" -eq 0 ]] || fail "the run failed"
grep -q "Starting Docker Desktop" "$OUT/summary.txt" || fail "the summary does not tell that Docker started"
grep -q '^-u ' "$FAKE_HOME/awake" || fail "the run does not start a full wake"
grep -qE '^-s -w ([0-9]+) run=\1$' "$FAKE_HOME/awake" || fail "the Mac can sleep during the run"
[[ "$(ran)" == "$ALL" ]] || fail "wrong steps: $(ran)"
grep -vE '^(mutation|update-pr) ' "$RAN" | grep -q dirty && fail "a report read the working tree"
for name in mutation geiger-report fallow-report-frontend fallow-report-backend update-pr; do
  grep -qrx "report of $name" "$OUT" || fail "no log of $name"
done
[[ "$(published)" == "main main main main main main " ]] || fail "wrong reports: $(published)"
for name in gate cover-be lighthouse; do
  grep -q "^$name .*port=54321" "$RAN" || fail "$name did not get its own Postgres server"
done
grep -q "^lighthouse .*headless=1" "$RAN" || fail "Lighthouse opens a browser window"
[[ "$(page git '.metrics[] | select(.name == "commits") | .value')" == 1 ]] || fail "the page does not show the commit of main"
[[ "$(page actions '.metrics[] | select(.name == "minutes this month") | .value')" == 2 ]] || fail "the page does not show the Actions minutes"
[[ "$(history geiger)$(history stryker)" == "passed passed " ]] || fail "not one history row for each step"
[[ "$(page gate .status) $(page gate .commit)" == "passed $(git -C "$TMP/origin" rev-parse main)" ]] || fail "the page does not show the gate"
echo "  ok"

echo "2/5 unchanged main: the second start runs only the update; a new commit runs each step"
# This start also fails if Docker Desktop holds the lock of the first run.
run
[[ "$RC" -eq 0 && "$(ran)" == "update-pr " ]] || fail "an unchanged main ran: $(ran)"
echo "main2" >"$TMP/origin/marker"
git -C "$TMP/origin" commit -qam main2
run
[[ "$RC" -eq 0 && "$(ran)" == "$ALL" ]] || fail "a changed main ran: $(ran)"
grep -qx 'geiger-report main2' "$RAN" || fail "a report did not read the new main"
[[ "$(published)" == "main2 main2 main2 main2 main2 main2 " ]] || fail "an old report stayed: $(published)"
echo "  ok"

echo "3/5 failed step: the others run, the page names it, and it is not the last run"
echo "main3" >"$TMP/origin/marker"
git -C "$TMP/origin" commit -qam main3
touch "$FAKE_HOME"/fail-{geiger-report,mutation,gate,lighthouse} "$FAKE_HOME/no-report-cover-fe"
run
[[ "$RC" -eq 0 ]] || fail "a failed step failed the run, so the backup shows an error"
[[ "$(ran)" == "$ALL" ]] || fail "a failed step stopped the others: $(ran)"
grep -q 'failed: geiger gate cover-fe lighthouse mutation\.' "$OUT/summary.txt" || fail "the summary does not name each failed step"
[[ "$(published)" == "main3 main3 main3 main2 main3 main2 " ]] || fail "wrong reports after a failed step: $(published)"
[[ "$(page gate .commit) $(page gate .text)" == "$(git -C "$TMP/origin" rev-parse main) Failed: grype." ]] || fail "the page does not show the failed gate run"
for name in gate lighthouse geiger stryker; do
  [[ "$(page "$name" .status)" == "failed" ]] || fail "the page does not mark the failed $name"
done
grep -qx "report of geiger-report" "$OUT/geiger.txt" || fail "the last good geiger report is missing"
rm "$FAKE_HOME"/{fail,no-report}-*
# Without a Postgres server, no step can use the development database.
touch "$FAKE_HOME/fail-postgres"
run
grep -q 'failed: gate cover-be lighthouse\.' "$OUT/summary.txt" || fail "a step passed without its Postgres server"
grep -qE '^(gate|cover-be|lighthouse) ' "$RAN" && fail "a step ran without its Postgres server"
rm "$FAKE_HOME/fail-postgres"
run
[[ "$(published)" == "main3 main3 main3 main3 main3 main3 " ]] || fail "the next run did not publish: $(published)"
[[ "$RC" -eq 0 && "$(ran)" == "$ALL" ]] || fail "the start after a failed run ran: $(ran)"
echo "  ok"

# The page cannot show the results, so the run must fail.
mv "$REPO/scripts/report-summary.html" "$TMP/page.html"
before="$(state)"
run
[[ "$RC" -ne 0 ]] || fail "a run without a page passed"
grep -q 'does not have the result of: update\.' "$OUT/summary.txt" || fail "the summary does not name the step without a result"
mv "$TMP/page.html" "$REPO/scripts/report-summary.html"
before="$(state)"

# A damaged history does not fail the run, and the summary has the reason.
rm "$REPO"/reports/reports.db*
echo garbage >"$REPO/reports/reports.db"
run
[[ "$RC" -eq 0 ]] || fail "a damaged history failed the run"
grep -q "File is not a database" "$OUT/summary.txt" || fail "the summary does not have the database error"
rm "$REPO/reports/reports.db"

# `main` moves during the reports. The mutation run then tests the new one.
echo "main3b" >"$TMP/origin/marker"
git -C "$TMP/origin" commit -qam main3b
touch "$FAKE_HOME/move-main"
run
rm "$FAKE_HOME/move-main"
[[ "$RC" -eq 0 && "$(page gate .status)" == "old" ]] || fail "the page went back to an older main"
[[ "$(page gate .commit)" == "$(git -C "$TMP/origin" rev-parse main~1)" ]] || fail "the gate has the wrong commit"
run
[[ "$RC" -eq 0 && "$(ran)" == "$ALL" && "$(page gate .status)" == "passed" ]] || fail "the reports did not follow the moved main"

# `main` moves after the mutation run. The update then reads the new one.
touch "$FAKE_HOME/move-main-late"
run
rm "$FAKE_HOME/move-main-late"
[[ "$RC" -eq 0 && "$(page update .commit)" == "$(git -C "$TMP/origin" rev-parse main)" ]] || fail "the update has the wrong commit"
[[ "$(page gate .status)" == "old" ]] || fail "the reports of the older main are not old"

echo "4/5 start checks: root, no Docker start or no network exits with a message; no step runs"
echo "main4" >"$TMP/origin/marker"
git -C "$TMP/origin" commit -qam main4
# $1 = the expected message.
check_refused() {
  run
  [[ "$RC" -ne 0 && "$(ran)" == "" ]] || fail "the run started; expected: $1"
  grep -q "$1" "$TMP/run.out" || fail "no clear message; expected: $1"
}
printf '#!/bin/sh\necho 0\n' >"$BIN/id"
chmod +x "$BIN/id"
check_refused "do not run it as root"
rm "$BIN/id"
rm "$FAKE_HOME/docker-up"
touch "$FAKE_HOME/fail-docker"
check_refused "Docker Desktop did not start"
rm "$FAKE_HOME/fail-docker"
touch "$FAKE_HOME/docker-up"
mv "$TMP/origin" "$TMP/offline"
check_refused "cannot read main from .*/origin"
mv "$TMP/offline" "$TMP/origin"
echo "  ok"

# Starts a run in the background and waits for its first step. Sets PID.
start_slow() {
  touch "$FAKE_HOME/slow"
  : >"$RAN"
  env -i HOME="$FAKE_HOME" "$REPO/scripts/scheduled-run.sh" >"$TMP/first.out" 2>&1 &
  PID=$!
  for _ in $(seq 60); do [[ -s "$RAN" ]] && break; sleep 0.5; done
  [[ -s "$RAN" ]] || fail "the slow run did not start"
  rm "$FAKE_HOME/slow"
}
start_refused() {
  if env -i HOME="$FAKE_HOME" "$REPO/scripts/scheduled-run.sh" >"$TMP/run.out" 2>&1; then RC=0; else RC=$?; fi
  [[ "$RC" -ne 0 ]] || fail "$1"
  grep -q "already in progress" "$TMP/run.out" || fail "$1"
}

echo "5/5 one run at a time: a second start exits; SIGTERM stops the step"
start_slow
start_refused "a second start did not exit"
wait "$PID" || fail "the second start disturbed the first run"
PID=""
[[ "$(ran)" == "$ALL" ]] || fail "the first run did not finish"

echo "main5" >"$TMP/origin/marker"
git -C "$TMP/origin" commit -qam main5
start_slow
kill -TERM "$PID"
if wait "$PID"; then fail "a stopped run passed"; fi
PID=""
grep -q "stopped during geiger" "$OUT/summary.txt" || fail "the summary does not name the stopped step"
[[ "$(page geiger .status)" == "failed" ]] || fail "the page does not mark the stopped step"
[[ "$(history geiger)" == *"failed " ]] || fail "the history does not have the stopped step"
sleep 5
grep -q finished "$RAN" && fail "the step of the stopped run did not stop"
[[ "$(ran)" == "geiger-report " ]] || fail "a stopped run started the next step"

# A `cgs mutation` by hand uses the same checkout.
exec 7>"$REPO/.checkout/mutation.lock"
lockf -s -t 0 7
start_refused "the run used the checkout during a mutation run"
exec 7>&-
run
[[ "$RC" -eq 0 && "$(ran)" == "$ALL" ]] || fail "the next start did not run"
echo "  ok"
echo "PASS"
