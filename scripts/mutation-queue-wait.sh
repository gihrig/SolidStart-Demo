#!/usr/bin/env bash
#
# Queue wait during a mutation run (#331, spec #343, ADR-0035). The scheduled
# mutation workflow holds up to 10 runners. This script shows whether other
# jobs waited for a runner while it ran.
#
#   scripts/mutation-queue-wait.sh [run-id]   # default: the latest Mutation run
#
# For each job of another workflow run that STARTED inside the mutation run's
# window, it prints queue wait = started_at - created_at, in seconds.
set -euo pipefail

repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"

run_id="${1:-${MUTATION_RUN:-}}"
if [[ -z "$run_id" ]]; then
  run_id="$(gh api "repos/$repo/actions/workflows/mutation.yml/runs?per_page=1" --jq '.workflow_runs[0].id // empty')"
fi
if [[ -z "$run_id" ]]; then
  echo "mutation-queue-wait.sh: no Mutation run found." >&2
  exit 1
fi

run="$(gh api "repos/$repo/actions/runs/$run_id")"
start="$(jq -r .run_started_at <<<"$run")"
end="$(jq -r .updated_at <<<"$run")"
echo "Mutation run $run_id ($(jq -r .status <<<"$run")): $start .. $end"
echo

# Runs created up to 1 day before the window can still have jobs that start in it.
from="$(jq -rn --arg s "$start" '$s | fromdateiso8601 - 86400 | todateiso8601')"
ids="$(gh api --paginate "repos/$repo/actions/runs?created=$from..$end&per_page=100" \
  --jq ".workflow_runs[] | select(.id != $run_id) | .id")"

printf '%-8s  %-40s  %s\n' "WAIT (s)" "WORKFLOW / JOB" "STARTED"
found=0
for id in $ids; do
  name="$(gh api "repos/$repo/actions/runs/$id" --jq .name)"
  while IFS=$'\t' read -r wait job started; do
    [[ -z "$job" ]] && continue
    found=1
    printf '%-8s  %-40s  %s\n' "$wait" "$name / $job" "$started"
  done < <(gh api --paginate "repos/$repo/actions/runs/$id/jobs?per_page=100" --jq \
    ".jobs[] | select(.started_at != null and .started_at >= \"$start\" and .started_at <= \"$end\")
      | [((.started_at | fromdateiso8601) - (.created_at | fromdateiso8601)), .name, .started_at] | @tsv")
done
if [[ "$found" -eq 0 ]]; then
  echo "(no other job started during this run)"
fi
