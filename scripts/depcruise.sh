#!/usr/bin/env bash
#
# Front-end import-cycle check with dependency-cruiser (#334, spec #343,
# ADR-0035). Config: frontend/.dependency-cruiser.cjs (`no-circular` only).
#
#   scripts/depcruise.sh guard    # BLOCKING: fails on a tool error, swc missing or unused, or 0 modules read
#   scripts/depcruise.sh report   # REPORT-ONLY: a cycle never fails it; a tool error does
#
# Why the guard: typescript@7.0.2 is outside dependency-cruiser's supported
# range. A broken parser can read 0 modules and exit 0 (#334), and a config
# without `parser: "swc"` still reads modules (#345), so both would pass in
# silence. The guard makes each one a failure.
#
# DEPCRUISE_CONFIG overrides the config path (relative to frontend/); the
# test (scripts/depcruise.test.sh) uses it. In CI ($GITHUB_STEP_SUMMARY set)
# the report also goes to the job summary. Needs `bun install` in frontend/;
# the guard also needs jq.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG="${DEPCRUISE_CONFIG:-.dependency-cruiser.cjs}"
PATHS=(src e2e)
cd "$ROOT/frontend"

# `bun --bun`: the depcruise bin starts with `#!/usr/bin/env node`; this runs
# it on bun, so no extra Node requirement (#329).
depcruise() { bun --bun node_modules/.bin/depcruise "${PATHS[@]}" --config "$CONFIG" "$@"; }

case "${1:-}" in
  guard)
    # Without jq the checks below read "none" and fail with a wrong cause.
    if ! command -v jq >/dev/null 2>&1; then
      echo "::error::depcruise guard: jq not found. Install it: brew install jq (macOS 15+ ships /usr/bin/jq)." >&2
      exit 1
    fi
    if ! bun --bun -e 'require.resolve("@swc/core")' >/dev/null 2>&1; then
      echo "::error::depcruise guard: @swc/core is missing; dependency-cruiser cannot parse TypeScript 7." >&2
      exit 1
    fi
    if json="$(depcruise --output-type json)"; then rc=0; else rc=$?; fi
    # A crash (bad config, unreadable file) prints no JSON summary. Report it
    # as a tool failure, not as a parser or module-count problem (#345).
    if ! jq -e '.summary' >/dev/null 2>&1 <<<"$json"; then
      echo "::error::depcruise guard: dependency-cruiser failed (exit $rc) and printed no summary." >&2
      exit 1
    fi
    # Installed is not used: without `parser: "swc"` dependency-cruiser still
    # reads modules, so check the parser the run used (#345).
    parser="$(jq -r '.summary.optionsUsed.parser // "none"' <<<"$json" 2>/dev/null || echo none)"
    if [[ "$parser" != "swc" ]]; then
      echo "::error::depcruise guard: the loaded config uses parser '$parser', not swc." >&2
      exit 1
    fi
    modules="$(jq -r '.summary.totalCruised // 0' <<<"$json" 2>/dev/null || echo 0)"
    if [[ "$modules" -eq 0 ]]; then
      echo "::error::depcruise guard: 0 modules read; the parser is not working." >&2
      exit 1
    fi
    echo "depcruise guard: swc in use, $modules modules read."
    ;;
  report)
    if text="$(depcruise --output-type err-long 2>&1)"; then rc=0; else rc=$?; fi
    echo "$text"
    if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
      printf '## dependency-cruiser: import cycles\n\n```text\n%s\n```\n' "$text" >>"$GITHUB_STEP_SUMMARY"
    fi
    # depcruise exits nonzero for each violation AND for a crash. A finished
    # run always ends with "... dependencies cruised"; a crash never does.
    if [[ "$rc" -ne 0 ]] && ! grep -q "dependencies cruised" <<<"$text"; then
      echo "depcruise.sh: dependency-cruiser failed (exit $rc)." >&2
      exit "$rc"
    fi
    exit 0
    ;;
  *)
    echo "usage: scripts/depcruise.sh <guard|report>" >&2
    exit 2
    ;;
esac
