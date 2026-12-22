#!/usr/bin/env bash
#
# Release-binary check (#141, ADR-0022): build the shipped web-server binary with
# its dependency list embedded, then prove that the binary carries the list.
#
# It reads the marker, not the exit code: `cargo audit bin` also exits non-zero
# on an advisory, which is the cargo-audit gate's concern. The sed strips ANSI
# colors: CARGO_TERM_COLOR=always puts a color reset inside the marker.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../backend"
cargo auditable build --locked --release -p web-server
report="$(cargo audit bin target/release/web-server 2>&1 | sed $'s/\x1b\\[[0-9;]*m//g')" || true
echo "$report"
if ! grep -q "Found 'cargo auditable' data" <<<"$report"; then
  echo "cargo-auditable-check: the release binary lacks embedded cargo-auditable data." >&2
  exit 1
fi
