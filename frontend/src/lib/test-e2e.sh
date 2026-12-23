#!/bin/bash

# End-to-End test helper script
# Starts the Back-End server (release), the Front-End server and the HTTPS edge
# (Caddy, ADR-0034), runs Playwright against https://localhost:3443, then stops
# all three. Assumes Postgres is running (see `cgs db`); a cold release
# compile can be slow, so run `cgs release` first if the back-end times out below.
# It refuses to reuse a running back-end (#129): each back-end start rebuilds the
# DB from the seed, so each run starts from the seed counts the specs check.

# Exit on error
set -e

BE_PID=""       # launcher subshell (cgs/cargo), set only if we start the back-end
BE_STARTED=""   # "1" only if THIS script started the back-end (so we own teardown)
FE_PID=""
EDGE_PID=""
# The edge's local CA (scripts/caddy.sh); the probes verify TLS against it.
EDGE_CA="../.caddy/pki/authorities/local/root.crt"

# True if $1 is $BE_PID or one of its descendants. Walks the parent chain with
# `ps`, so it must be called while the launcher is still alive — once it exits,
# the web-server reparents to init and the link back to $BE_PID is lost.
owned_by_launcher() {
  local pid=$1 hops=0
  [ -n "$BE_PID" ] || return 1
  while [ -n "$pid" ] && [ "$pid" -gt 1 ] 2>/dev/null; do
    [ "$pid" = "$BE_PID" ] && return 0
    pid=$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d '[:space:]')
    hops=$((hops + 1))
    [ $hops -ge 20 ] && break
  done
  return 1
}

# Trap to ensure the servers this script started are cleaned up on exit.
cleanup() {
  if [ -n "$EDGE_PID" ]; then
    echo "Stopping HTTPS edge (PID: $EDGE_PID)..."
    kill "$EDGE_PID" 2>/dev/null || true
  fi
  if [ -n "$FE_PID" ]; then
    echo "Stopping Front-End (PID: $FE_PID)..."
    kill "$FE_PID" 2>/dev/null || true
  fi
  if [ "$BE_STARTED" = "1" ]; then
    echo "Stopping Back-End..."
    # `cgs start` runs `cargo run`, which spawns the web-server as a grandchild;
    # killing the launcher alone leaks it, so also kill whatever holds :8080 --
    # but only if that listener is ours. If our back-end never bound the port
    # (or already died), :8080 may belong to an unrelated dev/CI service that we
    # must not touch. Resolve ownership BEFORE killing the launcher, while the
    # parent chain still reaches $BE_PID.
    local pid our_listeners=""
    for pid in $(lsof -ti tcp:8080 -sTCP:LISTEN 2>/dev/null || true); do
      if owned_by_launcher "$pid"; then
        our_listeners="$our_listeners $pid"
      else
        echo "  Leaving PID $pid on :8080 alone (not started by this script)."
      fi
    done
    [ -n "$BE_PID" ] && kill "$BE_PID" 2>/dev/null || true
    [ -n "$our_listeners" ] && kill $our_listeners 2>/dev/null || true
    # Reap the launcher so its SIGTERM exit status is not surfaced as an error.
    [ -n "$BE_PID" ] && wait "$BE_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT

# Readiness probe: the RPC endpoint returns HTTP 401 with a NO_AUTH error body
# for an unauthenticated request once the back-end is up.
be_ready() {
  local resp code body
  resp=$(curl -s -w "\n%{http_code}" -X POST http://localhost:8080/api/rpc \
    -H "Content-Type: application/json" \
    -d '{"jsonrpc":"2.0","id":1,"method":"test","params":{}}') || return 1
  code=$(echo "$resp" | tail -n1)
  body=$(echo "$resp" | head -n1)
  [ "$code" = "401" ] && echo "$body" | grep -q "NO_AUTH"
}

# Refuse a running back-end (#129): its DB may hold counts that differ from the
# seed (a Like click in manual use, or an earlier run), and the specs check the
# seed counts. Also refuse any other listener on :8080, which our back-end
# could not bind. Neither is ours, so the cleanup trap leaves it running.
if be_ready || [ -n "$(lsof -ti tcp:8080 -sTCP:LISTEN 2>/dev/null || true)" ]; then
  echo "Error: a server is already listening on :8080." >&2
  echo "  Stop it, then run the e2e tests again. Each run starts its own back-end," >&2
  echo "  which rebuilds the DB from the seed." >&2
  exit 1
fi

# Refuse another listener on :3000 or :3443, which our front-end or edge could not
# bind (for example a running `cgs dev`). The tests would then read that server.
for port in 3000 3443; do
  if [ -n "$(lsof -ti "tcp:$port" -sTCP:LISTEN 2>/dev/null || true)" ]; then
    echo "Error: a server is already listening on :$port. Stop it, then run the e2e tests again." >&2
    exit 1
  fi
done

# Our back-end is quiet by default (it logs at debug via .cargo/config.toml,
# which is noisy under Playwright). Override the level per run, e.g.
# `E2E_RUST_LOG=debug vpr test:e2e`.
# The web-server logs to stdout (kept visible); cargo/cgs build output and the
# SIGTERM "failure" it prints when we stop it go to stderr -> a log file, so
# they don't clutter the e2e run. Inspect the file if the back-end misbehaves.
BE_ERR_LOG="reports/e2e-backend.stderr.log"
mkdir -p reports
echo "Starting Back-End server (release, RUST_LOG=${E2E_RUST_LOG:-warn}; build log -> $BE_ERR_LOG)..."
(cd ../backend && RUST_LOG="${E2E_RUST_LOG:-warn}" cgs start) 2>"$BE_ERR_LOG" &
BE_PID=$!
BE_STARTED=1

# Wait for the Back-End to be ready (with timeout)
echo "Waiting for Back-End server to be ready..."
BE_MAX_ATTEMPTS=240  # 120 seconds (240 * 0.5s) — allows for a release compile
BE_ATTEMPT=0
until be_ready; do
  BE_ATTEMPT=$((BE_ATTEMPT + 1))
  if [ $BE_ATTEMPT -ge $BE_MAX_ATTEMPTS ]; then
    echo "Back-End server failed to start within 120 seconds. Last stderr:"
    tail -n 20 "$BE_ERR_LOG" 2>/dev/null || true
    exit 1
  fi
  sleep 0.5
done
echo "Back-End server OK: RPC unauthenticated request returned HTTP 401 with NO_AUTH"
echo

# Create project release build
echo "Creating project release build..."
vp build

# Start Front-End server in the background
echo "Starting Front-End server..."
node dist/server/node.js &
FE_PID=$!

# Wait for the Front-End to be ready (with timeout)
echo "Waiting for Front-End server to be ready..."
MAX_ATTEMPTS=60  # 30 seconds (60 * 0.5s)
ATTEMPT=0
while ! curl -s http://localhost:3000 > /dev/null; do
  ATTEMPT=$((ATTEMPT + 1))
  if [ $ATTEMPT -ge $MAX_ATTEMPTS ]; then
    echo "Front-End server failed to start within 30 seconds"
    exit 1
  fi
  sleep 0.5
done

# Start the HTTPS edge. caddy.sh execs Caddy, so $EDGE_PID is Caddy itself.
EDGE_ERR_LOG="reports/e2e-edge.stderr.log"
echo "Starting HTTPS edge (log -> $EDGE_ERR_LOG)..."
../scripts/caddy.sh run 2>"$EDGE_ERR_LOG" &
EDGE_PID=$!

# Wait for the edge: the page and the back-end, over verified TLS (with timeout).
edge_ready() {
  [ -f "$EDGE_CA" ] || return 1
  curl -sf --cacert "$EDGE_CA" https://localhost:3443/ > /dev/null || return 1
  curl -s --cacert "$EDGE_CA" -X POST https://localhost:3443/api/rpc \
    -H "Content-Type: application/json" \
    -d '{"jsonrpc":"2.0","id":1,"method":"test","params":{}}' | grep -q "NO_AUTH"
}
echo "Waiting for HTTPS edge to be ready..."
ATTEMPT=0
until edge_ready; do
  ATTEMPT=$((ATTEMPT + 1))
  if [ $ATTEMPT -ge 60 ]; then
    echo "HTTPS edge failed to start within 30 seconds. Last stderr:"
    tail -n 20 "$EDGE_ERR_LOG" 2>/dev/null || true
    exit 1
  fi
  sleep 0.5
done
echo "HTTPS edge OK: https://localhost:3443 serves the page and routes /api to the back-end"

echo
echo "Servers ready, running tests..."
echo
echo "Command: vpx playwright test $@"

# Run Playwright tests
vpx playwright test "$@"

# Store test exit code
TEST_EXIT=$?

# Cleanup happens automatically via trap
exit $TEST_EXIT
