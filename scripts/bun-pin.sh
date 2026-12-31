#!/usr/bin/env bash
#
# Raises the bun pin of the checkout in the current folder (ADR-0035). `bun update`
# does not change it. scripts/update-pr.sh runs this before the package updates.
#
# - One version for the three pins: `packageManager` and `@types/bun` in
#   frontend/package.json, and the `oven/bun` image in frontend/Dockerfile.
# - The newest stable version with the same major version. A new major version is
#   a manual change.
# - `bun` and `@types/bun` must both have it, for at least the `minimumReleaseAge`
#   of frontend/bunfig.toml. The image must exist, because no gate builds it.
# - `bun` must run the new version. Without the Vite+ shim (`vp env on bun`), the
#   system bun runs, and a new pin would fail the gate and block each update.
#
# Needs bun, npm, jq, docker and the network. Test: scripts/update-pr.test.sh
set -euo pipefail

current="$(jq -er '.packageManager | ltrimstr("bun@")' frontend/package.json)"
age="$(sed -n 's/^minimumReleaseAge = \([0-9][0-9]*\).*/\1/p' frontend/bunfig.toml)"
[[ -n "$age" ]] || { echo "bun-pin: no minimumReleaseAge in frontend/bunfig.toml." >&2; exit 1; }

bun="$(npm view bun time versions --json)"
types="$(npm view @types/bun time versions --json)"
# Prints nothing if there is no newer version. `time` can list a removed version,
# but `versions` does not.
new="$(jq -nr --arg current "$current" --argjson age "$age" \
  --slurpfile bun <(echo "$bun") --slurpfile types <(echo "$types") '
  def parts: split(".") | map(tonumber);
  def usable: . as $p | [$p.versions[]
    | select(test("^[0-9]+\\.[0-9]+\\.[0-9]+$"))
    | select(($p.time[.] | sub("\\.[0-9]+Z$"; "Z") | fromdate) <= now - $age)];
  ($bun[0] | usable) as $b | ($types[0] | usable) as $t
  | [$b[] | select(IN($t[]))
      | select(parts > ($current | parts) and parts[0] == ($current | parts)[0])]
  | max_by(parts) // empty')"

if [[ -z "$new" ]]; then
  echo "bun-pin: no newer bun than $current."
  exit 0
fi
if ! docker manifest inspect "oven/bun:$new" >/dev/null 2>&1; then
  echo "bun-pin: cannot find the image oven/bun:$new. The pin stays at $current."
  exit 0
fi
# The shim reads the pin of the current folder, and downloads that version.
probe="$(mktemp -d)"
trap 'rm -rf "$probe"' EXIT
echo "{\"packageManager\": \"bun@$new\"}" >"$probe/package.json"
got="$(cd "$probe" && bun --version)" || got="no bun"
if [[ "$got" != "$new" ]]; then
  echo "bun-pin: bun $new is available, but $got runs. Run 'vp env on bun'. The pin stays at $current."
  exit 0
fi
sed -i '' -e "s|\"packageManager\": \"bun@[^\"]*\"|\"packageManager\": \"bun@$new\"|" \
  -e "s|\"@types/bun\": \"[^\"]*\"|\"@types/bun\": \"$new\"|" frontend/package.json
sed -i '' "s|^FROM oven/bun:[^ ]*|FROM oven/bun:$new|" frontend/Dockerfile
echo "bun-pin: bun $current -> $new."
