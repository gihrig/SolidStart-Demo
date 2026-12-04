# Signals of tests that need cleaning, and tools that detect them

Ticket: #330. Map: #317. Date: 2026-11-30. Repo commit: `f73318e`.

Scope: which signals show a test needs cleaning, and which tools detect them
for Vitest, Playwright and Rust tests. Stryker and cargo-mutants are
researched in #319 and #320; this file only references them.

## What "clean" means here

From `.claude/skills/test-cleanup/SKILL.md`:

> 1. **Behavior over implementation.** Assert on what a user or caller sees

> 2. **No duplication.** Collapse cases that differ only in data into `it.each` /
>    `test.each` or a Rust table. A test is a duplicate only when its setup,
>    actions and protected behavior all match another test's.

> 4. **Mock only at the boundary for that layer** (table below). Mocks inside the
>    boundary, call-count/call-order assertions, and mocks that force the path
>    under test are red flags.

> 3. **Every test earns its keep.** ... assert "it renders" with nothing after it.

Two of these need judgment (what is a boundary, what is a duplicate). No tool
in this file decides that. The tools below find proxies that a human or the
skill then judges.

## Method

- Ran each tool locally from a scratch directory (`/tmp/oxl`) or via `bunx`.
  Nothing was installed globally. No repo file was changed.
- Not run: Vitest, Playwright e2e, `cargo nextest` (they need dependencies
  installed, servers, or Postgres). Their timing facts come from official docs.
- Repo size, measured:
  - 51 Vitest test files under `frontend/src`, 8 Playwright specs under
    `frontend/e2e`.
  - 141 Rust tests: `grep -rn "#\[test\]\|#\[tokio::test\]" backend/crates | wc -l`
    printed `141`.
- Rules were run with a probe config I wrote, not the repo's config. The repo's
  `frontend/vite.config.ts` has only:

  ```ts
  lint: { options: { typeAware: true, typeCheck: true } },
  ```

  So no test-specific rule is configured today. I did not verify which
  plugins `vp check` enables by default.

## Signal to tool table

Counts are from this repo at `f73318e`. "0" means the rule ran and found nothing.

| Signal                          | Tool / rule                                    | Hits here              |
| ------------------------------- | ---------------------------------------------- | ---------------------- |
| Test with no assertion          | Oxlint `vitest/expect-expect`                  | 0 (Vitest)             |
| Test with no assertion          | `playwright/expect-expect` (jsPlugin)          | 2 true positives (e2e) |
| Skipped test                    | Oxlint `vitest/no-disabled-tests`              | 0                      |
| Skipped test                    | `playwright/no-skipped-test`                   | 0 (not in output)      |
| Focused test (`.only`)          | `vitest/no-focused-tests`; Playwright `forbidOnly` | 0                  |
| Duplicate title                 | `vitest/no-identical-title`                    | 0                      |
| Near-duplicate code             | jscpd                                          | 98 clones at 5 lines   |
| Data-only copies (use `it.each`)| Oxlint `vitest/prefer-each`                    | 0                      |
| Snapshot overuse                | `vitest/no-large-snapshots`                    | 0 (no snapshots exist) |
| Too many assertions per test    | `vitest/max-expects`, `playwright/max-expects` | 11 and 4 at max 8      |
| Logic in tests                  | `vitest/no-conditional-in-test`                | 29                     |
| Call-count assertions           | `vitest/prefer-called-*`, `no-restricted-matchers` | 72 style hits      |
| Implementation details (DOM)    | `testing-library/no-node-access`, `no-container` | 78 and 10            |
| Implementation details (ids)    | `testing-library/no-test-id-queries`           | 49                     |
| Brittle e2e selectors           | `playwright/no-raw-locators`, `no-nth-methods` | 88 and 24              |
| Fixed waits in e2e              | `playwright/no-wait-for-timeout`, `no-networkidle` | 0 and 8            |
| Excessive mocking               | No rule. Proxy: count `vi.mock` per file       | 11 files use `vi.mock` |
| Slow tests                      | Vitest `slowTestThreshold`, Playwright `reportSlowTests`, nextest `slow-timeout` | not run |
| Rust: `assert!(r.is_ok())`      | clippy `assertions_on_result_states`           | 6                      |
| Rust: `#[ignore]` no reason     | clippy `ignore_without_reason`                 | 0                      |
| Rust: test outside test module  | clippy `tests_outside_test_module`             | 0                      |
| Rust: near-duplicate code       | jscpd (format `rust`)                          | 7 clones at 10 lines   |
| Weak test (survives mutation)   | Stryker (#319), cargo-mutants (#320)           | not in this ticket     |

No tool found detects "assertion on implementation details" or "mock inside
the boundary" directly. Those stay a judgment call under the skill.

## Candidate 1: Oxlint `vitest` plugin (ships in Vite+)

**What it catches.** Rules from the Oxlint rules page
(`https://oxc.rs/docs/guide/usage/linter/rules.html`), vitest section:
`expect-expect` (correctness), `no-disabled-tests` (correctness),
`no-focused-tests` (correctness), `no-identical-title` (style),
`no-conditional-expect` (correctness), `no-conditional-in-test` (pedantic),
`no-large-snapshots`, `no-interpolation-in-snapshots`, `max-expects`,
`no-commented-out-tests` (suspicious), `prefer-each`, `no-restricted-matchers`,
`no-restricted-vi-methods`, `prefer-called-once`, `prefer-called-times`,
`hoisted-apis-on-top`. The page fetch was cut at 100000 of 119811 characters,
so the list may be missing rules that sort late.
`no-restricted-matchers` can ban `toHaveBeenCalled*` wholesale. No rule
bans a `vi.mock` by path, so it cannot enforce the boundary table.

1. **Finds.** Test hygiene signals above. Run with `bunx oxlint@1.88.0 -c <cfg> src e2e`:
   112 problems: 59 `prefer-called-times`, 29 `no-conditional-in-test`,
   13 `prefer-called-once`, 11 `max-expects`. Zero for `expect-expect`,
   `no-disabled-tests`, `no-focused-tests`, `no-identical-title`.
   Note: it also parsed `e2e/*.spec.ts` (13 hits, all `no-conditional-in-test`).
2. **Run time.** `0.06s user 0.05s system 0.151 total` for 59 files.
3. **False positives.** The 72 `prefer-called-*` hits are style advice
   ("The use of `toBeCalledTimes(1)` ... is discouraged"). They do not mean
   the test is bad. `no-conditional-in-test` and `max-expects` need review.
   The correctness rules gave no noise (zero hits).
4. **Works with Bun and Vite+.** Yes. `npm view vite-plus@1.3.0 dependencies`
   shows `oxlint: '=1.88.0'`. Vite+ 1.3.0 bundles Oxlint. I ran 1.88.0 directly.
   I did not confirm how to enable the `vitest` plugin through `vp check`
   (the repo uses `lint: { options: ... }` in `vite.config.ts`).
5. **Pinning.** Oxlint is pinned by Vite+ (`=1.88.0`); `vite-plus` is pinned
   `"vite-plus": "1.3.0"` in `frontend/package.json`. No new dependency.
6. **Maintenance and license.** `oxc-project/oxc`, MIT, pushed 2026-11-30,
   latest release `oxlint_v1.96.0`.
7. **Cost.** Free.
8. **Overlap with current gates.** `vp check` runs lint with
   `typeAware`/`typeCheck`, but no test rules are set. No current gate
   covers these signals. Playwright's `forbidOnly` covers focused e2e tests only.

## Candidate 2: eslint-plugin-testing-library (via Oxlint `jsPlugins`)

**What it catches.** Rules from its README: `no-node-access`, `no-container`,
`no-test-id-queries`, `prefer-screen-queries`, `prefer-user-event`,
`no-wait-for-multiple-assertions`, `no-wait-for-side-effects`,
`no-debugging-utils`, `await-async-queries`, `prefer-find-by`, and more.
Oxlint ships no native testing-library or Playwright plugin (not in the rules
page list). Oxlint JS plugins are alpha: "JS plugins are currently in alpha,
and remain under active development." The JS plugins page lists testing-library
and playwright as conformance-tested. Type-aware plugin rules are
"Not supported yet."

1. **Finds.** Closest signal to "assertions on implementation details" for
   component tests. With `jsPlugins: ["eslint-plugin-testing-library"]` it
   reported 185 problems on `src`: 78 `no-node-access`, 49 `no-test-id-queries`,
   30 `prefer-user-event`, 10 `no-container`, 10 `prefer-screen-queries`,
   4 `render-result-naming-convention`, 2 `no-wait-for-multiple-assertions`.
   It recognized `@solidjs/testing-library` calls.
2. **Run time.** `0.98s user 0.13s system 1.149 total`.
3. **False positives.** Not measured by reading each hit. The skill allows
   some DOM access, so `no-node-access` and `no-test-id-queries` need
   review per hit. I read none of the 185 hits individually.
4. **Works with Bun and Vite+.** Works with Oxlint 1.88.0 run directly (above).
   Not tested through `vp check`. Alpha API risk.
5. **Pinning.** `eslint-plugin-testing-library@7.16.3`, npm integrity
   `sha512-h1c8GVno1HzqQadJh1P5FS2hj5lWZV/MpqYYmnt/XQiylC85noUVT4vRE243FDCG1G4Qt5a+awLBO3GTfNb/fQ==`.
   It would be an exact-pinned devDependency, locked in `bun.lock`.
6. **Maintenance and license.** MIT. Latest release `v7.16.3` on 2026-11-23.
   Pushed 2026-11-28. Not archived.
7. **Cost.** Free.
8. **Overlap.** None with a current gate.

## Candidate 3: eslint-plugin-playwright (via Oxlint `jsPlugins`)

**What it catches.** From its README rule list: `expect-expect`,
`no-skipped-test`, `no-focused-test`, `no-wait-for-timeout`, `no-networkidle`,
`no-force-option`, `no-raw-locators`, `no-nth-methods`, `no-useless-not`,
`prefer-web-first-assertions`, `missing-playwright-await`, `max-expects`,
`no-identical-title`, `no-unnecessary-assertions`, and others.

1. **Finds.** On `frontend/e2e`: 139 problems: 88 `no-raw-locators`,
   24 `no-nth-methods`, 8 `no-networkidle`, 6 `no-conditional-in-test`,
   4 `max-expects`, 4 `no-conditional-expect`, 3 `no-useless-not`,
   2 `expect-expect`.
   The two `expect-expect` hits are true positives, in `e2e/about.spec.ts:91`
   and `e2e/readme.spec.ts:91`. Quoted from `about.spec.ts`:

   ```ts
     test("should render text with proper styling classes", async ({ page }) => {
       await page.goto("/about");
     });
   ```

   It navigates and asserts nothing. This is the skill's "assert 'it renders'
   with nothing after it" case.
   `no-networkidle` hit `e2e/login.ts:13` and `e2e/navigation.spec.ts:174`:
   `await page.waitForLoadState("networkidle");`.
2. **Run time.** `0.27s user 0.05s system 0.351 total`.
3. **False positives.** `no-raw-locators` (88) conflicts with how this repo
   selects (role/label/text first, per the skill) only where a raw CSS locator
   is used; I did not review each. The 2 `expect-expect` hits were real.
4. **Works with Bun and Vite+.** Same as candidate 2.
5. **Pinning.** `eslint-plugin-playwright@2.12.2`, npm integrity
   `sha512-sYRCyAEACD3URVoFTfldZcvZNdlJ1r5414gilOTsDCu26PY7l4dUl/3o9ohIEltZgaDS1VXD1mG5xU1KlIGJSw==`.
6. **Maintenance and license.** MIT. Latest release `v2.12.2` on 2026-11-02.
   Not archived.
7. **Cost.** Free.
8. **Overlap.** `frontend/playwright.config.ts` already has
   `forbidOnly: !!process.env.CI`, which covers only `test.only`.

## Candidate 4: jscpd (duplicate and near-duplicate code)

**What it catches.** Token-based copy-paste detection across many languages,
including Rust and TSX. It finds repeated code, not repeated behavior. The
skill says shared lines alone do not make a duplicate test.

1. **Finds.** Frontend tests (`bunx jscpd@5.4.3 src e2e --pattern
   "**/*.{test.ts,test.tsx,spec.ts}" --min-lines 5 --min-tokens 50`):
   98 clones, 840 duplicated lines of 15593 (5.39%) in 59 files. At
   `--min-lines 10 --min-tokens 100`: 2 clones, 28 lines (0.18%).
   Backend (`--format rust --min-lines 10 --min-tokens 100`, whole crates, since
   Rust tests are inline): 7 clones, 104 lines (0.76%); 6 are in
   `web-server/src/app.rs` test code, 1 is in `macro_utils.rs`.
2. **Run time.** Frontend: `0.123 total` (reported `time: 33.411ms`). Backend: `0.156 total`.
3. **False positives.** High at low thresholds. Sample hits in
   `createSelection.unit.test.ts` lines 200 and 220 are the same setup block:

   ```ts
   calls.listCaptions.mockImplementationOnce(
     (postId) => new Promise((resolve) => (release = () => resolve(CAPTIONS[postId]))),
   );
   selection.selectPost(2);
   await settle();
   ```

   followed by different assertions. Per the skill that is shared setup, not
   a duplicate test. It is a candidate for a helper, not for deletion.
4. **Works with Bun and Vite+.** Yes. `bunx` ran it with Bun. It does not
   depend on Vite+. It can run on Rust sources.
5. **Pinning.** `jscpd@5.4.3`, npm integrity
   `sha512-2Ult/j407sgAx4Z8kW4nOB3wfGwvtyKyPN9XE+tbvNEP/QemBN8pijKtG6zC+8nfMuIiiWjNcez7VZo5ZjJRtA==`.
   Note: `bunx` printed "Saved lockfile" (it wrote a cache lockfile, not a
   repo file; `git status --short` stayed empty).
6. **Maintenance and license.** MIT. Latest release `v5.4.3` on 2026-11-08;
   pushed 2026-11-29. Not archived.
7. **Cost.** Free.
8. **Overlap.** None. No current gate checks duplication.

## Candidate 5: clippy test lints (Rust)

**What it catches.** Listed by `clippy-driver -W help` on clippy 0.1.100:
`assertions-on-result-states` (allow by default): "`assert!(r.is_ok())` or
`assert!(r.is_err())` gives worse panic messages"; `ignore-without-reason`
(allow): "ignored tests without messages"; `tests-outside-test-module` (allow);
`missing-assert-message` (allow); `redundant-test-prefix` (allow);
`assert-is-empty` (allow); `assertions-on-constants` (warn);
`bool-assert-comparison` (warn); `items-after-test-module` (warn).
I found no clippy lint for a test with no assertion, for a duplicate test,
or for over-mocking.

1. **Finds.** `cargo clippy --workspace --all-targets -- -W
   clippy::tests-outside-test-module -W clippy::ignore-without-reason -W
   clippy::assertions-on-result-states -W clippy::missing-assert-message -W
   clippy::redundant-test-prefix -W clippy::assert-is-empty`: 116
   `redundant-test-prefix` (the repo's naming convention, not a defect),
   6 `assertions-on-result-states` (`lib-web/src/ws/socket.rs:230-251`,
   `lib-core/src/model/base/derived_fns.rs:172`), 0 for the other lints.
2. **Run time.** `46.651 total` (cold build of all targets in the worktree).
   Incremental runs are shorter.
3. **False positives.** The 116 prefix hits are noise here.
   The 6 result-state hits are real but minor (worse failure messages).
4. **Works with the Rust toolchain.** Yes. It is part of the toolchain.
5. **Pinning.** Pinned by the Rust toolchain version (not by a separate
   package). I did not check whether the repo pins the toolchain.
6. **Maintenance and license.** `rust-lang/rust-clippy`, Apache-2.0 per GitHub
   (the project is dual-licensed MIT/Apache; I did not check the LICENSE
   files), pushed 2026-11-30.
7. **Cost.** Free.
8. **Overlap.** `backend/Scripts.toml` runs:

   ```toml
   check = { command = "cargo fmt --all && cargo clippy --all-targets -- -D warnings", ...
   ```

   and `backend/Cargo.toml` sets `all = { level = "warn", priority = -1 }`.
   The lints above are outside the `all` group (allow by default), so the
   current gate does not run them. `pedantic` is commented out in
   `backend/Cargo.toml`.

## Candidate 6: runner timing (slow tests)

**What it catches.** Slow tests, from runner built-ins:

- Vitest `slowTestThreshold`: default 300. "The number of milliseconds after
  which a test or suite is considered slow and reported as such in the results."
- Playwright `testConfig.reportSlowTests`: `max` "Defaults to `5`.",
  `threshold` "Defaults to 5 minutes." Pass `null` to disable. It reports
  slow test files, not single tests.
- nextest: tests running "by default 60 seconds" or longer are marked `SLOW`.
  `slow-timeout` is set in `.config/nextest.toml`. The repo has no
  `.config/nextest.toml` (`find . -name nextest.toml` printed nothing).

1. **Finds.** Slow tests only. Slow is not the same as needing a clean-up.
   For e2e and DB tests, slow often means real FE/BE/Postgres work.
2. **Run time.** Free with the normal run. Not measured: the runs need
   servers or Postgres.
3. **False positives.** Not measured. Likely for e2e and Rust DB tests, which
   the skill says must stay long (`#[serial]`, `-j1`, real stack).
4. **Works with Bun and Vite+, or Rust.** Built into Vitest 5.0.5
   (bundled by Vite+ 1.3.0), Playwright 1.63.0 and cargo-nextest.
5. **Pinning.** Already pinned with the runner versions.
6. **Maintenance and license.** Vitest MIT (v5.1.2, 2026-11-25), Playwright
   Apache-2.0 (v1.65.1), nextest Apache-2.0 (0.9.152, 2026-11-13); all active.
7. **Cost.** Free.
8. **Overlap.** None. No current gate reports test duration.

## Candidate 7: mutation score per test file (reference only)

Stryker (#319) and cargo-mutants (#320) are researched separately. This file
does not answer the 8 questions for them. Fact for the table: mutation testing
is the only candidate here that tests whether assertions bite, which maps to
the skill's step 6 ("Prove each rewritten test bites"), now done by hand.

## Recommendation input

Facts only. The decision belongs to the user.

- Free, already on the toolchain, no new dependency: Oxlint `vitest` rules
  (bundled by Vite+ 1.3.0 as `oxlint =1.88.0`). The rules that found real
  problems were the correctness group; they found 0 in Vitest files.
- The only true defects found were 2 empty Playwright tests
  (`e2e/about.spec.ts:91`, `e2e/readme.spec.ts:91`). Only
  `playwright/expect-expect` found them. It needs the JS plugin
  (alpha in Oxlint) or ESLint.
- Counts of style hits are large (112, 185, 139). Any gate would need a curated
  rule list; the unfiltered output would not pass.
- Detecting excessive mocking or implementation-detail assertions has no
  direct rule. Closest proxies: `testing-library/no-node-access` (78 hits),
  `vitest/no-restricted-matchers` for `toHaveBeenCalled*` (283 lines use
  `toHaveBeenCalled`/`toBeCalled` across 32 files, from `grep`), and a
  count of `vi.mock` (11 files).
- jscpd gives a duplication percentage per run but cannot tell shared setup
  from a duplicate test. At 10 lines it finds 2 frontend and 7 backend clones.
- Clippy test lints in the default `all` group are already enforced by
  `cgs check`; the useful extra ones (`assertions-on-result-states`) found 6 hits.
- Rust has no lint for tests without assertions. Mutation testing (#320)
  is the only candidate covering that.
- Every tool above is MIT or Apache-2.0, free, and actively maintained.
- Not measured: Vitest/Playwright/nextest timing, rule behavior through
  `vp check`, review of each lint hit for false positives.
