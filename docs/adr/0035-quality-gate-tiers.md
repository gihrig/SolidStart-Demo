# Quality gates sit in tiers by trigger, each blocking or report-only

Origin: #318 (map #317)

The repo adds code-quality tools to its existing security gates. Each tool needs
one place: when it runs, and if it can stop work. The first proposal mixed both
properties in one list, but CI already uses them together (`e2e` runs on each PR
and is report-only).

## Decisions

**Two axes.** A tier is a trigger. Each tool in a tier is blocking or report-only.

| Tier       | Trigger                   | Time limit (this repo)            |
| ---------- | ------------------------- | --------------------------------- |
| Local edit | `cgs check`               | per tool ≤ 5 s; total ≤ 30 s      |
| Pre-commit | git pre-commit hook       | ≤ 10 s                            |
| Pre-push   | git pre-push hook         | ≤ 60 s                            |
| PR CI      | `pull_request`, push main | per job ≤ 10 min                  |
| Scheduled  | CI: daily cron            | per job ≤ 60 min                  |
| Scheduled  | local: after the backup   | none (the 60 min limit is for CI) |
| Local run  | a `cgs` recipe, by hand   | none (the 60 min limit is for CI) |
| Vendor app | the vendor's PR check     | none (the vendor controls it)     |

A tool over its tier's limit moves to a later tier.

**Blocking in PR CI means a required check in the `main` ruleset.** A red job
that is not required blocks nothing. Each CI job without `continue-on-error`
becomes a required check.

**Blocking in the scheduled tier means a red run.** The job turns red when it
falls below its baseline, and GitHub sends its usual failure email. A report-only
scheduled CI job stays green and writes a job summary. No issue opens automatically.

**A local run uses no Actions minutes.** The mutation tests took most of the
minutes (#437), so they run on the maintainer's Mac, not in CI. They use their
own checkout of `main` and temporary Postgres containers. They never change the
working tree or the development database. The report goes to the git-ignored
`reports/mutation/`. A surviving mutant does not fail the run; a tool error does,
and the last good report then stays.

**cargo-geiger, fallow and cargo-fallow are also local runs (#442).** They only
report, so they block nothing, and cargo-geiger alone took about 6 minutes for
each PR. By hand, they read the working tree. A finding does not fail the recipe.
A tool that fails, writes no report or is not installed does. One part of fallow, the
import-cycle check, is a separate blocking gate (#483).

**The scheduled tier has a CI part and a local part (#443).** `cgs scheduled` runs the
mutation tests, the three reports above, the full gate, both coverage reports and
Lighthouse (#475) on the maintainer's Mac. SuperDuper's backup scheduler runs it through
`~/.config/arkScripts/proj-check.sh`, a script outside the repo; the repo installs no
schedule. These steps run only if `main` changed since the last run that passed, and the
reports read the checkout of `main`. `cgs update` then runs each time, because new
versions do not depend on `main`. A failed step does not stop the others.
The logs go to the git-ignored `reports/scheduled/`. The daily `grype`, `audit:fe` and
`cargo-audit` scan stays in CI, because without a backup the local run does not start.

**A failed step does not fail the local scheduled run.** SuperDuper shows exit 1 as a
failed backup, so a new advisory looked like a backup fault. The report page and
`summary.txt` show the failed step. The run exits 1 only if the page cannot show the
problem: the run cannot start, it stops early, or the page has no result of a step.

**fallow owns the front-end import-cycle gate (#483).** This reverses the choice of
dependency-cruiser in #334, which needed `@swc/core` only because it does not support
TypeScript 7. `scripts/fallow-cycles.sh` runs `fallow architecture --cycles` at pre-push
and in the `Front-end` job. It takes less than 1 s, so the reason of #442 to keep fallow
out of CI does not apply. It is blocking, because `main` has 0 cycles; the
dependency-cruiser report was report-only.

The maintainer accepted one loss: fallow does not report a cycle of `import type` only.
TypeScript removes these imports at build time, so such a cycle cannot break the running
app. It still couples the two files.

Look at this again if a type-only cycle causes a problem, or if work on boundary rules
between modules (#334) starts.

**One local page shows each report (#475).** `reports/index.html` shows the last good
result of each report, with its commit and its finish time. It marks a failed,
missing or old report. A step copies its report to the root `reports/` only if it
passes, so a failed step keeps the last good one. The gate and the update are different:
a gate that fails still has a full result. Their cards show the numbers and the failed
checks of the failed run, and a failed gate publishes its reports.
The gate, the back-end coverage and Lighthouse rebuild the database from the seed, so each one gets a temporary Postgres
container. `cgs mutation` by hand also updates the page. `cgs gate` by hand does not,
because it reads the working tree. The page loads its data from a script file with a new
query on each load: browsers block `fetch` on `file://`, and WebKit keeps an old copy. It
makes no network request, so no outside script can read the reports.

**The page keeps a history in a local Turso database (#475).** Each run adds one row for
each number to `reports/reports.db`; a failed step adds a row without a number,
unless its card shows the numbers of the failed run. The database is not the only source: the page reads the current results from the reports.
`scripts/report-history.mjs` runs as its own process with a time limit of 10 s, because
a damaged file can crash the Turso library or make it hang: the call then never returns.
At the limit, the process ends and the run continues without the history. This occurs
again in each run until the maintainer deletes the damaged file. The package is a pinned
front-end dev dependency, so the SBOM and the scans include it. This database is
separate from the application database (ADR-0012).

The page data holds the full history, because the page cannot read the database. The
"Git activity" and "GitHub Actions minutes" cards are different, because `git log` and the
job times of GitHub Actions have dates. The graph of "Git activity" comes from the log, not
from the database. For the minutes, a run also adds each day that has no value. A deleted
database gets that part of the history back.

**The dependency update is a local run that opens a PR (#444).** The root
`cgs update` replaced the weekly workflow `deps.yml`. In the checkout of `main`, it
updates both subtrees, regenerates the SBOM, commits, and runs the full gate with
a temporary Postgres container. It pushes the branch `deps/update` and opens a PR
only if the gate passes. If there is no new version, or an update PR is still
open, it opens no PR and passes. The PR comes from the maintainer's `gh` login, so
CI runs on it; the workflow's token started no CI, so CI had to skip that PR. The
commit and the push run no git hooks, because the gate runs the same checks.
`cgs update` in `frontend/` or `backend/` updates only the working tree.

The root `cgs update` also raises the bun pin, because `bun update` does not. An
unchanged pin and a Homebrew upgrade of bun failed the gate. `scripts/bun-pin.sh` sets one
version in `packageManager`, `@types/bun` and the `oven/bun` image of the Dockerfile. It
obeys the `minimumReleaseAge` of `bunfig.toml`. A new major version stays a manual change.

**Pre-push is a convenience copy.** It runs only fast copies of blocking PR CI
gates. A gate never runs only at pre-push. It skips the back-end tests, because
they take minutes and reset the development database. It skips `cargo audit` and `audit:fe`,
because a push must not need the network. The checks read the working tree, so
they run only if the push includes `HEAD`. grype reads the pushed SBOM.

**One list of checks (#292).** `scripts/gate.sh` holds each check once. `cgs gate`
runs them all, the pre-push hook runs the ones marked `fast`, and each CI check step
except e2e runs its checks by name. A test fails if `ci.yml` and the list differ. The full gate also runs
`test:e2e`, and fails if it fails; no CI job requires it. No check changes a tracked file.

**The short checks share three CI jobs (#445).** GitHub rounds each job up to a full
minute, so eleven short jobs cost more minutes than they used. The jobs are `Security`,
`Front-end` and `Back-end artifacts`. The long back-end job and `e2e` stay separate.
A failed check does not stop the next one in its job, and the last line of its step
names each failed check. On the daily schedule, only the `grype`, `audit:fe`
and `cargo-audit` scans run. The tests that prove the gates and the stale-VEX check run on each PR and
each push to `main`.

**No agent-time tier.** A tool that runs only inside an agent session is not a
gate. Agents run `cgs check` before they finish, so a tool reaches them through
the local edit tier.

**Vendor apps are never required checks.** A vendor outage or a change to a free
plan must not stop merges.

**New tools start report-only.** A tool becomes blocking by a recorded decision.
Its findings on `main` must first be 0, or each one must be in a checked-in
baseline file with a reason, as `vex.openvex.json` does. Mutation tools have no
promotion path; they stay report-only (#331).

**gitleaks and zizmor are blocking from the start (#438).** A private project gets
no secret scanning and no CodeQL from GitHub, so these gates replace them. Their
findings on `main` are 0. An accepted finding has a comment with the reason on
its own line, not in a baseline file. gitleaks scans the tree and the new
commits. It does not scan older history: a secret there needs revocation, and a
blocked merge does not help.

## Existing gates

| Gate                               | CI job             | Tier                        | Enforcement |
| ---------------------------------- | ------------------ | --------------------------- | ----------- |
| grype                              | Security           | pre-push, PR CI, daily      | blocking    |
| cargo-audit                        | Security           | PR CI, daily                | blocking    |
| audit:fe (bun audit)               | Security           | PR CI, daily                | blocking    |
| cargo-deny                         | Security           | pre-push, PR CI             | blocking    |
| cargo-auditable                    | Back-end artifacts | PR CI                       | blocking    |
| gitleaks                           | Security           | pre-commit, pre-push, PR CI | blocking    |
| zizmor                             | Security           | pre-push, PR CI             | blocking    |
| front-end checks and lints         | Front-end          | pre-push, PR CI             | blocking    |
| back-end checks and lints          | Back-end           | pre-push, PR CI             | blocking    |
| front-end tests                    | Front-end          | pre-push, PR CI             | blocking    |
| front-end build                    | Front-end          | PR CI                       | blocking    |
| back-end build and tests           | Back-end           | PR CI                       | blocking    |
| bindings drift guard               | Back-end artifacts | pre-push, PR CI             | blocking    |
| ADR index, SBOM drift guards       | Front-end          | pre-push, PR CI             | blocking    |
| front-end import cycles (fallow)   | Front-end          | pre-push, PR CI             | blocking    |
| e2e                                | e2e (non-blocking) | PR CI                       | report-only |
| Stryker, cargo-mutants             | none               | scheduled, local run        | report-only |
| cargo-geiger, fallow, cargo-fallow | none               | scheduled, local run        | report-only |
| coverage, Lighthouse               | none               | scheduled, local run        | report-only |
| CodeQL                             | none               | vendor (PR + weekly)        | report-only |
| GitGuardian, Greptile, HeyDeer     | none               | vendor (PR)                 | report-only |

## Considered options

- **One list of five tiers** (the first proposal): rejected, because it mixed
  the trigger and the enforcement.
- **An agent-time tier**: rejected, because its tools cannot stop a merge.
