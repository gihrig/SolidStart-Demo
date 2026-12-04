# Research: Fallow (wayfinder #317, ticket #322)

Measured 2026-11-30 on this repository (macOS arm64). Tool binaries came from
GitHub release assets, were run from `/tmp`, and were not installed globally.

## What "Fallow" is (name check)

There is no name collision, but there are **two sibling tools** from one
organization (`fallow-rs`). Pick by language.

| Crate / package | Targets | Repo | Version |
|---|---|---|---|
| `fallow` (crates.io) | TypeScript and JavaScript | https://github.com/fallow-rs/fallow | 3.51.0 |
| `cargo-fallow` (crates.io) | Rust workspaces | https://github.com/fallow-rs/cargo-fallow | 0.5.0 |

The crates.io API (`description` of `fallow`) says:

> "Codebase intelligence for TypeScript and JavaScript. Installs the fallow command of fallow-cli. For Rust, install cargo-fallow"

The `fallow` crate itself is a stub (`"linecounts":{"languages":{"Rust":{"code_lines":6,...`);
the real code is in `fallow-cli`. The cargo-fallow README warns:

> "Do not run `cargo install fallow`. That command installs fallow for TypeScript and JavaScript."

So the owner's link (https://crates.io/crates/fallow) is the **JS/TS** tool.
For the Rust back-end the tool is `cargo-fallow`. The map's "cargo-fallow" and
"Fallow" entries are two real, separate tools.

Both do much more than dead code. The `fallow` README:

> "Health, complexity, duplication, architecture, styling, and unused code, from one graph of your repository."

Both also include opt-in mutation testing. This overlaps other map tickets
(Stryker, cargo-mutants, CRAP score, dependency-cruiser).

## 1. What does the tool find?

`fallow` (JS/TS), from its README table: a changed-file gate (`fallow audit`),
complexity hotspots and a 0-100 health score (`fallow health`), architecture
boundaries and circular dependencies, duplication, CSS styling drift, unused
files/exports/types/class and enum members/dependencies (`fallow dead-code`,
with `fallow fix`), opt-in mutation testing, opt-in security candidates,
opt-in similar-code (local model), feature flags.

`cargo-fallow` (Rust), from its README table: unused, misplaced and
feature-only dependencies (`deps`); `pub` items that can be `pub(crate)`
(`visibility`); `.rs` files no target compiles (`files`); clone groups
(`dupes`); cyclomatic/cognitive complexity, a CRAP score from LCOV, a health
score (`complexity`); crate/module boundary rules (`boundaries`); size limits;
public API diff against a base ref (`api`); mutation testing (`mutants`). It
parses with `ra_ap_syntax` and does not compile the workspace first.

Observed on this repository (classification in Q3).

Front-end, `fallow dead-code` (v3.51.0, run in `frontend/`, 61 findings):

```text
unused_files 1, unused_exports 1, unused_types 46, unused_dependencies 2,
unlisted_dependencies 1, duplicate_exports 6, dev_dependencies_in_production 4
```

Front-end, bare `fallow` (all analyses): duplication 156 of 8453 lines (1.85%),
4 clone groups. Health: 3145 functions analyzed, 4 above threshold (max
cyclomatic 20, max cognitive 15), average maintainability 91.4. The four are
`PostCard` (cyclomatic 19, cognitive 12, severity high), `AuthTestConsumer`,
`onKeyDown`, `handleKeyDown` (moderate).

Back-end, `cargo fallow check` (v0.5.0, run in `backend/`, 281 findings, health
84.6, grade B):

```text
visibility/unnecessary-public 136, dupes/code-duplication 133,
deps/unused-dependency 7, visibility/unnecessary-restricted-visibility 3,
deps/misplaced-dependency 1, complexity/complexity 1
duplication_percentage 9.54, unused_deps 8, large_functions 19
```

Example dependency messages (exact, from the JSON report):

```text
Remove `lib-auth` from [dependencies].
Remove `strum_macros` from [dependencies].
Move `serde_json` from [dependencies] to [dev-dependencies].
```

The one complexity finding: "`handle_socket` has cyclomatic complexity 18 and
cognitive complexity 29." at `crates/libs/lib-web/src/ws/socket.rs:99`.

## 2. How long does it run on this repository?

Wall clock via `time`. Front-end runs used `--no-cache`.

| Run | Wall time |
|---|---|
| `fallow dead-code` (frontend/, 3 runs) | 0.30 s, 0.24 s, 0.20 s |
| `fallow` all analyses (frontend/) | 0.51 s |
| `cargo fallow check` (backend/, 2 runs) | 0.52 s, 0.51 s |
| `cargo fallow check --only deps` (backend/) | 0.66 s |
| For comparison: `cargo udeps --workspace --all-targets` (cold target dir) | 33.3 s |

Neither tool needs a build. `cargo-fallow` only calls `cargo metadata` (its
log: "Resolving the workspace with cargo metadata: 0.4 s"). The front-end needs
`bun install` first for accurate results (Q3).

## 3. How many false positives does it give?

Method: ran with **no config**, then checked each class against the repo.
Counts are observations. Whether a finding is wanted is the maintainer's call.

Front-end (61 findings, no config):

- **Confirmed false positives (2).**
  - `unlisted_dependencies` flags `~backend-bindings`. It is a tsconfig path
    alias, not a package. `frontend/tsconfig.json`:
    ```json
    "~backend-bindings/*": ["../backend/crates/services/web-server/bindings/*"]
    ```
  - `unused_dev_dependencies` flags `solid-mdx`. `frontend/app.config.ts` uses
    it as a string:
    ```ts
    providerImportSource: "solid-mdx",
    ```
- **Environment-dependent.** Without `node_modules` it reported 62 findings,
  plus the diagnostic "'node_modules' does not exist. ... framework plugins
  that activate on an installed package stay inactive". It also flagged
  `@mdx-js/mdx` as unused. After `bun install --frozen-lockfile --ignore-scripts`
  it reported 61 and dropped that one. CI must install before the run.
- **True by definition, possibly noise by convention (48).** 46 `unused_types`
  (exported `*Props`/`*Deps` types used only in their own file; for example
  `AuthorProps` appears only in `src/components/Author.tsx`:
  `export interface AuthorProps {` and
  `export default function Author(props: AuthorProps)`), plus `THEMES`
  (`export const THEMES = ["system", "light", "dark"] as const;`, used only in
  `src/lib/theme.ts`), plus one file under `planning/archive/jedi-src/style.css`.
- **Policy-dependent (4).** `dev_dependencies_in_production` flags `solid-js`,
  `@solidjs/start`, `@solidjs/router`, `@solidjs/meta`. `frontend/Dockerfile`
  has `RUN bun install --frozen-lockfile` (dev deps included) and
  `COPY --from=base /app/node_modules ./node_modules`, so the split has no
  runtime effect here.
- **Looks correct (7).** `concurrently` appears only in `package.json` (no
  script uses it). Six `duplicate_exports` are same-named types in
  `src/types/backend/index.ts` and `src/types/jedi.ts`.
- Two analyses did not run, per the tool's own diagnostics: "No architecture
  boundaries are configured" and "No rule packs are configured".

Back-end (no config):

- **Dependency findings, tested by experiment.** I removed `lib-auth`,
  `serde_with`, `strum_macros`, `uuid` from
  `backend/crates/services/web-server/Cargo.toml`, ran
  `cargo check -p web-server --all-targets`, and it finished clean (`Finished
  dev profile`). I reverted with `git checkout`. These four are true
  positives. `grep` finds none of `lib_auth`, `strum_macros`, `serde_with`,
  `uuid::` in `web-server/src` or `examples`.
- The tool marks the risky ones itself: "The entry turns on features, and
  another dependency can need them through feature unification. So `cargo
  fallow fix` does not change it." I did not test `serde`, `tokio` (in two
  crates), `futures` (lib-rpc-core), or `serde_json` (move to dev).
- **`unnecessary-public` (136; 130 in lib-core).** Not verified by compile.
  Example: "Only its own crate uses the function `config::core_config`. Make it
  `pub(crate)`." Project memory notes that `private_interfaces` can block
  `pub` to `pub(crate)` under `-D warnings`; I did not test it on these.
- **Duplication (133 findings, 9.54%).** Not triaged.

## 4. Does it work with Bun and Vite+, or with the Rust toolchain?

- **Front-end.** It ran with no config on `frontend/` (`"packageManager":
  "bun@1.4.2"`, `vite-plus`). It found 73 entry points, all
  `'sources': {'plugin': 73}`. The README says "fallow reads npm, yarn, and pnpm
  workspaces"; Bun is not named. This repo is a single package and the run
  worked. I did not test Bun workspaces or how it reads `bun.lock`.
  `frontend/vite.config.ts` has `import { defineConfig } from "vite-plus";`
  and caused no error. The README claims "Over 100 built-in framework plugins";
  I did not look for a Solid or Vite+ plugin by name. No Node.js is needed:
  "Static analysis needs no TypeScript compiler and no Node.js runtime."
- **Back-end.** `cargo-fallow` reads `cargo metadata` and runs as a cargo
  subcommand. It worked on the 7-member workspace with no config. The README
  lists MSRV 1.98 for building from source (not tested; I used the prebuilt
  binary). `mutants` also needs `cargo-nextest` and `llvm-tools` (not tested).
- Exit codes: `fallow dead-code` exited 1 ("Exit code 1: gate
  error-severity-findings (55 at or above error) failed"). `cargo fallow`
  reports gates with `'enforced': False` and needs `--fail-on-issues` to exit 1.
  Both offer `--baseline`/`--save-baseline` and `--changed-since`.

## 5. Can it be pinned to an immutable reference?

Yes, several ways.

- Release assets with checksums. Verified:
  `fallow-aarch64-apple-darwin.tar.gz` sha256
  `4a610d55df426b626a6a61af3e7504ad721f4009ef78bc55c8114d7a77b192a3` equals the
  GitHub asset digest (`gh api`, `.digest`). `cargo-fallow-0.5.0-aarch64-apple-darwin.tar.gz`
  sha256 `e8a8253ac93788e9d90dc90615d38cb194ff9d7a0e0d32fd295464aa2c4bae8f`
  equals its `SHA256SUMS` line. Releases also ship `.sig` files (scheme not
  checked) and a CycloneDX SBOM per target (`fallow-<target>.cdx.json`).
- `cargo install cargo-fallow --locked --version =0.5.0`. The README: "`--locked`
  uses the dependency versions in `Cargo.lock`". crates.io records a checksum
  per version and trusted-publishing data (`trustpub_data` with GitHub run id
  and commit SHA).
- npm: `npm install --save-dev fallow`. The Action "installs the fallow version
  that the project's `package.json` names. Pin an exact version there".
  `bun.lock` would hold the integrity hash.
- GitHub Action: the README example is `uses: fallow-rs/fallow@v3` (a moving
  tag). A commit SHA pin matches this repo's policy; not tested.

## 6. Is it maintained, and what is its license?

- License: MIT for both (`"license":"MIT"` in the GitHub API and crates.io).
- `fallow-rs/fallow`: created 2026-03-17, last push 2026-11-30, 5,438 stars,
  not archived, 42 open issues. Releases 3.49.0 (11-26), 3.50.0 (11-27), 3.51.0
  (11-29). One main contributor (5,250 commits) plus dependabot (669).
- `fallow-rs/cargo-fallow`: created 2026-11-01, last push 2026-11-30, 4 stars,
  5 releases in 19 days. Its README: "cargo-fallow is at version 0.x. The JSON
  output can change in a minor release." crates.io: 99 downloads total.
- Security process (SECURITY.md): private reporting, CodeQL on PRs, an OpenVEX
  file, per-release SBOM, and "Only the latest minor release of fallow receives
  security fixes."
- Analysis does not run project code: "A `package.json` lifecycle script is
  read as data and never run."

## 7. What does it cost?

The CLI, Action and both crates are free and MIT. The README asks for optional
sponsorship ("you can support its development through GitHub Sponsors").
Telemetry is opt-in. Runtime coverage is an optional add-on tied to "Fallow
Cloud" (https://docs.fallow.cloud/beacon/); I found no pricing and did not use
it. The checks measured above do not need it.

## 8. Does it do the same job as a gate that runs now?

Existing gates (quoted).

`backend/Scripts.toml`:

```toml
udeps = { command = "cargo +nightly udeps --workspace --all-targets", info = "Unused-dependency report (requires nightly; report-only, no CI gate)" }
check = { command = "cargo fmt --all && cargo clippy --all-targets -- -D warnings", info = "Back-end format + lint + type-check (cargo fmt; clippy -D warnings)" }
```

`frontend/package.json`: `"check": "vp check --fix"`, `"check:type": "vpx tsc --noEmit"`.
`frontend/vite.config.ts`: `lint: { options: { typeAware: true, typeCheck: true } },`.
`backend/Cargo.toml`: `unsafe_code = "forbid"` and
`all = { level = "warn", priority = -1 }` (the `nursery` group is commented out).

| Fallow check | Existing gate | Overlap |
|---|---|---|
| `cargo fallow deps` | `cargo udeps` | Same job. **They disagree here.** udeps printed "All deps seem to have been used." and fallow reported 8; the compile experiment confirms 4 of them. |
| `cargo fallow visibility` | none found (`rust` lints set only `unsafe_code`) | New. |
| `cargo fallow complexity` | clippy `all` (complexity lints are not enabled beyond that group) | Not verified lint by lint. |
| `dupes` (both) | none found | New. |
| `fallow dead-code` | Oxlint via `vp check`; `tsc --noEmit` | Partial at most. I did not verify whether Oxlint or tsc flag unused exports, unused files or unused `package.json` deps. Not measured. |
| `fallow health`, CRAP | none | Overlaps the CRAP score and CodeScene tickets. |
| mutation (`fallow mutation`, `cargo fallow mutants`) | none | Overlaps Stryker and cargo-mutants tickets. |
| boundaries, circular deps | none | Overlaps dependency-cruiser and cargo-modules tickets. Not configured here, so 0 results mean "nothing measured". |
| `cargo fallow api` | none | New. |

## Recommendation input (facts only)

- Two tools, one per language. The JS/TS tool is 8 months old with a weekly or
  faster release cadence and 5,438 stars. The Rust tool is 4 weeks old, 0.x,
  4 stars, with JSON output that may change in minor releases.
- Free, MIT. Pinnable by exact version and by sha256.
- Runtime: about 0.2 to 0.7 s per side on this repo.
- With no config: 61 front-end findings (2 confirmed false positives, 48 true
  but about export conventions, 4 policy-dependent) and 281 back-end findings
  (4 of 8 dependency findings verified real; visibility and duplication not
  verified).
- `cargo fallow deps` found real unused dependencies that `cargo udeps` missed
  here. udeps is currently report-only with no CI gate.
- `--baseline` and `--changed-since` exist, so a new-findings-only gate is
  possible without clearing the backlog.
- Not tested: Bun workspaces, SHA-pinned Action, `.sig` verification, mutation
  commands, building `cargo-fallow` from source, boundary config, Fallow Cloud
  pricing.
