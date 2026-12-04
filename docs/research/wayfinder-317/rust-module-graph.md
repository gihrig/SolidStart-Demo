# Rust module-graph tools (wayfinder #317, ticket #328)

Date: 2026-11-30. Scope: the Rust workspace in `backend/`.
Tools: `cargo-modules`, `cargo tree` (built into cargo), `cargo-atlas`.

## Answer first

- **Can enforce a rule (exit non-zero on a forbidden dependency):** `cargo-atlas` only.
  It fails a change that adds a crate edge your policy does not allow.
- **`cargo-modules`:** can fail on cycles (`--acyclic`) and on orphan files
  (`orphans --deny`). It cannot express "A must not depend on B". On this repo,
  `--acyclic` fails on every crate tested (see below).
- **`cargo tree`:** report only. Exit codes are 0 or 101 (cargo failed).

## This repo

`backend/Cargo.toml` lists the crates:

```toml
members = [
  # -- Application Libraries
  "crates/libs/lib-utils", # e.g., base64, time.
  "crates/libs/lib-rpc-core", # e.g., core rpc utils (using rpc-router crate)
  "crates/libs/lib-auth", # e.g., for pwd, token.
  "crates/libs/lib-core", # e.g., model, ctx, config.
  "crates/libs/lib-web", # e.g., logging, common middleware etc

  # -- Application Services
  "crates/services/web-server",

  # -- Tools
  "crates/tools/gen-key",
]
```

Workspace-internal edges, from the member `Cargo.toml` files
(`grep -n path crates/*/*/Cargo.toml`):

```text
lib-auth       -> lib-utils
lib-core       -> lib-utils, lib-auth
lib-rpc-core   -> lib-core   (lib-core = { path = "../../libs/lib-core", features = ["with-rpc"], version = "*" })
lib-web        -> lib-utils, lib-rpc-core, lib-auth, lib-core
web-server     -> lib-utils, lib-rpc-core, lib-auth, lib-core, lib-web
gen-key        -> lib-utils
```

Layout follows rust-10x: `libs/` (lib-utils, lib-auth, lib-core, ...), `services/web-server`,
`tools/gen-key`. Modules use `mod.rs` folders (for example
`crates/libs/lib-core/src/model/mod.rs`, `ctx/mod.rs`, `realtime/mod.rs`).
Three modules are named `error` (`lib-core::ctx::error`, `lib-core::model::error`,
`lib-core::model::store::dbx::error`).

Constraint found while measuring: `backend/` is a subdirectory of the mono-repo, and the
repo `.gitignore` has a line `.*` that ignores dot-paths (`git check-ignore -v` printed
`.gitignore:6:.*	.config/architecture.toml`). Both matter for atlas (below).

## The 8 questions

| # | Question | cargo-modules | cargo tree | cargo-atlas |
|---|---|---|---|---|
| 1 | What does it find? | Module tree (`structure`), item/module use graph as DOT (`dependencies`), unlinked files (`orphans`). | Crate dependency tree, reverse deps (`-i`), duplicate versions (`-d`). | Crate-edge rules, stage order inside a crate, size/surface ratchets, module-name clashes, plus queries and diagrams. |
| 2 | Run time here | 8 to 46 s wall per crate for `dependencies` (includes loading via rust-analyzer); `orphans -p lib-core` 16 s. | 0.35 s (`cargo tree --workspace --depth 1 -e normal`). | `delta` 0.5 s. `policy` 0.08 s. Install from source 73 s. |
| 3 | False positives | `--acyclic` fails on all 3 library crates tested; the cycle is a type and its own method (details below). `orphans`: none found. | None (it only prints). | `error` module name flagged: 3 homes, "no ruling". Crate-edge rule: none seen. |
| 4 | Toolchain | Rust toolchain; crates.io says `rust_version` 1.98.0 for 0.28.0. No Bun/Vite+ link. | Built into cargo. | Rust 1.99.1 or newer. SVG diagrams need Node.js 20+. Needs `.git` at the workspace root. |
| 5 | Pin | `cargo install cargo-modules`; README gives no pin command; versions are Git tags. `cargo install --locked --version <v>` pins to a crates.io version. | Pinned by the cargo version (rust-toolchain). | README: "add `--version <version>` to the install command". `cargo install --locked --version 0.19.1` worked. |
| 6 | Maintained, license | Last update 2026-10-18; 260,981 downloads; MPL-2.0. | part of cargo; license not checked here. | Created 2026-11-19; 12 versions in 3 days; 162 downloads; MIT OR Apache-2.0. Very new. |
| 7 | Cost | Free. | Free. | Free. |
| 8 | Overlaps a gate that runs now? | No. `cargo deny` checks licenses, bans, sources (`backend/deny.toml`), not module structure. | Partly: `cargo deny` bans cover duplicate versions (`multiple-versions = "warn"`). | Crate-edge rules overlap in kind with cargo-deny `bans` (see Other tools), but deny.toml has no rule on workspace members today. |

### cargo-modules

Version measured: 0.21.1 (already installed at `~/.cargo/bin/cargo-modules`).
crates.io lists 0.28.0 as latest. Behavior of 0.28.0 was not measured.

README (`regexident/cargo-modules`):

- `structure`: "Prints a crate's hierarchical structure as a tree."
- `dependencies`: "Prints a crate's internal dependencies as a graph." Output is DOT.
- `orphans`: "Detects unlinked source files within a crate's directory."
- `dependencies --acyclic`: "Require graph to be acyclic".
- `orphans --deny`: "Returns a failure code if one or more orphans are found."

Measured here (from `backend/`):

```text
$ cargo modules orphans -p lib-core --deny      -> "No orphans found."  exit 0
$ cargo modules dependencies -p lib-core --lib --acyclic    -> exit 1
Error: circular dependency between `lib_core::config::CoreConfig` and `lib_core::config::CoreConfig::load_from_env`.
$ cargo modules dependencies -p lib-web  --lib --acyclic    -> exit 1
Error: circular dependency between `lib_web::middleware::mw_auth::CtxExtError` and `lib_web::middleware::mw_auth::CtxExtError::fmt`.
$ cargo modules dependencies -p lib-auth --lib --no-fns --no-types --no-traits --acyclic -> exit 1
Error: circular dependency between `lib_auth::config::AuthConfig` and `lib_auth::config::AuthConfig::load_from_env`.
```

Reading: the graph is item-level. A type and its own method form a cycle. Adding
`--no-owns` or `--no-fns --no-types --no-traits` did not remove it. So `--acyclic` cannot
serve as a clean gate here without a filter, and it checks cycles only, not forbidden edges.
`dependencies --bin web-server` for the bin crate failed with `--lib` ("Targets present in
package: web-server (--bin web-server)"); use `--bin web-server`, which also failed `--acyclic`
with the same kind of cycle (`WebConfig`/`WebConfig::load_from_env`).
Other options: `--focus-on <path>`, `--max-depth`, `--no-uses`, `--cfg-test`.
There is no option for a deny list or an allowed-edge list.

### cargo tree

Docs (`doc.rust-lang.org/cargo/commands/cargo-tree.html`): "This command will display a tree
of dependencies to the terminal." `-i/--invert` shows reverse dependencies.
`-d/--duplicates` shows "only dependencies which come in multiple versions".
`--prune` only hides a package from the display. The page lists exit codes 0 (success) and
101 (failed to complete). No option fails on a forbidden package.

Measured here, who depends on `lib-core` (`cargo tree -i lib-core --workspace -e normal --depth 1`):

```text
lib-core v0.1.0
├── lib-rpc-core v0.1.0
├── lib-web v0.1.0
└── web-server v0.1.0
```

A script could grep this output and fail. That is a hand-made gate, not a tool feature.
It sees crate edges only, never modules inside a crate.

### cargo-atlas

Sources: crates.io API, `flowerornament/atlas` README, and `cargo atlas help checks`
(version 0.19.1, installed with `cargo install --locked --version 0.19.1 --root /tmp/atlas-root`,
so nothing was installed globally).

Facts from its docs:

- "It only reads your code. It never edits, compiles or runs it." Default analysis is without
  the compiler; it does not expand macros or decide `#[cfg(...)]`. `--semantic` runs
  rust-analyzer, build scripts and proc macros (minutes and several GB on large workspaces).
- Rules live in a TOML policy. Policy sections include `[crate_graph]` (which workspace
  packages may depend on which; "Dependency cycles are always refused."),
  `[[stage_order]]` and `[stage_reads.<crate>]` (top-level modules in order; a stage may never
  use a later stage), `[size]`, `[surface]`, `[concentration]`, `authority`.
- `delta`: "REFUSE and UNAVAILABLE exit with an error". "The policy must be committed."
  The README says it "can fail a build directly".
- `stages` "always exits successfully", so it is a report. `delta` is the gate.
- Missing evidence never passes: "A check passes only when there are no violations *and*
  nothing is unavailable."

Measured on a scratch copy of `backend/` (a temp Git repo; this repo was not changed).
The policy allowed the real edges, then a second commit removed `lib-auth` from the allowed
list of `lib-core`:

```toml
[crate_graph]
rule = [
  { name = "lib-utils", allowed = [] },
  { name = "lib-auth", allowed = ["lib-utils"] },
  { name = "lib-core", allowed = ["lib-utils"] },
  ...
]
terminal = ["web-server", "gen-key"]
```

```text
coupling  +0 -0 edges · 1 graph violations
verdict   REFUSE
refusal   ILLEGAL EDGE: `lib-core` -> `lib-auth`; allowed: ["lib-utils"]
exit 1
```

With the compliant policy: `coupling  +0 -0 edges · 0 graph violations`. Only the
unrelated `error` naming rule refused (the verdict was still REFUSE, exit 1):

```text
refusal   module name `error` has 3 homes (lib-core::ctx::error, lib-core::model::error, lib-core::model::store::dbx::error) and no ruling; ...
```

Friction found:

1. A policy needs more than `crate_graph`. The parser rejected it until these were present:
   `[size]` (with `core_token_lines` equal to the per-crate sum), `[surface]`, `[concentration]`,
   and `authority` with at least one existing item home.
2. `delta` needs `--citation-markers` (used `docs/`); without it the run was UNAVAILABLE.
3. Error from `delta` run in the real layout: "revision custody requires .git or .jj at the
   selected workspace root; ancestor and subdirectory workspaces are not supported".
   `backend/` has no `.git`, so it failed there. It worked only after copying `backend/` into
   its own Git repo. In this mono-repo, `--root backend` is therefore not usable as is.
4. The repo `.gitignore` ignores `.config/architecture.toml` (the README's example path).
   Any other path works with `--policy`.
5. The `error` module rule fires on the rust-10x layout and needs a `concentration` name row
   ("facet") to rule it.
6. Module-level rules (`stage_order`) cover top-level modules of one crate. They were not
   measured here.

## Other tools that enforce boundaries (context)

- **cargo-deny `bans`** (already used: `backend/deny.toml`, `[bans]` with `deny = []`).
  Docs (`embarkstudios.github.io/cargo-deny/checks/bans/cfg.html`): `deny` "Determines
  specific crates that are denied"; `wrappers` "allows specific crates to have a direct
  dependency on the banned crate" and denies transitive use. This can ban a crate except
  through listed wrappers. It works per package, not per module. Its use on workspace member
  crates was not tested here.
- **cargo-archtest-cli / arch_validation_core** (repo `magistrser/arch_test`): crates.io
  describes them as "CLI for rule-based architecture tests" and "Rule-based architecture test
  library". 5,698 and 5,718 downloads; last updated 2026-09-22. Not tested here.
- **Plain cargo plus a script:** `cargo tree -i <crate>` or `cargo metadata` with a check
  script. Hand-made; not tested beyond `cargo tree` above.

## Recommendation input (facts only)

- Of the three named tools, only `cargo-atlas` failed on a forbidden crate edge
  (`ILLEGAL EDGE: lib-core -> lib-auth`, exit 1).
- `cargo-modules` can gate cycles and orphans, not forbidden edges. Its `--acyclic` failed on
  every crate tried because of type-to-own-method cycles.
- `cargo tree` reports only.
- `cargo-atlas` is 11 days old (created 2026-11-19), 162 downloads, 12 versions, and its own
  docs make no stability claim. It needs a Git root at the workspace, and `backend/` is a
  subdirectory of this mono-repo.
- The crate-level rule can be had without atlas: cargo-deny `bans` with `wrappers` (existing
  gate) or a script over `cargo tree` / `cargo metadata`. Both untested for this exact rule.
- Module-level rules inside a crate: atlas `stage_order` / `stage_reads` is the only one seen
  among these; not measured.
- Related map text: module-boundary rules for dependency-cruiser are out of scope for #317
  (a `/codebase-design` effort after the map).
