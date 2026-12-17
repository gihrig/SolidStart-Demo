# Sharing private skills and steering files

Ticket: #418. Map: #416. Researched 2026-12-17 from primary docs only.

## Short answer

- No single way covers local, container and CI with no login. Every
  way that reads the private repo needs a credential in each place.
- **Private marketplace** is the only way built for skills, hooks and
  agents together. It pins to a full commit SHA and has a build-time
  "seed" for containers and CI. It cannot carry `CLAUDE.md` rules.
- **Steering files** (`CLAUDE.md`) travel only by a clone, a submodule,
  a copy, or `~/.claude/CLAUDE.md`. A plugin ignores a root `CLAUDE.md`.
- **Submodule** pins by design (the recorded commit) but writes the
  private repo URL into the public repo's `.gitmodules`.
- **Copies** need no login at run time, but a copy in a public repo is
  public. Copy only content that may be public.
- **`~/.claude/skills`** needs no login, but it exists only on that
  machine. Containers and CI do not see it unless you put it there.
- A marketplace entry in a checked-in `.claude/settings.json` names the
  private repo (`owner/repo`) publicly. Put it in user settings or
  `.claude/settings.local.json` instead.
- The docs do not settle several points. See "Open tests".

Short names used below: **Clone** (Home Repo clone, session started in
it or `--add-dir`), **Market** (private plugin marketplace), **Submod**
(git submodule), **Copies** (copies with a drift check), **UserDir**
(`~/.claude/skills`).

## Table 1: login or token needed

| Way     | (a) Local             | (b) Container          | (c) GitHub Actions       |
| :------ | :-------------------- | :--------------------- | :----------------------- |
| Clone   | git login, once       | git login or mount     | PAT, App token, deploy   |
| Market  | git login, no prompts | seed at build, or git  | `GH_TOKEN` + setup-git   |
| Submod  | git login, once       | git login in sandbox   | PAT or `ssh-key` input   |
| Copies  | none to use; git to sync | none to use         | none to use; token to check |
| UserDir | none                  | not present            | not present              |

Notes:

- Market, local: Claude Code "relies on whatever credentials that
  machine already holds." It has no token of its own.
- Market, CI: needs a token that can read the other repo. The default
  workflow token cannot.
- A token in the Sandcastle `.env` is readable by the agent.

## Table 2: pinning and updates

| Way     | Pin to commit SHA            | How updates arrive            |
| :------ | :--------------------------- | :---------------------------- |
| Clone   | `git checkout <sha>`         | you `git pull`                |
| Market  | `ref` = full SHA; entry `sha`| auto-update, off by default   |
| Submod  | native: gitlink in the repo  | you bump and commit the SHA   |
| Copies  | the copy is in project git   | you run a sync, review a diff |
| UserDir | none (not a repo, unless you make it one) | live file watch  |

## Table 3: what each way can carry

| Way     | Skills | `CLAUDE.md` rules | Hooks   | Subagents |
| :------ | :----- | :---------------- | :------ | :-------- |
| Clone   | yes    | `--add-dir`: env var only | not documented | yes  |
| Market  | yes    | no (use a skill)  | yes     | yes       |
| Submod  | files  | files, via import | files   | files     |
| Copies  | yes    | yes               | yes     | yes       |
| UserDir | yes    | via `~/.claude/CLAUDE.md` | via `~/.claude/settings.json` | yes |

"files" means the files arrive. Claude Code finds them only in its own
locations, so a submodule needs a path or symlink into `.claude/`. That
is not documented. See "Open tests".

## Table 4: public project, reader without access

| Way     | What the reader sees or what breaks        | Leaks the name?       |
| :------ | :----------------------------------------- | :-------------------- |
| Clone   | nothing; no file in the project points there | no                  |
| Market  | marketplace add fails; plugin "isn't installed here" | yes, if in checked-in settings |
| Submod  | empty directory; init fails (not documented) | yes: `.gitmodules` URL |
| Copies  | full copied text; drift check must skip    | only if a file names it |
| UserDir | project lacks the skills; works otherwise  | no                    |

## Evidence

### Local sessions: UserDir and Clone

Skill locations
([skills](https://code.claude.com/docs/en/skills)):

- Personal: `~/.claude/skills/<skill-name>/SKILL.md` loads in "All your
  projects on this machine, but not Cowork or cloud sessions."
- On a name clash: "personal over project." A personal copy hides a
  project skill of the same name.
- `--add-dir`: "Claude Code loads the skills in that directory's
  `.claude/skills/`, along with its `.claude/commands/` and
  `.claude/agents/`."
- Live reload: "Claude Code picks up the change within the current
  session." This covers `~/.claude/skills/` and `--add-dir` skills.

Steering files
([memory](https://code.claude.com/docs/en/memory)):

- `--add-dir`: "By default, CLAUDE.md files from these directories are
  not loaded." The fix: `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`.
- Personal rules: `~/.claude/CLAUDE.md` and `~/.claude/rules/`. Their
  imports load "without the dialog."
- Import of a path outside the working directory: "Claude Code shows an
  approval dialog listing the files." A `.claude/rules/` symlink to an
  outside target is treated the same way and "don't load until you
  approve."

Hooks and settings in an added directory
([loading](https://code.claude.com/docs/en/plugins/loading.md)):

- `enabledPlugins` and `extraKnownMarketplaces` in an `--add-dir`
  directory are skipped "until you save trust for the added directory."
- Hooks in an added directory's settings: Not documented.

Starting a session in the Home Repo makes it the primary directory, so
its own `CLAUDE.md` and `.claude/` apply. That is ordinary project
loading. The deny rules in the project's `settings.json` do not follow
the session into the Home Repo. Whether they apply there: Not
documented (test 7).

### Local sessions: Market

Auth
([host-marketplace](https://code.claude.com/docs/en/plugins/host-marketplace.md)):

- "Claude Code has no git token of its own, and `marketplace.json` has
  no field for one."
- HTTPS: "Claude Code leaves the user's git credential helper enabled
  but forbids it from prompting." `gh auth login` then
  `gh auth setup-git` stores one.
- SSH: "the key must work without a passphrase prompt."

Pinning
([marketplace-reference](https://code.claude.com/docs/en/plugins/marketplace-reference.md)):

- Plugin sources: "`sha`: a full 40-character lowercase commit SHA."
- Marketplace source: "To keep refreshes and auto-updates from moving a
  `github` or `git` marketplace off a commit you've reviewed, set `ref`
  to that commit's full SHA." Needs Claude Code v2.1.324 or later.
- A plugin entry with its own remote source "can still update, so pin
  that entry too." Pin both layers.
- Add command form: `/plugin marketplace add your-org/plugins#v1.2.0`
  pins a tag
  ([install](https://code.claude.com/docs/en/plugins/install.md)).

Updates
([loading](https://code.claude.com/docs/en/plugins/loading.md#when-auto-update-runs)):

- "off for most other marketplaces." A user or admin turns it on.
- "Claude Code waits a random delay of up to ten minutes."
- Version: the manifest `version` wins. "Setting it keeps users on that
  version until you change it." With no `version`, the version is "The
  commit SHA of the source, shortened to 12 characters."
- Background check with a helper that needs to prompt: "The update
  fails quietly and the existing checkout stays in place."

What a plugin carries
([manifest-reference](https://code.claude.com/docs/en/plugins/manifest-reference)):

- Skills, commands, agents, hooks, MCP servers, LSP servers, output
  styles, monitors.
- "A `CLAUDE.md` at the plugin root isn't loaded as context, and
  `claude plugin validate` warns when it finds one. To include
  instructions that load into Claude's context, put them in a skill."
- Plugin skills are namespaced: "`/plugin-name:skill-name`." A shared
  skill called `concise` becomes `/<plugin>:concise`. Existing prompts
  and project instructions that name `concise` would need to change.

### Checked-in settings that point to a private marketplace

([org](https://code.claude.com/docs/en/plugins/org.md#require-plugins-per-repository),
[loading](https://code.claude.com/docs/en/plugins/loading.md))

- "`extraKnownMarketplaces` entries apply only in a folder the
  contributor has trusted, and in an untrusted folder Claude Code
  ignores them without a message."
- "Setting `enabledPlugins` in the repository doesn't install the
  plugin."
- A reader without access: the marketplace clone fails. The doc says
  only that a plugin enabled in project settings but absent shows a line
  ending in `isn't installed here` in the `/plugin` Errors tab. What
  the session does on a failed clone: Not documented (test 4).
- The `source` object holds the repo, as in
  `{ "source": "github", "repo": "your-org/your-marketplace" }`. In a
  public `.claude/settings.json` that publishes the repo name.
- Local scope: "The entry goes in `.claude/settings.local.json`." User
  scope: `~/.claude/settings.json`. Neither is committed.
- `claude plugin install ... --marketplace` "is declared in your user
  settings even when you pass `--scope project`."

### Containers (Sandcastle)

Sources: the
[Sandcastle repo](https://github.com/mattpocock/sandcastle),
[config-directory](https://github.com/mattpocock/sandcastle/blob/main/docs/guide/config-directory.md),
[environment-variables](https://github.com/mattpocock/sandcastle/blob/main/docs/guide/environment-variables.md),
[hooks](https://github.com/mattpocock/sandcastle/blob/main/docs/guide/hooks.md).

- Repo: "Sandcastle mounts the repo, or its worktree, at
  `/home/agent/workspace`, and starts the agent there." A Home Repo
  next to the project is not in that mount by default.
- Credentials: "The GitHub token the agent's `gh` uses inside the
  sandbox, to read and manage issues." Keys go in `.sandcastle/.env`;
  the docs warn "the agent can read every key there." A token that can
  read the Home Repo, placed there, is readable by the agent.
- Hooks: `hooks.sandbox.onSandboxReady` is "a shell command Sandcastle
  runs inside the sandbox, once the sandbox has started and before the
  agent starts." It is a place to clone or sync.
- `copyToWorktree` "copies only files that already exist." Under an
  isolated provider it copies from your repo, not the worktree.
- Skills, `CLAUDE.md` or `~/.claude` mounts: the config-directory page
  says nothing. Not documented (tests 5 and 6).
- A host mount option may exist. The reference page for the Docker
  provider returned 404 at the guessed URL, so it is unread (test 5).

Seed route
([org](https://code.claude.com/docs/en/plugins/org.md#seed-containers-and-ci)):

- "For container images and CI runners that can't clone at runtime,
  pre-populate a plugins directory at build time and point
  `CLAUDE_CODE_PLUGIN_SEED_DIR` at it."
- "Claude Code never writes to the seed and forces `autoUpdate` off for
  seed marketplaces."
- "The plugins in a seed aren't enabled on their own." Set
  `enabledPlugins`.
- The build step needs the credential. The run does not. The image then
  holds private content, so the image must stay private.

### GitHub Actions

Claude Code docs
([github-actions](https://code.claude.com/docs/en/github-actions)):

- Inputs: "`plugin_marketplaces`: Newline-separated list of plugin
  marketplace Git URLs" and "`plugins`: Newline-separated list of
  plugin names to install before execution."
- A project skill: "run `actions/checkout` before the
  `anthropics/claude-code-action` step so the skill files are available
  on the runner."
- Private marketplace: "On GitHub Actions, export a token with read
  access to the marketplace repository as `GH_TOKEN`, then run `gh auth
  setup-git`. The default workflow token can only access the workflow's
  own repository, so a private marketplace in another repository needs
  a personal access token or app token"
  ([org](https://code.claude.com/docs/en/plugins/org.md#seed-containers-and-ci)).
- In `-p` and CI: "marketplaces and plugins install in the background,
  so a plugin can be missing from the first turn. Set
  `CLAUDE_CODE_SYNC_PLUGIN_INSTALL=1`."
- Public repos: "GitHub withholds secrets from runs triggered by fork
  pull requests." A token for the Home Repo is a secret, so fork PR runs
  do not get it.

GitHub docs:

- Checkout: "`${{ github.token }}` is scoped to the current
  repository" ([actions/checkout](https://github.com/actions/checkout)).
  `repository` and `path` check out a second repo. `submodules` takes
  `true` or `recursive`. `token` and `ssh-key` are the credentials.
- Deploy key: "Deploy keys only grant access to a single repository."
  "You can't reuse a deploy key for multiple repositories."
  ([deploy keys](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys)).
  One deploy key on the Home Repo serves one reader repo per key. Three
  projects need three keys.
- Fine-grained PAT: "can be further limited to only access specific
  repositories" and the docs "highly recommend adding an expiration"
  ([PATs](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)).
  An expiring PAT is a renewal chore.
- GitHub App: "generate an installation access token within your
  workflow"
  ([automatic token auth](https://docs.github.com/en/actions/security-for-github-actions/security-guides/automatic-token-authentication)).
  An App avoids a user-bound, long-lived PAT. Setup cost is higher.

### Submodules

([git-submodule](https://git-scm.com/docs/git-submodule))

- Pin: `update` checks out "the commit recorded in the superproject."
  The default is "a detached `HEAD`." This pin is native and needs no
  extra file.
- URL: `init` takes the URL from `.gitmodules`. That file is committed,
  so a public project publishes the private repo URL.
- Unreachable URL on `git submodule update --init`: the page does not
  say. Not documented (test 3).
- Claude Code marketplaces may contain submodules: "Claude Code clones
  the repository and fetches only the git submodules that hold plugin
  files"
  ([create a marketplace](https://code.claude.com/docs/en/plugins/create-marketplace.md)).
  That is about a marketplace repo, not a project repo.
- CI: `actions/checkout` with `submodules: true` needs a token or
  `ssh-key` that can read the private submodule.

### Copies with a drift check

No source defines a drift check. It is a design choice. These facts
bound it:

- A copy lives in the project's own git history, so it is pinned by the
  project commit like any file.
- A copy in a public repo is public. The Home Repo being private does
  not protect text copied out of it.
- A drift check that reads the Home Repo needs the same credentials as
  Clone in each place it runs (Table 1). A public contributor cannot run
  it. The check needs a "skip when unreachable" mode. How that mode
  reports is a design choice, not a documented behavior.
- Skills in `.claude/skills/` are checked in. "Commit it so your team
  gets it too" ([skills](https://code.claude.com/docs/en/skills)).

## What `~/.claude/skills` cannot do

- It is "not Cowork or cloud sessions" and not a CI runner.
- Skills there are not versioned unless you make `~/.claude/skills` a
  git clone (or symlink into one) and pin that yourself.
- It does not carry hooks. Hooks live in settings files, and a plugin
  carries its own hooks. `~/.claude/settings.json` can hold hooks at
  user scope.

## Trade-offs

- **Least public exposure:** UserDir and Clone. Cost: nothing reaches
  containers or CI by itself.
- **Best pin and update control for skills and hooks:** Market with a
  full-SHA `ref` and `sha`. Cost: no `CLAUDE.md`; skill names gain a
  plugin prefix; one more credential for CI and the container build.
- **Pin built in, no Claude Code feature needed:** Submod. Cost: the
  private repo URL is public; contributors without access see a broken
  submodule; Claude Code needs files under `.claude/`.
- **Works with no access at all:** Copies. Cost: content is public in a
  public repo; drift needs a sync routine.
- Mixed designs are possible: steering by Copies or Clone, skills by
  Market. Not weighed here.

## Open tests

Each is small. Use a scratch private repo and a scratch public repo, not
real project repos.

| # | Question | Small test |
| :-- | :--- | :--- |
| 1 | Does a session on a public repo still start when `extraKnownMarketplaces` names a private repo and git has no login? | Clean `HOME`, no creds. Run `claude -p "hi"`. Record exit code and `/plugin` Errors. |
| 2 | Does a symlink from `.claude/skills/x` into a submodule load as a skill? | Add submodule, `ln -s`, start session, run `/skills`. |
| 3 | What does `git submodule update --init` print and return with no access? | Clone the public scratch repo with no creds; read output and `echo $?`. |
| 4 | Does the failed marketplace clone block the session or only warn? | Same as test 1; also run interactive once. |
| 5 | Can the Sandcastle Docker provider mount a host directory read-only? | Read the Docker provider reference in the repo; run a sandbox with a mount, `ls` it. |
| 6 | Do skills in the mounted repo's `.claude/skills/` load in the sandbox agent? | Commit one skill, run one sandbox turn, ask the agent to list skills. |
| 7 | Do project `permissions.deny` rules apply when the session starts in the Home Repo or uses `--add-dir`? | Put `Read(**/.env*)` in the project only. Start in Home Repo, ask to read a `.env` test file (empty, scratch). |
| 8 | Do hooks in an `--add-dir` directory's settings run? | Add a `SessionStart` hook that writes a file; run with `--add-dir`. |
| 9 | Does `CLAUDE_CODE_PLUGIN_SEED_DIR` work inside the Sandcastle image with the repo mounted? | Build the seed in the Dockerfile with a build secret; run `claude -p` with `--output-format stream-json --verbose`; read `plugins` in `init`. |
| 10 | Does a fork PR run in Actions fail cleanly when the Home Repo token is absent? | Open a fork PR on the scratch public repo; read the job log. |

## New questions for the map

- Is the shared steering text one file per project that imports from
  the Home Repo (needs the import approval), or copies?
- Should the Home Repo name be kept out of public files by rule? If yes,
  Market must use user or local settings, and Submod is ruled out.
- Which credential type does CI use: fine-grained PAT, App token, or
  deploy key? That is a #413 question as well.
