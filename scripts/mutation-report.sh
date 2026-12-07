#!/usr/bin/env bash
#
# Mutation testing report (#331, spec #343, ADR-0035). Daily scheduled CI,
# REPORT-ONLY for good: a surviving mutant never fails the run. A tool error
# does, so a crash shows red.
#
#   scripts/mutation-report.sh stryker              # front-end, src (#343, #345)
#   scripts/mutation-report.sh cargo-mutants <k/n>  # back-end, one shard
#   scripts/mutation-report.sh cargo-mutants-total <dir>
#                                                   # sum the shard outcomes in <dir>
#
# The score goes to the job summary ($GITHUB_STEP_SUMMARY) or, locally, to
# stdout. The full reports stay on disk for the CI artifact:
#   frontend/reports/mutation/  (index.html, mutation.json)
#   backend/mutants.out/        (outcomes.json, caught/missed/timeout.txt)
#
# Stryker runs in place (#319): run it only on a clean checkout.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="${GITHUB_STEP_SUMMARY:-/dev/stdout}"

# Score = detected / (detected + undetected), as Stryker and cargo-mutants
# define it. $1 = detected, $2 = undetected. Prints "n/a" when both are 0.
score() {
  local total=$(($1 + $2))
  if [[ "$total" -eq 0 ]]; then echo "n/a"; else awk -v d="$1" -v t="$total" 'BEGIN { printf "%.1f%%", 100 * d / t }'; fi
}

stryker() {
  cd "$ROOT/frontend"
  if [[ -n "$(git status --porcelain -- src)" ]]; then
    echo "mutation-report.sh: frontend/src has uncommitted changes; Stryker edits files in place." >&2
    exit 1
  fi
  # In-place mode can leave its per-worker setup files behind (#319).
  trap 'rm -f "$ROOT"/frontend/stryker-setup-*.js' EXIT
  local rc=0
  # In CI, Vitest adds its github-actions reporter, which appends a "Vitest
  # Test Report" of failed tests to the job summary on each run. Under Stryker
  # a failed test is a killed mutant, not a defect: turn that reporter off.
  GITHUB_ACTIONS=false node_modules/.bin/stryker run || rc=$?
  local json="reports/mutation/mutation.json"
  if [[ "$rc" -ne 0 || ! -s "$json" ]]; then
    echo "::error::Stryker failed (exit $rc) or wrote no report." >&2
    exit 1
  fi
  # Status counts over every mutant in every file.
  local counts
  counts="$(jq -r '[.files[].mutants[].status] | group_by(.) | map("\(.[0])=\(length)") | .[]' "$json")"
  local killed timeout survived nocov
  killed="$(grep -oE '^Killed=[0-9]+' <<<"$counts" | cut -d= -f2 || true)"
  timeout="$(grep -oE '^Timeout=[0-9]+' <<<"$counts" | cut -d= -f2 || true)"
  survived="$(grep -oE '^Survived=[0-9]+' <<<"$counts" | cut -d= -f2 || true)"
  nocov="$(grep -oE '^NoCoverage=[0-9]+' <<<"$counts" | cut -d= -f2 || true)"
  killed="${killed:-0}" timeout="${timeout:-0}" survived="${survived:-0}" nocov="${nocov:-0}"
  {
    echo "## Stryker mutation score (front-end, \`src\`)"
    echo
    echo "**Score: $(score $((killed + timeout)) $((survived + nocov)))** — report-only (ADR-0035)."
    echo
    echo "| Status | Count |"
    echo "| --- | ---: |"
    sed -E 's/^([^=]+)=([0-9]+)$/| \1 | \2 |/' <<<"$counts"
    echo
    echo "Full report: the \`stryker-report\` artifact (\`index.html\`)."
  } >>"$out"
}

# One shard. $1 = k/n. cargo-mutants exits 0 (all caught), 2 (missed
# mutants) or 3 (timeouts): each one is a report. Any other code (1 usage,
# 4 baseline failed, 70 software error) is a tool error.
cargo_mutants() {
  local shard="$1"
  cd "$ROOT/backend"
  local rc=0
  cargo mutants --shard "$shard" --sharding round-robin --output . || rc=$?
  local json="mutants.out/outcomes.json"
  if [[ ! "$rc" =~ ^(0|2|3)$ || ! -s "$json" ]]; then
    echo "::error::cargo-mutants failed (exit $rc) or wrote no report." >&2
    exit 1
  fi
  {
    echo "## cargo-mutants shard $shard"
    echo
    jq -r '"caught \(.caught) · missed \(.missed) · timeout \(.timeout) · unviable \(.unviable) · total \(.total_mutants)"' "$json"
  } >>"$out"
}

# Sum every shard's outcomes.json under $1 (the downloaded artifacts).
cargo_mutants_total() {
  local dir="$1" f
  local files=()
  # A read loop, not `mapfile`: macOS ships bash 3.2.
  while IFS= read -r f; do files+=("$f"); done < <(find "$dir" -name outcomes.json)
  if [[ "${#files[@]}" -eq 0 ]]; then
    echo "::error::no cargo-mutants outcomes.json under $dir." >&2
    exit 1
  fi
  # SHARDS is set by the workflow. A missing shard (crash, timeout) is a warning.
  if [[ -n "${SHARDS:-}" && "${#files[@]}" -ne "$SHARDS" ]]; then
    echo "::warning::only ${#files[@]} of $SHARDS cargo-mutants shards wrote outcomes." >&2
  fi
  local sums caught missed timeout unviable total
  sums="$(jq -s '{caught: (map(.caught) | add), missed: (map(.missed) | add),
    timeout: (map(.timeout) | add), unviable: (map(.unviable) | add),
    total: (map(.total_mutants) | add)}' "${files[@]}")"
  caught="$(jq .caught <<<"$sums")" missed="$(jq .missed <<<"$sums")"
  timeout="$(jq .timeout <<<"$sums")" unviable="$(jq .unviable <<<"$sums")"
  total="$(jq .total <<<"$sums")"
  {
    echo "## cargo-mutants mutation score (back-end)"
    echo
    echo "**Score: $(score $((caught + timeout)) "$missed")** — report-only (ADR-0035)." \
      "${#files[@]} shards; unviable mutants do not count."
    echo
    echo "| Outcome | Count |"
    echo "| --- | ---: |"
    echo "| caught | $caught |"
    echo "| missed | $missed |"
    echo "| timeout | $timeout |"
    echo "| unviable | $unviable |"
    echo "| total | $total |"
    echo
    echo "<details><summary>Missed mutants ($missed)</summary>"
    echo
    echo '```text'
    find "$dir" -name missed.txt -exec cat {} + | sort
    echo '```'
    echo
    echo "</details>"
    echo
    echo "Full outcomes: the \`cargo-mutants-shard-*\` artifacts."
  } >>"$out"
}

case "${1:-}" in
  stryker) stryker ;;
  cargo-mutants) cargo_mutants "${2:?usage: cargo-mutants <k/n>}" ;;
  cargo-mutants-total) cargo_mutants_total "${2:?usage: cargo-mutants-total <dir>}" ;;
  *)
    echo "usage: scripts/mutation-report.sh <stryker|cargo-mutants <k/n>|cargo-mutants-total <dir>>" >&2
    exit 2
    ;;
esac
