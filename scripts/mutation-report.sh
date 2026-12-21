#!/usr/bin/env bash
#
# Mutation testing steps and report (#331, spec #343, ADR-0035).
# scripts/mutation.sh calls it. REPORT-ONLY for good: a surviving mutant never
# fails a step. A tool error does.
#
#   scripts/mutation-report.sh stryker <checkout> <out>              # front-end, src (#345)
#   scripts/mutation-report.sh cargo-mutants <checkout> <out> <k/n>  # back-end, one shard
#   scripts/mutation-report.sh total <out> <n>   # sum n shards; write <out>/summary.md
#
# Stryker runs in place (#319): run it only on a clean checkout.
set -euo pipefail

# Score = detected / (detected + undetected), as Stryker and cargo-mutants
# define it. $1 = detected, $2 = undetected. Prints "n/a" when both are 0.
score() {
  local total=$(($1 + $2))
  if [[ "$total" -eq 0 ]]; then echo "n/a"; else awk -v d="$1" -v t="$total" 'BEGIN { printf "%.1f%%", 100 * d / t }'; fi
}

# $1 = checkout, $2 = output folder.
stryker() {
  local out="$2"
  cd "$1/frontend"
  if [[ -n "$(git status --porcelain -- src)" ]]; then
    echo "mutation-report.sh: frontend/src has uncommitted changes; Stryker edits files in place." >&2
    exit 1
  fi
  # In-place mode can leave its per-worker setup files behind (#319).
  trap 'rm -f stryker-setup-*.js' EXIT
  local rc=0
  rm -rf reports/mutation
  # Fewer workers than the default (cores - 1): the back-end jobs run beside it.
  node_modules/.bin/stryker run --concurrency 5 || rc=$?
  local json="reports/mutation/mutation.json"
  if [[ "$rc" -ne 0 || ! -s "$json" ]]; then
    echo "mutation-report.sh: Stryker failed (exit $rc) or wrote no report." >&2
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
    echo "Full report: \`stryker/index.html\`."
  } >"$out/stryker.md"
  cp -R reports/mutation "$out/stryker"
}

# One shard. $1 = checkout, $2 = output folder, $3 = k/n. cargo-mutants exits 0
# (all caught), 2 (missed mutants) or 3 (timeouts): each one is a report. Any
# other code (1 usage, 4 baseline failed, 70 software error) is a tool error.
cargo_mutants() {
  local dir="$2/cargo-mutants/shard-${3%/*}" rc=0
  mkdir -p "$dir"
  cd "$1/backend"
  cargo mutants --shard "$3" --sharding round-robin --output "$dir" || rc=$?
  if [[ ! "$rc" =~ ^(0|2|3)$ || ! -s "$dir/mutants.out/outcomes.json" ]]; then
    echo "mutation-report.sh: cargo-mutants failed (exit $rc) or wrote no report." >&2
    # cargo-mutants writes the file during the run: a crash leaves a partial score.
    rm -f "$dir/mutants.out/outcomes.json"
    exit 1
  fi
}

# $1 = output folder, $2 = shard count. A missing report is a tool error, but
# the scores that exist still go to the summary.
total() {
  local dir="$1/cargo-mutants" out="$1/summary.md" failed=0 f
  local files=()
  # A read loop, not `mapfile`: macOS ships bash 3.2.
  while IFS= read -r f; do files+=("$f"); done < <(find "$dir" -name outcomes.json)
  if [[ -f "$1/stryker.md" ]]; then
    { cat "$1/stryker.md"; echo; } >"$out"
  else
    echo "No Stryker score: Stryker failed." >"$out"
    failed=1
  fi
  if [[ "${#files[@]}" -ne "$2" ]]; then
    # A partial sum is not the score.
    echo "No cargo-mutants score: only ${#files[@]} of $2 shards wrote outcomes." >>"$out"
    failed=1
  else
    cargo_mutants_total "$dir" "$out" "${files[@]}"
  fi
  cat "$out"
  return "$failed"
}

# $1 = shards folder, $2 = summary file, then each outcomes.json.
cargo_mutants_total() {
  local dir="$1" out="$2"
  shift 2
  local sums caught missed timeout unviable total
  sums="$(jq -s '{caught: (map(.caught) | add), missed: (map(.missed) | add),
    timeout: (map(.timeout) | add), unviable: (map(.unviable) | add),
    total: (map(.total_mutants) | add)}' "$@")"
  caught="$(jq .caught <<<"$sums")" missed="$(jq .missed <<<"$sums")"
  timeout="$(jq .timeout <<<"$sums")" unviable="$(jq .unviable <<<"$sums")"
  total="$(jq .total <<<"$sums")"
  {
    echo "## cargo-mutants mutation score (back-end)"
    echo
    echo "**Score: $(score $((caught + timeout)) "$missed")** — report-only (ADR-0035)." \
      "$# shards; unviable mutants do not count."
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
    echo "Full outcomes: \`cargo-mutants/shard-*/mutants.out/\`."
  } >>"$out"
}

usage() {
  echo "usage: scripts/mutation-report.sh <stryker <checkout> <out>|cargo-mutants <checkout> <out> <k/n>|total <out> <n>>" >&2
  exit 2
}
case "${1:-}:$#" in
  stryker:3) stryker "$2" "$3" ;;
  cargo-mutants:4) cargo_mutants "$2" "$3" "$4" ;;
  total:3) total "$2" "$3" ;;
  *) usage ;;
esac
