#!/usr/bin/env bash
#
# Single pin for the dead-code and complexity tools (#332, #338, spec #343,
# ADR-0035): `fallow` (front-end) and `cargo-fallow` (back-end). CI and the
# local `cgs fallow:*` recipes both use the binaries this script installs, so
# an upgrade changes this file only.
#
# It downloads the pinned GitHub release asset and verifies its sha256 BEFORE
# it unpacks it. A changed or replaced asset fails the install.
#
# Platforms: linux x86_64 (CI) and macOS arm64 (local).
#
#   scripts/fallow-install.sh <fallow|cargo-fallow> [dest-dir]
#
# dest-dir defaults to $HOME/.local/bin. It must be on PATH.
#
# To bump: set the version, then copy each platform's sha256 from the
# release's SHA256SUMS file (or `gh api .../releases/tags/<tag>`, `.digest`).
set -euo pipefail

FALLOW_VERSION="v3.51.0"
FALLOW_SHA256_LINUX_X64="08fb59a62d05852da3728499a28e9c49b404330eb72ac509c0c876317a694bf5"
FALLOW_SHA256_DARWIN_ARM64="4a610d55df426b626a6a61af3e7504ad721f4009ef78bc55c8114d7a77b192a3"

CARGO_FALLOW_VERSION="v0.5.0"
CARGO_FALLOW_SHA256_LINUX_X64="02963c30946235bef6b524236b6951be4ab0d435f1b386bf0a8bf35196e021f4"
CARGO_FALLOW_SHA256_DARWIN_ARM64="e8a8253ac93788e9d90dc90615d38cb194ff9d7a0e0d32fd295464aa2c4bae8f"

tool="${1:-}"
dest="${2:-$HOME/.local/bin}"

# Check the tool name first, so a bad name is a usage error (2) on any platform.
case "$tool" in
  fallow | cargo-fallow) ;;
  *)
    echo "usage: scripts/fallow-install.sh <fallow|cargo-fallow> [dest-dir]" >&2
    exit 2
    ;;
esac

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) platform="linux-x64" ;;
  Darwin-arm64) platform="darwin-arm64" ;;
  *)
    echo "fallow-install.sh: no pin for $(uname -s) $(uname -m)." >&2
    exit 1
    ;;
esac

case "$tool-$platform" in
  fallow-linux-x64)
    asset="fallow-x86_64-unknown-linux-gnu.tar.gz"; sha="$FALLOW_SHA256_LINUX_X64" ;;
  fallow-darwin-arm64)
    asset="fallow-aarch64-apple-darwin.tar.gz"; sha="$FALLOW_SHA256_DARWIN_ARM64" ;;
  cargo-fallow-linux-x64)
    asset="cargo-fallow-${CARGO_FALLOW_VERSION#v}-x86_64-unknown-linux-musl.tar.gz"
    sha="$CARGO_FALLOW_SHA256_LINUX_X64" ;;
  cargo-fallow-darwin-arm64)
    asset="cargo-fallow-${CARGO_FALLOW_VERSION#v}-aarch64-apple-darwin.tar.gz"
    sha="$CARGO_FALLOW_SHA256_DARWIN_ARM64" ;;
esac

if [[ "$tool" == "fallow" ]]; then
  url="https://github.com/fallow-rs/fallow/releases/download/${FALLOW_VERSION}/${asset}"
else
  url="https://github.com/fallow-rs/cargo-fallow/releases/download/${CARGO_FALLOW_VERSION}/${asset}"
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

curl -sSfL "$url" -o "$tmp/$asset"
if command -v sha256sum >/dev/null; then
  echo "${sha}  $tmp/$asset" | sha256sum -c -
else
  echo "${sha}  $tmp/$asset" | shasum -a 256 -c -
fi
mkdir -p "$tmp/x" "$dest"
tar -xzf "$tmp/$asset" -C "$tmp/x"

# fallow unpacks `fallow` at the top level; cargo-fallow unpacks into a folder.
bin="$(find "$tmp/x" -type f -name "$tool" -perm -u+x | head -n 1)"
if [[ -z "$bin" ]]; then
  echo "fallow-install.sh: $asset holds no '$tool' binary." >&2
  exit 1
fi
install -m 0755 "$bin" "$dest/$tool"
"$dest/$tool" --version
