#!/usr/bin/env bash
#
# A clean checkout of `origin/main` for local runs (#441, ADR-0035), separate
# from the maintainer's working tree. Prints its path on stdout.
#
#   dir="$(scripts/main-checkout.sh)"
#
# It is a clone, not a git worktree: `bun install` runs `vp config`, which
# writes `core.hooksPath` to the git config, and a worktree shares that config
# with the working tree. Git-ignored files (node_modules) stay between runs.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIR="$ROOT/.checkout/main"

origin="$(git -C "$ROOT" remote get-url origin)"
if [[ ! -d "$DIR/.git" ]]; then
  git clone --quiet --no-checkout "$origin" "$DIR" >&2
fi
# The explicit paths matter: without them, git in a broken checkout finds the
# repo above it, and `checkout --force` would change the working tree.
checkout_git() { git --git-dir="$DIR/.git" --work-tree="$DIR" "$@" >&2; }
cd "$DIR"
# The working repo can have a new remote since the clone.
checkout_git remote set-url origin "$origin"
checkout_git fetch --quiet origin main
checkout_git checkout --quiet --force --detach origin/main
checkout_git clean --quiet -fd
echo "$DIR"
