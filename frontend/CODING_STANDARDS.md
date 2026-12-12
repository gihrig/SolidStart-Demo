# Coding standards - Frontend

The shared rules are in the root `CODING_STANDARDS.md`. The rules below apply
to the front-end only.

## Fail with a thrown error, not a return value

A call that cannot continue throws. It does not return an error shape for the
component to unpack. `src/lib/backend-rpc.ts` throws on an HTTP or RPC error,
and `src/lib/jedi/jedi-api.ts` throws on a bad wire value:

```ts
if (Number.isNaN(Date.parse(time))) throw new Error(`Invalid Comment time: ${time}`);
```

The caller then has one success path. One place catches the error and turns it
into UI state: `createRpcAction` (`src/lib/createRpcAction.ts`) for a
mutation, the resource's error state for a read. A returned error shape gives
every component a second path to forget about.

## Parse untrusted input at the edge

Back-end responses, cookies, URL fields and route parameters are parsed once,
at the boundary, before any component reads them. After that the value has a
type and you do not check it again.

- `src/lib/jedi/jedi-api.ts` is the one seam from the back-end bindings
  (`~/types/backend`, the `…Wire` types) to the domain types (`~/types/jedi`).
- Every URL field passes `sanitizeUrl` there (ADR-0019).
- `themeFromCookies` (`src/lib/theme.ts`) accepts only a value in `THEMES`.

Coerce a number with a check, not a bare `Number()`: `Number("")` is `0`, so an
empty parameter becomes a real-looking id.

## A route does not call the back-end

A route asks a module for its data. It does not import `~/lib/backend-rpc` or
`~/lib/jedi/jedi-api` itself. The Home route (`src/routes/index.tsx`) gets
everything from `createJediPage`. A call in the route splits the feature's
rules across two files, and the module's tests stop covering what the page
shows. No lint rule enforces this yet (`.dependency-cruiser.cjs` holds only
`no-circular`), so apply it by hand.

## Arrange tests through the module under test

Test setup uses the module's own seam. A component that talks to the back-end
takes the seam as a prop, and the test passes a fake of that seam:
`PostDialog` takes `api` (a `JediApi`) and uses `jediApi` only when the prop is
missing. Do not mock `fetch` or the module's internals, so a change to how the
module talks to the back-end leaves its tests alone.

One exception: when no seam exists yet, the test may `vi.mock` the module.
Put the mock at the top of the test file, with a comment that names the
missing seam. The change that adds the seam replaces the mock in every test.

The rule applies to every test. Any module mocks in existing tests are old
breaches. A change that edits one of those files does not have to fix them.

## A ticket about looks changes only the looks

A ticket that says a page looks wrong may change behavior only when the new
look cannot work without it. A new module is fine if the behavior in it
passes that test. Leave any other behavior change out, file it as a new
ticket, and link that ticket under "Left out on purpose".

## Reuse a block before you copy its look

If a change makes one block look like another, share the block. A block is
a part with its own job, such as a header, a footer or a card. One repeated
class list is not a block. If the source block can be extracted with no
change to how it looks or behaves, extracting it is in scope. If not, copy
it, name the copy in the PR body, and file a follow-up ticket. An old copy
is not a breach until a change edits that block.

## Make related writes one back-end call

Two writes that must both land, or neither, are one RPC. The back-end runs
them in one transaction. Two RPC calls from the browser can fail between
them, and then you have invented a state nothing knows how to read.

## Do not call the back-end in a loop

One RPC per item is N requests. Ask for the list in one call, or add a
back-end call that returns it.

## Limit anything that can grow

A list with no limit is fine on a seeded database and fatal on a real one.
If the row count is a function of how long the product has been alive, the
list has a bound: the request sends a limit, or the back-end applies its
default cap. Paging, so that a user can reach every row, is #176.

## A delete follows ADR-0032

A delete is a hard delete, and the database cascades it to every row under it
(ADR-0032). After a delete succeeds, the UI drops the row and everything that
hangs under it. It does not keep a deleted row and filter it on read.

## Keep secrets on the server

Anything the browser can read is public, and a `VITE_` variable ships to the
browser. A secret is read only in server code: a `"use server"` function, as in
`src/lib/theme.ts`, or the back-end.

## Do not put a side effect in the render path

Rendering is for working out what the output is, not for doing something.
Anything that touches the outside world belongs in `onSettled`, `createEffect`,
an event handler, or an action.

## A screen reader hears each thing once, and every control has a name

A screen reader reads each piece of text once. Every button, link and input
has an accessible name. If a change edits markup, check the page with
`agent-browser snapshot` (`docs/agents/agent-browser.md`), not only the diff.

## Design the empty state

A page that shows stored data has a state for no data. Hide or replace a
count of zero. Collapse a layout column that has nothing in it. Give an empty
list a message that says what to do next. Put the no-data decision in module
code, and test it with no rows.

## Write UI text in sentence case

Buttons, links, headings and page titles capitalize only the first word and
proper names: "Keep editing", not "Keep Editing". A term from `GLOSSARY.md`
keeps its capitals: "Add Caption". Old title-case text is not a breach until a
change edits that line.

## Show each screenshot once

Take a screenshot only of a change that shows in the UI. The before
screenshot goes in the issue, because the issue describes the page as it is
now. The PR body holds the after screenshot and links to the issue for the
before. A later step, such as a review, adds a screenshot only when the page
changed after the previous one.

## Rules the tools enforce

These tools check the front-end. ADR-0035 says when each tool runs and
whether it blocks. `vp check` runs the formatter, the linter and the type
check locally.

| Rule                               | Tool         | Config                                         |
| ---------------------------------- | ------------ | ---------------------------------------------- |
| Format (see the note below)        | oxfmt        | `vite.config.ts`: `fmt`                        |
| Lint and type check pass           | oxlint       | `lint.options`: `typeAware`, `typeCheck`       |
| TypeScript strict mode             | tsc          | `tsconfig.json`: `"strict": true`              |
| 5 Vitest hygiene rules             | oxlint       | `vitest/expect-expect`, `no-focused-tests`, …  |
| 5 Playwright rules                 | oxlint       | `lint/playwright.js`: `no-wait-for-timeout`, … |
| Staged files pass `vp check --fix` | `vp staged`  | `vite.config.ts`: `staged`                     |
| depcruise reads modules with swc   | CI depcruise | `scripts/depcruise.sh guard`                   |

Format: oxfmt, with the settings in the `fmt` key of `vite.config.ts`. That
key is `{}` today, so oxfmt uses its defaults. `.oxfmtrc.jsonc` is not read;
#366 aligns the format with the back-end.

Report-only: the depcruise cycle report, `fallow` and Stryker. They report and
do not block. ADR-0035 says when each tool runs.
