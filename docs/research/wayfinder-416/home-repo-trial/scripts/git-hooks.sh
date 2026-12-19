#!/usr/bin/env bash
# PROTOTYPE (#423). Do git hooks run in a worktree? No Claude session needed.
set -uo pipefail
D=$(mktemp -d); trap 'rm -rf "$D"' EXIT; cd "$D"; D=$(pwd -P)
git init -q -b main r; cd r; git config user.name t; git config user.email t@example.invalid
mkdir -p fe/_; echo '_/' > .gitignore; echo main > fe/file.txt
# Same shape as the real pre-commit: cd relative to the hook's own location.
cat > fe/_/pre-commit <<'X'
#!/bin/sh
cd "$(dirname "$0")/.." && echo "  hook ran in $(pwd -P); staged: $(git diff --cached --name-only | tr '\n' ' '); file on disk: $(cat file.txt)"
X
chmod +x fe/_/pre-commit
git -c core.hooksPath=/dev/null add -A; git -c core.hooksPath=/dev/null commit -qm i
git worktree add -q .worktrees/w -b w
for mode in relative absolute; do
  [ $mode = relative ] && git config core.hooksPath fe/_ || git config core.hooksPath "$D/r/fe/_"
  echo "$mode hooksPath, commit in the worktree:"
  echo "worktree-$mode" > .worktrees/w/fe/file.txt
  git -C .worktrees/w add -A; out=$(git -C .worktrees/w commit -m $mode 2>&1)
  echo "$out" | grep 'hook ran' || echo "  hook did NOT run"
done
