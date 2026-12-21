#!/usr/bin/env bash
#
# Single pin for the secret and workflow gates (#438, ADR-0035): `gitleaks`
# (scripts/gitleaks.sh) and `zizmor` (scripts/zizmor.sh). CI, the pre-commit
# hook and the `cgs` recipes all use the binary this script installs, and
# ignore any copy on PATH, so an upgrade changes this file only.
#
# It installs into /.tools/<tool>-<version>/ on first use, and prints the
# binary's path on stdout. It verifies the release asset's sha256 BEFORE it
# unpacks it. A changed or replaced asset fails the install.
#
#   scripts/gate-tools.sh <gitleaks|zizmor>
#
# To bump: set the version, then copy each platform's sha256 from
# `gh api repos/<owner>/<tool>/releases/tags/v<version>` (each asset's `.digest`).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

GITLEAKS_VERSION="8.30.1"
ZIZMOR_VERSION="1.33.1"

tool="${1:-}"
platform="$(uname -s)-$(uname -m)"

case "$tool" in
  gitleaks)
    version="$GITLEAKS_VERSION"
    case "$platform" in
      Darwin-arm64)  target=darwin_arm64 sha=b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5 ;;
      Darwin-x86_64) target=darwin_x64   sha=dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709 ;;
      Linux-aarch64) target=linux_arm64  sha=e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080 ;;
      Linux-x86_64)  target=linux_x64    sha=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
    esac
    asset="gitleaks_${version}_${target:-}.tar.gz"
    url="https://github.com/gitleaks/gitleaks/releases/download/v$version/$asset"
    ;;
  zizmor)
    version="$ZIZMOR_VERSION"
    case "$platform" in
      Darwin-arm64)  target=aarch64-apple-darwin      sha=68516d45723aac36e9c87c47d56e8418009fcb919c6ceb44514d85b9d0c1c011 ;;
      Darwin-x86_64) target=x86_64-apple-darwin       sha=8b609d38243c6dd6ddd29bf93d02d886eb507383fe4735b1cde73e66e4de4f29 ;;
      Linux-aarch64) target=aarch64-unknown-linux-gnu sha=aa487c792a7cbbe86e4f8dccd3b66de33b3b51813c090aaa0842d7ea08a3fc35 ;;
      Linux-x86_64)  target=x86_64-unknown-linux-gnu  sha=3e6a301c7a820a2501915f5a9de8c0486da82bdec7965f068477538a98743d43 ;;
    esac
    asset="zizmor-${target:-}.tar.gz"
    url="https://github.com/zizmorcore/zizmor/releases/download/v$version/$asset"
    ;;
  *)
    echo "usage: scripts/gate-tools.sh <gitleaks|zizmor>" >&2
    exit 2
    ;;
esac
if [[ -z "${sha:-}" ]]; then
  echo "gate-tools.sh: no $tool pin for $platform." >&2
  exit 1
fi

bin="$ROOT/.tools/$tool-$version/$tool"
if [[ ! -x "$bin" ]]; then
  sha_cmd=(shasum -a 256)
  command -v sha256sum >/dev/null && sha_cmd=(sha256sum)
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp" "$bin.$$"' EXIT
  echo "Installing pinned $tool $version ($platform) into .tools/ ..." >&2
  curl -sSfL "$url" -o "$tmp/$asset"
  echo "$sha  $tmp/$asset" | "${sha_cmd[@]}" -c - >&2
  tar -xzf "$tmp/$asset" -C "$tmp" "$tool"
  # Stage beside $bin, then rename (atomic), so a concurrent run never
  # executes a half-written file.
  mkdir -p "$(dirname "$bin")"
  install -m 0755 "$tmp/$tool" "$bin.$$"
  mv -f "$bin.$$" "$bin"
fi
echo "$bin"
