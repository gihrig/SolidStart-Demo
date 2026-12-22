#!/usr/bin/env bash
#
# Front-end advisory gate (#292): `bun audit`, minus the findings that
# /vex.openvex.json marks `not_affected`. It fails on any other finding, at any
# severity, and on a tool or network error. `bun audit` reads no VEX itself.
#
# bun ignores an advisory by its GHSA id alone, so an accepted id is accepted
# for each installed version of the package. `cgs scan` checks the exact version.
#
#   scripts/audit-fe.sh     # (cgs audit:fe)
# GRYPE_VEX_FILE overrides the document path (the test uses it).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VEX="${GRYPE_VEX_FILE:-$ROOT/vex.openvex.json}"

# An assignment, so that `set -e` stops on a missing or invalid document.
ids="$(jq -r '.statements[] | select(.status == "not_affected") | .vulnerability.name
  | select(startswith("GHSA-"))' "$VEX" | sort -u)"

ignore=()
for id in $ids; do ignore+=("--ignore=$id"); done

cd "$ROOT/frontend"
exec bun audit ${ignore[@]+"${ignore[@]}"}
