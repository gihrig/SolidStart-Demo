#!/usr/bin/env bash
#
# Test for the project-wide SBOM (ADR-0022, #138). Proves two properties the
# drift guard depends on, and the npm link correction (#414):
#   1. Determinism — two full generations are byte-identical.
#   2. Coverage — the SBOM holds at least one pkg:cargo and one pkg:npm
#      component, so both ecosystems are inventoried.
#   3. Links — sbom-npm-links.jq links each npm parent only to the version that
#      yarn.lock resolves, and fails on a package that the SBOM does not hold.
# The CI `sbom-drift` job runs this alongside `scripts/sbom.sh check`.
#
#   scripts/sbom.test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SBOM_SH="$ROOT/scripts/sbom.sh"

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT

echo "1/3 determinism: two generations must be byte-identical"
# `write` emits to /sbom.cdx.json; run it twice and copy the result each time.
"$SBOM_SH" write >/dev/null
cp "$ROOT/sbom.cdx.json" "$tmpdir/a.json"
"$SBOM_SH" write >/dev/null
cp "$ROOT/sbom.cdx.json" "$tmpdir/b.json"
if ! diff -u "$tmpdir/a.json" "$tmpdir/b.json"; then
  echo "FAIL: two SBOM generations differ." >&2
  exit 1
fi
echo "  ok — identical"

echo "2/3 coverage: at least one pkg:cargo and one pkg:npm component"
cargo_n="$(jq '[.components[].purl // empty | select(startswith("pkg:cargo"))] | length' "$ROOT/sbom.cdx.json")"
npm_n="$(jq '[.components[].purl // empty | select(startswith("pkg:npm"))] | length' "$ROOT/sbom.cdx.json")"
echo "  pkg:cargo=$cargo_n pkg:npm=$npm_n"
if [[ "$cargo_n" -lt 1 || "$npm_n" -lt 1 ]]; then
  echo "FAIL: need >=1 pkg:cargo and >=1 pkg:npm." >&2
  exit 1
fi

echo "3/3 links: npm links match the versions that yarn.lock resolves"
links() {
  jq --rawfile lock "$ROOT/scripts/fixtures/sbom/yarn.lock" -f "$ROOT/scripts/sbom-npm-links.jq" "$1"
}
fixture="$ROOT/scripts/fixtures/sbom/syft.json"
links "$fixture" | jq -S '.dependencies | sort_by(.ref)' > "$tmpdir/links.json"
if ! diff -u "$ROOT/scripts/fixtures/sbom/expected-links.json" "$tmpdir/links.json"; then
  echo "FAIL: wrong npm links." >&2
  exit 1
fi
# The version that syft misreads from the tarball name must stop the script.
jq '(.components[] | select(.name == "json-rpc-2.0")).version = "2.0-1.8.1"' "$fixture" > "$tmpdir/bad.json"
if links "$tmpdir/bad.json" >/dev/null 2>"$tmpdir/err" ||
  ! grep -q 'no match for json-rpc-2.0@1.8.1' "$tmpdir/err"; then
  echo "FAIL: a wrong npm version did not stop sbom-npm-links.jq." >&2
  exit 1
fi
echo "  ok — correct links; a wrong version is an error"

echo "PASS"
