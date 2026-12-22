#!/usr/bin/env bash
#
# Dead-code and complexity report (#332, #338, spec #343, ADR-0035).
# REPORT-ONLY: a finding never fails the run. A tool error does.
#
#   scripts/fallow-report.sh frontend   # fallow dead-code + fallow health --complexity
#   scripts/fallow-report.sh backend    # cargo fallow --only deps + cargo fallow complexity
#
# Both tools exit 0 when clean, 1 on findings, and 2 on an error (bad config,
# unreadable manifest). This script passes on 0 or 1 if the output holds the
# report header, and fails otherwise. A tool that is not installed also fails.
#
# Local only (#442). The report goes to stdout. Install the pinned tools with
# scripts/fallow-install.sh. The front-end needs `bun install` first: fallow
# reads node_modules. Test: scripts/fallow-report.test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
side="${1:-}"
failed=0

# $1 = report title, $2 = the report header (a regex), rest = the command.
# Prints the report.
report() {
  local title="$1" header="$2"; shift 2
  local text rc
  if text="$("$@" 2>&1)"; then rc=0; else rc=$?; fi
  if [[ "$rc" -gt 1 ]] || ! grep -qE "$header" <<<"$text"; then
    echo "fallow-report.sh: $title: the tool failed or wrote no report (exit $rc)." >&2
    echo "$text" >&2
    failed=1
    return
  fi
  printf '%s\n\n' "$text"
}

# cargo-fallow has no Markdown output; wrap its text in a code block.
cargo_fallow_md() {
  local title="$1"; shift
  local text rc
  if text="$("$@" 2>&1)"; then rc=0; else rc=$?; fi
  printf '## %s\n\n```text\n%s\n```\n' "$title" "$text"
  return "$rc"
}

case "$side" in
  frontend)
    cd "$ROOT/frontend"
    report "fallow dead-code" "^## Fallow" fallow dead-code --format github-summary
    report "fallow health" "^## Fallow" fallow health --complexity --format github-summary
    ;;
  backend)
    cd "$ROOT/backend"
    report "cargo fallow deps" "^cargo fallow " cargo_fallow_md "cargo-fallow: unused dependencies" \
      cargo fallow --only deps
    report "cargo fallow complexity" "^cargo fallow " cargo_fallow_md "cargo-fallow: complexity" \
      cargo fallow complexity
    ;;
  *)
    echo "usage: scripts/fallow-report.sh <frontend|backend>" >&2
    exit 2
    ;;
esac

exit "$failed"
