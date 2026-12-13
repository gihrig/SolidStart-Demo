# One format rule for Rust and TypeScript

Origin: #366

The back-end and the front-end used different format rules: hard tabs at
width 85, and 2 spaces at width 100. The repo now uses one rule, as far as
each language allows. Each formatter states the rule in its own config.

## Decisions

| Rule           | Value                    | rustfmt            | oxfmt                  |
| -------------- | ------------------------ | ------------------ | ---------------------- |
| Indent         | tabs                     | `hard_tabs = true` | `useTabs: true`        |
| Tab counts as  | 2 columns                | `tab_spaces = 2`   | `tabWidth: 2`          |
| Line width     | 100                      | `max_width = 100`  | `printWidth: 100`      |
| Trailing comma | multi-line lists only    | default            | `trailingComma: "all"` |
| Semicolons     | yes                      | fixed by Rust      | `semi: true`           |
| Quotes         | double                   | fixed by Rust      | `singleQuote: false`   |

**Tabs, because they are the only indent that both languages share.** Rust
usually uses 4 spaces and TypeScript usually uses 2. With tabs, each reader
sets the display width.

**A tab counts as 2 columns.** Deep JSX needs the room. Each tool uses this
count to measure the line width.

**Each config writes every value it can.** A change to a tool default then
cannot break the rule. rustfmt has no option for quotes or semicolons, and
its `trailing_comma` is unstable: stable rustfmt ignores it with a warning.

**The front-end settings live in the `fmt` key of `frontend/vite.config.ts`.**
`vp check`, `vp fmt` and the editor (through `vp fmt --lsp`) read only that
key.

**Markdown and YAML keep 2 spaces.** YAML does not allow tabs. oxfmt formats
only the front-end markdown, so tabs there would differ from the rest of the
repo.

**The root `.editorconfig` states the same rule for editors and GitHub.**

**Local `cgs check` formats with stable rustfmt, the same as CI.** Nightly
and stable rustfmt can format the same code differently.

## Considered options

- 4 spaces in Rust and 2 in TypeScript: each side follows its own habit, but
  the rule is not shared.
- Width 85, set earlier for screen recordings: not needed now.
- A tab counts as 4: the rustfmt default, but 4 columns per level is too much
  for JSX.
