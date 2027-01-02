#!/usr/bin/env bash
#
# The gate recipe (#292, ADR-0035): the one list of checks. The full local gate,
# the pre-push hook and each CI job run checks from this list, so the lists
# cannot drift. scripts/gate.test.sh compares it with ci.yml.
#
#   scripts/gate.sh             # each check               (cgs gate)
#   scripts/gate.sh fast        # the `fast` checks        (the pre-push hook)
#   scripts/gate.sh <check>...  # only the named checks    (CI)
#   scripts/gate.sh list        # print the list
#
# A failed check does not stop the others; the gate then exits 1. No check
# changes a tracked file: none formats, fixes or updates.
#
# The full gate needs Postgres (`cgs db`), the network, and free ports 3000,
# 3443 and 8080. It resets the development database, as `cgs test` does.
#
# Env: GITLEAKS_RANGE sets the commits to scan. GATE_CHECKS and GATE_LOGS replace
# the list and the log folder (the test uses them).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
LOGS="${GATE_LOGS:-$ROOT/reports/gate}"

# One check on each line: name, tier, command (run from the repo root).
#   fast   pre-push, CI and the full gate. All `fast` checks together: <= 60 s.
#   ci     CI and the full gate.
#   local  the full gate only.
# `*-test` proves that its gate still catches a planted finding.
# `--locked` stops cargo from rewriting a stale Cargo.lock. `cgs test:e2e` has no
# such flag, so `cargo metadata` checks the lockfile before it.
CHECKS="$(cat <<'LIST'
gate-test        ci    ./scripts/gate.test.sh
adr-index        fast  ./scripts/adr-index.sh check
zizmor           fast  ./scripts/zizmor.sh
zizmor-test      ci    ./scripts/zizmor.test.sh
gitleaks         fast  ./scripts/gitleaks.sh scan "${GITLEAKS_RANGE:-origin/main..HEAD}"
gitleaks-test    ci    ./scripts/gitleaks.test.sh
sbom             fast  ./scripts/sbom.sh check
sbom-test        ci    ./scripts/sbom.test.sh
grype            ci    ./scripts/grype-scan.sh
grype-test       ci    ./scripts/grype-scan.test.sh
vex              ci    ./scripts/vex-check.sh
vex-test         ci    ./scripts/vex-check.test.sh
pre-push-test    ci    ./scripts/pre-push-scan.test.sh
audit-fe         ci    ./scripts/audit-fe.sh
audit-fe-test    ci    ./scripts/audit-fe.test.sh
audit-be         ci    cd backend && cargo audit --deny warnings
audit-be-test    ci    ./scripts/cargo-audit.test.sh
deny             fast  cd backend && cargo deny --locked check licenses bans sources
deny-test        ci    ./scripts/cargo-deny.test.sh
fe-cycles        fast  ./scripts/fallow-cycles.sh
fe-cycles-test   ci    ./scripts/fallow-cycles.test.sh
bun-version      fast  want="$(jq -er .packageManager frontend/package.json)" && got="bun@$(cd frontend && bun --version)" && image="bun@$(sed -n 's|^FROM oven/bun:\([^ ]*\).*|\1|p' frontend/Dockerfile)" && echo "want $want, got $got, Dockerfile $image" && [[ "$got" == "$want" && "$image" == "$want" ]]
fe-check         fast  cd frontend && vp check
fe-lint-test     ci    ./scripts/test-lint.test.sh
fe-test          fast  cd frontend && vp test
fe-build         ci    cd frontend && vp build
be-fmt           fast  cd backend && cargo fmt --all --check
be-clippy        fast  cd backend && cargo clippy --locked --all-targets -- -D warnings
be-clippy-test   ci    ./scripts/clippy-test-lints.test.sh
be-build         ci    cd backend && cargo build --locked
be-test          ci    cd backend && RUST_LOG=warn cargo nextest run --locked -j1
bindings         fast  cd backend && cargo test --locked export_bindings && { diff -r crates/services/web-server/bindings "$TS_RS_EXPORT_DIR" || { echo "Bindings are stale. Run 'cgs bindings' in backend/ and commit the changes." >&2; exit 1; }; }
auditable        ci    ./scripts/cargo-auditable-check.sh
auditable-test   ci    ./scripts/cargo-auditable.test.sh
e2e              local (cd backend && cargo metadata --locked --format-version 1 >/dev/null) && cd frontend && cgs test:e2e
LIST
)"
CHECKS="${GATE_CHECKS:-$CHECKS}"

# CI puts these on PATH and selects stable Rust. Do the same here.
export PATH="$ROOT/frontend/node_modules/.bin:$PATH"
export RUSTUP_TOOLCHAIN=stable

names() { awk -v tier="$1" 'tier == "" || $2 == tier { print $1 }' <<<"$CHECKS"; }

# The CI back-end jobs check out only the BACKEND_INPUTS paths of ci.yml. There, a
# read of any other repo file fails with a misleading "No such file". If the log
# $1 has that error, name the real cause. Git marks each tracked file that is not
# checked out with `S`; a full checkout has none, so this then prints nothing.
explain_missing_input() {
  local skipped context paths message
  skipped="$(git ls-files -t | sed -n 's/^S //p')"
  [[ -n "$skipped" ]] || return 0
  # Cargo can print the path some lines before the error.
  context="$(sed $'s/\x1b\\[[0-9;]*m//g' "$1" | grep -B3 -E 'No such file or directory|os error 2[^0-9]')" || return 0
  # Print each skipped file, and each folder of one, whose name is in the error.
  paths="$(CONTEXT="$context" awk '
    function named(path, before,   name, rest, at, prev) {
      name = path; sub(/.*\//, "", name); rest = ENVIRON["CONTEXT"]; prev = " "
      while ((at = index(rest, name)) > 0) {
        if (at > 1) prev = substr(rest, at - 1, 1)
        if (prev ~ before && substr(rest, at + length(name), 1) !~ /[A-Za-z0-9_.\/-]/) return 1
        prev = substr(rest, at + length(name) - 1, 1)
        rest = substr(rest, at + length(name))
      }
      return 0
    }
    {
      if (named($0, "[^A-Za-z0-9_.-]")) print
      while (sub(/\/[^\/]*$/, "")) if (!seen[$0]++ && named($0, "/")) print
    }' <<<"$skipped" | while IFS= read -r path; do [[ -e "$path" ]] || echo "$path"; done)"
  message="Add $(paste -sd' ' - <<<"$paths") to .github/workflows/ci.yml:BACKEND_INPUTS."
  [[ -n "$paths" ]] || message="If the missing file is in the repo, add it to .github/workflows/ci.yml:BACKEND_INPUTS."
  # `::error` also shows the message on the summary page of the GitHub run.
  [[ -z "${GITHUB_ACTIONS:-}" ]] || message="::error title=Path not in BACKEND_INPUTS::$message"
  echo "$message"
}

stream=""
case "${1:-}" in
  list) echo "$CHECKS"; exit 0 ;;
  "") selected="$(names "")" ;;
  fast) selected="$(names fast)" ;;
  *)
    stream=1
    selected="$(printf '%s\n' "$@")"
    for name in "$@"; do
      names "" | grep -qxF -- "$name" || { echo "gate.sh: unknown check '$name'. See 'scripts/gate.sh list'." >&2; exit 2; }
    done
    ;;
esac

# The back-end tests write the ts-rs bindings. Send them here, so a stale
# binding fails the `bindings` check but does not change the committed file.
TS_RS_EXPORT_DIR="$(mktemp -d)"
export TS_RS_EXPORT_DIR
trap 'rm -rf "$TS_RS_EXPORT_DIR"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -p "$LOGS"
failed=""
for name in $selected; do
  command="$(awk -v name="$name" '$1 == name { sub(/^[^ ]+ +[^ ]+ +/, ""); print }' <<<"$CHECKS")"
  start=$SECONDS
  rc=0
  if [[ -n "$stream" ]]; then
    bash -c "$command" </dev/null 2>&1 | tee "$LOGS/$name.log" || rc=$?
  else
    bash -c "$command" </dev/null >"$LOGS/$name.log" 2>&1 || rc=$?
  fi
  if [[ "$rc" -eq 0 ]]; then
    result=ok
  else
    result="FAILED (exit $rc)"
    failed="$failed $name"
    [[ -n "$stream" ]] || cat "$LOGS/$name.log"
    explain_missing_input "$LOGS/$name.log" || true # only help: it must not stop the gate
  fi
  printf 'gate: %-16s %4d s  %s\n' "$name" "$((SECONDS - start))" "$result"
done

if [[ -n "$failed" ]]; then
  echo "gate: failed:$failed. Run one again: scripts/gate.sh <check>" >&2
  exit 1
fi
echo "gate: all checks passed in $SECONDS s."
