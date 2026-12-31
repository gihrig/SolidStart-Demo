# Front-end — SolidStart Demo

Cross-cutting rules live in the root `CLAUDE.md`; this file holds the
front-end-specific rules and loads when Claude works in `frontend/`.

---

## Skills

- Use `solidjs-solidstart-expert` skills
- Use `tailwind-design-system` when creating styles

## Code navigation

- If the LSP tool is available, use it (hover, goToDefinition, findReferences) for
  types and references in `frontend/` before falling back to grep. It does **not**
  report type errors after an edit (TypeScript 7 sends diagnostics only on
  request), so still run `vp check` to see them.

## Code Output Rules

- Write complete code, with no placeholder elisions such as `// ...rest unchanged`.
- If tests fail, analyze the root cause and fix before proceeding (no skipping).
- Static data arrays belong **outside** the component function.
- Signal naming follows `[value, setValue]`.
- Props interfaces named `<Component>Props`.
- Imports ordered: external → internal → components.
- Style dark/light mode using theme variables.
- Do not use Tailwind `dark` class.
- Use Tailwind custom property syntax: `text-(--css-variable)`.
- Do not use Tailwind arbitrary value syntax: `text-[var(--css-variable)]`.
- Where CSS and JavaScript meet similar requirements: use CSS

---

## Project Commands

All project-specific scripts must use `vpr <script>` (not `vp <script>`) to avoid invoking Vite+ built-ins. A `cgs <script>` surface (`frontend/Scripts.toml`) also proxies these package.json scripts through `vpr` (ADR-0010), so `cgs test`/`build`/etc. work here too. The scripts and their flags live in `package.json`.

## Config and tests

Test location: Tests are co-located with file under test

Test naming: lib utilities use `.unit.test.ts`, components use `.test.tsx`, End to End use `.spec.ts`.

## Gotchas

- **Back-end lives in `backend/` (same repo, ADR-0010)**: `src/lib/backend-rpc.ts` posts JSON-RPC to `/api/rpc` on the page's origin (`credentials: "include"` cookie auth; SSR calls `http://localhost:8080` directly); `src/lib/feed.websocket.ts` connects to `/ws` on the page's origin. The HTTPS edge at `https://localhost:3443` (root `Caddyfile`, ADR-0034) routes both to the back-end, so open the app there: `http://localhost:3000` alone cannot log in. Root `cgs dev` starts the edge with both servers. Auth state lives in `src/components/AuthContext.tsx` (`AuthProvider`/`useAuth`). The back-end must be running for auth and the Jedi home route to work — same back-end the e2e probe checks.
- **e2e boots both servers; Postgres must already be up**: `vpr test:e2e` runs `./src/lib/test-e2e.sh`, which starts the **back-end** (release, via `cgs start`), the **front-end** (`node dist/server/node.js`, port 3000) and the **HTTPS edge** (`scripts/caddy.sh`, port 3443), waits for each (probing `http://localhost:8080/api/rpc` for HTTP 401 + `NO_AUTH`, then the page and `/api/rpc` through the edge with `--cacert`), runs Playwright against `https://localhost:3443` (`ignoreHTTPSErrors`), then stops the servers it started. It does **not** start Postgres — run `cgs db` (from `backend/`) first. If anything already listens on `:8080` or `:3443`, the script exits with an error and leaves that server running — stop it first (#129). Each run starts its own back-end, and each back-end start rebuilds the DB from the seed, so the seed-count checks always see the seed. Back-end log level defaults to `warn` (quiet); override per run with `E2E_RUST_LOG=debug vpr test:e2e`. The two-client spec `e2e/live.spec.ts` changes seeded counts, so only the `live` Playwright project runs it, after the `chromium`/`firefox`/`webkit` projects finish (`dependencies`). A failure in a browser project skips `live`, and `--project=chromium` alone never runs it; CI runs it as its own step, `playwright test --project=live --no-deps`, after the chromium step. Back-end build/stderr goes to `reports/e2e-backend.stderr.log` and edge stderr to `reports/e2e-edge.stderr.log` (git-ignored), not the terminal.
- **Runtime pins: Node from `.node-version`, bun from `packageManager`**: `frontend/.node-version` (`26.14.0`) is the single Node pin. The Vite+ `node` shim (`~/.vite-plus/bin/node`) reads it locally, and every CI `setup-node` step reads it via `node-version-file`. Node is required even though bun installs packages: the `vp` launcher runs on Node (including `prepare: vp config` during `bun install`). vite-plus 1.0 needs Node `^22.18.0 || ^24.11.0 || >=26.0.0`; the `vp staged` pre-commit hook needs `^22.22.1 || ^24.11.0 || >=26.0.0`. `package.json` `packageManager` is the single bun pin. Every CI `setup-bun` step reads it via `bun-version-file`, and the front-end CI job fails if the installed bun differs from it. Locally, the Vite+ `bun` shim reads it in `frontend/` after one `vp env on bun`; without that, the system bun runs. The root `cgs update` raises the pin, `@types/bun` and the `oven/bun` tag in `frontend/Dockerfile` together (`scripts/bun-pin.sh`), but not to a new major version; to upgrade by hand, edit all three. The `bun-version` gate check compares the pin with the installed bun and the Dockerfile. bun 1.4 writes `bun.lock` as `"lockfileVersion": 2`, which bun 1.3 cannot read.
- **`check` script adds `--fix`**: `vpr check` runs `vp check --fix` (auto-fixes formatting/lint). Use `vp check` directly to avoid mutations.
- **`vpr lighthouse` boots all three servers and requires Brave Browser**: `./src/lib/lighthouse.sh` starts the back-end (release), the front-end and the HTTPS edge, like `test-e2e.sh`. It waits until the edge serves the page and routes `/api`, writes `reports/lighthouse/lighthouse-report.html`, then stops the servers. It opens the report in a browser; `LIGHTHOUSE_HEADLESS=1` opens no window (`cgs scheduled` sets it). Postgres must already be up (`cgs db`), and it refuses to run if `:8080`, `:3000` or `:3443` is busy. The back-end start rebuilds the DB from the seed. The script hardcodes `/Applications/Brave Browser.app/Contents/MacOS/Brave Browser` as `CHROME_PATH`, so it fails on machines without Brave at that path. `lighthouse` is a pinned devDependency; no CI job runs it yet.
- **Unit-test credentials live in `frontend/.env.test`**: `backend-rpc.unit.test.ts` reads demo login creds from `import.meta.env.VITE_TEST_USERNAME` / `VITE_TEST_PASSWORD` (Vite loads `.env.test` in test mode). The file is committed (not git-ignored, unlike `.env`), so unit tests pass on CI/fresh clones with **no extra env setup**; the test throws loudly if the vars are missing. Real secrets belong in `.env.test.local` (git-ignored).

<!--VITE PLUS START-->

## Vite+ Toolchain

This project uses Vite+ (`vp`). Run `vp help` for all commands.

- Use `vp install`, `vp check`, `vp test`, `vp build`, `vp lint`, `vp fmt`
- Use `vpr <script>` for any `package.json` script that conflicts with a built-in
- Use `vpx <bin>` to invoke a tool binary directly through Vite+ (e.g. `vpx tsc --noEmit`, `vpx playwright test`) — used inside `package.json` and `src/lib/test-e2e.sh`
- Never use pnpm/npm/yarn directly; never install vitest/oxlint/oxfmt directly
- Import from `vite-plus` not `vite`/`vitest`: `import { defineConfig } from 'vite-plus'`
- `vp lint --type-aware` works out of the box; no extra packages needed
- Run `vp install` after pulling remote changes; run `vp check` and `vp test` to validate changes

<!--VITE PLUS END-->
