# Research: Anti-slop (wayfinder #317, ticket #325)

Subject: <https://github.com/dmmulroy/anti-slop>. Researched 2026-11-30 against
commit `63dbb09f73438e550a6991dc6d778f979ffbf183` (2026-11-20), tag `v0.1.2`.

## What it is

An Oxlint JS plugin: a set of lint rules for TypeScript and JavaScript. It is
not an agent prompt and not a standalone CLI. The README says:

> Opinionated Oxlint rules that reject low-evidence and low-signal TypeScript and JavaScript patterns.

It ships an agent skill (`skills/install-anti-slop`) that only installs and
updates the rules. The README says it is meant to be vendored:

> **This project is meant to be vendored**, not treated as a fixed npm dependency. There is no official npm package.

The README also steers users elsewhere:

> **Prefer [`cloudflare/oxlint-config`](https://github.com/cloudflare/oxlint-config) over anti-slop.** It has adopted most of anti-slop's rules and is actively maintained by Cloudflare and the Vite team.

Concern fit: this is a TypeScript lint rule set. It does not read AI output or
detect AI-written code. The name refers to code patterns the author dislikes.

## 1. What does the tool find?

19 generic rules (18 `anti-slop/*` plus the native `oxc/no-accumulating-spread`
the README asks you to enable) and 5 opt-in Effect rules (`anti-slop-effect/*`).
Groups:

- Type evidence: `no-chained-type-assertions`, `no-widen-then-assert`,
  `no-known-value-widening`, `require-safety-comment-for-type-assertion`.
- `unknown`/`object` use: `no-unknown-parameters`, `no-unknown-returns`,
  `no-unknown-type-aliases`, `no-unsafe-dictionary-type`, `no-object-parameters`,
  `no-runtime-typeof`.
- Performance: `no-array-filter-map`, `no-reduce-accumulator-copy`.
- Style and taste: `require-readable-spacing` (autofix), `no-shape-in-symbol-names`,
  `no-conditional-empty-object-spread`, `no-reflect-apply`, `no-reflect-get`.
- Tests: `no-module-mocking` (rejects `vi.mock` and `jest.mock`).

Limit, quoted from the README:

> The rules use Oxlint's ESTree and lexical-scope APIs rather than a TypeScript type checker.

Rust: nothing. It is JS/TS only.

## 2. How long does it run on this repository?

Measured in a scratch copy under `/tmp` (nothing installed globally, nothing
in this repo). Steps: copied `frontend/src`, `e2e` and config, ran
`bun install --frozen-lockfile --ignore-scripts` (vite-plus 1.3.0, 1.6 s),
copied anti-slop `src/` to `tools/oxlint/anti-slop/`, and put the README's
`jsPlugins` and `rules` block in `lint` of `vite.config.ts`. Command:
`bunx vp lint src e2e --format json`. 113 source files, about 20,000 lines in
`src`; 122 files linted including `e2e`.

| Run                        | Wall time |
| -------------------------- | --------- |
| Baseline (existing config) | 1.58 s    |
| With all 19 rules          | 2.40 s    |

Added cost: about 0.8 s, one run each (not averaged). The scratch copy lacked
some generated files, so both runs show TypeScript errors (60 in the baseline).
Those are copy artifacts. Ignore them.

## 3. How many false positives does it give?

Anti-slop diagnostics on the existing code: 840 in total. Counts are exact, from
the JSON output.

| Rule                                        | Hits                      |
| ------------------------------------------- | ------------------------- |
| `require-readable-spacing`                  | 725                       |
| `require-safety-comment-for-type-assertion` | 73 (63 in tests, 10 prod) |
| `no-unknown-parameters`                     | 12                        |
| `no-chained-type-assertions`                | 11                        |
| `no-known-value-widening`                   | 6                         |
| `no-unknown-returns`                        | 5                         |
| `no-unsafe-dictionary-type`                 | 5                         |
| `no-runtime-typeof`                         | 2                         |
| `no-array-filter-map`                       | 1                         |
| all other rules                             | 0                         |

A false-positive count is not stated here. The maintainer decides what is
correct behavior. What the data shows:

- 725 of 840 are `require-readable-spacing`, a blank-line style rule with
  autofix. It is pure taste and overlaps in intent with a formatter.
- Most others fire on existing, idiomatic patterns. Quoted from the repo:
  - `src/components/CommentThread.tsx:194`: `          (e: unknown) => {`
    (`no-unknown-parameters`).
  - `src/components/AuthContext.tsx:54`:
    `jediApi.profile.get().catch((err: unknown) => {` (`no-unknown-parameters`).
  - `src/lib/createRpcAction.unit.test.ts:8`:
    `let reject!: (reason?: unknown) => void;` (`no-unknown-parameters`).
  - `src/lib/theme.ts:18`: `return isTheme(value) ? value : "system";`
    (`no-known-value-widening`).
  - `src/lib/createDraftGuard.ts:184`:
    `[...forms].filter(([, s]) => scope === undefined || within(s, scope)).map(([key]) => key);`
    (`no-array-filter-map`; a real but minor performance finding).
  - `src/types/mdx.d.ts:3`: `const MDXComponent: Component<Record<string, any>>;`
    (`no-unsafe-dictionary-type`).
- 63 of the 73 safety-comment hits are in test files. Most
  `no-chained-type-assertions` hits are in test files too.

Adoption would need a rule-by-rule choice, and either a large first cleanup or
a broad disable.

## 4. Does it work with Bun and Vite+, or with the Rust toolchain?

Vite+: yes. The README states:

> The same `ignorePatterns`, `jsPlugins`, and rules work under `lint` in a Vite+ config. Merge the ignore patterns into Vite+'s `fmt.ignorePatterns` as well so `vp check` does not reformat installed agent assets or the vendored plugin.

Confirmed: with the block in `lint` of `vite.config.ts`, `vp lint` loaded the
plugin on vite-plus 1.3.0 with Bun. This repo's current `frontend/vite.config.ts`:

```ts
export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  lint: { options: { typeAware: true, typeCheck: true } },
  fmt: {},
});
```

CI already runs it (`.github/workflows/ci.yml:63`: `run: vp check`). The rules
would be enforced there with no extra step.

The README's manual install says to install `@oxlint/plugins` at exactly the
resolved Oxlint version. I did not test that step. The plugin loaded without it
in the scratch copy, so whether it is needed here is untested.

Rust: not applicable.

## 5. Can it be pinned to an immutable reference?

Yes, in the vendoring model. There is no npm package. Tags exist (`v0.1.0`,
`v0.1.1`, `v0.1.2`) and every commit has a full SHA. Pinning means copying
`src/` at a recorded SHA into the repo, where git holds it. The README says
updates go through the agent skill with a three-way merge, not a version bump.
Its `package.json` pins `"@oxlint/plugins": "1.78.0"` and `"oxlint": "1.78.0"`
exactly, and the README asks for exact versions.

## 6. Is it maintained, and what is its license?

- License: MIT (GitHub API `license.spdx_id: MIT`).
- Created 2026-08-12. Last push 2026-11-20. Not archived. 6552 stars, 39 open
  issues. Latest tag `v0.1.2`. Pre-1.0.
- The newest commit on main is "docs: recommend cloudflare/oxlint-config over
  anti-slop". The author points users to a successor.
- The author calls the rules personal taste: "It reflects my preferences and
  taste rather than attempting to be a universal coding standard."
- `cloudflare/oxlint-config`: Apache-2.0, last push 2026-11-27, 318 stars.
  Not evaluated further here.

## 7. What does it cost?

Free. MIT, no service, no account, no network use at run time. The cost is
upkeep: the vendored files live in this repo and updates are manual.

## 8. Does it do the same job as a gate that runs now?

It uses the same mechanism as the existing lint step (Oxlint through
`vp check`) and adds rules to it. It is not a new gate. It does not overlap
with grype, cargo-audit, cargo-deny, CodeQL or the other security gates.
`require-readable-spacing` overlaps in intent with the formatter (`fmt`).
Native `oxc/no-accumulating-spread` already exists in Oxlint.

## Recommendation input

Facts only. The decision belongs to the user.

- It is a lint rule set (an Oxlint JS plugin), JS/TS only. Nothing for Rust.
- It would run inside the existing `vp check`. Measured added time is about
  0.8 s on 113 files.
- It does not detect AI-written code or low-quality AI output.
- On this repo it gives 840 diagnostics today: 725 from a spacing rule, 73 from
  the safety-comment rule (63 in tests), 42 from other rules.
- The author recommends `cloudflare/oxlint-config` instead and says the rules
  are personal taste. It is pre-1.0 with no npm package.
- Concern for #317: TypeScript lint rules (code style and type safety). It does
  not belong with the AI-code tools.
- Scratch copy used for the measurements: `/tmp/asl/fe` (not in the repo).
