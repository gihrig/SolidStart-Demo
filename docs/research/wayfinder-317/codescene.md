# Research: CodeScene (wayfinder #321, map #317)

**Date:** 2026-11-30
**Issue:** #321. **Map:** #317.
**Method:** Vendor pages only (pricing, Community Edition page, FAQ, docs, vendor GitHub org). No sign-up was done, so nothing was run on this repo. Anything not stated by the vendor is marked "not stated".

## Repo facts used

- Public, owned by a personal account (not an organization). Output of `gh repo view` and `gh api users/gihrig --jq .type`:
  `{"isInOrganization":false,"licenseInfo":null,"owner":{"id":"MDQ6VXNlcjE0ODEwNjM=","login":"gihrig"},"primaryLanguage":{"name":"TypeScript"},"visibility":"PUBLIC"}` and `User`.
- About 166 tracked `.ts`/`.tsx` files and 102 tracked `.rs` files (`git ls-files | grep -E '\.(ts|tsx)$'` and `'\.rs$'`).
- Existing CI pins by SHA, for example `.github/workflows/ci.yml`:
  `- uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`

## What the free plan gives

Source: [Community Edition page](https://codescene.com/community-edition), [pricing](https://codescene.com/pricing), [FAQ](https://codescene.com/faqs).

- Quote: "Use CodeScene for free on open source projects." The page says it supports "publicly available repositories".
- Included (vendor list): pull request integration with quality gates, hotspots, Code Health (25+ factors), knowledge distribution and key-personnel risk, PDF reports, virtual code review with fix recommendations, optional custom Code Health rules.
- No usage caps, seat limits or time limits are stated on the Community Edition page.
- FAQ: "Community Edition can only analyze public organizational repositories" (paraphrase of the FAQ answer: with the free plan you can only analyze public organizational repositories). Another FAQ line says CodeScene "will always be free for open source projects".
- Open question for this repo: it is owned by a personal GitHub user, not an organization. The sources I read do not say whether a personal-account public repo is covered. The Community Edition page says any public repo counts as open source, which suggests yes. Confirm with CodeScene or at sign-up.
- The paid plans (Standard EUR 18, Pro EUR 27 per active author per month, yearly billing) add private repos and extras. The pricing page does not list limits for the free plan.
- A GitHub Marketplace listing (third party page, not confirmed on the vendor site) mentions caps (50 open-source projects, 10,000 commits per project). Treat as possibly outdated.

## Language support (Rust, TS/TSX)

Source: [language support](https://codescene.io/docs/usage/language-support.html).

- Rust: "full support and X-Ray". Extra: custom Code Health rules can target tests embedded in app files with `content_filter` set to `test_code`.
- TypeScript: full support and X-Ray. "React (jsx, tsx)" is listed separately, also full support and X-Ray. No TypeScript caveats listed.
- Files in unlisted languages get file-level analysis only (hotspots, change coupling, knowledge metrics).

## 1. What does the tool find?

- Code Health per file and function (25+ factors), such as complex methods, deep nesting, duplication, large assertion blocks.
- Hotspots: code that changes often and has low health. Change coupling and knowledge distribution come from git history.
- PR checks: quality gates on new and changed code. Gates focus on trends (a decline), not absolute values. Profiles: Bare Minimum (critical Code Health rules and hotspot decline), Clean Code Collective, Pay down tech debt, Customizable Safeguards. Source: [PR integration guide](https://codescene.io/docs/guides/pr-integration/integrate-into-ci-cd.html).
- Concern: complexity and hotspots (maintainability). It is not a security tool.

## 2. How long does it run on this repository?

Not measured (no sign-up). The vendor docs do not state analysis time ("The page does not say how long analysis takes" for the PR guide). SaaS analysis runs on CodeScene servers, so it adds no local CI minutes. The `cs` CLI could be timed locally only after an account and token exist.

## 3. How many false positives does it give?

Not measured. The vendor documents no false-positive rate. Suppression exists: a finding can be suppressed from the results page linked from the PR check, and the suppression applies to that PR's later checks. Custom Code Health rules and `.codescene/custom-quality-gates.json` (per path or team, first matching rule wins, no match means all gates off) can tune noise.

## 4. Does it work with Bun and Vite+, or with the Rust toolchain?

- It analyzes source text and git history, not the build. It does not need Bun, Vite+ or Cargo. Languages are covered (see above).
- SaaS PR integration needs a dedicated CodeScene GitHub App and webhooks, set in the project's Pull Request Integration tab. Source: [help center](https://helpcenter.codescene.com/articles/2593167-integrating-codescene-with-github-pull-requests).
- A `cs` CLI exists (`cs delta`, `cs review`, `cs check`, `cs rules-config`, `cs check-rules`). Interactive use needs `cs auth login`. CI use needs an access token that "a CodeScene administrator sets up". Platforms: Linux amd64/aarch64, macOS amd64/aarch64, Windows amd64. Source: [CLI docs](https://codescene.io/docs/cli/index.html). The CLI page does not say whether the free plan can use it.

## 5. Can it be pinned to an immutable reference?

Cannot be pinned (SaaS side):
- The analysis service, rules and PR checks run on CodeScene servers and change when the vendor changes them. No version of the hosted service can be selected.
- The GitHub App is a hosted app, not a workflow `uses:` line, so the repo's `owner/repo@<sha> # tag` rule does not apply to it.

Can be pinned (CLI, if used in CI):
- The install script takes a version: `install-cs-tool.sh | sh -s -- -y 1.0.40` (1.0.40 is the docs' example, not confirmed as current). `cs version` prints build date and SHA.
- A manual binary download is possible. The CLI docs do not publish a checksum or signature for `cs`; only the separate `cs-coverage` tool is documented with SHA-256 and a detached GPG signature. A pin would need our own recorded sha256 of the binary.
- Config in the repo (`.codescene/custom-quality-gates.json`) is versioned with the repo.
- The vendor's open-source helper repos (github.com/codescene-oss) can be SHA-pinned. They are add-ons (IDE plugins, MCP server, PR refactoring agent), not the core analysis.

## 6. Is it maintained, and what is its license?

- Maintained: yes. Vendor org `codescene-oss` shows repos updated 2026-11-23 to 2026-11-30 (for example codehealth-mcp, codescene-vscode, codescene-jetbrains).
- License: the core CodeScene service and `cs` CLI are proprietary SaaS/closed source. The CLI docs page does not mention licensing. Only `codescene-intelligence-library` shows Apache-2.0 on the org listing; other repo licenses were not shown on that page.

## 7. What does it cost?

- Community Edition: free for public repos (see limits above).
- Standard EUR 18 and Pro EUR 27 per active author per month (yearly billing). Active author means a committer in the last three months. Private repos need a paid plan. Not needed for this public repo.
- Free trial exists for paid plans (length not stated).

## 8. Does it do the same job as a gate that runs now?

Not from what I read. Current gates in `.github/workflows/ci.yml` and `deps.yml` are security and dependency gates (grype, cargo-audit, cargo-deny, geiger and similar, per the map). CodeScene covers complexity, Code Health and hotspots. Overlap candidates are in-flight tools, not running gates: CRAP score (complexity) and Greptile (AI PR review, partial overlap with "virtual code review"). Greptile comes from the map's list of gates that run now.

## Recommendation input (facts only)

- Fits the "free plan for public repos" rule: yes, per the Community Edition page.
- Covers Rust and TS/TSX with full support.
- Concern: complexity and hotspots.
- Unknowns that need a human sign-up to resolve: personal-account eligibility, analysis time, false-positive rate, whether the free plan allows the `cs` CLI and an API token.
- Pinning: hosted analysis cannot be pinned; only the optional CLI can, by version and our own checksum.
- Needs a third-party GitHub App with read and write access to the repo. FAQ: CodeScene "requests read and write access because of how the Git provider API works" and "will never write data to the repository".
