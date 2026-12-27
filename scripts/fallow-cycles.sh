#!/usr/bin/env bash
#
# Front-end import-cycle gate (#483, ADR-0035). BLOCKING: an import cycle fails
# it, and so does a tool error. fallow does not see a cycle of `import type` only.
#
#   scripts/fallow-cycles.sh
#
# Needs `bun install` and the fallow that scripts/fallow-install.sh pins.
# FALLOW_CONFIG_FILE replaces the config (scripts/fallow-cycles.test.sh uses it).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT/frontend"

pin="$(sed -n 's/^FALLOW_VERSION="v\(.*\)"$/\1/p' "$ROOT/scripts/fallow-install.sh")"
if [[ "$(fallow --version 2>/dev/null)" != "fallow $pin" ]]; then
  echo "fallow-cycles.sh: needs fallow $pin on PATH: run \`cgs fallow:ins\` from the repo root." >&2
  exit 1
fi

fallow architecture --cycles --config "${FALLOW_CONFIG_FILE:-.fallowrc.jsonc}"
