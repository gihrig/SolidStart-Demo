---
name: solidjs-solidstart-expert
description: Solid 2 front-end work in this stack (solid-js 2, @solidjs/web, @solidjs/router, start mode). Use when writing, reviewing, testing or debugging a component, signal, store, async read, route, server function or SSR code, or when a Solid diagnostic code appears.
---

# Solid 2 in this stack

Your memory of Solid is mostly Solid 1, and Solid 2 has a different API. The
installed packages ship documents for their exact version. Read those first, then
apply the rules of this stack below.

## 1. Read the official documents

Paths are relative to `frontend/`. If `node_modules` is missing, run `vp install`
in `frontend/`.

| When                                                       | Read                                                           |
| ---------------------------------------------------------- | -------------------------------------------------------------- |
| Before you write or review any Solid code                  | `node_modules/solid-js/skills/solid-2.0/SKILL.md`              |
| You need an exact signature, or a name is not in the first | `node_modules/solid-js/skills/solid-2.0-cheatsheet/SKILL.md`   |
| A console warning or a test failure shows a `[CODE]`       | `node_modules/solid-js/skills/reactivity-diagnostics/SKILL.md` |
| A `"use server"` function returns a template               | `node_modules/@solidjs/web/skills/server-components/SKILL.md`  |
| You change a route, a link, navigation or a leave guard    | `node_modules/@solidjs/router/README.md`                       |

The diagnostics file and the router README are long. Search for the code or the
heading, and read that section.

If these documents and your memory disagree, the documents are right. If a name is in
none of them, check the package's exports before you use it.

## 2. Read the rules of this repo

- `frontend/.claude/CLAUDE.md`: code output rules, commands and gotchas.
- `frontend/CODING_STANDARDS.md`: errors, parsing, test seams, secrets, side
  effects and accessibility.

## 3. Rules of this stack

**Start mode replaces the SolidStart package.** `@solidjs/vite-plugin` in
`vite.config.ts` generates the client and server entries and streams the SSR.

- `src/app.tsx` is the app. `src/Document.tsx` is the HTML shell.
- `src/router.ts` makes the one router from the files in `src/routes`.
- `src/lib/mdxComponents.tsx` maps each Markdown tag of an `.mdx` route. A remark
  plugin that adds tags must add them there.

**Set a response header in the shell.** `Document.tsx` renders before the first
byte. Code after a `Loading` boundary resolves is too late for a header.

**Check the origin in a server function that changes state.** A form on any site
can call a `"use server"` function. Use `isSameOrigin`, as `saveTheme` does in
`src/lib/theme.ts` (ADR-0033). Check each argument again on the server.

**Keep a choice that the server renders in an HttpOnly cookie** (ADR-0033). The first
paint is then right with no script.

**React to a changed value with `onValueChange`** (`src/lib/onValueChange.ts`). A
Solid 2 effect does not compare values, so it can run again with an equal value.

**Run a mutation through `createRpcAction`** (`src/lib/createRpcAction.ts`). It owns
the pending and error state.

## 4. Tests

Import the test API from `vite-plus/test`. A write is visible only after a flush, so
call `flush()` between a raw write or DOM event and its assertion:

```tsx
import { render, screen } from "@solidjs/testing-library";
import { createSignal, flush } from "solid-js";
import { expect, it } from "vite-plus/test";

it("shows the new count", () => {
	const [count, setCount] = createSignal(0);
	render(() => <output>{count()}</output>);
	setCount(1);
	flush();
	expect(screen.getByRole("status")).toHaveTextContent("1");
});
```

Outside a component, wrap the code under test in `createRoot`, and dispose of it at
the end of the test.
