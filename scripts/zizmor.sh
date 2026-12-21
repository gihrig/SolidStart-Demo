#!/usr/bin/env bash
#
# Workflow gate (#438, ADR-0035): zizmor audits the GitHub Actions workflows and
# /.github/dependabot.yml, and fails on any finding. The pin lives in
# scripts/gate-tools.sh.
#
# --offline: with a GitHub token in the environment, zizmor also runs audits
# that call the GitHub API. Their result can change with no change in the repo,
# and a developer machine would not match CI.
#
#   scripts/zizmor.sh [dir]   # default: the repo root   (cgs zizmor)
#
# To accept a finding, add `# zizmor: ignore[<audit>] <reason>` to its line.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ZIZMOR="$("$ROOT/scripts/gate-tools.sh" zizmor)"
exec "$ZIZMOR" --offline --strict-collection --no-progress "${1:-$ROOT}"
