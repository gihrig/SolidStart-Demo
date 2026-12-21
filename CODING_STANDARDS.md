# Coding standards

These rules apply to the front-end and the back-end. Each side adds its own
rules in `frontend/CODING_STANDARDS.md` and `backend/CODING_STANDARDS.md`.
Paths are relative to the repo root.

## Old code is not a breach until a change edits it

A rule applies to the lines a change writes or edits. Code that broke a rule
before the change is an old breach. A change that does not edit it does not
have to fix it.

## A move carries its old breaches

A change that only moves code does not have to fix the rules that code
already broke. Report them as one finding that names the moved files and the
rules, not one finding per breach, and fix them in a follow-up ticket once
the code has tests. A breach on a line the change wrote or edited is new, and
gets its own finding.

## List each behavior change in the PR body

A PR that changes what a user can do has a `## behavior changes` heading.
Each change is one bullet that says what happened before and what happens
now.

## Keep files under 5000 tokens

Keep every file under 5000 tokens. In Rust, the count leaves out the
`#[cfg(test)] mod tests` module. A file that is already over the limit must
not grow. A follow-up ticket splits it.

## Derive, do not store

If a value can be worked out from another value you already hold, work it out.
Storing it gives you two things that must agree, and one day they will not.

```ts
// Bad
const [items, setItems] = createSignal(rows);
const [count, setCount] = createSignal(rows.length);

// Good
const [items, setItems] = createSignal(rows);
const count = () => items().length;
```

The back-end counts likes when it reads a Post.
`backend/crates/libs/lib-core/src/model/post.rs` says: "`like` /
`comment` counts are derived by COUNT, never stored here."

## Inject the clock

A function that reads the current time cannot be tested at a fixed moment.
Take the time as an argument. In TypeScript, the calls are `Date.now()` and
`new Date()`. In Rust, the calls are `now_utc()` and `OffsetDateTime::now_utc()`.

## A fixed set of values lives in one place

A string set that the code compares against comes from one source, not a
literal repeated in six places. A set the back-end owns is a Rust enum with
`#[derive(TS)]`, such as `Channel`
(`backend/crates/libs/lib-core/src/realtime/channel.rs`). The front-end reads
it from `~/types/backend`. A set the front-end owns is one `as const` array
with a type derived from it, as `THEMES` and `Theme` are in
`frontend/src/lib/theme.ts`.

## A comment explains why

Name and extract until a comment is unnecessary. A comment earns its place
only for a _why_ the code cannot express: a constraint, a decision, a link to
the ADR behind it. A comment that restates _what_ the code does goes stale the
first time the code changes.

## Rules the tools enforce

These tools check the whole repo. ADR-0035 says when each tool runs and
whether it blocks.

| Rule                                      | Tool                  | Config                    |
| ----------------------------------------- | --------------------- | ------------------------- |
| No high or critical vulnerability         | grype (`cgs scan`)    | `scripts/grype-scan.sh`   |
| No secret in the tree or a new commit     | gitleaks              | `scripts/gitleaks.sh`     |
| No insecure GitHub workflow               | zizmor (`cgs zizmor`) | `scripts/zizmor.sh`       |
| The SBOM matches the lockfiles            | `cgs sbom:check`      | `scripts/sbom.sh`         |
| Each VEX statement matches a finding      | `cgs vex:check`       | `scripts/vex-check.sh`    |
| The ADR index matches the ADR files       | `cgs adr:index:check` | `scripts/adr-index.sh`    |
