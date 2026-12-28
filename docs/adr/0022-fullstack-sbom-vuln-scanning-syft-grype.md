# Full-stack SBOM + vulnerability scanning with syft + grype; Snyk abandoned

Origin: #18

The project needs an SBOM (a Software Bill of Materials: the list of each
dependency) and a vulnerability scan of both subtrees. `snyk sbom test` and
`snyk sbom monitor` need the Snyk Enterprise plan, and this project is on the
free plan. The research notes in `docs/research/` hold the cited evidence.

## Decisions

- **One SBOM for the whole repo, made by syft.** One CycloneDX 1.6 JSON file,
  `/sbom.cdx.json`, covers the Rust and the TypeScript dependencies.
- **The npm input is a derived `yarn.lock`.** syft reads `bun.lock` in part, and
  the result changes from run to run. So `scripts/sbom.sh` converts `bun.lock`
  to a temporary `yarn.lock`, which syft reads in full and the same way each
  time. The `yarn.lock` is never committed.
- **The script corrects two syft errors on `yarn.lock`** (#414). syft links a
  parent to each installed version of a dependency, so
  `scripts/sbom-npm-links.jq` makes the npm links again from `yarn.lock`. syft
  also reads a wrong version from a tarball name such as
  `json-rpc-2.0-1.8.1.tgz`, so the script removes that URL before the scan. A
  package or a range with no match stops the script.
- **The SBOM is normalized, committed and checked by a drift guard.** The script
  removes the random `serialNumber` and the `metadata.timestamp`, removes local
  paths, and sorts the components and dependencies. So the file changes only
  when a dependency changes. `cgs sbom:check` makes the SBOM again and fails on
  a difference.
- **grype is the gate; syft never gates.** grype scans the SBOM with
  `--fail-on high`, so a High or a Critical finding fails. `scripts/grype-scan.sh`
  maps each exit code: `2` is a finding (fail), `0` is clean, `100` is "a DB
  update is available" (pass with a notice), and any other code is a tool error
  (fail).
- **VEX records a finding that does not apply.** VEX (Vulnerability Exploitability
  eXchange) is a file of statements about findings. `/vex.openvex.json` is an
  OpenVEX document that grype reads through `--vex`. A `not_affected` statement
  names the affected package's purl as the product. A validity guard,
  `scripts/vex-check.sh`, scans without the VEX and fails if a statement matches
  no real finding.
- **`bun audit` gates the front-end at every severity (#489).** grype fails only on High
  or Critical. `scripts/audit-fe.sh` ignores the findings that the VEX file marks
  `not_affected`, and fails on any other finding.
- **The Rust tools each have one role.**
  - `cargo-audit` gates with `--deny warnings`. It reads RustSec directly, so it
    catches `unmaintained`, `unsound` and yanked crates that grype misses.
  - `cargo-deny` gates on licenses, bans and sources.
  - `cargo-auditable` embeds the dependency list in each release binary, so
    `cargo audit bin` can audit a shipped binary.
  - `cargo-fallow` and `cargo-geiger` report only, and run only locally (#442).
    A finding does not fail them; a tool failure does. cargo-fallow lists unused
    dependencies and complex functions; `cgs fallow:be:all` runs all the
    `cargo fallow check` analyses. geiger counts `unsafe` in dependencies, which
    the project does not control; the workspace forbids `unsafe` in its own code.
  - cargo-fallow replaced `cargo-udeps` (#341). It found 7 unused dependencies in
    `backend/`, and a build confirmed all 7; cargo-udeps found none of them. It
    also runs on stable Rust, but cargo-udeps needs nightly. The accepted risk:
    cargo-fallow is 0.x with one maintainer, so its output can change. It only
    reports, and `scripts/fallow-install.sh` pins its version and checksum.
- **The scan runs in four places.**
  1. `cgs scan`, by hand.
  2. A pre-push hook. It scans the committed SBOM of each pushed ref with the
     cached DB, offline. A missing DB, or a DB older than five days, blocks the
     push.
  3. CI, on each PR and each push to `main`.
  4. A daily CI schedule, which finds a new advisory on an unchanged
     dependency.

  The root `cgs update` updates the dependencies and regenerates the SBOM (#444,
  ADR-0035). It then runs the full local gate, which includes `cargo audit`,
  `cargo deny`, the grype gate and the VEX guard. If one fails, no update PR
  opens.
- **Fix a finding by a re-resolve first.** A fresh `bun.lock` from the declared
  ranges fixes most transitive findings. Use a `package.json` override only
  for a transitive that a parent pins to an exact vulnerable version. bun
  overrides are global by name, so a broad override can force a version below a
  consumer's range.

  One exception is permitted. An override can go above a parent's declared
  range when all of these are true:
  1. The finding is High or Critical.
  2. No release of any parent permits a fixed version.
  3. The fixed version does not break the code paths that the project runs.
     The full gate set (`cgs check`, `test`, `test:e2e`, `build`) must pass.

  The commit that adds the override must name the advisory, the parent and its
  range, and why the out-of-range version is safe. Example: `tar` 8 under
  `@mapbox/node-pre-gyp` 2.0.3 (`"tar": "^7.4.0"`), for GHSA-9239-v992-p74f
  (#351). node-pre-gyp loads `tar` only in commands that the build never runs.
  Remove the override when a parent release permits the fixed version.
- **Each tool is pinned with a checksum.** `scripts/sbom.sh` downloads its
  pinned syft and checks the sha256 before it runs it. It ignores any `syft` on
  `PATH`, because a new syft changes the catalog output. `scripts/grype-install.sh`
  pins grype for CI in the same way.

## Considered and rejected

- **Snyk through the SBOM CLI.** It needs the Enterprise plan.
- **`cargo-sbom` or `cargo-cyclonedx`.** Each is Rust-only, so it cannot make
  one SBOM for both stacks.
- **grype alone, with no `cargo-audit`.** grype misses the RustSec signals
  that are not CVEs.
- **A pre-commit grype hook.** A full scan is too slow for each commit.
- **No scheduled scan.** A hook runs only on a change, so it never sees a new
  advisory on an old dependency.
- **A broad override set.** Overrides bypass each parent's range.

## Consequences

- If a check assumes that grype exits `1` on a finding, it is wrong. Without
  `--fail-on`, grype exits `0` even when it prints findings.
- The pre-push hook is a local convenience. The CI job is the real gate, and
  `git push --no-verify` skips only the hook.
- The gate of `cgs update` sees only advisories published before it runs. Before
  you merge the update PR, run `cgs audit` and `cgs scan`.
- No third-party account or secret is needed.
