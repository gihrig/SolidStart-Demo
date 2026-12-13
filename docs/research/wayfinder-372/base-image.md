# Research: runtime base image for one container (Node + Rust)

**File:** `docs/research/wayfinder-372/base-image.md`
**Date:** 2026-12-13 (UTC, measurement date)
**Ticket:** #376. **Map:** #372. The decision is ticket #384, not here.
**Scope:** the runtime stage of one image that runs `node dist/server/node.js`
(Node 26.14.0, `frontend/.node-version`) and the Rust `web-server` binary.

> Method note. Platform facts come from the owners' files: Node
> `BUILDING.md` (tags `v26.14.0`, `v26.x`), `nodejs/docker-node` README, the
> Rust "Platform Support" page, Bun `docs/compiler/executables.mdx`. Image
> numbers were measured with `docker pull`, `docker image inspect` and
> `grype docker:<image>` (grype 0.122.1, DB built 2026-12-12T06:22:59Z). The
> host is `aarch64` (Docker Desktop), so every image below is the **arm64**
> variant. Sizes and CVE counts on `amd64` (server1) are unmeasured and will
> differ. Images were pulled by tag; digests are recorded below. Nothing was
> built from this repo's source. Nothing is committed except this file.

## 1. Candidates measured

The four families, plus the two Node-less bases a Rust-only layer or a
`bun --compile` binary would use.

```
node:26.14.0-slim   size=378663531 digest=node@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389
node:26.14.0-alpine size=257970520 digest=node@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb
distroless/nodejs26-debian13 size=257099434 digest=gcr.io/distroless/nodejs26-debian13@sha256:a307edfda334371b461bf80568737212ebe54ce19db8d52a258b97b89d9350ed
cgr.dev/chainguard/node:latest size=251198318 digest=cgr.dev/chainguard/node@sha256:18a508808df9edb03fa8e0e44bfb3594114d3cef38843ca6763adc36572afd69
distroless/cc-debian13 size=53858841 digest=gcr.io/distroless/cc-debian13@sha256:d3060f1f46d2e4b2e11b5dfc1244df4402ec9f3e3cc2ecca5eae6bd1ee76890a
distroless/base-nossl-debian13 size=36320726 digest=...@sha256:aab9cf53da97798026be648b5437aedac7ea65ef03cdc43b2a5f362e07f4f603
chainguard/glibc-dynamic:latest size=14921507 digest=...@sha256:919b768a3ae235c639044797d63c217ccc268d0e4555d706610cd7cc76980db9
alpine:3.23         size=13502081 digest=alpine@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2
debian:trixie-slim  size=139714293 digest=debian@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0
```

(Sizes are `docker image inspect` `.Size`, bytes, uncompressed, arm64.)

### Image size, Node version, libc, shell, CVEs

Node version is from `docker run ... node -v` (or `-e 'console.log(process.version)'`).

| Image                    | MB  | Node    | libc  | Shell | High | Crit |
| ------------------------ | --- | ------- | ----- | ----- | ---- | ---- |
| node:26.14.0-slim        | 379 | 26.14.0 | glibc | yes   | 103  | 0    |
| node:26.14.0-alpine      | 258 | 26.14.0 | musl  | yes   | 31   | 0    |
| distroless/nodejs26      | 257 | 26.15.0 | glibc | no    | 12   | 0    |
| chainguard/node:latest   | 251 | 26.15.0 | glibc | yes   | 21   | 0    |
| distroless/cc-debian13   | 54  | none    | glibc | no    | 10   | 0    |
| chainguard/glibc-dynamic | 15  | none    | glibc | n/a   | 0    | 0    |
| alpine:3.23              | 14  | none    | musl  | yes   | 21   | 1    |

Full grype output (`grype docker:<image> -o json`, severity counts of
`matches`, run 2026-12-13, 0 ignored matches each):

```
node:26.14.0-slim        {'High': 103, 'Medium': 77, 'Negligible': 54, 'Low': 15} total 249
node:26.14.0-alpine      {'High': 31, 'Medium': 6} total 37
distroless/nodejs26      {'High': 12, 'Medium': 17, 'Negligible': 12, 'Low': 6} total 47
chainguard/node:latest   {'High': 21, 'Medium': 1} total 22
distroless/cc-debian13   {'High': 10, 'Medium': 14, 'Negligible': 11, 'Low': 5} total 40
chainguard/glibc-dynamic {} total 0
alpine:3.23              {'High': 21, 'Medium': 13, 'Critical': 1} total 35
```

Caveats on the counts:

- grype's own distro report for the Node alpine image is `'name': 'alpine',
  'version': '3.25.0'` and for the Chainguard images `'name': 'wolfi',
  'version': '20230201'`. The Chainguard zero for `glibc-dynamic` and the low
  count for `node` depend on that matching. Whether grype under-matches Wolfi
  is unmeasured.
- The `node` images carry Node's own bundled dependencies (npm, undici and
  so on) in the counts. The per-package split was not measured.
- The repo gate is `--fail-on high` (`scripts/grype-scan.sh`: "fails on high or
  critical findings"). That gate scans the committed SBOM, not images. An
  image scan with the same threshold would fail all image families that ship
  Node today (every row with Node has High > 0). Whether to gate images is
  the open "CVE budget" item on the map.

## 2. Node availability and support level

Primary source: Node `BUILDING.md`, identical on tags `v26.14.0` and `v26.x`.

```
| GNU/Linux | x64   | kernel >= 5.14, glibc >= 2.34 | Tier 1 | e.g. Ubuntu 22.04, Debian 12, RHEL 9 |
| GNU/Linux | x64   | kernel >= 6.12, musl >= 1.2.5 | Tier 2 | e.g. Alpine 3.22                     |
| GNU/Linux | arm64 | kernel >= 5.14, glibc >= 2.34 | Tier 1 | e.g. Ubuntu 22.04, Debian 12, RHEL 9 |
```

- glibc x64 and arm64: Tier 1. musl x64: Tier 2. There is **no** musl arm64
  row (so arm64 musl is not a listed platform).
- "**For production applications, run Node.js on supported platforms only
  (Tier 1 or 2).**" (`BUILDING.md`.)
- The musl row needs "kernel >= 6.12". The kernel is the host's, not the
  image's. server1's kernel is unmeasured.
- The `docker-node` README disagrees with `BUILDING.md`: "`musl` builds for
  `amd64` are listed under support tier "Experimental" ... `musl` builds for
  other architectures, including `arm64`, are not tested before release."
  `BUILDING.md` is the newer owner of the tier table. The README line looks
  stale, but the two sources conflict as written.
- The README on Alpine: "Generally, applications written for Debian (`glibc`)
  will not run under Alpine (`musl`)." Official `node:alpine` ships a musl
  Node build, so Node itself runs. Native addons need musl builds.
- Version pins: `node:26.14.0-*` match `frontend/.node-version` (26.14.0).
  `distroless/nodejs26-debian13` and `chainguard/node:latest` ship **26.15.0**
  (measured above). The distroless tag has only a major (`nodejs26`).
  `cgr.dev/chainguard/node:26.14.0` and `:26` do not exist anonymously:

```
Error response from daemon: failed to resolve reference "cgr.dev/chainguard/node:26.14.0": cgr.dev/chainguard/node:26.14.0: not found
Error response from daemon: failed to resolve reference "cgr.dev/chainguard/node:26": cgr.dev/chainguard/node:26: not found
```

  So "one source for the Node version" (#342 item) cannot hold for those two
  families without a digest bump that moves Node past 26.14.0. Whether
  versioned Chainguard tags exist behind a paid login is unmeasured.
- The front-end prod stage today needs `node_modules` (solid-js,
  `@solidjs/web`, `neosanitize`) beside `dist/`, per `frontend/Dockerfile`.
  That works on any image with Node; no image-specific file is needed.

## 3. Rust target: gnu vs musl

Primary source: Rust "Platform Support" page
(`doc.rust-lang.org/nightly/rustc/platform-support.html`).

```
<code>x86_64-unknown-linux-gnu</code>  64-bit Linux (kernel 3.2+, glibc 2.17+)    [Tier 1 with Host Tools]
<code>x86_64-unknown-linux-musl</code> 64-bit Linux with musl 1.2.5               [Tier 2 with Host Tools]
<code>aarch64-unknown-linux-musl</code> ARM64 Linux with musl 1.2.5              [Tier 2 with Host Tools]
```

The tier is read from the section the row sits under (offsets in the fetched
page: Tier 1 section starts 16174, Tier 2 at 18899; musl rows at 21019 and
23944).

- gnu needs a glibc base at run time (any glibc image in section 1; the
  `x86_64-unknown-linux-gnu` target links glibc dynamically; the binary was
  not built here). The minimum glibc it needs is what the build image
  provides, so build on the same Debian release as the runtime image. Which glibc symbols `web-server`
  needs was not measured (it was not built here).
- `x86_64-unknown-linux-musl` links statically by default. A static binary
  runs on any base, including `scratch`. Whether this repo's dependency tree
  (sqlx, TLS crates, Postgres client) builds for musl without a C toolchain
  was not measured.
- musl allocator cost: not measured and no primary source was quoted. The
  back-end does not set a custom allocator: `grep -rn
  "malloc\|jemalloc\|mimalloc" backend --include=Cargo.toml` returns 0 hits.
  So a musl build would use musl's default allocator.
- Choosing musl for Rust only helps if the base is musl or `scratch`. Node
  on Alpine (musl) pairs with a musl Rust target; Node on Debian/distroless/
  Chainguard (glibc) pairs with the gnu target. A mixed pair is possible but
  was not tested.

## 4. Shell, user, entrypoint

Measured with `docker run --rm --entrypoint /bin/sh <image> -c 'echo
shell-ok'`:

```
node:26.14.0-slim        shell-ok
node:26.14.0-alpine      shell-ok
chainguard/node:latest   shell-ok
gcr.io/distroless/nodejs26-debian13  (no /bin/sh: docker error, no output)
gcr.io/distroless/cc-debian13        (no /bin/sh: docker error, no output)
```

`docker image inspect` `Config`:

```
node:26.14.0-slim        entry=[docker-entrypoint.sh] user=(root)
distroless/nodejs26      entry=[/nodejs/bin/node]     user=0
chainguard/node:latest   entry=[/usr/bin/node]        user=65532
distroless/cc-debian13   entry=[]                     user=0
```

- Distroless has no shell, so the single container cannot run a shell
  entrypoint script. Two processes (Node and `web-server`) need a supervisor
  that is a static binary, or one process that spawns the other. That choice
  is for the entrypoint ticket.
- `chainguard/node:latest` has a shell in the measured image. The "no shell"
  claim often made for Chainguard applies to `-slim` or `glibc-dynamic`
  variants. Not measured here for those.
- The distroless config shows `user=0` (root) in the image metadata. The
  distroless `:nonroot` tags were not measured.

## 5. Digest pinning

All images above were pulled by tag and resolve to the digests in section 1.
The repo policy is "images by digest". Facts:

- `docker pull <name>@sha256:<digest>` works for all four registries (Docker
  Hub, `gcr.io`, `cgr.dev`). The digest in section 1 is the arm64-or-index
  digest `docker image inspect` reports as `RepoDigests[0]`. For a
  multi-arch image the manifest-list digest is the right pin for a build
  that targets both amd64 and arm64. Which of the two `RepoDigests[0]` is
  was not checked per image.
- `distroless` and `chainguard/node:latest` are moving tags. A digest pin
  freezes the CVE set and the Node version until it is bumped by hand or by
  a bot. `node:26.14.0-*` is also a moving tag at the OS layer (the Debian
  and Alpine packages inside it change).
- `frontend/Dockerfile` today: `FROM oven/bun:1.4.5 AS bun` and `FROM
  node:26.14.0-slim AS base`, both tag-only (no `@sha256`).

## 6. License and cost

Only items verifiable above are stated. A full license audit was not done.

- Debian slim, Alpine, distroless: images are pulled with no login; no
  cost seen at pull time.
- Chainguard: `cgr.dev/chainguard/node:latest` pulled with no login. The
  versioned tags (`:26`, `:26.14.0`) returned "not found" anonymously
  (section 2). Whether a paid plan exposes them was not checked against a
  primary source.
- Licenses of the image contents (Apache-2.0 for distroless build files,
  per-package licenses inside): unmeasured. Not quoted from a primary
  source.

## 7. With and without `bun build --compile`

Primary source: Bun `docs/compiler/executables.mdx`.

```
Bun bundles all imported files and packages into the executable, along with a copy of the Bun runtime.
| bun-linux-x64        | Linux | x64   | glibc |
| bun-linux-arm64      | Linux | arm64 | glibc |
| bun-linux-x64-musl   | Linux | x64   | musl  |
| bun-linux-arm64-musl | Linux | arm64 | musl  |
The result is a single file you can deploy anywhere without installing Node.js, Bun, or any dependencies
```

- A compiled binary runs on **Bun**, not Node. The server would move from
  Node 26.14.0 to the Bun runtime. Whether the SolidStart 2 Node server
  output (`dist/server/node.js`) compiles and runs under Bun was **not
  tested** here.
- Measured size of a one-line `console.log("hi")` program, `bun 1.4.5`,
  arm64:

```
-rwxr-xr-x 1 root root 109300728 h-glibc   (--target=bun-linux-arm64)
-rwxr-xr-x 1 root root 101719256 h-musl    (--target=bun-linux-arm64-musl)
```

  So the floor is about 109 MB (glibc) or 102 MB (musl), before app code.
  Docs: "`--trim` removes them [package manager, test runner, type
  checker]" and `bun compile` (`--aot`) shrinks further; neither was
  measured.
- Without Node, the base only needs libc: `distroless/cc-debian13` (54 MB,
  10 High), `chainguard/glibc-dynamic` (15 MB, 0 vuln), `alpine:3.23`
  (14 MB). The estimated image is base plus about 109 MB plus the Rust
  binary (not measured). Compare section 1: `distroless/nodejs26` 257 MB.
  The sum is arithmetic, not a measured image.
- Without `bun --compile`, the image needs a Node base (section 1) plus the
  `node_modules` from `frontend/Dockerfile`.
- Each design leaves a different CVE surface: Node images carry Node's
  bundled deps; a Bun binary carries Bun's. A grype scan of a compiled Bun
  binary was not run.

## 8. Unmeasured items

- amd64 sizes and CVE counts (host was arm64).
- musl allocator speed for `web-server`; whether its dependency tree builds
  for `x86_64-unknown-linux-musl`.
- Whether the SolidStart server runs under `bun --compile`.
- Per-package split of the CVE counts; grype's matching quality for Wolfi.
- Chainguard versioned-tag availability and cost; license audit.
- server1's kernel version (the Node musl Tier 2 row needs >= 6.12).
