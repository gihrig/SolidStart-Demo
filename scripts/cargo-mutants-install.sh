#!/usr/bin/env bash
#
# Single cargo-mutants pin for CI (#331, spec #343, ADR-0035). The scheduled
# mutation workflow calls it. It downloads the pinned GitHub release and
# verifies its sha256 BEFORE it unpacks it.
#
# CI-only: it pins linux x86_64 alone. Locally, install the same version with
#   cargo install cargo-mutants --version =27.1.0 --locked
#
#   scripts/cargo-mutants-install.sh [dest-dir]   # default: $HOME/.local/bin
#
# To bump: set the version, then copy the linux .tar.gz digest from the release
# (`gh api repos/sourcefrog/cargo-mutants/releases/tags/<tag>`, `.digest`).
set -euo pipefail

CARGO_MUTANTS_VERSION="v27.1.0"
# sha256 of cargo-mutants-x86_64-unknown-linux-gnu.tar.gz. Bump with the version.
CARGO_MUTANTS_SHA256="dfe6dc37d0342c891d2829b5a695aa57c2d0edecef7e7d0399a30cc6e206411e"

dest="${1:-$HOME/.local/bin}"

if [[ "$(uname -s)" != "Linux" || "$(uname -m)" != "x86_64" ]]; then
  echo "cargo-mutants-install.sh: pinned for linux x86_64 only (CI); got $(uname -s) $(uname -m)." >&2
  exit 1
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

asset="cargo-mutants-x86_64-unknown-linux-gnu.tar.gz"
curl -sSfL "https://github.com/sourcefrog/cargo-mutants/releases/download/${CARGO_MUTANTS_VERSION}/${asset}" \
  -o "$tmp/$asset"
echo "${CARGO_MUTANTS_SHA256}  $tmp/$asset" | sha256sum -c -
tar -xzf "$tmp/$asset" -C "$tmp" cargo-mutants
mkdir -p "$dest"
install -m 0755 "$tmp/cargo-mutants" "$dest/cargo-mutants"
# A cargo subcommand: cargo passes `mutants` first, so a direct call must too.
"$dest/cargo-mutants" mutants --version
