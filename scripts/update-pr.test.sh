#!/usr/bin/env bash
#
# Test for the dependency update (#444, ADR-0035). Proves the properties that the
# root `cgs update` depends on:
#   1. New versions — one commit on `main` with both lockfiles and the SBOM. The
#      gate reads that commit, with its own Postgres server. Then a PR opens.
#   2. Open PR — a second run starts no update and opens no second PR. A branch
#      that another machine pushes during the gate stays.
#   3. No new version — no gate and no PR; exit 0.
#   4. Failed gate — nothing is pushed, no PR opens, and the run fails.
#   5. Port in use — the run stops with a message; the server keeps running.
#   6. Locks — it does not start during a run that uses the same checkout.
#   7. Stopped run — SIGTERM to its process group removes the container. The next
#      run also removes one that a SIGKILL left, even if there is no new version.
#   8. bun pin — the three pins get the newest version that is old enough, is not a
#      new major version, and exists as `bun`, `@types/bun` and an image.
#      If the installed bun cannot run it, the pins stay and the update continues.
# After each run, the working tree is unchanged and no container stays.
#
# The scripts run in a temporary repo with stub gate, SBOM, cgs, gh, npm and bun
# commands, and a stub `docker manifest`.
# Git, Docker and the lock are real. Needs macOS, Docker, python3 and a free
# port 3000, 3443 and 8080. Local only, like the run itself.
#   scripts/update-pr.test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export TMP
TMP="$(cd "$(mktemp -d)" && pwd -P)"
REPO="$TMP/repo"
LABEL="update-checkout=$REPO/.checkout/main"
SERVER=""

cleanup() {
  [[ -z "$SERVER" ]] || kill "$SERVER" 2>/dev/null || true
  docker ps -aq --filter "label=$LABEL" | xargs -r docker rm -fv >/dev/null
  rm -rf "$TMP"
}
trap cleanup EXIT

fail() { echo "FAIL: $1 (rc=${RC:-})." >&2; cat "$TMP"/*.out "$TMP/log" >&2 || true; exit 1; }

# -- Stub tools. Files in $TMP control them: `version` is the newest version,
# `pr` is the open PR, and `fail-gate` and `slow-gate` change the gate.
mkdir -p "$TMP/bin"
cat >"$TMP/bin/cgs" <<'STUB'
#!/usr/bin/env bash
[[ "$*" == "update" ]] || exit 9
echo "update $(basename "$PWD")" >>"$TMP/log"
cp "$TMP/version" lockfile
STUB
cat >"$TMP/bin/gh" <<'STUB'
#!/usr/bin/env bash
case "$1 $2" in
  "pr list") cat "$TMP/pr" 2>/dev/null || true ;;
  "pr create") echo "$*" >>"$TMP/log"; echo "https://example.test/pull/1" | tee "$TMP/pr" ;;
  *) exit 9 ;;
esac
STUB
# `bun-versions` and `types-versions`: one `<version> <age in days>` on each line.
cat >"$TMP/bin/npm" <<'STUB'
#!/usr/bin/env bash
case "$*" in
  "view bun time versions --json") file=bun-versions ;;
  "view @types/bun time versions --json") file=types-versions ;;
  *) exit 9 ;;
esac
jq -Rn '[inputs | split(" ")] | {versions: map(.[0]), time: (map({(.[0]): (now - (.[1] | tonumber) * 86400 | todate | sub("Z$"; ".123Z"))}) | add)}' "$TMP/$file"
STUB
# As the Vite+ shim: the version of the pin. With `system-bun`, always that version.
cat >"$TMP/bin/bun" <<'STUB'
#!/usr/bin/env bash
[[ "$*" == "--version" ]] || exit 9
cat "$TMP/system-bun" 2>/dev/null || jq -r '.packageManager | ltrimstr("bun@")' package.json
STUB
REAL_DOCKER="$(command -v docker)"
export REAL_DOCKER
cat >"$TMP/bin/docker" <<'STUB'
#!/usr/bin/env bash
[[ "$1" == manifest ]] || exec "$REAL_DOCKER" "$@"
[[ ! -e "$TMP/no-image" ]]
STUB
echo "1.4.5 30" | tee "$TMP/bun-versions" >"$TMP/types-versions"
chmod +x "$TMP"/bin/*
export PATH="$TMP/bin:$PATH"

export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
git init -q -b main "$TMP/seed"
mkdir -p "$TMP"/seed/{backend,frontend,scripts}
cp "$ROOT"/scripts/{update-pr,bun-pin,main-checkout,test-postgres}.sh "$TMP/seed/scripts/"
cp "$ROOT/backend/Scripts.toml" "$TMP/seed/backend/"
cat >"$TMP/seed/frontend/package.json" <<'JSON'
{
	"devDependencies": {
		"@types/bun": "1.4.5"
	},
	"packageManager": "bun@1.4.5"
}
JSON
echo "minimumReleaseAge = 86400" >"$TMP/seed/frontend/bunfig.toml"
echo "FROM oven/bun:1.4.5 AS bun" >"$TMP/seed/frontend/Dockerfile"
printf '/reports/\n/.checkout/\n' >"$TMP/seed/.gitignore"
echo 1 | tee "$TMP/version" "$TMP"/seed/{backend,frontend}/lockfile >"$TMP/seed/sbom.cdx.json"
echo main >"$TMP/seed/marker"
cat >"$TMP/seed/scripts/sbom.sh" <<'STUB'
#!/usr/bin/env bash
cd "$(dirname "$0")/.."
[[ "$1" == "write" ]] && cp backend/lockfile sbom.cdx.json
STUB
cat >"$TMP/seed/scripts/gate.sh" <<'STUB'
#!/usr/bin/env bash
cd "$(dirname "$0")/.."
echo "gate marker=$(cat marker) port=${PGPORT:-none} dirty=$(git status --porcelain | wc -l | tr -d ' ') commits=$(git rev-list --count origin/main..HEAD)" >>"$TMP/log"
[[ ! -e "$TMP/slow-gate" ]] || sleep 30
[[ ! -e "$TMP/other-push" ]] || git push -q -f origin origin/main:refs/heads/deps/update
[[ ! -e "$TMP/fail-gate" ]]
STUB
chmod +x "$TMP"/seed/scripts/*.sh
git -C "$TMP/seed" add -A
git -C "$TMP/seed" commit -qm init
git clone -q --bare "$TMP/seed" "$TMP/origin"

# The maintainer's working tree: another branch, with changes.
git clone -q "$TMP/origin" "$REPO"
git -C "$REPO" switch -qc feature
echo dirty >"$REPO/marker"
echo untracked >"$REPO/frontend/new.ts"
state() { git -C "$REPO" status --porcelain --branch; git -C "$REPO" rev-parse HEAD; git -C "$REPO" diff; cat "$REPO/.git/config"; }
before="$(state)"

containers() { docker ps -aq --filter "label=$LABEL"; }
check_clean() {
  [[ -z "$(containers)" ]] || fail "a container of the run stayed"
  [[ "$(state)" == "$before" ]] || fail "the working tree changed"
}
# Sets RC. The output is in $TMP/run.out.
run() {
  : >"$TMP/log"
  if "$REPO/scripts/update-pr.sh" >"$TMP/run.out" 2>&1; then RC=0; else RC=$?; fi
  check_clean
}
ran() { grep -q "^$1" "$TMP/log"; }
pushed() { git -C "$TMP/origin" rev-parse --verify -q "refs/heads/deps/update" || echo none; }

echo "1/8 new versions: the gate reads one commit on main, then a PR opens"
echo 2 >"$TMP/version"
run
[[ "$RC" -eq 0 ]] || fail "the run failed"
grep -q '^gate marker=main .*dirty=0 commits=1$' "$TMP/log" || fail "the gate did not read the committed update of main"
ran 'gate .*port=\(none\|5432\) ' && fail "the gate used the development database"
[[ "$(git -C "$TMP/origin" diff --name-only main deps/update | tr '\n' ' ')" == "backend/lockfile frontend/lockfile sbom.cdx.json " ]] ||
  fail "the branch holds the wrong files"
[[ "$(grep -c '^pr create' "$TMP/log")" -eq 1 ]] || fail "not one PR"
grep -q -- '--head deps/update' "$TMP/log" || fail "the PR is for another branch"
echo "  ok"

echo "2/8 open PR: a second run opens no second PR and keeps the branch"
branch="$(pushed)"
echo 3 >"$TMP/version"
run
[[ "$RC" -eq 0 && ! -s "$TMP/log" ]] || fail "the run did not stop at the open PR"
[[ "$(pushed)" == "$branch" ]] || fail "the run changed the branch of the open PR"
# After the PR closes, the old branch does not stop the next update.
rm "$TMP/pr"
run
[[ "$RC" -eq 0 && "$(pushed)" != "$branch" ]] || fail "an old branch stopped the update"
ran 'pr create' || fail "no PR after the last one closed"
rm "$TMP/pr"
touch "$TMP/other-push"
run
[[ "$RC" -ne 0 && "$(pushed)" == "$(git -C "$TMP/origin" rev-parse main)" ]] || fail "the run replaced the push of another machine"
ran 'pr create' && fail "a refused push opened a PR"
rm "$TMP/other-push"
echo "  ok"

echo "3/8 no new version: no gate and no PR; exit 0"
echo 1 >"$TMP/version"
# A container that a run with SIGKILL left. `run` checks that it is gone.
"$ROOT/scripts/test-postgres.sh" start "$LABEL" >/dev/null
run
[[ "$RC" -eq 0 ]] || fail "the run failed"
{ ran 'update frontend' && ran 'update backend'; } || fail "the run did not look for updates"
{ ran gate || ran pr; } && fail "a run with no new version did more"
echo "  ok"

echo "4/8 failed gate: no push and no PR; the run fails"
git -C "$TMP/origin" update-ref -d refs/heads/deps/update
echo 4 >"$TMP/version"
touch "$TMP/fail-gate"
run
[[ "$RC" -ne 0 ]] || fail "a failed gate passed"
ran gate || fail "the gate did not run"
ran pr && fail "a failed gate opened a PR"
[[ "$(pushed)" == "none" ]] || fail "a failed gate pushed the branch"
rm "$TMP/fail-gate"
echo "  ok"

echo "5/8 port in use: the run stops with a message; the server keeps running"
python3 -m http.server 3000 --bind 127.0.0.1 >/dev/null 2>&1 &
SERVER=$!
for _ in $(seq 40); do lsof -ti tcp:3000 -sTCP:LISTEN >/dev/null && break; sleep 0.25; done
run
[[ "$RC" -ne 0 ]] || fail "the run passed with a port in use"
grep -q 'port 3000 is in use' "$TMP/run.out" || fail "no clear message"
{ ran gate || ran pr; } && fail "the run continued with a port in use"
kill -0 "$SERVER" || fail "the run stopped a server that it did not start"
kill "$SERVER"
wait "$SERVER" 2>/dev/null || true
SERVER=""
echo "  ok"

echo "6/8 locks: no start while another run uses the checkout"
exec 7>"$REPO/.checkout/mutation.lock"
lockf -s -t 0 7
run
[[ "$RC" -ne 0 && ! -s "$TMP/log" ]] || fail "the run used a checkout that is in use"
grep -q 'already in progress' "$TMP/run.out" || fail "no clear message"
exec 7>&-
echo "  ok"

echo "7/8 stopped run: SIGTERM removes the container; the next run passes"
touch "$TMP/slow-gate"
: >"$TMP/log"
set -m
"$REPO/scripts/update-pr.sh" >"$TMP/run.out" 2>&1 &
PID=$!
set +m
for _ in $(seq 120); do ran gate && break; sleep 0.5; done
ran gate || fail "the slow run did not start"
[[ -n "$(containers)" ]] || fail "the slow run has no container"
kill -TERM -- "-$PID"
if wait "$PID"; then fail "a stopped run passed"; fi
check_clean
ran pr && fail "a stopped run opened a PR"
rm "$TMP/slow-gate"
run
{ [[ "$RC" -eq 0 ]] && ran 'pr create'; } || fail "the next run did not pass"
echo "  ok"

echo "8/8 bun pin: the three pins get the newest usable version"
rm "$TMP/pr"
echo 1 >"$TMP/version"
# 1.10.0 is newer than 1.9.0. The others: no @types/bun, too new, canary, major.
printf '%s\n' "1.4.5 30" "1.9.0 9" "1.10.0 5" "1.11.0 4" "1.12.0 0.5" "1.13.0-canary.1 3" "2.0.0 3" >"$TMP/bun-versions"
grep -v '^1.11.0' "$TMP/bun-versions" >"$TMP/types-versions"
touch "$TMP/no-image"
run
[[ "$RC" -eq 0 ]] || fail "a missing image failed the run"
ran gate && fail "the pin changed without an image"
rm "$TMP/no-image"
# A system bun without the shim: the packages still get their update.
echo 1.4.5 >"$TMP/system-bun"
echo 5 >"$TMP/version"
run
{ [[ "$RC" -eq 0 ]] && ran 'pr create'; } || fail "a system bun stopped the package update"
git -C "$TMP/origin" diff --name-only main deps/update | grep -qE 'package.json|Dockerfile' && fail "the pin changed, but the old bun runs"
grep -q "vp env on bun" "$TMP/run.out" || fail "no clear message"
rm "$TMP/system-bun" "$TMP/pr"
echo 1 >"$TMP/version"
run
{ [[ "$RC" -eq 0 ]] && ran 'pr create'; } || fail "a new bun opened no PR"
[[ "$(git -C "$TMP/origin" diff main deps/update | grep '^+[^+]' | tr -d '\t')" == \
  '+FROM oven/bun:1.10.0 AS bun
+"@types/bun": "1.10.0"
+"packageManager": "bun@1.10.0"' ]] || fail "wrong bun pins"
echo "  ok"
echo "PASS"
