# Research: cargo-vet (and the shared audit sets)

**Ticket:** #327. **Map:** #317. **Date:** 2026-11-30.

**Subject:** cargo-vet 0.10.x for `backend/`, importing
`google/rust-crate-audits` and `mozilla/supply-chain`.

**Method:** the cargo-vet book (primary), the tool and audit-set repos, and a
measured run. I built cargo-vet 0.10.3 into a temp dir (`cargo install
cargo-vet --locked --root /tmp/...`, not global) and ran it on a copy of
`backend/` outside the repo. No repo file was changed by the run.

## 1. What does the tool find?

cargo-vet does not find bugs or CVEs. It checks that every third-party crate
version in the build graph has a recorded human audit (or an exemption).

The book says: "cargo-vet analyzes the updated build graph to verify that the
new code has been audited by a trusted organization" and the patch is refused
if not. (https://mozilla.github.io/cargo-vet/how-it-works.html)

An audit entry is a `version`, a `delta` between two versions, or a
`violation`. (https://mozilla.github.io/cargo-vet/recording-audits.html)

Measured on this repo (cargo-vet 0.10.3, lockfile at commit `f73318e`):

- `backend/Cargo.lock` has 435 packages; 428 are from the registry:

  ```
  $ grep -c '^source = "registry' backend/Cargo.lock
  428
  ```

- `cargo vet init` wrote an exemption for every one of them (428):

  ```
  [[exemptions.aho-corasick]]
  version = "1.1.5"
  criteria = "safe-to-deploy"
  ```

- After adding both imports and running `cargo vet regenerate exemptions`:

  ```
  Vetting Succeeded (35 fully audited, 393 exempted)
  ```

So **393 of 428 crates (92%) stay unvetted** after importing both sets. 35
(8%) are covered. This is the cargo-vet result, not an estimate.

My own parse of the two `audits.toml` files (exact version or a delta chain,
`safe-to-deploy` only) gave 25 covered (Google 12, Mozilla 9, union 25). The
tool counts 35. Use 35. The gap is likely dev-dependencies (needing only
`safe-to-run`) and Mozilla trusted-publisher entries. I did not isolate it.

Name overlap is much higher than version overlap. 281 of the 428 crate names
appear in the audit sets at some version. The lockfile is recent, so the exact
versions are mostly newer than the audited ones.

`cargo vet suggest` (27 s) lists the backlog: 104 `diff` suggestions, 289
`inspect` suggestions, "estimated audit backlog: 5543757 lines". 129 lines
mention further imports (for example `cargo vet import zcash`, `cargo vet import
bytecode-alliance`). More imports would shrink it. I did not measure how much.

## 2. How long does it run on this repository?

Measured on macOS (Darwin 24.6.0), warm network, 428 crates:

| Command                          | Wall time |
| -------------------------------- | --------- |
| `cargo vet init`                 | 0.8 s     |
| `cargo vet regenerate imports`   | 5.6 s     |
| `cargo vet regenerate exemptions`| 3.1 s     |
| `cargo vet` (check)              | 2.1 s     |
| `cargo vet suggest`              | 27 s      |

The check needs no compile. It reads `Cargo.lock` and the `supply-chain/`
files. `cargo vet` fetches the import URLs each run; `--locked` skips that and
uses the committed `imports.lock`. (importing-audits chapter.)

## 3. How many false positives does it give?

A false positive does not apply in the usual sense. It reports "unvetted", not
"vulnerable". Every unvetted crate is a true statement about audit coverage.

What I measured: after init, the check passes with 0 failures because init
exempts everything. The "noise" is the 393-entry exemption list. The book
describes it as intended: exemptions are added "automatically ... so the backlog
doesn't have to be audited up front".

Failure modes that look like false positives:

- A new version of an exempted crate fails the check. Exemptions name an exact
  version (`version = "1.1.5"` above).
- Trust is not transitive. You cannot import another project's imports.

## 4. Does it work with Bun and Vite+, or with the Rust toolchain?

Rust toolchain only. It reads `Cargo.lock` and `Cargo.toml` (it ran on
`backend/` unchanged). It does nothing for the front-end `bun.lock`.

It runs as `cargo vet` from `backend/`. It created `backend/supply-chain/`
with `audits.toml` (4 lines), `config.toml` (1583 lines, with the imports) and
`imports.lock` (562 lines). Those are files to commit and review.

The existing back-end gates run through `cgs` recipes, so a recipe would be
added alongside `cgs deny` / `cgs audit`. `ci.yml` says of deny: "Mirrors
`cgs deny`."

## 5. Can it be pinned to an immutable reference?

Tool: yes.

- GitHub release `v0.10.4` (2026-11-18) ships binaries for macOS (aarch64,
  x86_64), Linux x86_64 and Windows, each with a `.sha256` file, plus
  `sha256.sum`.
- crates.io `max_version` was `0.10.3` when I checked. The two channels differ
  by one patch version.
- The repo already installs tools through `taiki-e/install-action` with
  versions pinned:

  ```
  tool: nextest,cargo-audit,cargo-deny@0.20.2
  ```

  install-action has a `cargo-vet` manifest. Its template points at the
  `mozilla/cargo-vet` release assets (checked on its `main`). I did not run it.

Audit data: the import URL in both READMEs tracks `main`:

```
[imports.google]
url = "https://raw.githubusercontent.com/google/rust-crate-audits/main/audits.toml"
```

That is a moving ref. The immutable form is the committed
`supply-chain/imports.lock` plus `cargo vet --locked`. The lock is rewritten
when `cargo vet` runs without `--locked`. A SHA-pinned raw URL would also work
as an import URL. I did not test it.

## 6. Is it maintained, and what is its license?

cargo-vet (`mozilla/cargo-vet`):

- License: Apache-2.0 OR MIT (README: "either of").
- Last push 2026-11-18. Latest release v0.10.4 on 2026-11-18.
- 883 commits, about 1,017 stars, 119 open issues (GitHub API).
- crates.io: 18 versions, about 775k downloads, created 2022-03-14.

Audit sets:

| Repo                       | License            | Last push  | Audit entries (`[[audits.*]]`) |
| -------------------------- | ------------------ | ---------- | ------------------------------ |
| google/rust-crate-audits   | Apache-2.0         | 2026-11-10 | 2201                           |
| mozilla/supply-chain       | Apache-2.0 and MIT | 2026-11-26 | 1586                           |

Google's README disclaims: the audits "should not be construed as reflecting
material safety or security properties of Rust crates." It also uses custom
criteria (`ub-risk-0` to `ub-risk-4`, `crypto-safe`, `rule-of-two-safe-to-deploy`).
Foreign custom criteria "exist in a private namespace and have no meaning in the
local project" unless mapped, so only the built-in `safe-to-run` /
`safe-to-deploy` entries count by default.

## 7. What does it cost?

Money: nothing. All three repos are public and open-source. The repo is
public.

Time (facts only):

- One-time: init plus two imports, about 15 s of tool time. The
  `supply-chain/` files are about 2,150 lines to commit.
- The backlog to clear is 393 crates. `cargo vet suggest` estimates 5.5M lines
  to audit by hand. In practice the exemption list is the standing state.
- CI time: the check is about 2 s plus the install step.

## 8. Does it do the same job as a gate that runs now?

No. It answers a different question from each existing gate.

| Gate        | Question it answers                        | Overlap with cargo-vet |
| ----------- | ------------------------------------------ | ---------------------- |
| cargo-audit | Does a RustSec advisory name this version? | None. Vet has no advisory data. |
| grype       | Does a CVE database name this SBOM entry?  | None.                  |
| cargo-deny  | License, ban and source policy             | Partial on sources only. |
| cargo-udeps | Is a dependency unused?                    | None.                  |
| cargo-geiger| How much `unsafe` do crates use?          | Loose. Google's `ub-risk-*` criteria grade unsafe risk by human review, geiger counts it by tool. |

Repo evidence for the existing scope:

`backend/deny.toml`:

```
# Scope: licenses, crate bans, and sources. The RustSec advisory scan is a
# separate gate (`cgs audit`, #139), so cargo-deny's own `advisories` check is
```

```
unknown-registry = "deny"
unknown-git = "deny"
```

`.github/workflows/ci.yml`:

```
#    against the RustSec advisory database. `--deny warnings` fails on ANY
#    advisory, including the RustSec-only signals grype does not carry
```

The one thing vet adds is human-review provenance. The others check against
databases and policy.

## Maintenance cost per dependency update

The weekly workflow runs `cargo update`, then the gate, and opens a PR only if
the gate is green:

```
# Self-contained by design: it runs the gate here rather than relying on ci.yml
# to run on the resulting PR.
...
      - name: Update back-end deps (cargo update)
        working-directory: backend
        run: cargo update
...
      - name: Back-end deny (licenses / bans / sources)
        working-directory: backend
        run: cargo deny check licenses bans sources
```

`# A broken update fails the job and opens no PR`, per the workflow header.

Effect of a vet step in that job, from the measured run:

- Each exemption pins an exact version. Any bumped crate that is not covered
  by an imported audit or an exemption makes `cargo vet` fail. A plain
  `cargo update` of 428 crates will often bump many.
- `cargo vet suggest` right after init plus imports already shows 104 crates
  where a `diff` against an audited version exists. Examples from the run:
  `proc-macro2 1.0.106 -> 1.0.107` (used by 38 crates), `rand 0.8.6 -> 0.8.8`.
  It also suggests trusting publishers (`cargo vet trust --all dtolnay`).
- Ways to keep the weekly job green, each a design choice for the user:
  1. Run `cargo vet regenerate exemptions` in the job and commit the result.
     The check then never fails, so it gates nothing new.
  2. Fail the job and a human audits or exempts the diff. This breaks the
     "no human in the weekly loop" design of `deps.yml`.
  3. Trust publishers (`cargo vet trust`) so their new versions pass.
- The committed files change on each import refresh (`imports.lock`, 562
  lines) and on each exemption change. The weekly PR diff grows.
- The job would also need `taiki-e/install-action` `cargo-vet@<version>` and
  `cargo vet --locked`, kept pinned like `cargo-deny@0.20.2`.

Ownership note from the book: approving imports and audits "falls to code
owners of the `supply-chain/` directory".

## Recommendation input

Facts only. The decision belongs to the user.

- Coverage from both shared sets: 35 of 428 crates (8%). 393 remain unvetted
  and exempted.
- Check cost is small (2 s). Setup is small (about 15 s tool time).
- It overlaps no existing gate on vulnerabilities or policy. It adds audit
  provenance only.
- The weekly `cargo update` will fail an enforcing `cargo vet` unless the
  job regenerates exemptions or a human audits the bumped crates.
- If enforced with auto-regenerated exemptions, the gate cannot fail. It then
  records the state but blocks nothing.
- Tool is pinnable (release asset plus `.sha256`, install-action manifest).
  Audit data is pinnable through the committed `imports.lock` and `--locked`.
- Both the tool and the audit sets were active in November 2026.
- Not measured: vet in a CI job here, a SHA-pinned import URL, the extra
  coverage from other imports (zcash, bytecode-alliance), the 25 vs 35 gap.

## Sources

- https://mozilla.github.io/cargo-vet/how-it-works.html
- https://mozilla.github.io/cargo-vet/recording-audits.html
- https://mozilla.github.io/cargo-vet/importing-audits.html
- https://github.com/mozilla/cargo-vet (README, releases, API metadata)
- https://github.com/google/rust-crate-audits (README, `audits.toml`)
- https://github.com/mozilla/supply-chain (README, `audits.toml`)
- https://crates.io/api/v1/crates/cargo-vet
- `.github/workflows/deps.yml`, `.github/workflows/ci.yml`, `backend/deny.toml`
