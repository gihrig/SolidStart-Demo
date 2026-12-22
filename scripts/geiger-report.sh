#!/usr/bin/env bash
#
# Unsafe-code report for web-server and its dependencies (#141, #442, ADR-0022,
# ADR-0035). REPORT-ONLY: `unsafe` in a dependency never fails the run. A tool
# failure does.
#
# cargo-geiger exits 1 on a good run, because it counts build warnings as
# errors. So exit code 1 cannot show a failure. The report header ("Metric
# output format") does: no header means that no report was written. An exit code
# above 1 is a crash or a stopped run, also after the header.
#
# It builds in its own temporary folder. cargo-geiger reads each `.d` file in
# the target folder, and an old one in `backend/target` can name a crate that
# is no longer in the registry. The scan then stops with "NotFound" (#442).
#
# It runs from the web-server folder: cargo-geiger 0.14 rejects the virtual
# workspace manifest. `gen-key` is out of scope (see backend/README.md).
#
#   scripts/geiger-report.sh
#
# Test: scripts/geiger-report.test.sh
set -euo pipefail

# cargo-geiger pin. To bump: change it here, then install that version.
CARGO_GEIGER_VERSION="0.14.0"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ "$(cargo geiger --version 2>/dev/null)" != "cargo-geiger $CARGO_GEIGER_VERSION" ]]; then
  echo "geiger-report.sh: needs cargo-geiger $CARGO_GEIGER_VERSION:" \
    "cargo install cargo-geiger --version =$CARGO_GEIGER_VERSION --locked" >&2
  exit 1
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

cd "$ROOT/backend/crates/services/web-server"
rc=0
CARGO_TERM_COLOR=never CARGO_TARGET_DIR="$tmp/target" \
  cargo geiger >"$tmp/report" 2>"$tmp/log" || rc=$?

if [[ "$rc" -gt 1 ]] || ! grep -q "Metric output format" "$tmp/report"; then
  echo "geiger-report.sh: cargo-geiger failed or wrote no report (exit $rc). The end of its log:" >&2
  # The compiler's JSON artifact lines hide the error.
  { grep -v '^{"\$message_type"' "$tmp/log" || true; } | tail -n 20 >&2
  exit 1
fi
cat "$tmp/report"
