# Rebuild the npm `dependsOn` lists of a syft CycloneDX SBOM from yarn.lock (#414).
#
#   jq --rawfile lock yarn.lock -f scripts/sbom-npm-links.jq sbom.json
#
# Each yarn.lock (v1) entry has this form; the entry maps its ranges to one version:
#
#   "@types/jsesc@^3.0.3", "@types/jsesc@^3.0.4":
#     version "3.0.3"
#     resolved "https://registry.npmjs.org/@types/jsesc/-/jsesc-3.0.3.tgz"
#     dependencies:
#       some-name "^1.0.0"
#
# An unknown package or range is an error: a silent gap would hide a wrong link.

def need($what): if . == null then error("sbom-npm-links: no match for " + $what) else . end;

# "name@version" -> bom-ref, from the components syft found.
( [ .components[]
    | select((.purl // "") | startswith("pkg:npm/"))
    | { key: (.name + "@" + .version), value: ."bom-ref" } ]
  | from_entries ) as $refs

# One object per entry: its "name@range" keys, its bom-ref and its dependencies.
# The name comes from the URL, because a key can be an alias ("vite@npm:...").
| [ $lock | split("\n\n")[]
    | split("\n") | map(select(test("^(#|$)") | not)) | select(length > 0)
    | (.[0] | rtrimstr(":") | split(", ") | map(gsub("\""; ""))) as $keys
    | (map(capture("^  version \"(?<v>[^\"]+)\"$").v) | first) as $version
    | (map(capture("^  resolved \"https?://[^/]+/(?<n>.+)/-/").n) | first
       | need("the URL of " + $keys[0])) as $name
    | { keys: $keys,
        ref: ($refs[$name + "@" + $version] | need($name + "@" + $version)),
        deps: map(capture("^    \"?(?<n>[^\" ]+)\"? \"?(?<r>[^\"]*)\"?$") | .n + "@" + .r) }
  ] as $entries

| ( [ $entries[] | .ref as $ref | .keys[] | { key: ., value: $ref } ] | from_entries ) as $resolved
| ( [ $entries[] | { key: .ref, value: (.deps | map(. as $d | $resolved[$d] | need($d)) | unique) } ]
    | from_entries ) as $links

# Keep syft's non-npm entries; replace all npm ones.
| .dependencies |= (
    map(select(.ref | startswith("pkg:npm/") | not))
    + ($links | to_entries | map(select(.value != []) | { ref: .key, dependsOn: .value })))
