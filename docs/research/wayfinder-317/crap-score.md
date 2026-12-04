# Research: CRAP score (deangrant/crap-score)

**Ticket:** #324. **Map:** #317. **Date:** 2026-11-30.
**Subject:** https://github.com/deangrant/crap-score at commit
`1ba420db5cbae78c73dd935cd6a7832c8beae0fe` (main, 2026-11-29).
**Not measured:** run time and false positives. The ticket rules said do not install
tools globally and do not run tests, and the tool needs an LCOV file from a test run.
Those two answers are "unknown" and list what a measurement needs.

Sources: the tool's `README.md`, `Cargo.toml` files and GitHub API metadata
(`gh api repos/deangrant/crap-score`); Vitest docs (https://vitest.dev/config/coverage);
crates.io and npm registry APIs; this repo's files.

## Summary of fit

The tool is four Rust binaries (`crap-rs`, `crap-go`, `crap-ts`, `crap-py`) over one shared
core. README: "For Rust, produce LCOV with `cargo llvm-cov` and run `crap-rs`." and
"For TypeScript, produce LCOV with vitest, c8, jest, or nyc and run `crap-ts`."
Both languages in this repo are covered. Both coverage formats are LCOV. This repo
produces LCOV for neither today (see question 4).

## 1. What does the tool find?

It scores each function. README: "crap-score scores each function by combining complexity with line
coverage." Formula:

```text
CRAP(m) = CC² × (1 − cov/100)³ + CC
```

- `CC` is cyclomatic complexity by default; `--metric cognitive` is the other option.
- Risk bands: "Low ≤ 8, Acceptable ≤ 15, Moderate ≤ 25, High > 25".
- Gate: default threshold 15; `strict` = 8; `lenient` = 25; "A function **exceeds** when its
  score is **strictly above** the active threshold."
- README: "It is not a quality grade, a programmer rating, or a management KPI."
- A function with cyclomatic 16 or more cannot pass the default gate at any coverage.
- Output: `text` or `json` (`schema_version` 4). Exit codes: 0 pass, 1 gate tripped
  (`--fail-above`), 2 usage/IO/parse error.
- Languages: Rust, Go, TypeScript, Python. `crap-ts` reads `.ts` and `.tsx` only.
- Complexity is an approximate text scanner, not a real parser. README: "`crap-ts` complexity
  is an approximate text scanner (not `tsc`) — an accepted product Limit ... Valid but unusual
  syntax (generics, decorators, TSX) may under- or over-count."
  `crap-rs` uses a hand-rolled visitor with `#[cfg]` handling (host cfg only; unknown
  predicates skip the item).
- `crap-rs` skips test code: `#[tokio::test]` and inline `mod tests` are omitted.

## 2. How long does it run on this repository?

Unknown, not measured. README gives no timings. It notes: "The full LCOV or coverprofile is held
in memory for join" and "Nested coverage exclude cost grows with functions and instrumented
lines per file; extreme per-file function counts may be slow." The tool is a native Rust
binary and "does not invoke Node" (`crap-ts`). The dominant cost is the coverage run that
produces the LCOV file, not the scoring.

Measure later: build the tool in a temp dir, then run `crap-ts` and `crap-rs` on the LCOV
output of `cgs cover`.

## 3. How many false positives does it give?

Unknown, not measured. Known sources of wrong scores, from the README:

- TS complexity is an approximate scanner; TSX "may under- or over-count".
- Functions with no coverage record are scored by `--missing`; default `pessimistic` = 0%
  coverage, so unmeasured code scores as untested. Options: `optimistic`, `skip`.
- Unresolved path ties are labeled `ambiguous` in JSON (`coverage_join`).
- Rust: no `--target` flag; "Cross-compile LCOV can disagree".
- One unparseable source file fails the whole run (exit 2).

## 4. Does it work with Bun and Vite+, or with the Rust toolchain?

**Rust back-end: works in principle, one change needed.**
README: "`cargo llvm-cov --lcov --output-path lcov.info` / `crap-rs`". The tool needs Rust 1.94.0
(its `rust-toolchain.toml`) to build.

This repo's recipe produces an HTML report, not LCOV (`backend/Scripts.toml`):

```toml
cover = { command = "cargo llvm-cov --open", info = "Run tests with coverage and open the HTML report" }
```

The root recipe (`Scripts.toml`) calls it:

```toml
cover = { command = "(cd frontend && cgs test:cover) && (cd backend && cgs cover)", info = "Run both test suites with coverage" }
```

A new recipe would need `cargo llvm-cov --workspace --lcov --output-path lcov.info`
(README: "Workspace or selected packages"). README also says to "Pass the same `--features`,
`--all-features`, and `--no-default-features` flags you used for `cargo llvm-cov`".
Not checked: whether the back-end tests need Postgres under `cargo llvm-cov`.

**Front-end (Bun, Vite+, Vitest): works in principle, one change needed.**
`crap-ts` "does not invoke Node", so Bun and Vite+ do not matter to the tool. Only the LCOV file
matters. This repo's coverage script (`frontend/package.json`):

```json
"test:cover": "vp test src --coverage --coverage.reportsDirectory=reports/coverage",
```

The provider is installed: `"@vitest/coverage-v8": "5.0.5",`. The Vitest config
(`frontend/vitest.config.ts`) has a `test` block with no `coverage` key, so Vitest defaults apply.
Vitest docs: `coverage.reporter` default is `['text', 'html', 'clover', 'json']`. That has no
`lcov`. So `test:cover` writes no `lcov.info` today. Adding `--coverage.reporter=lcov` (or a
`coverage` block in config) is needed. Not run: whether `vp` passes this flag through.

Other front-end facts:

- Vitest docs: `coverage.include` default is "Files that were imported during test run" and
  "By default only files covered by tests are included." Files no test imports have no LCOV
  record, so they score under `--missing` (default 0% = worst case). Set `coverage.include`
  to `src/**` to list them as uncovered, or accept the `--missing` policy.
- README: "LCOV `SF:` paths must resolve to `.ts` / `.tsx` sources (enable source-map remapping when
  covering emitted JavaScript)." Vitest v8 coverage maps to source files; not verified here.
- `--workspace` reads npm/yarn `workspaces` or `pnpm-workspace.yaml`. This repo's front-end is a
  single `package.json` root, so use `--path frontend`.
- `crap-ts` reads `package.json` as strict JSON (no comments); not checked against
  `frontend/package.json`.

## 5. Can it be pinned to an immutable reference?

Partly. There are no releases or tags (`gh api repos/deangrant/crap-score/releases` returns
0; the tags list is empty). It is not on crates.io (`crates.io/api/v1/crates/crap-ts`:
"crate `crap-ts` does not exist"). README install is `cargo install --path crates/crap-rs`,
which is a local checkout. Immutable options:

- A commit SHA, e.g. `cargo install --git https://github.com/deangrant/crap-score --rev
  1ba420db5cbae78c73dd935cd6a7832c8beae0fe crap-ts` (`--git`, `--rev` and `--locked` are cargo
  flags; not run here). It builds from source on every CI run (needs Rust 1.94.0).
- No prebuilt binaries, so no checksum to pin.
- Its own CI pins Actions by SHA (e.g. `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1`
  in `supply-chain.yml`), matching this repo's policy.

## 6. Is it maintained, and what is its license?

- License: MIT (GitHub API `license.spdx_id`; `license = "MIT"` in the workspace `Cargo.toml`).
- Created 2026-09-05; last push 2026-11-29; 30 commits shown by the API (first 2026-09-06);
  2 contributors; 1 star; not archived. Active, but very new, single-author, no releases,
  version `0.1.0`.
- Own CI: `coverage.yml`, `fuzz.yml`, `lint.yml`, `supply-chain.yml`, `test.yml`; workspace
  forbids `unsafe_code`.

## 7. What does it cost?

Free. MIT, no hosted service. Costs are CI minutes: a source build of the tool plus the
coverage runs. No paid tier or account.

## 8. Does it do the same job as a gate that runs now?

No overlap found. Gates that run now in this repo: grype, cargo-audit, cargo-deny, cargo-udeps,
cargo-geiger, cargo-auditable, CodeQL, plus clippy `-D warnings` in `cgs check`
(`backend/Scripts.toml`: `cargo fmt --all && cargo clippy --all-targets -- -D warnings`).
None score function complexity against coverage. `cover` currently only reports coverage
(no threshold). Possible overlap is with tools on the map: Fallow (a TS health/complexity
tool; its npm description lists "health, complexity, duplication") and CodeScene. That is for
those tickets to compare.

## Alternatives if this one does not fit

All facts from crates.io / npm / GitHub APIs on 2026-11-30.

| Tool | Languages | Coverage input | Install | License | Notes |
| ---- | --------- | -------------- | ------- | ------- | ----- |
| `cargo-crap` (minikin) | Rust | LCOV | crates.io, `cargo binstall` | MIT | 0.10.0; ~60k downloads; 439 stars; pushed 2026-11-30 |
| `crapts` (minikin, npm `@minikin_/crapts`) | TS | LCOV or Istanbul JSON | npm, binstall | see repo | Same repo as cargo-crap |
| `crap4rs` (breezy-bays-labs) | Rust | LCOV | crates.io | MIT OR Apache-2.0 | 0.6.2; cognitive; 6 stars; pushed 2026-08-12 |
| `crap4ts` (breezy-bays-labs) | TS/JS | Istanbul JSON | npm, crates.io | MIT OR Apache-2.0 | 2.0.0-rc.5; oxc AST complexity; rc status |
| `@crap4ts/crap4ts` | TS/TSX | not checked | npm | not checked | 1.2.0 |
| `@gligor/crap4ts` | TS/TSX | V8 coverage | npm | not checked | 1.1.0 |

`cargo-crap` and `crapts` are on registries (version pins and checksums exist), which fixes
the pinning gap in question 5. Vitest's `json` reporter is on by default, so the
Istanbul-JSON tools need no reporter change.

## Recommendation input (facts only)

- Fits both languages; needs LCOV from both sides. Front-end needs `lcov` added to the Vitest
  reporters; back-end needs a `cargo llvm-cov --lcov` recipe (current `cover` writes HTML).
- This tool is 12 weeks old, version 0.1.0, no releases, not on crates.io. Pin is by git SHA
  with a source build (Rust 1.94.0).
- Complexity is an approximate text scan; the README says to treat results as a signal only.
- Run time and false positives are unmeasured. A measurement needs a one-off LCOV run of
  `cgs cover` and a local build in a temp dir.
- Registry-published alternatives exist for Rust (`cargo-crap`) and TS (`crapts`, `crap4ts`).
- No existing gate does the same job. Fallow and CodeScene may overlap (separate tickets).
