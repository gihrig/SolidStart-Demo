# SolidStart Demo — Mono-repo

A SolidJS front-end (`frontend/`) and a Rust/Axum back-end
(`backend/`) in one repo (ADR-0010).

- Shared domain model: [`GLOSSARY.md`](GLOSSARY.md) and [`docs/adr/`](docs/adr/).
- Front-end guide: [`frontend/README.md`](frontend/README.md).
- Back-end guide: [`backend/README.md`](backend/README.md).
- Command surface: run `cgs` at the repo root for the cross-cutting recipes.

## The gate

`cgs gate` runs every check that CI requires, plus `test:e2e`. It
changes no tracked file. It runs all checks, prints the time of each one, and
fails if a check fails. It needs Postgres (`cgs db`), the network, and free ports
3000, 3443 and 8080. It resets the development database, as `cgs test` does.

`scripts/gate.sh` holds the one list of checks. CI and the pre-push hook run
checks from the same list.

| Command                      | What it does                                      |
| ---------------------------- | ------------------------------------------------- |
| `cgs gate`                   | Run the full gate. Logs go to `reports/gate/`.    |
| `scripts/gate.sh fast`       | Run only the fast checks of the pre-push hook.    |
| `scripts/gate.sh <check>...` | Run only the named checks, and show their output. |
| `scripts/gate.sh list`       | List the checks.                                  |

## Dependency updates

`cgs update` at the repo root updates both subtrees in its own checkout of `main`.
It regenerates the SBOM and runs the full gate with a temporary Postgres
container. If the gate passes, it opens a PR from your `gh` login. If the gate
fails, it opens no PR and exits non-zero. If there is no new version, or an update
PR is still open, it opens no PR and exits 0. It runs only on macOS. It needs
Docker, the network, and free ports 3000, 3443 and 8080. It never changes your
working tree.

`cgs update` in `frontend/` or `backend/` updates the working tree, and nothing
more.

## Security scanning

The project scans dependencies for known vulnerabilities and policy breaks
(ADR-0022). The commands sit in three scopes: **Global**, **Front-end**, and
**Back-end**. Run each command from the directory its heading names.

## Audit agent skills, etc., on model upgrade

Run `/claude-api prompt-audit` for each new model release adopted by the project.
A rule that helps one model can become an obstacle for the next model.

### Global — run from the repo root

The SBOM, the `grype` gate, and the audit recipes cover both subtrees.

The SBOM is one file, `/sbom.cdx.json`. It lists every Rust and TypeScript
dependency in CycloneDX format. `syft` writes it; `grype` scans it.

| Command          | What it does                                                       |
| ---------------- | ------------------------------------------------------------------ |
| `cgs sbom`       | Regenerate `/sbom.cdx.json` from the lockfiles.                    |
| `cgs sbom:check` | Verify `/sbom.cdx.json` is current (CI drift guard).               |
| `cgs scan`       | Scan `/sbom.cdx.json` with grype; fail on a high/critical finding. |

The audit recipes run each subtree's native advisory scan from the repo root.
Each delegates into the subtree, so you never change directory.

| Command        | What it does                                                              |
| -------------- | ------------------------------------------------------------------------- |
| `cgs audit`    | Audit both subtrees (front-end `bun audit`, then back-end `cargo-audit`). |
| `cgs audit:fe` | Audit front-end dependencies (`bun audit`, minus the VEX-accepted ones).  |
| `cgs audit:be` | Audit back-end dependencies (`cargo audit --deny warnings`).              |

**Exit-code note.** `bun audit` exits `1` on any finding, at any severity, and it
reads no VEX file. `cgs audit:fe` ignores the findings that `/vex.openvex.json`
marks `not_affected`, and fails on any other finding. `cgs audit` always runs both
sides, and fails if one side fails.

A VEX file, `/vex.openvex.json`, records accepted or not-affected findings so
the gate can pass. Maintain it with these recipes:

| Command         | What it does                                               |
| --------------- | ---------------------------------------------------------- |
| `cgs vex`       | Show the VEX maintenance cheat-sheet.                      |
| `cgs vex:check` | Verify every VEX statement still matches a finding (CI).   |
| `cgs vex:add`   | Append a VEX statement (`-e VEX_PRODUCT=… -e VEX_VULN=…`). |
| `cgs vex:rm`    | Remove a VEX statement by advisory id (`-e VEX_VULN=…`).   |

**Exit-code note.** `grype` exits `2` when it finds a high or critical
vulnerability. The common assumption of exit `1` is wrong. The `cgs scan`
wrapper (`scripts/grype-scan.sh`) reads that `2` and fails the gate.

Two more gates check the repo itself, not its dependencies. Each script installs
its own pinned, checksum-verified tool into `/.tools/` on first use.

| Command        | What it does                                                          |
| -------------- | --------------------------------------------------------------------- |
| `cgs gitleaks` | Scan the tree of `HEAD` and the commits after `origin/main` for       |
|                | secrets.                                                              |
| `cgs zizmor`   | Audit the GitHub workflows, for example for missing `permissions`.    |

To accept a value that is not a secret, end its line with a `gitleaks:allow`
comment and the reason. If a real secret was pushed, revoke it.

### Front-end — run from `frontend/`

The front-end has no front-end-only security recipe. Audit its dependencies with
`cgs audit:fe` from the root (above). From `frontend/`, `cgs audit` runs plain
`bun audit`, which also fails on the accepted findings. The global `grype` gate also covers the front-end dependencies
through the shared SBOM.

### Back-end — run from `backend/`

The back-end RustSec gate is `cgs audit:be` from the root (above), or `cgs audit`
from `backend/`. These recipes have no root delegate; run them from `backend/`.

| Command    | What it does                                                                    |
| ---------- | ------------------------------------------------------------------------------- |
| `cgs deny` | Dependency-policy gate: `licenses`, `bans`, `sources` from `backend/deny.toml`. |

The back-end also adds these crates. A **report** surfaces findings but does not
block a merge. A **build integration** embeds the dependency list in the release
binary.

| Command             | Crate           | Role              | What it does                                      |
| ------------------- | --------------- | ----------------- | ------------------------------------------------- |
| `cgs fallow:be`     | cargo-fallow    | report            | List unused dependencies and complex functions    |
|                     |                 |                   | (run from the repo root).                         |
| `cgs fallow:be:all` | cargo-fallow    | report            | Run all `cargo fallow check` analyses, to plan    |
|                     |                 |                   | improvement work (run from the repo root).        |
| `cgs geiger`        | cargo-geiger    | report            | Count `unsafe` code in `web-server` and its deps. |
| `cgs release`       | cargo-auditable | build integration | Build the release binary with the embedded list   |
|                     |                 |                   | (does not gate).                                  |
| `cgs auditable`     | cargo-auditable | build integration | Build with the embedded list, then read it back   |
|                     |                 |                   | (fails on a RustSec advisory).                    |

## Where the scans run

Six surfaces run the scans. Each surface has a clear job.

1. **Local.** A developer runs a `cgs` recipe above by hand, at any time. The
   reports `cgs fallow:fe`, `cgs fallow:fe:all`, `cgs fallow:be`,
   `cgs fallow:be:all` and `cgs geiger` run only on this machine. A finding does
   not fail them; a tool failure does. `cgs fallow:fe:all` adds a health score,
   coverage gaps, and the top 10 hotspots, change couplings and refactoring targets
   to `cgs fallow:fe`, to plan improvement work.
2. **Pre-commit.** A git hook (`frontend/.vite-hooks/pre-commit`) runs
   `gitleaks` on the staged changes and blocks a commit that adds a secret.
   Bypass in an emergency with `git commit --no-verify`; CI scans the commit again.
3. **Pre-push.** A git hook (`frontend/.vite-hooks/pre-push`) runs the `grype`
   gate over the pushed SBOM before a push leaves the machine. It runs offline
   and blocks a push on a high/critical finding. If the push includes `HEAD`, the
   hook then runs the fast checks of `scripts/gate.sh` and blocks on a failure.
   They need the pinned `fallow`: run `cgs fallow:ins` once, and after each new pin.
   They take about 11 s, or about 55 s after a clean of the Rust build. Bypass in an emergency with
   `git push --no-verify`. This is a convenience gate; CI is the real gate.
4. **PR.** GitHub Actions (`.github/workflows/ci.yml`) runs every gate on each
   pull request. The job `Security` runs `grype`, `cgs audit:fe`,
   `cargo-audit`, `cargo-deny`, `gitleaks` and `zizmor`. The job `Front-end` checks the SBOM. The job
   `Back-end artifacts` runs `cargo-auditable`, which blocks the merge if the
   release binary lacks its embedded dependency list, but never on an advisory.
5. **Daily schedule.** A cron trigger (`17 6 * * *`) re-runs only `grype`,
   `cgs audit:fe` and `cargo-audit`. A newly disclosed advisory can trip an unchanged
   lockfile, so these three gates run daily; every other check runs only on a PR or a push.
6. **Local schedule.** `cgs scheduled` runs the three reports, the full gate, both
   coverage reports, Lighthouse and `cgs mutation` on `main`, only if `main`
   changed since the last run that passed. It then runs `cgs update` each time.
   SuperDuper's backup scheduler runs it through
   `~/.config/arkScripts/proj-check.sh`, a script outside the repo. It needs no
   arguments and no environment, but it needs Docker, the network, Brave Browser,
   and free ports 3000, 3443 and 8080. It turns on the display and keeps the Mac
   awake until it ends.
   `reports/scheduled/summary.txt` and the report page name each failed step. A failed
   step does not fail the run, so SuperDuper shows no error. The run exits 1 only if
   it cannot start, stops early, or cannot update the report page.

## The report page

Open `reports/index.html` in a browser. It shows the last good result of each
report, its commit, its finish time and a link to the full report. It marks a
failed, missing or old report. A failed gate or update shows the numbers and the failed
checks of that run. "Old" means that the report is not from the newest
`main` that a run read. "No number" means that the page cannot read the main number
in the report. The page needs no server and makes no network request.

`cgs scheduled` and `cgs mutation` update the page. `cgs gate` by hand does not,
because it reads the working tree. To see new data, reload the page. To add a
report, add a step to `scripts/scheduled-run.sh` and one entry to `REPORTS` in
`scripts/report-summary.mjs`.

`scripts/report-summary.html` is the source of the page and has no data. The summary
script copies it to `reports/index.html`. A report without an HTML page of its own gets
a "Summary" page in `reports/summaries/`.

The gate card counts the checks in the gate too, because that list can change. "Newer than
main" on the update card counts each version that is not in `main` yet. After a failed
gate, the next run counts the same versions again. While an update PR is open, a run
counts nothing, and the card keeps the last count.

The page also shows the change of each number since its previous value, but not for
"Git activity". The line at the
right of a card shows the main number in the last 90 days. Click it to see a larger
graph of each number of that card, for a week, a month, the year to date or all time.

"Git activity" counts the 7 days before the run, on `main`: lines of code, commits
without merges, and merged PRs. Lock files, the SBOM and documents do not count as code.
Its graph has one point for each day (local time), from the first commit.

"GitHub Actions minutes" counts the minutes of all jobs since the start of the month
(UTC), on each branch, as GitHub bills a private repo: each job rounds up to a full
minute, and Dependabot jobs are free. GitHub Free includes 2,000 Linux minutes each
month for all private repos together, and GitHub Pro includes 3,000. Set the limit of the
card in `INCLUDED_MINUTES` (`scripts/report-summary.mjs`). "Month forecast" is the minutes
of this month, plus the rest of the month at the rate of the last 7 days. This repo is public, so GitHub bills nothing for it. The card
shows only this repo; the bill of the account is at <https://github.com/settings/billing>.

The history of the minutes has one value for each day (UTC), from the first job.
The job times come from `gh`. If `gh` has no login, the step fails and the log has the
reason. The first run reads each earlier Actions run, which takes about 4 minutes.

The values are in `reports/reports.db`, a local Turso database that `sqlite3`
can also read. `reports/` is git-ignored, so `git clean -fdx` deletes this history. If
a run cannot use the database, the page says so and still shows the current results.
`reports/scheduled/summary.txt` has the reason. If the file is damaged, delete
`reports/reports.db` and `reports/reports.db-wal`. The next run starts a new history.
