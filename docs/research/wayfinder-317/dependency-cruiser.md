# dependency-cruiser fit (ticket #329, map #317)

Date: 2026-11-30. Scope: the front-end in `frontend/`. Writing boundary rules is out of scope.

Sources: the dependency-cruiser package and its metadata (npm registry, GitHub API), its own
runtime messages, the mattpocock `setup-ts-deep-modules` skill files, the Oxc docs, and
measurements on a copy of this repo's `frontend/src` (see "Method").

## Method

- Copied `frontend/src`, `frontend/e2e`, `tsconfig.json` and the back-end `bindings/` folder to
  `/tmp/dcwork` (outside the repo). Installed with `bun add -d dependency-cruiser@18.9.0 typescript@7.0.2`.
- No config or lockfile change was made in the repo. Only this file is committed.
- The copy has no repo `node_modules`, so npm packages show as "could not resolve". That does not
  affect the alias and `.tsx` results below. Test files (`*.test.ts(x)`) were excluded.
- Probe config: `no-circular` (error), `no-orphans` (warn), `exclude` tests, `parser: "swc"`.

## 1. What does it find?

It builds a module graph from static imports and checks it against rules. Rule kinds are
`forbidden`, `allowed` and `required`. Typical findings: cycles, orphans, imports across a
boundary (path-based, with `$1` group back-references), deprecated or unlisted npm dependencies,
and type-only imports. It also renders graphs (dot, mermaid, json, html).

The deep-module skill uses it for four rules (quoted from its config):

```js
name: "entrypoint-boundary-from-app" ... name: "entrypoint-boundary-across-packages"
name: "tests-through-entrypoints"     ... name: "tests-folder-is-private"
name: "no-circular"
```

On this repo with only the probe rules: `✔ no dependency violations found (104 modules, 267 dependencies cruised)`.
So there are no cycles and no orphans in `frontend/src` today.

## 2. How long does it run on this repository?

Measured on `frontend/src` (104 modules, 33 of them `.tsx`, tests excluded), macOS, warm cache:

| Run                                                   | Wall time |
| ----------------------------------------------------- | --------- |
| `bunx depcruise src -c .dependency-cruiser.cjs`       | 1.22 s (first run, incl. bunx resolve) |
| `node node_modules/.bin/depcruise src ...`            | 0.26 s    |
| `bun --bun node_modules/.bin/depcruise src ...`       | 0.42 s    |
| `bunx depcruise ... --cache`                          | 0.22 s    |

I did not time `vp check` or `cgs check` (the worktree has no `node_modules`, and `check` runs
`--fix`, which writes). The repo's check is defined as:

```
check = { command = "vpr check", info = "Front-end format + lint + type-check (vp check --fix)" }
```

Under a second is small next to a type-aware lint plus type-check run. This is an estimate, not a measurement.

## 3. How many false positives does it give?

Zero on the probe rules (0 violations). Rule-level false positives were not exercised, because
writing rules is out of scope. Known sources of noise, from the tool's own design:

- `no-orphans` flags entry files (`entry-client.tsx`, route files that vinxi loads by convention,
  `*.d.ts`). They need a `pathNot` list.
- Convention-loaded files (vinxi `src/routes/**`, `app.config.ts`) look unreferenced.
- Unresolved bare imports (npm packages) appear as "could not resolve" only when `node_modules`
  is missing. With `bun install` done, this goes away.

## 4. Does it work with Bun and Vite+?

Resolution: yes for aliases and `.tsx`. The repo's aliases:

```json
"paths": {
  "~/*": ["./src/*"],
  "~backend-bindings/*": ["../backend/crates/services/web-server/bindings/*"]
}
```

Measured: 170 of 170 `~`-prefixed imports resolved, including 24 to `~backend-bindings`, e.g.
`"~backend-bindings/AuthorRef.d"` resolved to `../backend/crates/services/web-server/bindings/AuthorRef.d.ts`.
33 `.tsx` modules were cruised. The probe config set `tsConfig: { fileName: "tsconfig.json" }` and
`extensions: [".ts", ".tsx", ".js", ".jsx", ".json"]`. The repo uses `"moduleResolution": "bundler"`.

**Blocker found: TypeScript 7.** `frontend/package.json` has `"typescript": "7.0.2"`. With it,
dependency-cruiser cruised nothing:

```
✔ no dependency violations found (0 modules, 0 dependencies cruised)
‼ missing-typescript-transpiler: ... (swc: >=1.0.0 <2.0.0, typescript: >=2.0.0 <7.0.0||>=7.1.0 <8.0.0).
    => typescript@7.0 is not supported as its API lacks what dependency-cruiser needs.
```

This is a silent pass (exit 0), which is dangerous in a gate. Workarounds:

- Set `parser: "swc"` and add `@swc/core` as a dev dependency. Measured: works, 104 modules cruised.
  Bun blocked the `@swc/core` postinstall (`Blocked 1 postinstall`), and it still ran, so this
  repo may not need a `trustedDependencies` entry. Not confirmed for the platform binary on CI.
- Wait for a TypeScript 7.1 release (the supported range says `>=7.1.0`).
- Keep a second TypeScript 6.x (not tested here).

Bun: the bin starts with `#!/usr/bin/env node`, so `bunx depcruise` needs Node on PATH. The package
declares `"node": "^22||^24||>=26"`. `bun --bun node_modules/.bin/depcruise` also worked. The repo's
engines only list Bun: `"engines": { "bun": ">=1.4.0" }`. Node is therefore an extra requirement
unless `bun --bun` is used.

Vite+: no integration. The repo's `vite.config.ts` has only `staged`, `lint` and `fmt` keys:

```ts
export default defineConfig({
  staged: { "*": "vp check --fix" },
  lint: { options: { typeAware: true, typeCheck: true } },
  fmt: {},
});
```

dependency-cruiser would be a separate command, for example a `check:boundaries` script beside
`"check:type": "vpx tsc --noEmit"`. It does not read `vite.config.ts`. Vite aliases are not read;
only tsconfig `paths` (and webpack config) are.

## 5. Can it be pinned to an immutable reference?

Yes. npm `dependency-cruiser@18.9.0`:

- `dist.integrity = sha512-b6fjm/8OI0HYRW3Mo/y6GlUMPk//3LPBxd0CsEaPNDJXospJDYG8rpyoz/Izk5xTkfYWEMYl8cTQWupgpmkBOg==`
- Has an npm SLSA provenance attestation (`predicateType: https://slsa.dev/provenance/v1`).
- Its own dependencies are all exact versions (for example `acorn: '8.19.0'`, `enhanced-resolve: '5.27.0'`),
  which fits the pin-everything policy. `bun.lock` records the hash.
- `bunx dependency-cruiser` unpinned is not acceptable; use a `devDependencies` entry with an exact version.

## 6. Is it maintained, and what is its license?

- License: MIT (npm and GitHub API both).
- Latest release v18.9.0, 2026-11-22. Last push 2026-11-29. Not archived. About 7,486 stars.
- Single main maintainer (sverweij). Releases are frequent.
- Node support is current (`^22||^24||>=26`).

## 7. What does it cost?

Free. MIT, no paid tier, no account. Cost is setup effort: the swc parser workaround, a rule
file, and a script. It adds about 18 exact-pinned npm dependencies (plus `@swc/core` if used).

## 8. Does it do the same job as a gate that runs now?

Partly, for one rule only. Nothing in the repo today enforces module boundaries (no
`dependency-cruiser`, `boundaries` or restricted-imports config was found in `frontend/`; I read
`vite.config.ts`, which has no such rule). Overlaps:

- Cycles: Oxlint (inside Vite+) has `import/no-cycle`, which is in the Oxc rules reference and is
  enabled with `"plugins": ["import"]` and `"import/no-cycle": "error"`. Whether Vite+ `vp check`
  runs it by default is not verified. Oxlint also has the core `eslint/no-restricted-imports`.
  I found no `import/no-restricted-paths` page in the Oxc docs (404).
- Type check: `tsc` does not check boundaries or cycles.
- Boundaries by path pattern with group back-references and test/fixture rules: only
  dependency-cruiser (or eslint-plugin-boundaries) does this well.

## The mattpocock skill: `setup-ts-deep-modules`

Path: `skills/in-progress/setup-ts-deep-modules/` (files: `SKILL.md`, `dependency-cruiser.config.cjs`,
`agents/openai.yaml`). User-invoked only (`disable-model-invocation: true`). It wires dependency-cruiser so
each package is a deep module. What it sets up, step by step:

1. Detects the package manager and packages root (`src/packages` or `packages`), and any existing `.dependency-cruiser.*`.
2. Installs `dependency-cruiser` as a devDependency.
3. Copies its config to `.dependency-cruiser.cjs`; only `PACKAGES_ROOT` is edited.
4. Adds a `lint:boundaries` script (`depcruise <packages-root>`) and folds it into the umbrella check.
5. Scaffolds `<packages-root>/example/` (`index.ts`, `lib/impl.ts`, `tests/example.test.ts`).
6. Proves the rules bite: pass, then fail on a deliberate deep import, then pass.
7. Writes `<packages-root>/README.md` and a pointer from `CLAUDE.md`/`AGENTS.md`.

The model it enforces: a package's root files are public entry points; anything in a subfolder is
private; tests may import entry points but not internals; no cycles. Barrel files are discouraged.
Layering is left as a commented stub. Fit notes for this repo:

- It assumes a flat `src/packages/<name>/` layout. This repo has `src/components`, `src/lib`,
  `src/routes` instead. A different `PACKAGES_ROOT` and layout would be a design decision for #334's
  follow-up, not a config tweak.
- Its config sets `enhancedResolveOptions.extensions` to include `.tsx` and `tsConfig.fileName`, which
  matches the probe. It sets no `parser`, so on this repo (TS 7.0.2) it would silently cruise nothing
  unless `parser: "swc"` is added.
- Its step 4 says "Do **not** touch `tsconfig` or add path aliases." This repo already has `~/*`; the
  probe shows aliases resolve.
- The skill is in `in-progress`, so it may change.

## Alternatives (context only)

- Oxlint `import/no-cycle` and `eslint/no-restricted-imports`, already in the Vite+ toolchain
  (source: Oxc rules reference). Covers cycles and simple import bans, not path-group boundaries.
  Not measured here.
- `eslint-plugin-boundaries` 7.4.5, MIT, modified 2026-11-25, peer `eslint >=6`. Needs ESLint, which
  this repo does not run (Vite+ uses Oxlint). Not measured here.
- `eslint-plugin-import-x` 4.18.1 (MIT) has `no-restricted-paths` and cycle checks; also needs ESLint.

## Recommendation input (facts only)

- Resolves all 170 tsconfig-alias imports and 33 `.tsx` modules when `parser: "swc"` is set.
- With the repo's `typescript@7.0.2` and no swc, it cruises 0 modules and exits 0 (silent pass).
- Runs in 0.26 to 1.2 s on 104 modules; fine for `cgs check` time.
- Needs Node on PATH for `bunx`, or `bun --bun`. Repo engines list only Bun.
- Pinnable with exact version, sha512 integrity and npm provenance. MIT. Actively maintained.
- Overlap with Oxlint is cycles only; path-group boundary rules have no equivalent in the current toolchain.
- The skill assumes a `src/packages/<name>/` layout this repo does not have.
- Open items: whether `vp check` already runs `import/no-cycle`; whether `@swc/core` installs
  cleanly under Bun in CI; whether a swc-parsed graph matches a tsc-parsed one for type-only imports.
