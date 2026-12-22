#!/usr/bin/env bash
#
# Single source for the project-wide SBOM (ADR-0022, #138).
# Generates one CycloneDX 1.6 JSON SBOM covering the Rust back-end (Cargo.lock)
# and the TypeScript front-end (bun.lock), normalized so it changes only when a
# dependency changes. This mirrors scripts/adr-index.sh: one script, a `write`
# mode and a `check` (CI drift-guard) mode.
#
#   scripts/sbom.sh write   # regenerate /sbom.cdx.json          (cgs sbom)
#   scripts/sbom.sh write <path>   # write it to another file     (the test)
#   scripts/sbom.sh check   # fail if /sbom.cdx.json is stale     (cgs sbom:check)
#
# The grype vulnerability gate (T2, #142/#144) scans the SBOM this writes.
#
# Front-end lockfile — why yarn.lock, not bun.lock (ADR-0022):
# The front-end lockfile is `bun.lock`. syft 1.51.1's bun-lock cataloger is
# partial AND non-deterministic: repeated runs return a different, small subset
# of the ~969 packages (e.g. 30/33/35). It cannot back a drift guard. We convert
# `bun.lock` to a `yarn.lock` (`bun install --frozen-lockfile --yarn`), which
# syft reads completely and deterministically (969/969/969). The yarn.lock is a
# throwaway build artifact — generated into a temp staging tree, never committed.
#
# Normalization — why more than the two ADR fields:
# syft writes a random `serialNumber` and a wall-clock `metadata.timestamp` on
# every run (ADR-0022; syft has no reproducible-output flag, upstream #3931). We
# strip both. More steps make the output byte-identical AND portable across
# machines, so the CI drift guard does not flap:
#   1. Scan a temp staging tree holding ONLY backend/Cargo.lock and the derived
#      frontend/yarn.lock. syft records staging-relative paths (/backend/...,
#      /frontend/...), so no absolute machine path leaks into the SBOM.
#   2. --override-default-catalogers: run ONLY the two lockfile catalogers.
#   3. jq: drop the two churning fields, drop the source "file" components (they
#      carry a path in their name and no `pkg:` purl; the dependency graph never
#      references them), and sort `components` and `dependencies` so syft's
#      run-to-run ordering churn cannot leak in.
#
# Corrections — two syft errors on yarn.lock (#414):
#   - Version: syft reads json-rpc-2.0-1.8.1.tgz as version "2.0-1.8.1". sed drops
#     the `resolved` line when the tarball name holds two dotted numbers; syft then
#     uses the entry's own `version` line.
#   - Links: syft links a parent to every installed version of a dependency name.
#     scripts/sbom-npm-links.jq rebuilds the npm `dependsOn` lists from yarn.lock,
#     which maps each "name@range" to one version.
#
# syft pin — why this script fetches its own syft:
# A syft upgrade changes catalog output, so the drift guard needs the SAME syft
# version locally and in CI. A PATH syft (e.g. Homebrew) drifts on every package
# update. This script is the single pin: it downloads the release below into
# /.tools/, verifies the tarball's sha256 BEFORE running it, and ignores any PATH
# syft. CI runs this script too, so it installs nothing itself. To bump: set
# SYFT_VERSION, copy the four sha256 values from the release's
# syft_<version>_checksums.txt, then run `cgs sbom` and commit /sbom.cdx.json.
set -euo pipefail

# Resolve repo root from this script's location so it runs from any cwd.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SBOM="${2:-$ROOT/sbom.cdx.json}"

SYFT_VERSION="1.57.2"

# Printed on any syft install failure: how to move the pin to another release.
syft_help() {
  cat >&2 <<EOF

sbom.sh: could not install the pinned syft $SYFT_VERSION.
To update the syft pin, edit scripts/sbom.sh:
  1. Set SYFT_VERSION to the new release (e.g. 1.55.0, no leading "v").
  2. Replace the four sha256 values in syft_sha256() with the matching lines of
     https://github.com/anchore/syft/releases/download/v<version>/syft_<version>_checksums.txt
     (darwin_amd64, darwin_arm64, linux_amd64, linux_arm64 .tar.gz).
  3. Run 'cgs sbom' and commit scripts/sbom.sh + /sbom.cdx.json together.
EOF
}

# sha256 of syft_<SYFT_VERSION>_<platform>.tar.gz. Bump with SYFT_VERSION.
syft_sha256() {
  case "$1" in
    darwin_amd64) echo 73c6100bc43fbcc1c99aed3428d859c6289c4076be7e296dde7e427324c15908 ;;
    darwin_arm64) echo 38afbcc03a9d9afac2d7572432fd2c435e051e03930582ea90f4710ffb515224 ;;
    linux_amd64)  echo ad92bd3ec1b94a3df01d4d0aec199afa9c42b72e86da436ff5f837914d32706b ;;
    linux_arm64)  echo 8efe605309c98798e1ee0cffdcf8c05ca26819b4cd44c0b03650f1e963e9bdb6 ;;
    *) echo "sbom.sh: no pinned syft checksum for platform '$1'." >&2; return 1 ;;
  esac
}

# Set SYFT to the pinned syft's path, downloading + verifying it on first use.
# Call it directly, not inside $(...): bash clears `set -e` in command
# substitutions, so a failed checksum there would not stop the script.
ensure_syft() {
  local bin="$ROOT/.tools/syft-$SYFT_VERSION/syft"
  if [[ ! -x "$bin" ]]; then
    local os arch platform sha tarball tmp
    os="$(uname -s | tr '[:upper:]' '[:lower:]')"
    case "$(uname -m)" in
      x86_64 | amd64) arch=amd64 ;;
      arm64 | aarch64) arch=arm64 ;;
      *) arch="$(uname -m)" ;;
    esac
    platform="${os}_${arch}"
    sha="$(syft_sha256 "$platform")" || { syft_help; return 1; }
    tarball="syft_${SYFT_VERSION}_${platform}.tar.gz"
    local sha_cmd=(shasum -a 256)
    command -v sha256sum >/dev/null && sha_cmd=(sha256sum)
    tmp="$(mktemp -d)"
    echo "Installing pinned syft $SYFT_VERSION ($platform) into .tools/ ..." >&2
    # One subshell, one exit path: its EXIT trap cleans up on success or any
    # failed step, and the `||` below prints the pin help once. The binary is
    # staged beside $bin, then renamed into place (atomic on one filesystem),
    # so a concurrent run never executes a half-written file.
    (
      trap 'rm -rf "$tmp" "$bin.$$"' EXIT
      curl -sSfL "https://github.com/anchore/syft/releases/download/v${SYFT_VERSION}/${tarball}" -o "$tmp/$tarball" &&
        echo "$sha  $tmp/$tarball" | "${sha_cmd[@]}" -c - >&2 &&
        tar -xzf "$tmp/$tarball" -C "$tmp" syft &&
        mkdir -p "$(dirname "$bin")" &&
        install -m 0755 "$tmp/syft" "$bin.$$" &&
        mv -f "$bin.$$" "$bin"
    ) || { syft_help; return 1; }
  fi
  # Guard against a swapped or corrupt cached binary.
  local got
  got="$("$bin" version -o json | jq -r .version)" || got="(version check failed)"
  if [[ "$got" != "$SYFT_VERSION" ]]; then
    echo "sbom.sh: $bin reports syft $got, expected $SYFT_VERSION. Delete .tools/ and retry." >&2
    syft_help
    return 1
  fi
  SYFT="$bin"
}

# Emit the normalized CycloneDX JSON to stdout. Every mode reads from this, so
# the syft invocation and normalization live in exactly one place.
generate() {
  local work stage
  work="$(mktemp -d)"
  stage="$work/stage"
  # Clean up the staging tree and the transient yarn.lock on return.
  trap 'rm -rf "$work" "$ROOT/frontend/yarn.lock"' RETURN

  mkdir -p "$stage/backend" "$stage/frontend"
  cp "$ROOT/backend/Cargo.lock" "$stage/backend/Cargo.lock"

  # Derive a complete, deterministic yarn.lock from bun.lock, then stage it.
  ( cd "$ROOT/frontend" && bun install --frozen-lockfile --yarn ) >/dev/null 2>&1
  # The full copy stays outside the stage, so syft does not scan it.
  mv "$ROOT/frontend/yarn.lock" "$work/yarn.lock"
  # The sed drops the tarball URLs that syft misreads (see Corrections above).
  sed -E '/^  resolved .*\/-\/.*-[0-9]+\.[0-9].*-[0-9]+\.[0-9]/d' "$work/yarn.lock" > "$stage/frontend/yarn.lock"

  "$SYFT" "$stage" \
    --override-default-catalogers 'rust-cargo-lock-cataloger,javascript-lock-cataloger' \
    --source-name solidstart-demo \
    -o cyclonedx-json@1.6 \
  | jq --rawfile lock "$work/yarn.lock" -f "$ROOT/scripts/sbom-npm-links.jq" \
  | jq '
      del(.serialNumber, .metadata.timestamp)
      | .["$schema"] = "https://cyclonedx.org/schema/bom-1.6.schema.json"
      | .metadata.tools.components |= map(if has("author") then .publisher = .author | del(.author) else . end)
      | .metadata.component."bom-ref" = "solidstart-demo"
      | .components |= (map(select(.type != "file")) | sort_by(.["bom-ref"]))
      | .dependencies |= (sort_by(.ref) | map(.dependsOn |= sort))
    '
}

mode="${1:-check}"

case "$mode" in
  write | check) ensure_syft ;;
esac

case "$mode" in
  write)
    # Via a temp file, so a failed run does not empty the committed SBOM.
    tmp="$(mktemp)"
    trap 'rm -f "$tmp"' EXIT
    generate > "$tmp"
    cat "$tmp" > "$SBOM"
    echo "Wrote $SBOM"
    ;;
  check)
    tmp="$(mktemp)"
    trap 'rm -f "$tmp"' EXIT
    generate > "$tmp"
    if ! diff -u "$SBOM" "$tmp" >/dev/null 2>&1; then
      echo "SBOM is stale. Run 'cgs sbom' and commit /sbom.cdx.json." >&2
      diff -u "$SBOM" "$tmp" >&2 || true
      exit 1
    fi
    echo "SBOM is current."
    ;;
  *)
    echo "usage: sbom.sh {write|check}" >&2
    exit 2
    ;;
esac
