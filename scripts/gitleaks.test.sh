#!/usr/bin/env bash
#
# Test for the secret gate (gitleaks, #438, ADR-0035). Each case runs in a
# throwaway repo, so no planted secret enters this one.
#   1. Hook blocks  — a real `git commit` through the tracked pre-commit hook
#                     fails on a staged secret, before `vp staged` runs.
#   2. Hook passes  — a clean commit passes and the hook still runs `vp staged`.
#   3. History      — a secret added in one commit and removed in the next fails
#                     the scan: it is still in the pushed commits.
#   4. Tree         — a secret in the tree but not in the range fails the scan.
#   5. Merge        — a secret added in a merge commit and removed in the next
#                     fails the scan. git log hides merge changes by default.
#   6. Clean        — a clean tree and range pass.
#   7. Tool error   — a bad range fails. gitleaks itself exits 0 there.
#
# A fail-case asserts the rule id, not only the exit code, so a broken run
# cannot pass as a detection.
#
#   scripts/gitleaks.test.sh
# `fail` exits, so `A && B || fail` is safe here.
# shellcheck disable=SC2015
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GATE="$ROOT/scripts/gitleaks.sh"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
repo="$work/repo"

# Built at run time: a literal token here would trip this repo's own gate.
FAKE="ghp_$(git hash-object --stdin <<<"not a real token" | cut -c1-36)"

git init -q "$repo"
cd "$repo"
git config user.name test
git config user.email test@example.invalid
git config commit.gpgsign false

# Stub `vp`: the front-end checks are not under test, only that they still run.
mkdir "$work/bin" "$work/hooks"
printf '#!/bin/sh\necho "stub vp: $*"\n' >"$work/bin/vp"
printf '#!/bin/sh\nexec sh "%s"\n' "$ROOT/frontend/.vite-hooks/pre-commit" >"$work/hooks/pre-commit"
chmod +x "$work/bin/vp" "$work/hooks/pre-commit"

run() { if REPORT="$("$@" 2>&1)"; then RC=0; else RC=$?; fi; }
fail() { echo "FAIL: $1 (rc=$RC)." >&2; echo "$REPORT" >&2; exit 1; }
hooked_commit() { PATH="$work/bin:$PATH" git -c core.hooksPath="$work/hooks" commit -m "$1"; }
commit() { git add -A && git -c core.hooksPath=/dev/null commit -q -m "$1"; }

echo "clean" >a.txt
commit base
base="$(git rev-parse HEAD)"

echo "1/7 hook blocks: a staged secret must fail the commit"
echo "token = \"$FAKE\"" >leak.txt
git add leak.txt
run hooked_commit leak
[[ "$RC" -ne 0 ]] && grep -q "github-pat" <<<"$REPORT" || fail "the hook did not block a staged secret"
grep -q "stub vp" <<<"$REPORT" && fail "the hook ran vp after a finding"
grep -qF "$FAKE" <<<"$REPORT" && fail "the report shows the secret"
[[ "$(git rev-parse HEAD)" == "$base" ]] || fail "the commit landed"
echo "  ok — commit blocked, secret redacted"

echo "2/7 hook passes: a clean commit must pass and still run vp staged"
git rm -q --cached leak.txt
rm leak.txt
echo "more" >>a.txt
git add a.txt
run hooked_commit clean
[[ "$RC" -eq 0 ]] && grep -q "stub vp: staged" <<<"$REPORT" || fail "a clean commit did not pass"
echo "  ok — clean commit passes, vp staged runs"

echo "3/7 history: a secret that a later commit removes must fail the scan"
clean="$(git rev-parse HEAD)"
echo "token = \"$FAKE\"" >leak.txt
commit "add leak"
leak="$(git rev-parse HEAD)"
git rm -q leak.txt
commit "remove leak"
run "$GATE" scan "$clean..HEAD"
[[ "$RC" -ne 0 ]] && grep -q "github-pat" <<<"$REPORT" || fail "a secret in the pushed commits passed"
echo "  ok — secret found in the commits"

echo "4/7 tree: a secret outside the range must fail the scan"
git checkout -q "$leak"
run "$GATE" scan "HEAD..HEAD"
[[ "$RC" -ne 0 ]] && grep -q "github-pat" <<<"$REPORT" || fail "a secret in the tree passed"
echo "  ok — secret found in the tree"

echo "5/7 merge: a secret that only a merge commit adds must fail the scan"
git checkout -q -b side "$clean"
echo "side" >side.txt
commit side
git checkout -q -b trunk "$clean"
echo "trunk" >trunk.txt
commit trunk
git merge -q --no-ff --no-commit side
echo "token = \"$FAKE\"" >leak.txt
commit "merge side"
git rm -q leak.txt
commit "remove leak"
run "$GATE" scan "$clean..HEAD"
[[ "$RC" -ne 0 ]] && grep -q "github-pat" <<<"$REPORT" || fail "a secret in a merge commit passed"
echo "  ok — secret found in the merge commit"

echo "6/7 clean: a clean tree and range must pass"
git checkout -q "$clean"
run "$GATE" scan "$base..HEAD"
[[ "$RC" -eq 0 ]] || fail "a clean repo tripped the gate"
echo "  ok — clean repo passes"

echo "7/7 tool error: a bad range must fail"
run "$GATE" scan "no-such-ref..HEAD"
[[ "$RC" -ne 0 ]] || fail "a bad range passed"
echo "  ok — bad range fails"

echo "PASS"
