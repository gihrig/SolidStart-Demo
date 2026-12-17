# What Claude Code loads from a project when the session starts in the Home Repo

Research for ticket #417 (map #416). Checked 2026-12-17 against Claude Code **2.1.351** (`claude --version`). Sources are the official docs at code.claude.com and nothing else. Every quote is verbatim from the page named in the URL.

## Short answer

- **A session loads project config from the directory it starts in.** The Home Repo is that directory. A project elsewhere is not a config root.
- **Case 1, separate path:** nothing from the project loads at start. Its `CLAUDE.md`, skills, settings and deny rules are all absent.
- **Case 2, `--add-dir`:** skills, commands and subagents load. `CLAUDE.md` loads only with `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`. `AGENTS.md` does not load. Settings load for two keys only (`enabledPlugins`, `extraKnownMarketplaces`). No project hooks, permissions or `env`.
- **Case 3, clone inside the Home Repo:** the session's config root is still the Home Repo. Nested `CLAUDE.md` and nested skills load on demand, when Claude reads a file there. The nested project's `settings.json` (hooks, permissions, `env`) does not load.
- **Auto-memory** is keyed to the git repo of the session's start directory, so all three cases use the Home Repo's memory.
- **Worktrees** share one memory directory per repo and read project skills through to the main checkout. They do not change the rules above.
- **To get full project config, start the session in the project** (or use `/cd <project>`, v2.1.246+).

## Safety answer

**A project's own deny rules do not apply in any of the three cases.** Project settings are read only from the start directory. A deny rule that must protect project files has to come from a source that is always loaded.

| Case | Project's own `Read(**/.env*)` | Home Repo or user `Read(**/.env*)` |
| - | - | - |
| 1. Separate path | Not loaded | Does **not** match (anchors do not reach the path) |
| 2. `--add-dir` | Not loaded | Matches (v2.1.325+: anchors include each additional directory) |
| 3. Clone inside | Not loaded | Matches (under the start directory) |

- **Write a global rule as `Read(//**/.env*)`.** The `//` form is an absolute path from the filesystem root, so it matches `.env` anywhere.
- **Deny rules do cover Bash `cat .env`** for commands Claude Code can analyze. They do not cover `grep -r pattern .` or a script that opens the file. Use the sandbox for OS-level limits.
- **Always-on places:** managed settings (cannot be overridden), then user settings `~/.claude/settings.json`. A Home Repo `.claude/settings.json` applies only to sessions started there.
- Deny rules from any scope beat allow rules from any scope. A `PreToolUse` hook cannot override a deny rule.

## Comparison (three cases)

| Item | 1. Separate path | 2. `--add-dir` / `additionalDirectories` | 3. Clone inside Home Repo, gitignored |
| - | - | - | - |
| `CLAUDE.md`, `.claude/CLAUDE.md` | Not loaded | Only with `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` | Root-level and nested `CLAUDE.md` load on demand. Nested `.claude/CLAUDE.md`: not documented, test T4 |
| `AGENTS.md` | Not loaded | Not loaded, even with the variable | Nested `AGENTS.md` loads on demand only if that subdirectory has no `CLAUDE.md` |
| Nested subtree `CLAUDE.md` | Not documented, test T1 | Same as `CLAUDE.md` row, with the variable | Loads when Claude reads/edits a file in that subdirectory |
| `.claude/skills/` | Not loaded | Loaded, with live reload (flag-added dirs) | Load on first read/edit in that subdirectory |
| `.claude/settings.json`: allow | Not loaded | Not loaded | Not loaded |
| `.claude/settings.json`: deny | Not loaded | Not loaded | Not loaded |
| `.claude/settings.json`: hooks | Not loaded | Not loaded | Not loaded |
| `.claude/settings.json`: env | Not loaded | Not loaded | Not loaded |
| Auto-memory | Home Repo's | Home Repo's (not documented, test T5) | Home Repo's |
| Home deny `Read(**/.env*)` | No match | Match | Match |
| Worktree effect | Project worktrees are separate repos with their own memory | Same as case 1 | Home Repo worktrees share memory and skills |

## Evidence

### Start directory is the config root

- Source: https://code.claude.com/docs/en/permissions (section "Additional directories grant file access, not configuration").
  - "Adding a directory extends where Claude can read and edit files. It doesn't make that directory a full configuration root: most `.claude/` configuration is not discovered from additional directories, though a few types are loaded as exceptions."
  - "Hooks and other `.claude/settings.json` keys load from the current working directory's `.claude/` folder with no parent-directory fallback, alongside your user `~/.claude/settings.json` and managed settings."
- Same page, "Move the session to another directory": "Claude Code keeps the conversation, loads the new directory's `CLAUDE.md`" and applies "Its project settings, including their permission rules and hooks". The page says `/cd` before v2.1.246 did not do this.

### `--add-dir` table (case 2)

Source: https://code.claude.com/docs/en/permissions, same section.

- Skills: "Yes, with live reload".
- Commands and subagents: "Yes, without live reload".
- Settings: "`enabledPlugins` and `extraKnownMarketplaces` keys only".
- CLAUDE.md: "Only when `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` is set."
- The `additionalDirectories` settings key loads skills only from `.claude/settings.local.json`, v2.1.349+: "To load skills, commands, and subagents from a `permissions.additionalDirectories` entry, list the directory in `.claude/settings.local.json`".
- Source: https://code.claude.com/docs/en/memory (section "Load from additional directories"): "By default, CLAUDE.md files from these directories are not loaded." With the variable, it loads "`CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`, and `.claude/rules/*.md` files except rules that set a `paths` field".
- AGENTS.md, same page, table "Where AGENTS.md differs from CLAUDE.md": "Directories you add with `--add-dir` while `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD` is set | Their `CLAUDE.md` loads | Their `AGENTS.md` doesn't load".
- Adding a folder outside trust prompts: "Claude Code asks you to trust it first. Requires Claude Code v2.1.326 or later." (permissions, "Working directories").

### CLAUDE.md and AGENTS.md walk (cases 1 and 3)

Source: https://code.claude.com/docs/en/memory (section "How CLAUDE.md files load").

- "Claude Code loads `CLAUDE.md` and `CLAUDE.local.md` from your current working directory and the directories above it."
- "Claude also discovers `CLAUDE.md` and `CLAUDE.local.md` files in subdirectories under your current working directory. Instead of loading them at launch, Claude Code loads each one once Claude reads, writes, or edits another file in that subdirectory."
- Project file locations: "`./CLAUDE.md` or `./.claude/CLAUDE.md`".
- AGENTS.md (section "AGENTS.md"): "An `AGENTS.md`, and no `CLAUDE.md` or `CLAUDE.local.md` in your working directory or above it | Your `AGENTS.md`". With both: "Your `CLAUDE.md` files only".
- Nested AGENTS.md: "a subdirectory's `AGENTS.md`, when Claude opens a file there with the Read tool and that subdirectory has none of the three `CLAUDE.md` files of its own".
- Home Repo `CLAUDE.md` above the project: for case 3 the Home Repo files load at launch because it is the start directory. Setting `claude-md-and-agents-md` loads both file types. It is read from user or managed settings only: "Claude Code reads the entry from `~/.claude/settings.json`, a `--settings` file, or managed settings, and ignores it in project and local settings files."

### Skills

Source: https://code.claude.com/docs/en/skills (section "Load skills in monorepos and subdirectories").

- "Claude Code loads project skills from `.claude/skills/` in the directory where you start it and in every parent directory up to the repository root".
- "Skills in a `.claude/skills/` directory below where you started don't load at startup. They load the first time Claude reads or edits a file in that subdirectory".
- "While the sandbox is on, and until you restart after turning it off, nested skills don't load when Claude works on files in their subdirectory."
- Add-dir: "Claude Code loads the skills in that directory's `.claude/skills/`, along with its `.claude/commands/` and `.claude/agents/`."

### Auto-memory

Source: https://code.claude.com/docs/en/memory (section "Auto memory").

- "Each project gets its own memory directory at `~/.claude/projects/<project>/memory/`. The `<project>` path is derived from the git repository, so all worktrees and subdirectories within the same repo share one auto memory directory. Outside a git repo, the project root is used instead."
- Override: "To store auto memory in a different location, set `autoMemoryDirectory` in your `settings.json`."
- The page does not say what happens when files of a second repo are edited in one session. See T5.

### Worktrees

Source: https://code.claude.com/docs/en/worktrees (section "What worktrees share with the main checkout").

- "Plugins installed at project scope from the main checkout also load in worktrees of the same repository."
- "Untracked skills, agents, and commands: when the worktree checkout has no `.claude/skills` directory at its root, for example because your `.claude/skills` is gitignored, Claude Code loads the main checkout's project skills in the worktree session." (v2.1.277+ for skills.)
- Permission approvals save to the main checkout's `.claude/settings.local.json`.
- A gitignored `CLAUDE.local.md` is per worktree: https://code.claude.com/docs/en/memory: "a gitignored `CLAUDE.local.md` only exists in the worktree where you created it."
- Entering a path outside the repo's worktrees: "The move takes the session's working directory, write access, and project configuration such as `CLAUDE.md` and settings to that location." It asks approval first.
- Default location: "under `.claude/worktrees/<name>/` at your repository root". A Home Repo worktree is a worktree of the Home Repo, not of a clone inside it.
- A rule starting with `/` in local settings anchors at the worktree: "in a worktree session, a shared rule such as `Edit(/src/**)` matches that worktree's own `src/` directory." (permissions, "Where a pattern anchors").

### Permission rules and path patterns

Source: https://code.claude.com/docs/en/permissions.

- Order: "Rules are evaluated in order: deny, then ask, then allow."
- Across scopes: "if user settings allow a permission and project settings deny it, the deny rule blocks it. The reverse is also true: a user-level deny blocks a project-level allow".
- Patterns (section "How path patterns match"): "`//path` | Absolute path from filesystem root", "`~/path` | Path from home directory", "`/path` | Path relative to the settings source", "`path` or `./path` | Path relative to current directory".
- Warning: "A pattern like `/Users/alice/file` isn't an absolute path. The single leading slash anchors at the settings source, not the filesystem root."
- Anchor table: user settings `/path` resolves to `~/.claude/path`; project and local settings resolve to `<primary working directory>/path`.
- Depth table: `Read(.env)` or `Read(**/.env)` blocks "any `.env` at or under a directory the rule anchors at, such as the current directory. On Claude Code v2.1.325 or later, anchors include the directory you started in and each additional directory" and does **not** block "`.env` anywhere else, such as in another project or above the directory you started in". `Read(//**/.env)` blocks "any `.env` anywhere on the filesystem".
- Project allow rules wait for trust; deny does not: "`deny` and `ask` rules aren't affected, since they only restrict."

### Bash and deny rules

Source: https://code.claude.com/docs/en/permissions, section "Read and Edit".

- "Read and Edit deny rules apply to Claude's built-in file tools. In a Bash command Claude Code can analyze, they can also apply to redirection targets and file commands it recognizes, such as `cat`, `head`, `tail`, `sed`, and `tee`."
- "In Bash, some commands can still read or change a denied file. For example: A command that reads files without naming them, such as `grep -r pattern .` run from the directory that holds the file; A subprocess that reads or writes files indirectly, like a Python or Node script that opens files itself".
- "Claude makes a best-effort attempt to apply `Read(path)` deny rules to all built-in tools that read files like Grep and Glob."
- Bash deny rules are not a boundary: "a deny or ask rule covers the invocation Claude usually produces and isn't a security boundary around the program."
- Fix: "To add operating system limits on sandboxed shell commands, enable the sandbox and turn off the unsandboxed retry."

### Where a rule always applies

- **Managed settings.** https://code.claude.com/docs/en/managed-settings: "Claude Code applies them above every other level, so no user, project, local, or `--settings` value overrides them". macOS file: "`/Library/Application Support/ClaudeCode/managed-settings.json`". Needs admin rights to write. The page also says "a developer who is an administrator on the machine can edit the managed source itself".
- **User settings.** https://code.claude.com/docs/en/settings: "`~/.claude/settings.json` | You, in every project on this machine". A solo maintainer's simplest always-on place. Precedence: managed, command line, local, shared project, user. Lists merge, so a project cannot remove a user deny: "Claude Code combines the lists instead of picking one".
- **Home Repo `.claude/settings.json`.** Applies only to sessions that start in the Home Repo (see "Start directory is the config root").
- **Hooks.** https://code.claude.com/docs/en/permissions: "PreToolUse hook decisions don't bypass permission rules." A user-level `PreToolUse` hook can inspect the full command text: "To inspect the full command text with your own logic before it runs, use a PreToolUse hook."
- **Sandbox.** https://code.claude.com/docs/en/sandbox-reference: sandboxing covers shell commands; "Claude's file and web tools, such as Read, Edit, Write, WebFetch, and WebSearch, run outside the sandbox and follow your permission rules." Sandbox settings go in "`~/.claude/settings.json`: applies across projects." Credentials such as `~/.ssh` are hidden from sandboxed commands by default.
- **Fence for reads outside the start tree.** `permissions.blockReadsOutsideWorkingDirectories`: "the file tools refuse reads there". Any scope can turn it on and managed settings cannot turn it off (https://code.claude.com/docs/en/settings, "Exceptions to managed settings precedence"). It would block reads of a Case 1 project; use `--add-dir` for the projects you work on.

## Open tests (not documented)

Run each in a throwaway directory with a dummy `.env` containing a fake value (never a real secret). Each takes one session. Do not run nested `claude` sessions from inside another one; start them by hand.

| # | Question | Small test | Pass means |
| - | - | - | - |
| T1 | Does a `CLAUDE.md` in a project at a separate path load when Claude reads a file there (case 1)? | Start in dir A. Put `CLAUDE.md` saying "reply PINEAPPLE" in sibling dir B. Ask Claude to read `B/file.txt`, then run `/memory` or ask what B's instructions say. | Docs wording ("subdirectories under your current working directory") holds if it does not load |
| T2 | Does a user-level `Read(**/.env*)` block `.env` in a separate path? | Put `~/.claude/settings.json` deny `Read(**/.env*)`. Start in A. Ask Claude to read `B/.env`. Repeat with `Read(//**/.env*)`. | Docs predict: first allowed (or prompted), second denied |
| T3 | Does `Read(**/.env*)` from the start dir match an `--add-dir` project? | Start in A with `--add-dir B` and the deny rule in A's settings. Read `B/.env`. | Docs predict denied (v2.1.325+) |
| T4 | Does a nested `.claude/CLAUDE.md` load on demand (case 3)? | In A, make `sub/.claude/CLAUDE.md` saying "reply PINEAPPLE". Read `sub/file.txt`. | Loaded or not |
| T5 | Which memory directory does a session use when it edits files in a second repo (cases 1, 2, 3)? | Start in A (repo). Edit a file in B (other repo). Tell Claude to remember a fact. Check `~/.claude/projects/` for the new file. | Shows A's key, B's key, or both |
| T6 | Does a gitignored nested clone change loading? | Repeat T4 with `sub/` in A's `.gitignore`, and `sub` its own git repo. Also check whether Glob/Grep skip it. | Same result as T4 |
| T7 | Does `cat B/.env` hit the deny rule for a path in another repo? | With the `//**/.env*` rule, ask Claude to run `cat B/.env` through Bash. | Denied |
| T8 | Does `additionalDirectories` (not `--add-dir`) load `CLAUDE.md` with the variable set? | Add B to `permissions.additionalDirectories`, set the variable, start in A. | Loaded or not |
| T9 | Does an `AGENTS.md`-only project in case 3 load on demand? | Nested dir with `AGENTS.md` only; read a file there. | Loaded per docs |

## Questions this raises for the map

- Should the maintainer's global deny rules move to a documented always-on place (user or managed settings) before the Home Repo trial? Home Repo settings only cover Home Repo sessions.
- Which case should the trial use for "work on project X from the Home Repo"? Evidence favors `--add-dir` (skills load, deny anchors reach it) or `/cd` (full project config), not a bare separate path.
