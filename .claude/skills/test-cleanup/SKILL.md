---
name: test-cleanup
description: Clean up existing tests in this repo — Vitest component/unit tests, Playwright e2e, Rust model and HTTP tests. Use to deduplicate, simplify, de-mock, or prune a test file or suite, or to move assertions from implementation details to behavior.
---

# Test Cleanup

Make existing tests focused, non-duplicated, and anchored to behavior. Every
test that stays must catch a real regression. This skill does not write new
features test-first; use `mattpocock-skills:tdd` for that.

## Principles

1. **Behavior over implementation.** Assert on what a user or caller sees:
   rendered DOM, return values, HTTP status + body, rows in the DB. A test that
   breaks on a pure refactor tests implementation.
2. **No duplication.** Collapse cases that differ only in data into `it.each` /
   `test.each` or a Rust table. A test is a duplicate only when its setup,
   actions and protected behavior all match another test's. Shared assertions
   alone do not make it one: a test with different setup can catch a
   different bug.
3. **Every test earns its keep.** Ask "what bug would this catch?" Delete tests
   that restate the type system, prove the framework works, or assert
   "it renders" with nothing after it.
4. **Mock only at the boundary for that layer** (table below). Mocks inside the
   boundary, call-count/call-order assertions, and mocks that force the path
   under test are red flags.
5. **Keep complexity that pays.** Auth flows, multi-step workflows, concurrency,
   and real front-end ↔ back-end paths can stay long.
6. **No style-only rewrites.** Change a test only when a principle above improves.

## Smells to look for

Lint already blocks the hygiene defects (ADR-0035). These are a test
with no assertion, a skipped or focused test, a duplicate title, and an
`expect` in a condition. In e2e, lint also blocks `waitForTimeout` and
`networkidle`. In Rust, clippy blocks `assert!(r.is_ok())` and `#[ignore]`
with no reason. Do not re-check these. No rule finds the smells below, so look
for each one in the inventory:

- **Mocks inside the boundary.** A mock that the table below does not allow
  (principle 4).
- **Implementation-detail assertions.** Call counts or call order on a mock
  (`toHaveBeenCalled*`), `container.querySelector`, node walks (`.parentElement`,
  `.children`), `data-testid` queries, CSS classes as state. Prefer role, label
  and text queries, and the visible result.
- **Duplicate behavior.** Two tests at any layer that protect the same behavior
  with the same setup and actions (principle 2). Near-duplicate setup alone is
  not duplicate behavior.
- **Data-only copies.** Tests that differ only in data: use `it.each` /
  `test.each` or a Rust table.
- **Logic in tests.** `if`, `switch`, `try/catch` or a loop that decides what
  to assert. A loop over a fixed table with a message per case is fine.
- **Too many assertions.** A test that checks several unrelated behaviors. Split
  it, so a failure names the broken behavior.
- **Snapshot overuse.** A large snapshot that nobody reads. Assert the few
  values that matter. (No snapshots exist today.)
- **Brittle e2e selectors.** `nth()`, raw CSS locators where a role query
  works. A raw locator that scopes a role query, or that measures style on
  purpose, is fine.
- **Weak tests.** Code with surviving mutants in the Stryker or
  cargo-mutants report (`cgs mutation`, `reports/mutation/`). Add or sharpen
  an assertion; do not add a reasonless skip.
- **Slow tests.** A test much slower than its neighbors. Find the wait or
  setup that costs the time; do not change the runner thresholds.

## Mock policy per layer

| Layer                       | Runs against                      | Allowed seam                                      |
| --------------------------- | --------------------------------- | ------------------------------------------------- |
| Vitest (all of `src/`)      | jsdom, **no back-end, no server request** | Anything jsdom cannot provide (examples below) |
| Playwright `e2e/`           | real FE + BE + edge `https://localhost:3443` | none                                   |
| Rust model (`lib-core`)     | real Postgres via `_dev_utils::init_test()` | none                                    |
| Rust HTTP (`web-server/src/app.rs`) | `axum_test::TestServer` on the real `app()` router | none                         |

The Vitest seams below are examples, not a full list. A Vitest mock is valid
when it replaces something jsdom cannot provide. A mock of a module under test,
or of logic inside it, is not valid. Examples in use today:

- RPC: `vi.mock("~/lib/backend-rpc")`, or a mock of the feature's own API module.
- Server functions: `vi.mock("~/lib/theme")` for `saveTheme`;
  `vi.mock("@solidjs/web")` for `getRequestEvent`.
- Browser transports and APIs: `vi.stubGlobal("WebSocket", …)`,
  `vi.stubGlobal("matchMedia", …)`, and `vi.stubGlobal("fetch", …)` when the
  module under test *is* the transport (`backend-rpc.unit.test.ts`).

If a seam is not in this list, judge it by the rule, and name it in the report.

Vitest cannot reach the back-end, so a mock at the RPC seam is correct there —
never delete a Vitest test only because it mocks `backend-rpc`. Instead, check
that the mocked responses match the real wire shape (the ts-rs bindings in
`~backend-bindings`), and that assertions target the DOM, not the mock calls.

## Repo conventions a rewrite must keep

- Front-end imports come from `vite-plus/test`, never `vitest`. Component
  tests use `@solidjs/testing-library`.
- File names: `src/lib/**/*.unit.test.ts`, `src/components/**/*.test.tsx`,
  `src/routes/**/*.test.tsx`, `e2e/*.spec.ts`. Vitest tests sit next to the
  file under test. Playwright tests live in `frontend/e2e/`.
- Playwright: role/label/text selectors; await a condition, never a fixed
  timeout. `e2e/live.spec.ts` changes seeded counts and runs only in the
  `live` project.
- Rust DB tests (any test that calls `init_test()`) carry `#[serial]` and
  clean up their own rows (`_dev_utils::clean_users`, `seed_*` helpers).
  `#[serial]` locks only inside one process. Under nextest, every test is its
  own process and rebuilds the DB, so `-j1` is what keeps DB tests apart.
  Do not remove `-j1` or `#[serial]` as a "cleanup".
- `#[tokio::test]` only for async code.
- Do not reach into private fields for assertions. If a private fn needs heavy
  testing, report it as a design finding; do not widen its visibility.

## Process

1. **Baseline.** Run the affected suite (commands below). Record pass count.
   If it fails before you start, stop and report.
2. **Inventory.** For each test: what behavior it protects, and which other
   test (any layer) covers the same behavior.
3. **Classify** each test: keep / merge / rewrite / delete, with a one-line reason.
4. **Approval gate.** Show the table to the user. Do not edit or delete tests
   until the user approves it. The maintainer owns what "expected behavior" is.
5. **Apply** the approved changes. Show the simplified version of each rewrite.
6. **Prove each rewritten test bites.** Save a copy with
   `cp <source-file> <scratch>/before`. Break the behavior it
   protects with one Edit to the source file. Run only that test and confirm
   it fails for the expected reason. Restore by reversing that same Edit.
   Never restore with `git checkout`: it deletes the user's unstaged edits,
   and it deletes approved rewrites of inline Rust `#[cfg(test)]` modules.
   Then confirm the restore is exact:
   `cmp <source-file> <scratch>/before` must print nothing. This works for
   tracked and untracked files. If it prints anything, stop and report it.
7. **Re-run** the full affected suite. Report before/after counts and lines removed.

## Commands

| Scope                     | Run from    | Command                     |
| ------------------------- | ----------- | --------------------------- |
| Vitest `src/lib`          | `frontend/` | `vpr test src/lib`          |
| Vitest `src/components`   | `frontend/` | `vpr test src/components`   |
| Vitest `src/routes`       | `frontend/` | `vp test src/routes`        |
| All Vitest                | `frontend/` | `vpr test`                  |
| One Vitest file           | `frontend/` | `vp test <path>`            |
| Playwright                | `frontend/` | `vpr test:e2e <pw args>`    |
| Rust                      | `backend/`  | `cgs test` (nextest `-j1`)  |
| One Rust test             | `backend/`  | `cargo nextest run -j1 <name>` |

Gotchas:

- Postgres must run for Rust tests and e2e (`cgs db` in `backend/`).
- Run e2e only through `vpr test:e2e`. It starts a fresh back-end, which
  rebuilds the DB from the seed, so every run starts from the seed counts.
  Never run `vpx playwright test` against the user's dev servers: it skips
  the seed and changes dev data.
- `vpr test:e2e` exits if `:8080` or `:3443` is busy. If so, do not stop the
  servers yourself. Stop and ask the user to stop them, then run it again.
- **Never run Rust tests while the dev back-end runs.** `init_test()` recreates
  the database (`DROP DATABASE IF EXISTS app_db`) that the dev server uses.
  If no back-end test changed, skip them and say so.

## Report format

Per file: a table `| Test | Verdict | Reason |`, then the diffs, then the
suite results. Call out every removed mock and every deleted test by name.
