# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning                                               |
| -------------------------- | -------------------- | ----------------------------------------------------- |
| `needs-triage`             | `needs-triage`       | Reported by someone else; maintainer must evaluate it |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information              |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent               |
| `ready-for-human`          | `ready-for-human`    | Requires human action                                 |
| `wontfix`                  | `wontfix`            | Will not be actioned                                  |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

## Issues that Claude creates

Wayfinder maps and tickets carry only `wayfinder:` labels. Each other issue gets
`bug` or `enhancement`, plus the label from the first row that matches:

| State of the work                   | Label                         |
| ----------------------------------- | ----------------------------- |
| A decision is still open            | none; list the open questions |
| Too large for one session           | `Umbrella`                    |
| Only a person can do it             | `ready-for-human`             |
| Decisions settled, fits one session | `ready-for-agent`             |

Before you apply `ready-for-agent`, check the issue against the ADRs and its open
dependencies. For an `Umbrella` issue, tell the maintainer to run `/to-tickets`.

## Other labels

These labels are not triage roles. The meanings are the label descriptions on GitHub.

### Type and status

| Label              | Meaning                                                                    |
| ------------------ | -------------------------------------------------------------------------- |
| `Umbrella`         | A parent for a number of sub-issues that cover the actual work to be done. |
| `arch-review`      | Involves or needs architecture review                                      |
| `bug`              | Something isn't working                                                    |
| `documentation`    | Improvements or additions to documentation                                 |
| `duplicate`        | This issue or pull request already exists                                  |
| `enhancement`      | New feature or request                                                     |
| `future-idea`      | Not planned here; kept as an idea for a future project                     |
| `good first issue` | Good for newcomers                                                         |
| `help wanted`      | Extra attention is needed                                                  |
| `invalid`          | This doesn't seem right                                                    |
| `question`         | Further information is requested                                           |

### Pull requests

| Label            | Meaning                                        |
| ---------------- | ---------------------------------------------- |
| `dependencies`   | Pull requests that update a dependency file    |
| `github_actions` | Pull requests that update GitHub Actions code  |
| `greptile-skip`  | Greptile skips the automatic review of this PR |
| `javascript`     | Pull requests that update javascript code      |

### Wayfinder

| Label                 | Meaning                                               |
| --------------------- | ----------------------------------------------------- |
| `wayfinder:map`       | Wayfinder map (canonical artifact)                    |
| `wayfinder:ticket`    | Wayfinder decision ticket                             |
| `wayfinder:grilling`  | Wayfinder ticket: resolved by conversation            |
| `wayfinder:prototype` | Wayfinder ticket: resolved with a throwaway prototype |
| `wayfinder:research`  | Wayfinder ticket: resolved by a research subagent     |
| `wayfinder:task`      | Wayfinder ticket: manual work                         |
