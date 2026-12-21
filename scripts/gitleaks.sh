#!/usr/bin/env bash
#
# Secret gate (#438, ADR-0035): gitleaks blocks a secret before it enters the
# history. It scans the repo of the current directory, and redacts each secret
# in its output. The pin lives in scripts/gate-tools.sh.
#
#   scripts/gitleaks.sh staged        # the staged changes   (pre-commit hook)
#   scripts/gitleaks.sh scan <range>  # HEAD's tree, then each commit in <range>
#                                     # (CI; `cgs gitleaks` uses origin/main..HEAD)
#
# The range catches a secret that a later commit removes. The tree catches a
# secret that is older than the range.
#
# To accept a value that is not a secret, end its line with a comment that
# holds `gitleaks:allow` and the reason.
set -euo pipefail

mode="${1:-}"
range="${2:-}"
case "$mode-${range:+range}" in
  staged- | scan-range) ;;
  *)
    echo "usage: scripts/gitleaks.sh {staged | scan <range>}" >&2
    exit 2
    ;;
esac

SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$(git rev-parse --show-toplevel)"
GITLEAKS="$("$SCRIPTS/gate-tools.sh" gitleaks)"

# Run one gitleaks scan. gitleaks exits 0 when its git command fails, so a log
# line at level ERR or FTL fails the gate too.
scan() {
  local out rc=0
  out="$("$GITLEAKS" "$@" --redact --verbose --no-banner --no-color 2>&1)" || rc=$?
  printf '%s\n' "$out"
  if grep -qE '^[^ ]+ (ERR|FTL) ' <<<"$out"; then
    echo "gitleaks.sh: tool error; the scan is not complete." >&2
    exit 1
  fi
  if [[ "$rc" -ne 0 ]]; then
    echo "gitleaks.sh: secret found. Remove it. If it was pushed, revoke it also." >&2
    echo "gitleaks.sh: not a secret? End the line with a 'gitleaks:allow' comment and the reason." >&2
    exit "$rc"
  fi
}

if [[ "$mode" == staged ]]; then
  scan git --staged .
else
  # Scan the committed tree, not the working tree: the latter holds ignored files.
  tree="$(mktemp -d)"
  trap 'rm -rf "$tree"' EXIT
  git archive HEAD | tar -x -C "$tree"
  echo "gitleaks.sh: tree of HEAD"
  (cd "$tree" && scan dir .)
  echo "gitleaks.sh: commits in $range"
  # -m: git log hides the changes of a merge commit by default.
  scan git --log-opts="-m $range" .
fi
