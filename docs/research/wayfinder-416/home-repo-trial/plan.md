# Plan: match proj-a's agent setup to SolidStart-Demo

Date: 2026-12-18. Status: proposal. Neither project was changed.

Do the steps in a session that starts in `proj-a`. The home-repo `CLAUDE.md` says:
"Edit a project only in a session that starts in it."

## Summary

proj-a needs two changes now: project rules in `CLAUDE.md`, and the shared part of
`settings.json`. The rest of the SolidStart-Demo setup is already shared through
home-repo, or depends on code, docs or a GitHub remote that proj-a does not have.

proj-a tracks five files: `.claude/settings.json`, `.claude/skills/greet-a/SKILL.md`,
`.gitignore`, `CLAUDE.md` and `project-secret.txt`. `pointers.md` lists it as
"none (fixture)" under Remote.

## Comparison

| Area | SolidStart-Demo | proj-a | Action |
| - | - | - | - |
| Root instructions | `.claude/CLAUDE.md`, 62 lines | `CLAUDE.md`, 2 lines: `# proj-a`, `Codeword: CW-PROJA` | Step 1 |
| Subtree instructions | `frontend/.claude/CLAUDE.md`, `backend/.claude/CLAUDE.md` | None, and no subtrees | None |
| Language rules | `Use US English.` | From `shared/rules.md`: `- Use US English.` | None |
| `concise` skill | Deleted in the working tree, not committed | From the `home` plugin | None |
| Permissions: allow | 9 entries | None | Step 2 |
| Permissions: deny | 15 entries | 1 entry: `Read(**/project-secret.txt)` | Step 2 |
| Feature switches | 4 `disable…` keys | None | Step 2 |
| Subagent env | 2 variables | None | Step 2 |
| Hooks in settings | None | `SessionStart` hook | Keep |
| Project skills | 6, plus `concise` (see above) | `greet-a` | Keep `greet-a`; see "Not now" |
| Agent docs | `docs/agents/` (4 files), `GLOSSARY.md`, `docs/adr/` | None | Not now |
| Standards | `CODING_STANDARDS.md` (root and both subtrees) | None | Not now |
| Review bots | `.greptile/config.json`, `.coderabbit.yaml` | None | Not now |
| CI and git hooks | `.github/workflows/`, `frontend/.vite-hooks/` | None | Not now |
| Local overrides ignored | `*.local`, `*.local.json` | `.gitignore` has only `.env` and `.worktrees/` | Step 3 |

## Already shared: do not copy

- **Language rules.** `shared/rules.md` has both rules that SolidStart-Demo repeats:
  `- Use US English.` and `- Call previously existing code "existing", not "hand written".`
- **`concise`.** The user settings have `"home@home-repo": true`, so the plugin loads in
  every project. A copy in proj-a would be a duplicate.
- **Secret and sudo rules.** The user settings already deny `Read(//**/.env*)`,
  `Read(//**/.ssh/**)` and `Bash(sudo *)`. proj-a has a `.env` file, and this covers it
  on this machine. Step 2 repeats the rules so that they also apply on other machines.

## Steps

### 1. Extend `proj-a/CLAUDE.md`

Keep the file at the root; Claude Code reads both locations. Keep the codeword. Add:

```markdown
## Workflow

- Use `concise` to communicate
```

Add a purpose line and a command section when proj-a has code. Do not copy the `cgs`
and `vpr` text: proj-a has no `Scripts.toml` or `package.json`.

Do not copy ``- Use `karpathy-guidelines` skills``. No skill with that name was in the
skill list of the session that made this plan (see Decision 2).

### 2. Merge the settings into `proj-a/.claude/settings.json`

Merge; do not replace the file. Keep the `project-secret.txt` rule and the hook.

```json
{
  "env": {
    "CLAUDE_CODE_FORK_SUBAGENT": "1",
    "CLAUDE_CODE_SUBAGENT_MODEL": "sonnet"
  },
  "permissions": {
    "allow": ["Read", "Glob", "Edit", "Bash(git status)"],
    "deny": [
      "Read(**/project-secret.txt)",
      "Read(**/.env*)",
      "Read(**/.ssh/**)",
      "Bash(sudo *)",
      "NotebookEdit",
      "DesignSync",
      "CronCreate",
      "CronDelete",
      "CronList",
      "EnterPlanMode",
      "ExitPlanMode",
      "PushNotification",
      "RemoteTrigger",
      "ReportFindings",
      "ScheduleWakeup",
      "AskUserQuestion"
    ]
  },
  "disableClaudeAiConnectors": true,
  "disableWorkflows": true,
  "disableBundledSkills": true,
  "disableArtifact": true,
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "echo proj-a >> '~/Documents/Development/home-repo-trial/out/hook.log'"
          }
        ]
      }
    ]
  }
}
```

Left out of `allow`, because proj-a has no Vite+ and no GitHub remote: `Bash(vpr *)`,
`Bash(vp test *)`, `Bash(vp check *)`, `Bash(vp lint *)`, `Bash(gh issue comment *)`.

### 3. Ignore local overrides in `proj-a/.gitignore`

Add `.env*.local`, `*.local` and `*.local.json`. The last one keeps
`.claude/settings.local.json` out of git.

### 4. Update the `feature` worktree

`proj-a/.worktrees/feature` has its own copy of `CLAUDE.md` and `.claude/`, now the same
as `main`. After you commit on `main`, merge `main` into `feature`.

### 5. Verify

- `jq . .claude/settings.json` passes.
- In a new proj-a session, `/permissions` shows the merged rules.
- `greet-a` and `home:concise` are in the skill list.
- A read of `project-secret.txt` is denied.
- The session start adds a `proj-a` line to `out/hook.log`.
- `git check-ignore .claude/settings.local.json` prints the path.

## Not now: add when the condition is true

| Item | Condition |
| - | - |
| `rust-clean-architecture` skill | proj-a has Rust code |
| `solidjs-solidstart-expert`, `tailwind-design-system`, `tanstack-solid` skills | proj-a uses that library |
| `test-cleanup` skill | proj-a has tests. Adapt it: its description names Vitest, Playwright and Rust tests |
| `close` skill, `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md` | proj-a has a GitHub remote. Adapt `close`: it names `gihrig/SolidStart-Demo` |
| `.greptile/config.json`, `.coderabbit.yaml` | proj-a has pull requests. Do not copy the Greptile rule `deferred-admin-gap-181`; it is about the SolidStart-Demo back-end |
| `docs/agents/domain.md`, `GLOSSARY.md`, `docs/adr/` | proj-a has domain terms or decisions to record |
| `docs/agents/agent-browser.md` | proj-a has a web page to test |
| `CODING_STANDARDS.md`, CI, git hooks | proj-a has code to check |

If a second project needs one of these skills, move it to the `home` plugin, as was done
with `concise`. Do not keep two copies.

## Decisions for you

1. **Does "match" include the tool restrictions?** Step 2 assumes yes. It stops Claude
   from using plan mode, questions, bundled skills and artifacts in proj-a. If you want
   only the safety rules, keep the first four `deny` entries and leave out the rest, the
   `disable…` keys and `env`.
2. **`karpathy-guidelines`.** SolidStart-Demo names this skill, but it has no copy in
   `.claude/skills/`. Install it for all projects, or remove the line from SolidStart-Demo.

## Found in SolidStart-Demo (no action in this plan)

Its working tree has two uncommitted changes: the deleted
`.claude/skills/concise/SKILL.md`, and new label tables in `docs/agents/triage-labels.md`.
This plan compares against the working tree.
