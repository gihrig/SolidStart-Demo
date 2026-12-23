#!/usr/bin/env bash
#
# Test for the local scheduled run (#443, ADR-0035). Proves the properties that
# `cgs scheduled` depends on:
#   1. Bare start — with `env -i`, each step runs on `main` and has a log. If
#      Docker is not running, the run starts it.
#   2. Unchanged main — a second start runs only the update. A new commit runs
#      each step.
#   3. Failed step — the other steps run, the run fails, and the summary names
#      the step. The next start tries again.
#   4. Start checks — as root, if Docker does not start or without the network,
#      it exits with a clear message and runs no step.
#   5. One at a time — a second start exits, also during a `cgs mutation` by
#      hand. SIGTERM stops the running step.
# After each run, the working tree is unchanged.
#
# The scripts run in a temporary repo and a temporary home folder with stub
# tools and stub recipe scripts. Git, cgs, Scripts.toml and the locks are real.
# Needs macOS and cgs. Local only, like the run itself.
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
desktop) [ ! -e "$HOME/fail-docker" ] && touch "$HOME/docker-up" && { sleep 60 & } ;;
esac
STUB
printf '#!/bin/sh\nexit 0\n' >"$BIN/bun"
chmod +x "$BIN"/{docker,bun}

# A stub recipe script logs its name, its argument and the version it tests.
# If $HOME/fail-<name> exists, it fails. If $HOME/slow exists, it takes 4 s.
export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
git init -q -b main "$TMP/origin"
mkdir -p "$TMP"/origin/{backend,frontend,scripts}
cp "$ROOT/Scripts.toml" "$TMP/origin/"
cp "$ROOT/backend/Scripts.toml" "$TMP/origin/backend/"
cp "$ROOT"/scripts/{scheduled-run,main-checkout}.sh "$TMP/origin/scripts/"
for name in mutation geiger-report fallow-report update-pr; do
  cat >"$TMP/origin/scripts/$name.sh" <<'STUB'
#!/usr/bin/env bash
name="$(basename "$0" .sh)${1:+-$1}"
echo "$name $(cat "$(dirname "$0")/../marker")" >>"$HOME/ran"
echo "report of $name"
[[ ! -e "$HOME/slow" ]] || { sleep 4; echo "$name finished" >>"$HOME/ran"; }
[[ ! -e "$HOME/fail-$name" ]]
STUB
  chmod +x "$TMP/origin/scripts/$name.sh"
done
printf '/reports/\n/.checkout/\n' >"$TMP/origin/.gitignore"
echo "main" | tee "$TMP/origin/marker" >"$TMP/origin/frontend/a.ts"
git -C "$TMP/origin" add -A
git -C "$TMP/origin" commit -qm init

# The maintainer's working tree: another branch, with changes.
git clone -q "$TMP/origin" "$REPO"
git -C "$REPO" switch -qc feature
echo "dirty" >"$REPO/marker"
echo "untracked" >"$REPO/frontend/new.ts"
state() { git -C "$REPO" status --porcelain --branch; git -C "$REPO" rev-parse HEAD; git -C "$REPO" diff; cat "$REPO/frontend/new.ts"; cat "$REPO/.git/config"; }
before="$(state)"

# Sets RC. The output is in $TMP/run.out.
run() {
  : >"$RAN"
  if env -i HOME="$FAKE_HOME" "$REPO/scripts/scheduled-run.sh" >"$TMP/run.out" 2>&1; then RC=0; else RC=$?; fi
  [[ "$(state)" == "$before" ]] || fail "the working tree changed"
}
# The stub scripts that ran, as one line. The mutation and update stubs run from
# the working tree: the real ones make their own checkout.
ran() { sed '/ finished$/d; s/ .*//' "$RAN" | sort | tr '\n' ' '; }
ALL="fallow-report-backend fallow-report-frontend geiger-report mutation update-pr "

echo "1/5 bare start: Docker starts; each step runs with env -i, on main, and has a log"
run
[[ "$RC" -eq 0 ]] || fail "the run failed"
grep -q "Starting Docker Desktop" "$OUT/summary.txt" || fail "the summary does not tell that Docker started"
[[ "$(ran)" == "$ALL" ]] || fail "wrong steps: $(ran)"
grep -vE '^(mutation|update-pr) ' "$RAN" | grep -q dirty && fail "a report read the working tree"
for name in mutation geiger-report fallow-report-frontend fallow-report-backend update-pr; do
  grep -qrx "report of $name" "$OUT" || fail "no log of $name"
done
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
echo "  ok"

echo "3/5 failed step: the others run, the run fails and names it, and is not the last run"
echo "main3" >"$TMP/origin/marker"
git -C "$TMP/origin" commit -qam main3
touch "$FAKE_HOME/fail-geiger-report" "$FAKE_HOME/fail-mutation"
run
[[ "$RC" -ne 0 ]] || fail "a failed step did not fail the run"
[[ "$(ran)" == "$ALL" ]] || fail "a failed step stopped the others: $(ran)"
grep -q 'failed: geiger mutation\.' "$OUT/summary.txt" || fail "the summary does not name each failed step"
rm "$FAKE_HOME"/fail-*
run
[[ "$RC" -eq 0 && "$(ran)" == "$ALL" ]] || fail "the start after a failed run ran: $(ran)"
echo "  ok"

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
