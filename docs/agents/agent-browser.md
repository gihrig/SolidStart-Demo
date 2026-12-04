# Giving the agent a browser

This is how you drive a page in the app, and ask it questions.

It uses [agent-browser](https://github.com/vercel-labs/agent-browser), a CLI
built for exactly this — one command per action, an answer on stdout.

## Once, per machine

```bash
vp install -g agent-browser@0.45.0
agent-browser install
```

No CI workflow installs it; it is a local tool.

The app runs behind the HTTPS edge (ADR-0034). Trust the edge's local CA once,
so the browser accepts `https://localhost:3443`. The edge must be running:

```bash
cgs dev            # from the repo root, in another terminal
cgs caddy:trust
```

`cgs caddy:trust` runs `sudo` to write the macOS System keychain, so run it in
your own terminal: a `!` command in a Claude Code session cannot ask for the
password, and the step fails with `failed to execute sudo`.

## Asking your own question

Start the app with `cgs dev` from the repo root first. It starts the back-end,
the front-end and the HTTPS edge. Open the app at `https://localhost:3443`, not
at the front-end's own port: login and the live feed need the edge, which
routes `/api` and `/ws` to the back-end.

A screenshot is pixels. To verify a fix you need a yes or a no, so read the
DOM:

```bash
agent-browser open https://localhost:3443/
agent-browser wait --fn "document.documentElement.hasAttribute('data-hydrated')"
agent-browser find role link click --name "About"

# Did the click reach the URL?
agent-browser get url

# How many Posts does the Home page list? Each Post is one option in the
# Top Photos listbox; the main column shows only the selected Post.
agent-browser open https://localhost:3443/
agent-browser wait --fn "document.documentElement.hasAttribute('data-hydrated')"
agent-browser get count '[role="listbox"][aria-label="Top Photos"] [role="option"]'

# What does the page say?
agent-browser get text main

# Did anything break?
agent-browser errors
agent-browser console
```

The commands worth knowing: `open`, `click`, `fill`,
`find <role|text|label|placeholder> …`, `wait`, `get text|html|attr|count|url`,
`is visible|enabled|checked`, `eval`, `snapshot` (the accessibility tree, with
refs), `screenshot`, `console`, `errors`, `close`. `agent-browser --help` has
the rest.

**Ask the page, do not ask the person.** A change you have not looked at is a
change you are reporting on trust.

Screenshots follow "Show each screenshot once" in
`frontend/CODING_STANDARDS.md`.

## Signing in

Log in through the Nav, as `frontend/e2e/login.ts` does: open the Profile menu, click
Log In, and fill the dialog. A seeded User's name is its username: `demo1` /
`welcome`, or a User from `SEED_USER_PWDS` in
`backend/crates/libs/lib-core/src/_dev_utils/dev_db.rs`.

```bash
agent-browser open https://localhost:3443/
# A click before hydration does nothing (see "Wait for hydration" below).
agent-browser wait --fn "document.documentElement.hasAttribute('data-hydrated')"
agent-browser find role button click --name "Profile menu"
agent-browser find role button click --name "Log In"
agent-browser find label "Username" fill "demo1"
agent-browser find label "Password" fill "welcome"
# The dialog's submit button is also named "Log In", so submit with Enter.
agent-browser press Enter

# Did it work? Wait for the User's name in the Nav; it is not there at once.
agent-browser wait --fn "document.querySelector('header').innerText.includes('demo1')"
agent-browser get text header
```

The login lives in the page. Stay in the app after it: a new `open` loads a
fresh page and starts logged out.

## Things that will bite you

**Wait for hydration.** The server sends HTML before the page's code runs, and
a click before hydration does nothing. `frontend/src/app.tsx` sets `data-hydrated` on
`<html>` once the app runs; wait for it before the first click:

```bash
agent-browser wait --fn "document.documentElement.hasAttribute('data-hydrated')"
```

**Vite re-optimizes on the first load.** On a fresh checkout, the first page
load discovers dependencies Vite has not pre-bundled, and pushes a full-page
reload a moment after the response has finished. Absorb it once against a
throwaway load before the real loop; otherwise it lands mid-interaction and
every click after it hits a page that is already navigating away.
