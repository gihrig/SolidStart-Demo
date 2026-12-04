# Research: cargo-mutants (ticket #320, map #317)

Date: 2026-11-30. Subject: cargo-mutants for `backend/`.
Nothing was installed or run. Run time is an estimate from repo size, not a measurement.

Sources (primary): the cargo-mutants book at https://mutants.rs/ (pages named per claim),
its GitHub repo https://github.com/sourcefrog/cargo-mutants, and the crates.io API.

## What it is

From https://mutants.rs/: cargo-mutants "finds places where bugs could be introduced
without any tests failing". It changes the source one small step at a time, runs the
tests for each change, and reports the changes ("mutants") that no test caught.

## 1. What does the tool find?

It finds code that tests do not pin down. A "missed" mutant means no test failed
(https://mutants.rs/using-results.html: "seems to indicate a gap in test coverage").
Mutation kinds (https://mutants.rs/mutants.html):

- FnValue: body replaced with a guessed value such as `0`, `true`, `""`, `Default::default()`.
- Binary operators swapped (`==` to `!=`, `+` to `-` or `*`).
- Unary operators deleted (`-a`, `!a`).
- Match arms deleted (only when a wildcard arm exists).
- Match arm guards replaced with `true` and `false`.
- Struct literal fields deleted (only for literals with a `..base`).

Skipped automatically: `#[cfg(test)]` code, `#[test]` / `#[tokio::test]` functions,
`#[mutants::skip]` functions, `unsafe` functions.

Fit to this repo. Unsafe code is forbidden, so the `unsafe` skip is moot:

```toml
[workspace.lints.rust]
unsafe_code = "forbid"
```

The tests use `#[tokio::test]` / `#[test]` and `serial_test`, for example in
`backend/crates/libs/lib-core/src/model/post.rs`: `use serial_test::serial;` and `#[serial]`.
Candidate code is the model layer, auth hashing and tokens, and web-server handlers.
Size (measured with `find ... | xargs cat | wc -l` per crate, tests included):
lib-core 8053 lines, web-server 2854, lib-web 1661, lib-auth 885, lib-rpc-core 401,
lib-utils 136, gen-key 16. Counts from grep: 530 `fn` lines and 141 `#[test]` or
`#[tokio::test]` attributes in `backend/crates`.

Caveat: doctests. Under nextest, "nextest currently does not run doctests"
(https://mutants.rs/nextest.html), so a mutant only a doctest catches shows as missed.

## 2. How long does it run on this repository?

Not measured. The task forbade running the test suite, and the suite needs Postgres.

Model (https://mutants.rs/goals.html): run time depends on "the number of viable mutants
and how long the test suite takes for each". The tool first runs the unmutated tree as a
baseline, then builds and tests each mutant
(https://mutants.rs/parallelism.html: "After the unmutated tree passes its initial test...").

Repo facts that drive the estimate:

- The test command is `cargo nextest run -j1` (`backend/Scripts.toml`):
  `test = { command = "cargo nextest run -j1", env = { RUST_LOG = "warn" }, ... }`
- Nextest runs each test in its own process. Each process re-seeds the database, because
  `init_test` keeps its guard in a per-process `static`:

```rust
pub async fn init_test() -> ModelManager {
	static INIT: OnceCell<ModelManager> = OnceCell::const_new();
	let mm = INIT
		.get_or_init(|| async {
			init_dev().await;
```

  and `init_dev_db` drops and recreates the database from SQL files:

```rust
let sql_recreate_db_file = sql_dir.join(SQL_RECREATE_DB_FILE_NAME);
let root_db = new_db_pool(PG_DEV_POSTGRES_URL).await?;
pexec(&root_db, &sql_recreate_db_file).await?;
```

  So a full test run pays the recreate cost up to 141 times (once per test process).
  That is why the suite runs with `-j1` and `#[serial]`.
- Estimate of mutant count: about 530 `fn` lines. At roughly one to three mutants per
  function the count is probably in the high hundreds to low thousands. This is a guess;
  `cargo mutants --list` gives the exact count and costs nothing to run.
- Total time is about (mutant count) x (incremental rebuild + one full suite run). The
  full suite run is the baseline time, which is unknown here. The default per-mutant test
  timeout is "5 times the baseline test time, with a minimum of 20 seconds"
  (https://mutants.rs/timeouts.html).
- Speed-ups the docs offer: `--in-diff` tests "only mutants that overlap with regions
  changed in the diff" and is "typically much faster" (https://mutants.rs/in-diff.html,
  https://mutants.rs/ci.html). Path and regex filters can limit the run to chosen crates
  (https://mutants.rs/skip.html). Per the in-diff page, a diff that changes only test
  code triggers no mutants.
- Parallel jobs (`-j`) are a poor fit. See question 4.

A full run is therefore likely a long job (suite time multiplied by hundreds or thousands).
It suits a scheduled or on-demand job. A per-PR `--in-diff` run is the realistic
per-change shape. A real number needs one `cargo mutants --list` plus one timed baseline.

## 3. How many false positives does it give?

Not measured. The docs define the concept, not a rate.

- "it may be that the mutant is undistinguishable from the correct code"
  (https://mutants.rs/using-results.html). These are "equivalent mutants". The tool
  tries to avoid generating them (https://mutants.rs/goals.html: "avoid generating
  trivial mutants, where the mutated code is effectively equivalent").
- The goals page admits it "may generate some mutants that aren't caught by tests but
  also aren't interesting". Dismiss these with `#[mutants::skip]` or the config file.
- Unviable mutants (code that does not compile) are "inconclusive about test coverage
  and no action is needed". They cost time only.
- Timeouts can be spurious under load (https://mutants.rs/parallelism.html).

Likely noise sources in this repo (inference from the code layout, not measured):
log-only functions, `Display`/`Debug` impls, ts-rs derived code, and the dev-only
`_dev_utils` module. The config file can exclude these by path or regex
(https://mutants.rs/skip.html).

## 4. Does it work with the Rust toolchain (and the DB-backed tests)?

Rust toolchain: yes. It is a cargo subcommand. Version 27.1.0 needs rustc 1.88 or later
(crates.io API, `rust_version` 1.88). CI uses:

```yaml
- uses: dtolnay/rust-toolchain@683b588c487a69d01f6c6ddf40f036ff682cc2c8 # stable
  with:
    toolchain: stable
```

Nextest: supported. Enable with `--test-tool=nextest` or `test_tool = "nextest"` in
`.cargo/mutants.toml` (https://mutants.rs/nextest.html). Caveats from that page: fail-fast
must stay on, stragglers run to completion, no doctests.

Bun and Vite+: not relevant. It reads Rust only.

Postgres: the main risk. The tests share one database named in `backend/.cargo/config.toml`:

```toml
SERVICE_DB_URL="postgres://app_user:dev_only_pwd@localhost/app_db"
```

and `dev_db.rs` hard-codes the same:

```rust
const PG_DEV_POSTGRES_URL: &str = "postgres://postgres:welcome@localhost/postgres";
const PG_DEV_APP_URL: &str = "postgres://app_user:dev_only_pwd@localhost/app_db";
```

- Parallel mutant jobs (`-j`) would run several test suites at once against that one
  database, and each one drops and recreates it. The book warns of "test flakes" when
  tests use an external database (https://mutants.rs/parallelism.html) and says: "If your
  tree can't handle concurrent `cargo test` runs, don't use this option." Use one job
  (the default).
- A mutant run needs a Postgres 17 service, same as the existing CI job
  (`.github/workflows/ci.yml`):

```yaml
    services:
      postgres:
        image: postgres:17
        env:
          POSTGRES_PASSWORD: welcome
```

- Safety (https://mutants.rs/cautions.html): it is "generally as safe to run as
  `cargo test`", but tests that touch external resources can be harmed by a mutated
  deletion path. It advises isolated environments such as CI or containers and no
  production credentials. The repo's credentials are dev-only and the DB is recreated
  on every run, so a throwaway container fits. Do not point it at a shared database.
- `--in-place` modifies the working tree. Default runs use a copy and write only to
  `mutants.out` (same page). The book's CI example uses `--in-place`
  (https://mutants.rs/ci.html).
- The SQL directory is found from the current directory. The code says:
  `// Note: This is because cargo test and cargo run won't give the same current_dir given the worspace layout.`
  Mutants runs tests from a copied tree. Whether this path logic works in the copy is
  untested. Verify with a baseline run before relying on it.

## 5. Can it be pinned to an immutable reference?

Partly verified.

- Versions are immutable on crates.io: `cargo install --locked cargo-mutants@27.1.0`
  is a valid form. The book gives `cargo install --locked cargo-mutants` and also lists
  `cargo binstall` and "binaries from GitHub releases" (https://mutants.rs/installation.html).
  That page does not discuss version pinning or checksums.
- Latest release v27.1.0, 2026-06-02 (GitHub releases page; crates.io API). The releases
  page showed 5 assets per release but their names were not readable, so whether
  checksum or attestation files exist is unverified.
- CI route. The book recommends `taiki-e/install-action` (https://mutants.rs/ci.html:
  its example uses `taiki-e/install-action@v2`, which fetches a prebuilt binary).
  This repo already uses that action pinned by SHA with versioned tools:

```yaml
- uses: taiki-e/install-action@893d6ee8d714b6c7dfe2bcd94e5759e9a7958a7e # v2.90.10
  with:
    tool: cargo-deny@0.20.2
```

  The same form, `tool: cargo-mutants@<version>`, would fit the pin-everything policy.
  Whether install-action supports cargo-mutants was not verified here; check its
  supported-tools list before the decision.
- The book's example workflow uses a floating `@v2` tag. A pinned copy would use a SHA.

## 6. Is it maintained, and what is its license?

- License: MIT (GitHub repo page; crates.io API for 27.1.0). It is a dev tool, not a
  dependency, so `cargo deny` would not see it.
- Maintenance: the GitHub page calls it a "semi-actively-maintained spare time
  project". Owner account: `sourcefrog`. Releases: v27.1.0 on 2026-06-02 and v27.0.0 on
  2026-03-07. About 1.4k stars, 103 open issues, 18 open PRs, 2,083 commits.
  crates.io shows about 1.1 million total downloads.
- Single-maintainer risk: likely (inferred from the owner account and the "spare time"
  wording).

## 7. What does it cost?

- License fee: none. It is free and open source (MIT).
- Compute: the real cost. One extra build and full test run per mutant (see question 2).
  This repo is public (map #317 Notes), so GitHub-hosted runner minutes are free; the
  cost is wall-clock time, not money.
- Disk: "Rust `target` directories can commonly be 2GB or more" per parallel job
  (https://mutants.rs/parallelism.html). With one job that is one extra tree copy.
- Human time: triage of missed mutants, plus config upkeep for skips.

## 8. Does it do the same job as a gate that runs now?

No. It overlaps in purpose with coverage, but no gate checks test strength today.

Existing recipes in `backend/Scripts.toml`:

```toml
check = { command = "cargo fmt --all && cargo clippy --all-targets -- -D warnings", ...
cover = { command = "cargo llvm-cov --open", info = "Run tests with coverage and open the HTML report" }
test = { command = "cargo nextest run -j1", ...
audit = { command = "cargo audit --deny warnings", ...
deny = { command = "cargo deny check licenses bans sources", ...
```

- `test` checks that tests pass. Mutation testing checks that tests fail when the code
  is wrong. No current recipe does that.
- `cover` (`cargo llvm-cov`) is the closest. It is a local recipe. I did not search
  `.github/workflows` for an llvm-cov step, so confirm that before deciding. Coverage
  shows which lines ran. Mutation testing shows which lines have asserted behavior.
- clippy, audit, deny, udeps, geiger: different jobs (lint, advisories, policy,
  unused deps, unsafe usage). No overlap.

## Recommendation input (facts only)

- Fits: Rust and cargo; nextest supported; MIT; v27.1.0 current (2026-06-02); can be
  pinned by version and likely installed through the repo's SHA-pinned
  `taiki-e/install-action` pattern (tool support to confirm).
- Costs and risks: the tests share one Postgres database that every test process drops
  and recreates, so parallel jobs are unsafe and a run needs one isolated Postgres
  service; run time is the baseline suite time multiplied by the mutant count
  (unmeasured, likely hundreds to thousands of mutants); doctests are not run under
  nextest; single maintainer on a spare-time basis.
- Unknowns to close with a short trial (needs user approval to run): mutant count
  (`cargo mutants --list`), baseline time, whether the `current_dir`-based SQL path
  lookup works in the copied tree, false-positive rate, whether install-action supports
  the tool, and whether CI already has a coverage step.
- Scope options the docs support: full run (scheduled or on demand), or `--in-diff` on
  pull requests; path/regex filters to limit crates.
- The adopt/reject decision and tier belong to the user in a later grilling ticket.
