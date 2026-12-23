#!/usr/bin/env bash
#
# Temporary Postgres servers for local runs (#441, #444, ADR-0035), so that no
# test touches the development database. The image is the pinned one of `cgs db`.
#
#   port="$(scripts/test-postgres.sh start <label>)"   # start one, wait, print its port
#   scripts/test-postgres.sh remove <label>            # remove each one with this label
#
# Set PGPORT to the port: the database URLs have no port, and sqlx then reads
# PGPORT. Needs Docker.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
usage() { echo "usage: scripts/test-postgres.sh <start|remove> <label>" >&2; exit 2; }
[[ $# -eq 2 ]] || usage
label="$2"

case "$1" in
  start)
    image="$(grep -oE 'postgres:[0-9.]+@sha256:[0-9a-f]{64}' "$ROOT/backend/Scripts.toml")"
    container="$(docker run --detach --rm --label "$label" -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=welcome "$image")"
    # Over TCP: the image's temporary init server listens only on its socket.
    for ((try = 0; ; try++)); do
      docker exec "$container" pg_isready --quiet --host 127.0.0.1 && break
      [[ "$try" -lt 60 ]] || { echo "test-postgres.sh: container $container is not ready after 60 s." >&2; exit 1; }
      sleep 1
    done
    port="$(docker port "$container" 5432/tcp)"
    echo "${port##*:}"
    ;;
  remove)
    ids="$(docker ps -aq --filter "label=$label")"
    # shellcheck disable=SC2086 # one word per id
    [[ -z "$ids" ]] || docker rm --force --volumes $ids >/dev/null
    ;;
  *) usage ;;
esac
