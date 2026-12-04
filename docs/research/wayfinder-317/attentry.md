# Research: Attentry

Ticket: #326. Map: #317. Researched 2026-11-30.

Subject: https://github.com/Aarv-1o/Attentry, read at `main` and tag `v0.2.0`.

Method: read the repo's source and docs through the GitHub API. No code from it was
cloned, installed or run. So questions 2 and 3 are not measured on this repository.

## What it is

Attentry is a local static analyzer built for AI coding agents. It hooks into Claude
Code and Codex sessions and checks each edit the agent makes. The README says:

> It isn't a wrapper around another model. It's its own static analyzer: it runs on
> your machine, needs no API key, and talks to the agent directly.

It is mainly a VS Code extension (Marketplace and Open VSX), plus a CLI. The repo is
TypeScript on Node. Its description: "Checks every edit Claude Code makes: security
holes, crash risks, copied and dead code. Runs locally, no AI."

It is not a batch gate. The CLI has `scan`, but the value is in the agent hooks
(session start, before and after each edit, end of task) and a background process.

## 1. What does the tool find?

From the README section "What it finds":

- Security: routes with no login check, injection, `eval`, SSRF, hardcoded secrets,
  and others.
- Crash risks: "Async Express 4 handlers with no error handling, `JSON.parse` on data
  from outside, and handlers that exit the process."
- Frontend and backend: calls to API routes that do not exist, wrong HTTP method,
  routes nothing calls.
- Database: money as floats, queries in loops, `SELECT *` hints.
- Copies and dead code: "Exact and near copies of functions", unused packages, unused
  files, uncalled functions.
- Hotspots: "Complex files that change often, worked out from the git history."
- Hygiene: ignored errors, commented-out code, deep nesting, unused parameters.
- Tests: which routes the tests reach, and which tests a change needs.

Language scope is the key limit. `src/languages/index.ts`:

```ts
const LANGUAGES: LanguageSupport[] = [javascript, python, astro];
```

The README says "Reads JavaScript, TypeScript (including JSX and TSX), Python and
Astro". The backend rules cover Express, Koa, Hono, Fastify, NestJS, Next.js,
FastAPI, Flask and Django. There is no Rust support, and no SolidStart support (the
README names no SolidJS or SolidStart framework). `backend/` would be skipped.
The SPEC says "Until then, scans say what they skipped".

## 2. How long does it run on this repository?

Not measured. Running it would mean executing untrusted code. Its own numbers, from
the README section "How it runs":

> about 0.1 seconds on a 150-file repo and about 2 seconds on a 2,000-file one. The
> first read takes roughly 10 seconds per 1,000 files

These are the author's claims, not verified here.

## 3. How many false positives does it give?

Not measured here. What the repo says:

- SPEC target: "Precision of sure findings: **90%+** (measured on hand-labeled
  repos)." It is a target, not a result.
- The SPEC says some rules were "Dropped after hand-check (mostly false alarms)".
- The README has a feedback loop: "If you mark more than 10% of a rule's findings as
  not useful, that rule drops to a hint."
- Findings with low confidence are hidden unless `--all` is passed. The code in
  `src/cli/run.ts`: `findings.filter((f) => f.confidence !== "maybe")`.
- Suppression needs a reason: `// attentry-ignore empty-catch: the cache is optional`.

Its rules target Express/Next/Python patterns, so on a SolidStart front-end the
relevant rules would be few. On the Rust back-end, none would run.

## 4. Does it work with Bun and Vite+, or with the Rust toolchain?

Rust: no (see question 1).

Bun and Vite+: not documented. `package.json` says `"engines": { "node": ">=22" }`
and its scripts use `node --import tsx`. The hooks call Node:

```json
{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/dist/attentry.mjs", "hook", "claude"], "timeout": 60 }
```

It would read `.ts`/`.tsx` files in `frontend/`. Whether it handles SolidStart
routes is not stated. Its test discovery looks for `npm test`, `pnpm test`, pytest;
Bun and Vitest are not named in the README.

It does not fit CI as a gate. In `src/cli/run.ts` the scan returns 0 after printing
findings:

```ts
  if (format === "text" && !changed) {
    out(formatScan(result, all));
    return 0;
  }
```

The only exit codes in `run()` are "0 ok, 2 bad input" (plus 1 on write failure).
There is no `--fail-on` flag. The `--json` and `--markdown --out` output could be
parsed by a script, but that is extra work. The SPEC lists "Git hook + CI" as an
adapter, but the README documents none, and the repo's only workflow
(`.github/workflows/site.yml`) deploys the website.

How it would run here: as a Claude Code plugin or VS Code extension on a developer
machine, at agent edit time. This is a different tier than a pre-push or CI gate.

## 5. Can it be pinned to an immutable reference?

Partly.

- Git tags exist: `v0.1.3`, `v0.1.4`, `v0.2.0`. `v0.2.0` points at commit
  `b381c5cca3994f9b27491845cdd3b81c3f384637`. A commit SHA is immutable.
- GitHub releases ship one asset, `attentry-0.2.0.vsix`. No checksum or signature
  asset is listed.
- No npm package: `npm view attentry` returns E404. The CLI is run "From a clone of
  this repo: `npm install`, `npm run attentry -- scan ...`". So a pin would be a git
  SHA plus its `package-lock.json`.
- Dependencies are exact-pinned in `package.json` (for example `"zod": "4.6.7"`,
  `"web-tree-sitter": "0.27.1"`), and a lockfile exists.
- Version metadata is inconsistent: root `package.json` has `"version": "0.0.1"`,
  while the extension and release are `0.2.0`.
- The Claude plugin is delivered by the extension, and "the extension keeps it up to
  date". Auto-update conflicts with the pin-everything policy. The extension setting
  `attentry.serverCommand` allows running a self-chosen build.

## 6. Is it maintained, and what is its license?

License: MIT (`LICENSE`; the API reports `mit`).

Maturity (GitHub API, 2026-11-30):

| Fact | Value |
|---|---|
| Created | 2026-10-26 (about 5 weeks old) |
| Last push | 2026-11-28 |
| Stars / forks | 6 / 0 |
| Open issues | 0 |
| Releases | 3 (`v0.1.3` 2026-11-11, `v0.1.4` 2026-11-13, `v0.2.0` 2026-11-28) |
| Contributors | `Aarv-1o` (137 commits), `claude` (40 commits) |
| Maintainers | One person (Aarv Singh Chauhan, per README) |
| Archived | no |

The extension `package.json` says version `0.2.0`; a commit log shows `0.1.5`,
`0.1.6`, `0.1.7` and `0.2.0` in about two weeks. Development is very active but is
a single maintainer and a new project with almost no outside use. The repo has
`CLAUDE.md` and `AGENTS.md`, and 40 of 177 listed commits come from the `claude`
account, so the project is partly agent-written.

The author's own docs call it V1 scope work: SPEC says "Not built yet: vague names,
the safety layer's undo."

## 7. What does it cost?

Free. MIT, free extension, "no tokens to pay for", no API key. No paid tier is
mentioned in the README. The SPEC lists "Our own paid agent" under "Not in V1", so a
paid product may come later. The map allows only free tools.

## 8. Does it do the same job as a gate that runs now?

Little overlap with the gates the map lists as running now:

- grype, cargo-audit, cargo-deny, cargo-auditable: dependency vulnerability and
  license checks. Attentry does not check dependency CVEs. No overlap.
- cargo-udeps: unused Rust crates. Attentry's "unused packages" covers JS/Python
  only. No overlap on this repo's Rust code.
- cargo-geiger: unsafe Rust. No overlap.
- CodeQL: general code security scanning. Some overlap on the front-end (injection,
  XSS, secrets). The SPEC concedes the area: "General security scanning (Semgrep,
  CodeQL do this): Attentry checks what AI agents get wrong". Its rules are
  Express/Python-centric.
- GitGuardian: secrets. Overlap on one rule ("secrets written in the code",
  ".env files in the repo").
- Greptile, HeyDeer: AI review. Attentry is non-AI; it overlaps only in intent.

Overlap with other tools in this map (from the map's Notes, not read in this
ticket): dead code, duplicate code and hotspots match the stated scope of Fallow,
cargo-fallow and CodeScene. Compare those tickets for the JS side.

## Recommendation input

Facts only. The decision belongs to the user.

- Concern fit: AI-code tools (the map's "Not yet specified" concern). It checks agent
  edits during a Claude Code or Codex session. It is not a repo-wide batch gate.
- Rust: unsupported, so `backend/` gets no coverage.
- Front-end: reads TS/TSX, but its rules target Express/Next/Python. SolidStart is
  not a named framework.
- Gate fit: no failing exit code on findings; CI use would need a wrapper around
  `--json`. Needs Node 22 or later, with no stated Bun or Vite+ support.
- Pinning: possible by commit SHA of a tag (`v0.2.0` = `b381c5c...`), run from source.
  No npm package, no signed release asset. The extension auto-updates.
- Risk: it runs a background process, hooks in every agent session, and may run the
  project's test command ("Because a test command can run anything, Attentry only
  runs commands you've allowed"). It stores a signing key in `~/.attentry`.
- Maturity: 5 weeks old, 6 stars, one maintainer, partly agent-written, frequent
  releases.
- Cost and license: free, MIT.
- Open measurements (needs a sandboxed run, if the user wants it): runtime and false
  positives on this repo.
