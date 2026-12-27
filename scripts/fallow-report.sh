#!/usr/bin/env bash
#
# Dead-code, import-cycle, complexity and duplication report (#332, #338, #453,
# #457, #482, #483, spec #343, ADR-0035).
# REPORT-ONLY: a finding never fails the run. A tool error does.
#
#   scripts/fallow-report.sh frontend     # fallow dead-code + fallow health --complexity + fallow dupes
#   scripts/fallow-report.sh frontend-all # the same + score, coverage gaps, and the top 10 hotspots,
#                                         # change couplings and targets, for improvement work
#   scripts/fallow-report.sh backend      # cargo fallow --only deps + cargo fallow complexity
#   scripts/fallow-report.sh backend-all  # cargo fallow check: all its analyses, for improvement work
#
# Both tools exit 0 when clean, 1 on findings, and 2 on an error (bad config,
# unreadable manifest). `fallow dupes` exits 0 on findings too. This script
# passes on 0 or 1 if the output holds the report header, and fails otherwise.
# It also fails if the installed tool is not the version that
# scripts/fallow-install.sh pins.
#
# Local only (#442). The report goes to stdout. Install the pinned tools with
# scripts/fallow-install.sh. The front-end needs `bun install` first: fallow
# reads node_modules. Test: scripts/fallow-report.test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
side="${1:-}"
failed=0

# $1 = the pin's variable in fallow-install.sh, $2 = tool name, rest = the
# command that prints its version. Exits 1 if the pin is not installed.
need_pin() {
  local var="$1" tool="$2"; shift 2
  local pin
  pin="$(sed -n "s/^${var}=\"v\(.*\)\"\$/\1/p" "$ROOT/scripts/fallow-install.sh")"
  [[ "$("$@" 2>/dev/null)" == "$tool $pin" ]] && return
  echo "fallow-report.sh: needs $tool $pin on PATH: run \`cgs fallow:ins\` from the repo root." >&2
  exit 1
}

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
    need_pin FALLOW_VERSION fallow fallow --version
    cd "$ROOT/frontend"
    report "fallow dead-code" "^## Fallow" fallow dead-code --format github-summary
    report "fallow health" "^## Fallow" fallow health --complexity --format github-summary
    report "fallow dupes" "^## Fallow" fallow dupes --format github-summary
    ;;
  frontend-all)
    need_pin FALLOW_VERSION fallow fallow --version
    cd "$ROOT/frontend"
    report "fallow dead-code" "^## Fallow" fallow dead-code --format github-summary
    report "fallow health" "^## Fallow" fallow health --complexity --score --format github-summary
    report "fallow dupes" "^## Fallow" fallow dupes --format github-summary
    # No `--score` here: with it, fallow also prints the file scores, which use
    # CRAP (#338). `--coverage-gaps` reads imports, not line coverage.
    # `--top` limits the hotspots, change couplings and targets, not the gaps.
    report "fallow health targets" "^## Vital Signs" \
      fallow health --targets --hotspots --coverage-gaps --top 10 --format markdown
    ;;
  backend)
    need_pin CARGO_FALLOW_VERSION cargo-fallow cargo fallow --version
    cd "$ROOT/backend"
    report "cargo fallow deps" "^cargo fallow " cargo_fallow_md "cargo-fallow: unused dependencies" \
      cargo fallow --only deps
    report "cargo fallow complexity" "^cargo fallow " cargo_fallow_md "cargo-fallow: complexity" \
      cargo fallow complexity
    ;;
  backend-all)
    need_pin CARGO_FALLOW_VERSION cargo-fallow cargo fallow --version
    cd "$ROOT/backend"
    report "cargo fallow check" "^cargo fallow " cargo_fallow_md "cargo-fallow: all check analyses" \
      cargo fallow check
    ;;
  *)
    echo "usage: scripts/fallow-report.sh <frontend|frontend-all|backend|backend-all>" >&2
    exit 2
    ;;
esac

exit "$failed"
