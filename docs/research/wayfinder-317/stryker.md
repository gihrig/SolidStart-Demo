# Research: Stryker (StrykerJS) for the front-end

**File:** `docs/research/wayfinder-317/stryker.md`
**Date:** 2026-11-30
**Ticket:** #319. **Map:** #317.
**Scope:** `frontend/` only (SolidStart, Vitest via Vite+ `vp test`, Bun).

> Method note. Tool facts come from the official docs at
> https://stryker-mutator.io/docs/stryker-js/ , the npm registry
> (`npm view`) and the GitHub repo `stryker-mutator/stryker-js`. Repo facts
> quote this repo's files. Run-time and survivor numbers were measured by
> installing Stryker temporarily in a throwaway worktree (`bun install
> --ignore-scripts`, then `bun add -d`). The install changes, the probe config
> and all Stryker output were reverted or deleted. Nothing is committed except
> this file. No e2e tests ran. No dev server started. Nothing was installed
> globally. Where a number is an estimate, it says so.

## 1. What does the tool find?

Stryker mutates source code (small edits such as flipping `===` or removing a
statement). It re-runs the tests for each edit, called a mutant. A mutant the
tests fail on is "killed". A mutant that passes every test "survived". A
survivor points at behavior no test pins down. This reaches past line coverage:
coverage says a line ran, mutation testing says a test would notice if the line
changed.

Docs on language support: "Today, StrykerJS supports most JavaScript projects,
including TypeScript, React, Angular, VueJS, Svelte, and NodeJS."
(introduction page). Solid is not named there. The probe mutated this repo's
`.ts` files, including Solid-based primitives under `src/lib/jedi/`, without
trouble. `.tsx` components were not mutated (see question 4).

Measured on this repo (mutating `src/lib/**/*.ts`, non-test):

```
Found 23 of 198 file(s) to be mutated.
Instrumented 23 source file(s) with 1653 mutant(s)
All files | 87.59 | 88.50 | 1348 killed | 7 timeout | 176 survived | 16 no cov | 2 errors
```

Weakest files by mutation score: `sanitizeCommentHtml.ts` 64.00,
`sanitizeUrl.ts` 75.00, `feed.websocket.ts` 75.86, `hygieneLength.ts` 80.00,
`useListbox.ts` 81.36, `keepDialogFocus.ts` 81.44. Several are security and
input-handling modules, so survivors there are worth reading.

Example real survivor (a test gap). The body of `trustedUrl` in
`src/lib/sanitizeUrl.ts` was emptied and no test failed:

```
[Survived] BlockStatement
src/lib/sanitizeUrl.ts:25:50
-   export function trustedUrl(url: string): SafeUrl {
-     return url as SafeUrl;
-   }
+   export function trustedUrl(url: string): SafeUrl {}
Ran all tests for this mutant.
```

## 2. How long does it run on this repository?

Baseline, measured: the normal suite.

```
 Test Files  51 passed (51)
      Tests  848 passed (848)
   Duration  21.35s
```

(`vp test run`, from `frontend/`. The CI step is `run: vp test`.)

Stryker, measured on `src/lib` only (`vitest.dir` set to `src/lib`):

- 1653 mutants, 9 test-runner processes: `Done in 5 minutes and 13 seconds.`
- Small probe (2 files, 19 mutants): `Done in 16 seconds.`
- `Ran 10.04 tests per mutant on average.`

Estimate for the whole front-end (not measured): `src/lib` is 23 of the 61
non-test `.ts`/`.tsx` files under `src`. Components add many more mutants and
slower jsdom tests. A full run is likely 15 to 30 minutes on a laptop. A
full-repo run could not be measured, because a component test fails under
Stryker (question 4).

Mitigations from the docs. `incremental` is off by default: "Stryker will store
results in a file and use that file to speed up the next" run. `mutate` can be
limited to changed files. The runner uses perTest coverage, so each mutant runs
only the tests that cover it. Default per-run timeout `timeoutMS` is 5000.

## 3. How many false positives does it give?

The tool's own term is "equivalent mutants": edits that do not change behavior,
so no test can kill them. The docs say Stryker cannot detect these reliably.
The equivalent-mutants page says there is "no way yet to mark them to be
ignored" and that you must "accept that you won't make 100%". That page may be
dated: the vitest-runner page itself uses a `// Stryker disable all` comment, so
comment-based disabling exists. Not tested here.

Measured: 176 survivors out of 1653 mutants (10.6 percent). Survivors by type
(top rows): ConditionalExpression 66, OptionalChaining 17, StringLiteral 15,
CallExpression 15, LogicalOperator 13, BooleanLiteral 13, ObjectLiteral 11.

I did not classify all 176 as real gaps or equivalent. Sampled by reading:

- Likely equivalent or low value, log and label strings.
  `src/lib/sanitizeUrl.ts:14`:
  ``-       console.warn(`[sanitizeUrl] Blocked unsafe URL: ${url}`);``
  ``+       console.warn(``);``
  and a scope name in `createCommentThread.ts:130`:
  ``-  createDraftScope(`${target.name}-thread`, deps.parentScope)``
  ``+  createDraftScope(``, deps.parentScope)``
- Likely equivalent when the value is never null (`createJediPage.ts:194`):
  `-       return filterCategory()?.name;`
  `+       return filterCategory().name;`
- Real gap: the `trustedUrl` survivor in question 1.

So the false-positive rate is unknown but not small. Triage cost per survivor
is real. The three samples above split about two noise to one real.

## 4. Does it work with Bun and Vite+?

Mostly yes, with one blocker and one workaround. Measured, not assumed.

Versions (npm registry): `@stryker-mutator/core` 10.1.1 and
`@stryker-mutator/vitest-runner` 10.1.1. Runner peer dependency:
`"vitest": ">=2.0.0"`. Engines: `"node": ">=22.0.0"`. This repo runs Node
24.21.0 (`frontend/.node-version`) and Vitest 5.0.5 from Vite+, per `bun.lock`:

```
"vite-plus": ["vite-plus@1.3.0", "", { "dependencies": { ... "vitest": "5.0.5" } ...
```

Findings:

1. **Install and run under Bun works.** `bun add -d
   @stryker-mutator/core@10.1.1 @stryker-mutator/vitest-runner@10.1.1`
   installed (147 packages). The CLI ran with `./node_modules/.bin/stryker run
   <config>`. `frontend/bunfig.toml` has `minimumReleaseAge = 86400`; 10.1.1 was
   published 2026-10-23, so it passes.
2. **Vitest 5 via Vite+ works with the runner.** With `"testRunner": "vitest"`
   and `"vitest": { "configFile": "vitest.config.ts" }`, the dry run and the
   mutation run completed. The repo config imports from Vite+:
   `import { defineConfig } from "vite-plus";`.
3. **Blocker: TypeScript 7.** `frontend/package.json` has
   `"typescript": "7.0.2"`. The default (sandbox copy) mode crashed:
   ```
   ERROR Stryker Unexpected error occurred while running Stryker TypeError: ts.parseConfigFileTextToJson is not a function
       at TSConfigPreprocessor.rewriteTSConfigFile (.../@stryker-mutator/core/dist/src/sandbox/ts-config-preprocessor.js:46:39)
   ```
   The code at that line:
   ```
   const { default: ts } = await import('typescript');
   const { config } = ts.parseConfigFileTextToJson(tsconfigFileName, await tsconfigFile.readContent());
   ```
   That API is missing in TypeScript 7. The preprocessor is skipped when
   `inPlace` is true: `if (this.options.inPlace) { ... return; }`.
4. **Workaround: `"inPlace": true`.** Stryker then edits the real files and
   restores them from `.stryker-tmp/backup-*`. Log: "In place mode is enabled,
   Stryker will be overriding YOUR files." A killed run could leave mutated
   files behind. The run also left two stray files in `frontend/`
   (`stryker-setup-2.js`, `stryker-setup-7.js`), which I deleted. Safe use
   needs a clean checkout (such as CI) and a cleanup step. It is a poor fit
   for a developer's working tree.
5. **A component test failed in the initial dry run.** The runner forces
   `maxWorkers: 1` (docs: Stryker sets `coverage.enabled: false`,
   `includeTaskLocation: true`, `maxWorkers: 1`, `watch: false`). With the full
   `src` suite, one test failed:
   ```
   <PostCard /> — Add Caption (#121) > reports a Draft while the caption is not blank; Cancel asks, and focus returns after Discard (#214)
       expected false to be true // Object.is equality
   ```
   Stryker aborts on any dry-run failure ("There were failed tests in the
   initial test run."). The same test passes in `vp test run`. The cause was
   not investigated. Setting `"vitest": { "dir": "src/lib" }` avoided it, but
   then no `.tsx` component was mutated. `vitest.config.ts` has
   `pool: "forks"`; the runner docs list a `vitest.pool` option.
6. Docs limits: Browser Mode is not supported. Per-test coverage is always on:
   "Your `coverageAnalysis` property is ignored." Tests must run independently
   and in any order. The runner page does not mention Vitest `projects` or
   workspaces. This repo has one `vitest.config.ts` and no projects.

Vitest runs under Node via `vp`. The runner takes Vitest as a peer
dependency, so it uses the copy Vite+ already installs. That matches the rule
"never install vitest/oxlint/oxfmt directly" in `frontend/.claude/CLAUDE.md`.

## 5. Can it be pinned to an immutable reference?

Yes.

- npm: exact versions, as the repo does today. `bun add -d
  @stryker-mutator/core@10.1.1` records an exact version plus the tarball
  integrity in `bun.lock`:
  - core 10.1.1:
    `sha512-4xJAOCw9utJMLyrTk9gINi434tBxnyuwt8lU/InyoKagKd2/zh/2ui7ncWoD0qZeJrxClYzblg8iUh5ewBAB3Q==`
  - vitest-runner 10.1.1:
    `sha512-w/OmNt1vHD4Yeacy8Rxhl2Ue/9l662iyOW8XxM4rc9huixF6IySHW3cvhTs8JnMvG9tG7vS7ZZ52wUXx7xy1IQ==`
- The two packages must match exactly: the runner declares the peer dependency
  `"@stryker-mutator/core": "10.1.1"`.
- npm publishes SLSA provenance for core: `dist.attestations.provenance` has
  `predicateType` `https://slsa.dev/provenance/v1`. The tarball also has npm
  registry signatures.
- GitHub release tag `v10.1.1`, published 2026-10-23.
- There is no GitHub Action to pin. It runs as a plain script step.

## 6. Is it maintained, and what is its license?

- License: Apache-2.0 (`npm view ... license`, GitHub API
  `license.spdx_id`). Intro page: "Stryker is released under the Apache 2.0
  license."
- Maintained: repo `stryker-mutator/stryker-js` is not archived. Last push
  2026-11-30. About 3,455 stars and 164 open issues. Releases (npm `time`):
  9.4.0 2025-11-23, 9.5.0 2026-01-30, 9.6.0 2026-02-27, 9.6.1 2026-04-10,
  10.0.0 2026-08-14, 10.1.1 2026-10-23. About one release every 1 to 2 months.
- Gap: no declared support for TypeScript 7 or Vitest 5. Vitest 5 worked in
  the probe. The TypeScript 7 failure (question 4) shows tool support lags this
  repo's toolchain.

## 7. What does it cost?

- Tool: free (Apache-2.0).
- Optional dashboard (hosted reports, README badge): the dashboard docs say it
  is "free to use and open source", free for open source projects. It needs a
  GitHub login and an API key in `STRYKER_DASHBOARD_API_KEY`. It is not
  required: the `clear-text`, `html` and `json` reporters work offline. This
  repo is public.
- CI time: see question 2.
- Human time: triaging survivors (question 3).

## 8. Does it do the same job as a gate that runs now?

No gate here does mutation testing. Nearest neighbors:

- Coverage exists as a script, not a gate. `frontend/package.json`:
  ```
  "test:cover": "vp test src --coverage --coverage.reportsDirectory=reports/coverage",
  ```
  with `"@vitest/coverage-v8": "5.0.5"` in devDependencies. `vitest.config.ts`
  sets no coverage threshold, and `.github/workflows/ci.yml` runs only
  `run: vp test` for tests. Coverage measures which lines ran. Stryker
  measures whether tests detect changes.
- `vp check` (lint, format, type check) does not look at test strength.
- The `test-cleanup` skill prunes and simplifies tests. Stryker gives the
  opposite signal: tests that are too weak.

## Recommendation input (facts only)

- Works on `src/lib/**/*.ts` today with `@stryker-mutator/core` and
  `@stryker-mutator/vitest-runner`, both 10.1.1, through the Vite+ Vitest.
- Needs `"inPlace": true` because TypeScript 7 breaks Stryker's sandbox copy
  (`ts.parseConfigFileTextToJson is not a function`). In place mode edits real
  files and left two stray files; use only on a clean checkout.
- A component test (PostCard focus) fails the dry run under Stryker's
  single-worker mode, so `.tsx` components are not covered without more work.
- Measured: 1653 mutants, 5 min 13 s, score 87.59; 176 survivors (10.6
  percent), not fully triaged. Full-repo time is an unmeasured estimate of 15
  to 30 minutes.
- No threshold fails the build by default (`break` is null). A gate would need
  `thresholds.break`.
- Free, Apache-2.0, actively released; exact-version and provenance pinning
  available. Tool support lags TypeScript 7.
- No current gate does the same job.
