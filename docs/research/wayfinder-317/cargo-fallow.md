# Research: cargo-fallow

Ticket: #323. Map: #317. Date: 2026-11-30.

**cargo-fallow 0.5.0 is a Cargo subcommand for static analysis of Rust workspaces. It is more than a dead-code tool.**
On `backend/` it finds 7 unused dependencies (all 7 confirmed by a build) that `cargo udeps` does not report.
It also reports 139 visibility-narrowing findings.

## Sources

- crates.io API, `cargo-fallow` 0.5.0 (license MIT, rust_version 1.98, published 2026-11-19).
- Repository: https://github.com/fallow-rs/cargo-fallow (README, `docs/`, `SECURITY.md`, releases, tags).
- Sibling crate `fallow` (JavaScript/TypeScript). Its crates.io description says "For Rust, install cargo-fallow".
- Measurements: cargo-fallow 0.5.0 installed with `cargo install cargo-fallow --version 0.5.0 --locked --root /tmp/cfroot` (nothing global). Run on `backend/` of this repo, on a clean worktree.
- Machine: macOS (darwin 24.6), `rustc 1.100.0-nightly (923c95cdf 2026-09-16)`.

## 1. What does the tool find?

The README says:

> cargo-fallow finds unused dependencies, `pub` items that only their own crate uses, duplicated code, complex functions and boundary violations.
> Its mutation tests show the code changes that your tests do not detect.

Checks, from the README table (`cargo fallow check` runs all static checks):

| Check | Command |
|---|---|
| Unused, misplaced and feature-only dependencies, unused features | `cargo fallow deps`, `cargo fallow fix` |
| Dead public items, items only their own crate uses | `cargo fallow visibility` |
| `.rs` files that no target compiles | `cargo fallow files` |
| Clone groups (duplicated code) | `cargo fallow dupes` |
| Cyclomatic and cognitive complexity, CRAP score from LCOV | `cargo fallow complexity` |
| Crate and module dependency rules | `cargo fallow boundaries` |
| File and function size limits | `cargo fallow size` |
| Public API diff against a base ref | `cargo fallow api --base <REF>` |
| Mutation testing (opt-in, runs the tests) | `cargo fallow mutants` |

How it works (README): "It reads `cargo metadata`, parses your source with `ra_ap_syntax` ... and builds a module graph of the workspace. The static checks work from this graph and the syntax tree, so you do not have to compile the workspace first."

On dead code specifically, `docs/visibility.md` defines:

> | `dead-public` | A `pub` item that is not reachable from a root. | Remove the item, or make it `pub(crate)` to let the compiler confirm the dead code. |
> | `unnecessary-public` | A `pub` item that only its own crate uses. | `pub` to `pub(crate)`. |

It does not find dead private functions or unused imports. rustc/clippy already do that.

Result on `backend/` (`cargo fallow check --offline --locked`):

```text
cargo fallow check: 7 members, 8 targets
Checks: parse, deps, files, visibility, boundaries, size, complexity, dupes
Health (rust): 84.6 (B), formula version 2
281 issues
```

| Check | Result on `backend/` |
|---|---|
| deps | 7 unused dependencies, 1 "move to dev-dependencies" |
| files | 0 unused files |
| visibility | 139 findings: 0 dead-public, 136 unnecessary-public, 3 unnecessary-restricted-visibility. 90 more candidates stay undecided (need `--precise`) |
| boundaries | 0 rules configured |
| size | 19 functions over the 60-line limit (mostly tests in `web-server/src/app.rs`) |
| complexity | 1 function (`lib-web/src/ws/socket.rs:99 handle_socket`, cyclomatic 18, cognitive 29) |
| dupes | 53 clone groups, "1336 of 14006 lines duplicated (9.54%)" |

Unused dependencies, exact output:

```text
crates/libs/lib-rpc-core/Cargo.toml
    :18 futures [dependencies]
    :25 tokio [dependencies]
crates/services/web-server/Cargo.toml
    :14 lib-auth [dependencies]
    :21 serde [dependencies]
    :23 serde_with [dependencies]
    :24 strum_macros [dependencies]
    :29 uuid [dependencies]
Move to [dev-dependencies] (1)
    :22 serde_json [dependencies], used only by unit-test, example
```

## 2. How long does it run on this repository?

- Install: `cargo install ... --locked` took 3 min 38 s (one time, compiles 48k lines plus dependencies).
- `cargo fallow check --offline --locked` on `backend/` (7 members, 102 files): 0.69 s and 0.79 s in two runs. It does not compile the workspace.
- `cargo fallow fix --yes` took 47 s (on a copy). That figure includes a cargo step, so it is not the cost of `check`.
- Mutation testing (`mutants`) was not run. It needs `cargo-nextest` and `llvm-tools`, and it builds and runs the tests, which need a database in this repo. It is out of scope for this ticket (cargo-mutants has its own ticket on the map).

## 3. How many false positives does it give?

Measured on `backend/`.

Unused dependencies: 0 false positives out of 7 (plus 1 misplaced).

- Source search. `crates/services/web-server/src` and `examples` contain only `serde_json` references (`use serde_json::{json, Value};`). No `serde::`, `uuid`, `lib_auth`, `strum` or `serde_with` text appears.
- Build test. On a scratch copy in `/tmp`, I deleted the 7 lines and ran `cargo check --workspace --all-targets --offline`. Result: `Finished dev profile ... target(s) in 35.83s`, no errors.
- The 8th finding says `serde_json` in `web-server` is used only by "unit-test, example". The `use serde_json` at `app.rs:61` is inside `mod tests` (`#[cfg(test)]` at line 49). Consistent.

Visibility (`unnecessary-public`, `unnecessary-restricted-visibility`): 0 false positives found.

- I ran `cargo fallow fix --yes` on a scratch copy. It rewrote the visibility of 20 files.
- Then `cargo check --workspace --all-targets --offline` finished with no errors and no warnings (`Finished ... in 6.25s`).
- I did not run the tests (they need a database), so behavior is unchecked.
- Spot checks: `b64u_decode` is only called in `lib-utils` itself (`envs.rs`, `b64.rs`). `core_config` is only imported by `lib-core/src/lib.rs`. `lib-web` modules `log` and `utils` are only used as `crate::log` and `crate::utils`.
- Caveat: most findings are `pub` fields on model structs. They are correct by Rust visibility rules. They might still be wanted as API (for example for serde or `ts-rs` consumers). That is a policy choice, not an error.
- Fast mode leaves 90 candidates undecided. The README says: "When cargo-fallow cannot tell from the syntax if code uses an item, it counts the item as used."
- Dependency and visibility rules treat the repo's libraries as internal because each has `publish = false`. Example from `backend/crates/libs/lib-core/Cargo.toml`: `publish = false # internal crate, never published (cargo-deny licenses.private.ignore)`. `docs/visibility.md`: "A library that a registry can publish ... Users outside the workspace can use its exported items." So `publish = false` is what makes the findings apply.

Size, complexity, dupes are threshold reports, not defects. Defaults were not tuned (limits 2000/60 lines, cyclomatic 20, cognitive 15). `dupes` reports 9.54% duplication, mostly repeated `Filter` structs and per-crate `error.rs` blocks.

Not measured: rust-analyzer `--precise` mode (needs the `precise` cargo feature build and `rust-src`).

## 4. Does it work with the Rust toolchain?

Yes. It is Rust-only, so Bun and Vite+ do not apply.

- It needs Rust 1.98 or newer (crates.io `rust_version: "1.98"`). This repo's installed toolchain is `1.100.0-nightly`, so it fits. The README's GitHub Action example uses `toolchain: stable`. I did not test it on a stable toolchain.
- It runs as `cargo fallow`. Config goes in `Cargo.toml`: "The configuration is in `Cargo.toml`. You do not need a separate configuration file" (`[workspace.metadata.fallow]`).
- `backend/Cargo.toml` is a normal workspace (`resolver = "2"`, 7 members), and it worked without any config.
- The static checks do not compile or run build scripts. `SECURITY.md`: "They do not compile the workspace, they do not run build scripts or procedural macros, and they do not use the network." `deps` calls `cargo metadata`, which may use the network unless `--offline` is given (`docs/dependencies.md`).
- `Cargo.lock` is left unchanged: "A `check` run does not change `Cargo.lock`". `git status` in the worktree was clean after my runs.
- `fix` edits sources and manifests. `mutants` runs build scripts and tests in a copy of the workspace.
- CI: a GitHub Action in the same repo (`fallow-rs/cargo-fallow@<sha>`) with job summary, annotations, optional SARIF and PR comment. Output formats: human, json, sarif, codeclimate, compact, markdown, github-annotations, github-summary.
- Exit codes: `0` pass, `1` an enforced gate failed, `2` bad input. Gates only fail the run with `--fail-on-issues`.

## 5. Can it be pinned to an immutable reference?

Yes, several ways.

- crates.io version plus checksum. `cargo install cargo-fallow --version 0.5.0 --locked` (crates.io lists checksum `ff02003c9fbf18f20d7383edc1ac6e4cf6fc8076022a5de64bee85ca82ac5825` for 0.5.0). `--locked` uses the tool's own `Cargo.lock`.
- Git tag `v0.5.0`, which is an annotated tag pointing at commit `623615bccb7881746c48107414d6a58dec7804a3`. That is the same SHA crates.io records in `trustpub_data` (the crate was published from GitHub by trusted publishing, run `44487529641`).
- Prebuilt release binaries (Linux musl, macOS, Windows). Each archive has a `.sha256` and a `.sig` file. I did not verify the signatures, and I did not find the signing scheme described in the files I read.
- GitHub Action: the README says "Pin each action to a full commit SHA." The SHA form `fallow-rs/cargo-fallow@<sha> # v0.5.0` fits the repo's pin-everything policy.
- Cost: compiling from source takes 3 min 38 s on this machine per install (no cache). A prebuilt binary avoids that.

## 6. Is it maintained, and what is its license?

License: MIT (crates.io `license: "MIT"`, GitHub `license.spdx_id: "MIT"`).

Maintenance, from the GitHub and crates.io APIs on 2026-11-30:

| Fact | Value |
|---|---|
| Repo created | 2026-11-01 |
| Last push | 2026-11-30 |
| Releases | v0.1.0 (11-04), v0.2.0 (11-05), v0.3.0 (11-06), v0.4.0 (11-17), v0.5.0 (11-19) |
| Stars | 4 |
| Open issues | 0 |
| Contributors | `BartWaardenburg` and `dependabot[bot]` |
| crates.io downloads | 99 total (23 for 0.5.0) |
| Archived | no |

- It is new (one month old), single-maintainer and low-adoption.
- The README warns: "cargo-fallow is at version 0.x. The JSON output can change in a minor release."
- Security policy: "Only the latest minor release of cargo-fallow receives security fixes." A vulnerability report channel exists (`SECURITY.md`).
- It is the Rust sibling of `fallow` for JavaScript/TypeScript. That tool is a separate ticket on the map.

## 7. What does it cost?

Free. MIT, no paid tier mentioned in the README or crates.io page. CI cost is small: a 3 min 38 s install without a binary cache, then under a second for `check` on this workspace.

## 8. Does it do the same job as a gate that runs now?

Existing gates, quoted from `backend/Scripts.toml`:

```toml
audit = { command = "cargo audit --deny warnings", ...
deny = { command = "cargo deny check licenses bans sources", info = "Dependency-policy gate (licenses/bans/sources; policy: deny.toml). RustSec is in `audit`" }
udeps = { command = "cargo +nightly udeps --workspace --all-targets", info = "Unused-dependency report (requires nightly; report-only, no CI gate)" }
```

Workspace lints, from `backend/Cargo.toml`:

```toml
[workspace.lints.rust]
unsafe_code = "forbid"
# unused = { level = "allow", priority = -1 } # For exploratory dev.
...
[workspace.lints.clippy]
all = { level = "warn", priority = -1 }
```

| Existing gate | Overlap with cargo-fallow |
|---|---|
| `cargo udeps` | Direct overlap on unused dependencies. Not the same result (see below). |
| rustc `dead_code` / clippy | Partial. rustc flags unused private items. For a library, `pub` items are never reported. cargo-fallow's `dead-public` and `unnecessary-public` cover `pub` items. `backend/` has `dead-public`: 0, so nothing new there today. |
| `cargo deny` | None. deny checks licenses, bans, sources. fallow does not check them. |
| `cargo audit`, grype, geiger | None. |

The udeps result differs. I ran `CARGO_TARGET_DIR=/tmp/udeps-target cargo +nightly udeps --workspace --all-targets --offline` (36.8 s). Its output:

```text
All deps seem to have been used.
```

cargo-fallow reported 7 unused dependencies on the same tree, and the build test above showed all 7 can be removed. I did not find why udeps misses them. This is an observation, not an explanation. As a third check, `RUSTFLAGS="-W unused_crate_dependencies" cargo check --workspace --all-targets` printed no warnings either.

Also, the repo's own note says udeps is "report-only, no CI gate", and it needs nightly. cargo-fallow needs Rust 1.98+ (not necessarily nightly), and `--fail-on-issues` can gate it.

New coverage (nothing in the current gates): duplicated code, size limits, a health score, crate boundary rules, public API diff, CRAP score (needs LCOV), mutation testing (overlaps the map's cargo-mutants ticket), and auto-fix of manifests and visibility. The map lists CRAP score and Fallow (the JavaScript sibling) as separate tickets, so those parts overlap with other tickets.

## Recommendation input

Facts only. The decision belongs to the user.

- It finds real issues that the current gates do not: 7 dependencies in 2 crates that can be removed (confirmed by build).
- Its `deps` check disagrees with `cargo udeps` on this repo. Cause not found.
- The visibility check gives 139 findings, and `fix` produced a tree that passes `cargo check`. Tests not run. It is a policy question whether `pub` fields on model structs should be narrowed.
- It is a month old, with one maintainer, 4 stars, and a 0.x output format that may change in minor releases.
- Runtime is under 1 s for `check`. Install from source is 3.6 min. Prebuilt binaries are available, with sha256 and `.sig` files (signature scheme not verified).
- Pinning is possible by crate version, git tag SHA, or Action SHA.
- Config lives in `backend/Cargo.toml` under `[workspace.metadata.fallow]`. There is no separate config file.
- Parts of its scope overlap other tickets on the map: mutation testing, CRAP score, and the sibling `fallow` for JavaScript.
- Not measured: `--precise` mode, `mutants`, `api`, CRAP with LCOV, and signature verification of release binaries.
