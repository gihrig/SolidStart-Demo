#!/usr/bin/env bash
#
# Test for the front-end import-cycle gate (scripts/fallow-cycles.sh; #483,
# ADR-0035). Proves:
#   1. Planted cycle — two new files that import each other, one through `~/`,
#      fail the gate, and it names them.
#   2. Clean         — the real tree passes.
#   3. Tool error    — a broken fallow config fails the gate.
#   4. Old version   — a fallow that is not the pinned version fails the gate.
#
# The planted files have unique names, and the trap removes only them. No
# tracked file changes. Needs the pinned fallow and `bun install`.
#
#   scripts/fallow-cycles.test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUN="$ROOT/scripts/fallow-cycles.sh"
LIB="$ROOT/frontend/src/lib"
TMP="$(mktemp -d)"
id="zz-cycle-$$-$(basename "$TMP" | tr -cd 'A-Za-z0-9')"
A="$LIB/$id-a.ts"
B="$LIB/$id-b.ts"
trap 'rm -rf "$TMP" "$A" "$B"' EXIT

# Sets OUT and RC.
run_gate() { if OUT="$("$RUN" 2>&1)"; then RC=0; else RC=$?; fi; }
fail() { echo "FAIL: $1 (rc=$RC)." >&2; echo "$OUT" >&2; exit 1; }

echo "1/4 planted cycle: must fail the gate"
printf 'import { b } from "~/lib/%s-b";\nexport const a = (): unknown => b;\n' "$id" >"$A"
printf 'import { a } from "./%s-a";\nexport const b = (): unknown => a;\n' "$id" >"$B"
run_gate
rm -f "$A" "$B"
[[ "$RC" -eq 1 && "$OUT" == *"Circular dependencies"* && "$OUT" == *"$id-a.ts"* && "$OUT" == *"$id-b.ts"* ]] ||
  fail "a planted import cycle passed the gate"
echo "  ok — the cycle fails the gate"

echo "2/4 clean: the real tree must pass"
run_gate
[[ "$RC" -eq 0 ]] || fail "the real tree failed the gate"
echo "  ok — clean tree passes"

echo "3/4 tool error: a broken fallow config must fail the gate"
echo "{ not json" >"$TMP/broken.jsonc"
FALLOW_CONFIG_FILE="$TMP/broken.jsonc" run_gate
[[ "$RC" -ne 0 && "$OUT" == *"Failed to parse config"* ]] || fail "a broken config passed the gate"
echo "  ok — tool error fails the gate"

echo "4/4 old version: a fallow that is not the pinned version must fail the gate"
printf '#!/bin/sh\necho "fallow 0.0.1"\n' >"$TMP/fallow"
chmod +x "$TMP/fallow"
PATH="$TMP:$PATH" run_gate
[[ "$RC" -ne 0 && "$OUT" == *'`cgs fallow:ins`'* ]] || fail "an old fallow passed the gate"
echo "  ok — old version fails the gate"

echo "PASS"
