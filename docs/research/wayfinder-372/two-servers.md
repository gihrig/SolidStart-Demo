# Research: two servers, one container (wayfinder #372, ticket #377)

Researched 2026-12-12. Facts only. The choice is ticket #385.

Question: how can one container start, watch and stop the back-end
(`web-server`, port 8080) and the SolidStart 2 SSR Node server (port 3000)?
Options: shell entrypoint, tini/dumb-init, s6-overlay, supervisord, small Rust
launcher.

## 1. Where the repo stands today

Back-end start-up and listen, `backend/crates/services/web-server/src/main.rs`:

```rust
	// -- TODO: Development setup
	_dev_utils::init_dev().await;
```

```rust
	let listener = TcpListener::bind("127.0.0.1:8080").await.unwrap();
	info!("{:<12} - {:?}\n", "LISTENING", listener.local_addr());
	axum::serve(listener, routes_all.into_make_service())
		.await
		.unwrap();
```

- The back-end does NOT handle SIGTERM gracefully today. `axum::serve(...)`
  has no `.with_graceful_shutdown(...)`, and `main.rs` has no `tokio::signal`
  (a grep of `web-server/src` for `signal` and `graceful` found nothing).
  As PID 1 or as a child, SIGTERM falls to the default action: the process
  ends at once, with no drain of in-flight requests. As a non-PID-1 child the
  default action applies; as PID 1 the kernel ignores a signal with no
  handler (see section 2), so SIGTERM would do nothing.
- The listener binds `127.0.0.1:8080`. Inside the container this suits the
  SSR calls to `http://localhost:8080`. A reach from outside the container
  (the edge, or a published port) would not work. Not in this ticket's scope;
  noted for the edge-contract ticket.
- The back-end has no health route. A grep of `app.rs` for `health` and
  `ready` found nothing. Routes there are `/api/login`, `/api/rpc`,
  `/api/rpc-public`, `/api/logoff`.
- `axum` is `0.8.9`, `tokio` is `1.54.1` with `features = ["full"]`
  (`backend/Cargo.toml`). axum docs for the hook:
  > Prepares a server to handle graceful shutdown when the provided future completes.

  (<https://docs.rs/axum/latest/axum/serve/struct.Serve.html>, method
  `with_graceful_shutdown`.) The docs example leaves the future as
  `async fn shutdown_signal() { // ... }`.
- Front-end image today (`frontend/Dockerfile`): `FROM node:26.14.0-slim`,
  `EXPOSE 3000`, `CMD ["node", "dist/server/node.js"]`. That base has a shell.

## 2. Docker facts that apply to every option

Source: Dockerfile reference, `docker run` reference, "Start containers
automatically", "Run multiple processes in a container".

- Docker's own guidance:
  > It's best practice to separate areas of concern by using one service per container.

  For more than one process it names two ways: a wrapper script ("Put all of
  your commands in a wrapper script, complete with testing and debugging
  information.") or `supervisord` ("Then you start `supervisord`, which manages
  your processes for you."). The page warns that the wrapper approach
  "doesn't handle "reaping" (stopping) child processes gracefully when the
  container exits."
  (<https://docs.docker.com/engine/containers/multi-service_container/>)
- Exec form vs shell form (<https://docs.docker.com/reference/dockerfile/>):
  > the executable will not be the container's `PID 1`, and will not receive Unix signals.

  That is said of the shell form of ENTRYPOINT (`/bin/sh -c`). Exec form is
  "the preferred form".
- `docker stop` sends `SIGTERM` by default; `STOPSIGNAL` changes it:
  > The default is `SIGTERM` if not defined.

  After the timeout: "If the container does not exit after the timeout
  elapses, it's forcibly killed with a `SIGKILL` signal." The default timeout
  is "10 seconds for Linux containers". (`docker run` reference.)
- `--init` (also Compose `init: true`) adds an init as PID 1:
  > Run an init inside the container that forwards signals and reaps processes

  So any option that does not itself reap or forward can be paired with
  `--init` at run time. That moves the pin to the host's Docker, not the image.
- Restart policy (<https://docs.docker.com/engine/containers/start-containers-automatically/>):
  - `on-failure`: "Restart the container if it exits due to an error, which
    manifests as a non-zero exit code." It "only prompts a restart if the
    container exits with a failure". A clean exit 0 is NOT restarted.
  - `always`: "Always restart the container if it stops."
  - `unless-stopped`: like `always`, but not restarted after a manual stop,
    "even after Docker daemon restarts".
  - "A restart policy only takes effect after a container starts
    successfully", meaning "up for at least 10 seconds".
  - So when one server dies the container must exit, and with
    `on-failure` it must exit non-zero.
- HEALTHCHECK (<https://docs.docker.com/reference/dockerfile/>):
  options and defaults `--interval=30s`, `--timeout=30s`, `--start-period=0s`,
  `--start-interval=5s`, `--retries=3`. Exit codes: "0: success", "1:
  unhealthy", "2: reserved - don't use this exit code". "There can only be
  one `HEALTHCHECK` instruction in a Dockerfile." The CMD form runs a command
  inside the container, so the image needs a binary that can make an HTTP
  request (no `curl` in distroless; the Node binary or a small static probe
  could serve; not tested here). A health status marks the container
  "unhealthy"; the docs reviewed do not say Docker restarts an unhealthy
  container by itself.
- Kernel rule behind PID 1 (general Linux behavior; not fetched from a
  primary doc in this session): PID 1 gets no default signal actions, so a
  PID 1 without a SIGTERM handler ignores SIGTERM until `docker stop` sends
  SIGKILL. All options below that act as PID 1 install handlers.

## 3. Option by option

### 3.1 Shell entrypoint (wrapper script)

- Signals: none by default. The script must `trap` TERM and forward to both
  children. Docker's page above warns that a wrapper "doesn't handle
  "reaping" ... gracefully". With `exec` of the last server only that server
  receives signals; the other is orphaned.
- Zombie reaping: only if the script (or a `--init`) waits on children.
- One server dies: only if the script waits for either child and exits with
  a non-zero code. POSIX `wait` has no "first of several" form; bash's
  `wait -n` does (not verified in a primary doc here; also not verified for
  busybox ash).
- Start order: the script sequence plus a poll of port 8080 (needs a tool in
  the image that can open a socket or make a request).
- Health check: separate; the script adds none.
- Needs a shell in the image: yes. Not possible on distroless without the
  `:debug` variant. Distroless README:
  > "do not contain package managers, shells or any other programs you would expect to find in a standard Linux distribution"

  and "The `:debug` image set for each language provides a busybox shell to
  enter." (<https://github.com/GoogleContainerTools/distroless>). The debug
  image is for debugging, per the README.
- Size and pin: none added. The script lives in the repo.

### 3.2 tini

Source: <https://github.com/krallin/tini> README, release `v0.19.0`
(2020-04-19, the latest release; tag object commit
`de40ad007797e0dcd8b7126f27bb87401d224240`).

- What it is: spawns "a single child" and, in the README's words, waits for it
  "all the while reaping zombies and performing signal forwarding."
- Signals: forwarded to the child. "By default, Tini only kills its
  immediate child process." `-g` (or `TINI_KILL_PROCESS_GROUP`) signals the
  child's process group.
- Zombie reaping: yes, as PID 1. `-s` registers tini as a subreaper when it is
  not PID 1 (Linux 3.4 or newer).
- One server dies: tini watches ONE child. When it exits, "Tini exits as well,
  with the exit code of the child process." It does not watch two servers by
  itself; the child must be a wrapper/launcher (shell script or Rust
  launcher) that starts both and exits when either dies. `-e N` maps one exit
  code to 0 (for example `-e 143`).
- Start order, health check: not provided.
- Shell needed: no. It is a static C binary; the child can be anything.
- Size (release assets): `tini-static-muslc-amd64` 43,808 bytes;
  `tini-amd64` 24,064 bytes; `tini-static-amd64` 870,496 bytes. The README
  says "in the 10KB range", and the static build "< 1M".
- Pin: release assets ship `.sha256sum` and `.asc` signature files. The
  README's own example uses `ENV TINI_VERSION v0.19.0`. Distro packages exist
  (`apk add tini`, `apt-get install tini`). Docker also bundles it for
  `--init` (README: "Docker 1.13 or later includes Tini").
- Last release 2020; no newer release exists.

### 3.3 dumb-init

Source: <https://github.com/Yelp/dumb-init> README, release `v1.2.5`
(2021-02-02, the latest release; tag object commit
`89c1502b9d40b5cb4a844498b14d74ba1dd559bf`).

- Signals: it proxies signals. By default it "creates a session rooted at the
  child" and "sends signals to the entire process group". `--single-child`
  (or `DUMB_INIT_SETSID=0`) sends them to the direct child only.
- Zombie reaping: yes, as PID 1.
- One server dies: same model as tini, one child. If the main process dies,
  dumb-init exits too, "taking care to clean up any other processes that
  might still remain." The child must be the wrapper/launcher.
- Start order, health check: not provided.
- Shell needed: no.
- Size: "When statically compiled with musl the binary size is around 20KB."
- Pin: release binaries by tag (the README example downloads
  `dumb-init_1.2.5_x86_64`). Checksum files not checked in this session.
- Last release 2021.

### 3.4 s6-overlay

Source: <https://github.com/just-containers/s6-overlay> README, release
`v3.2.3.2` (2026-07-16, the latest release).

- Role: a full init and supervisor as PID 1 (`/init`), not just a reaper.
- Signals: README: "By default, when you perform for instance a `docker
  stop`, a TERM signal will be sent to the container's pid 1." s6 then stops
  services in reverse order. `S6_KILL_GRACETIME` (default 3000 ms) is the wait
  before KILL at the end of the shutdown.
- Zombie reaping: yes (it is the init).
- One server dies: a plain longrun service is restarted by s6 by default. To
  stop the container, "the `/run/s6/basedir/bin/halt` command must be
  invoked", from the service's `finish` script, which sets the exit code
  by writing to `/run/s6-linux-init-container-results/exitcode`. Also:
  > If a service is so important that the container needs to stop when it dies, we really recommend running it as the CMD.

  When the CMD exits, the container stops. So one server can be the CMD and the
  other a supervised service.
- Start order: `dependencies.d`: "if *B* depends on *A*, then *A* will start
  first, then *B* will start when *A* is ready." Readiness needs a
  notification file or a check script. `S6_CMD_WAIT_FOR_SERVICES` makes the
  CMD wait for services to be ready.
- Health check: not provided; Docker HEALTHCHECK is separate.
- `S6_BEHAVIOUR_IF_STAGE2_FAILS`: default 0, "Continue silently even if a
  script has failed". Values of 2 or more stop the container on failure.
- Shell needed: service `run` files can be any executable; the docs say `up`
  files are "not shell scripts, but single command lines interpreted by
  execlineb", and the overlay brings its own execline/s6 binaries. The examples
  use `#!/bin/sh`, so a shell is needed only if the scripts use one.
- Non-root: "As of version 3.2.3.2, s6-overlay has limited support for running
  as a user other than `root`", and `fix-attrs` and `logutil-service` are
  unlikely to work. Read-only root filesystem: set `S6_READ_ONLY_ROOT=1`
  (copies its writes into a tmpfs on `/run`).
- Size (release assets): `s6-overlay-x86_64.tar.xz` 730,216 bytes,
  `s6-overlay-noarch.tar.xz` 7,128 bytes, `s6-overlay-symlinks-noarch.tar.xz`
  272 bytes. README: "about 120 kB" of scripts and "about 5.7 MB" of x86_64
  binaries when unpacked.
- Pin: each tarball has a `.sha256` asset; the README example downloads it and
  runs `sha256sum -c`.
- Release cadence: active (2026 release).

### 3.5 supervisord

Source: <https://github.com/Supervisor/supervisor> docs (`configuration.rst`).
Latest tag in the repo: `4.3.0`. The repo has no GitHub release objects (the
releases API returns 404); the project distributes through PyPI.

- Needs Python in the image (general fact; not part of the docs excerpts
  fetched here). The Node and Rust images have none of it by default.
- Signals: `stopsignal` default TERM, per program. `stopwaitsecs` default 10:
  "The number of seconds to wait for the OS to return a SIGCHLD", then
  SIGKILL. `stopasgroup` and `killasgroup` default false. supervisord run in
  the foreground needs `nodaemon=true` ("If true, supervisord will start in
  the foreground instead of daemonizing", default false). Its handling of
  SIGTERM sent to itself is not covered in the pages fetched.
- Zombie reaping: not covered in the pages fetched. supervisord reaps its own
  children; orphans are not addressed in the docs read.
- One server dies: `autorestart` default `unexpected`; "Specifies if
  supervisord should automatically restart a process if it exits when it is
  in the RUNNING state." The configuration docs describe no option that
  makes supervisord itself exit when a program dies: a failed program goes
  to FATAL ("before giving up and putting the process into" FATAL, per
  `startretries`) and supervisord keeps running. The usual way to exit is an
  event listener on process-state events; the listener is a separate program
  (`[eventlistener:x]` section). Not tested here.
- Start order: `priority` only: "Lower priorities indicate programs that
  start first and shut down last". No readiness wait; the docs describe no
  dependency mechanism. `startsecs` (default 1) sets how long a program must
  stay up to count as started.
- Health check: not provided.
- Size, pin: PyPI package; pin by version and hash; Python runtime adds tens of
  MB (not measured).

### 3.6 Small Rust launcher

No primary source is needed for the concept, but no doc was fetched for this
section; the points below describe what the std/tokio APIs permit and were not
measured.

- Signals: the launcher can install a SIGTERM/SIGINT handler (`tokio::signal`
  or `libc`) and forward the signal to each child, then wait for both.
- Zombie reaping: it can `wait` on its children. Reaping orphaned
  grandchildren needs subreaper or PID 1 duties (`PR_SET_CHILD_SUBREAPER`
  via `libc`, or run under tini/`--init`).
- One server dies: it can wait for the first exit, signal the other, wait with
  a deadline, then exit non-zero. The policy is code the project owns.
- Start order: it can poll `127.0.0.1:8080` (TCP connect) before it starts
  Node, with no shell and no `curl`.
- Health check: it can also act as the HEALTHCHECK probe (a second
  subcommand), so the image needs no `curl`.
- Shell needed: no. A static musl binary runs on distroless `static`.
- Size: a stripped static Rust binary is typically a few hundred KB to a few
  MB (not measured here). It adds a crate or workspace member to build, test
  and pin (`Cargo.lock`; this repo already pins Cargo deps and runs
  `cargo audit` / `cargo deny`).
- Pin: covered by the repo's existing Cargo lockfile and gates.

## 4. Summary matrix

| Option          | Fwd SIGTERM to both   | Reaps zombies  | Exit when one dies     | Start order        | Needs shell   |
| --------------- | --------------------- | -------------- | ---------------------- | ------------------ | ------------- |
| Shell script    | only with own trap    | only if waits  | only with own code     | own code           | yes           |
| tini            | to ONE child (-g: group) | yes         | exits when child exits | none               | no            |
| dumb-init       | to ONE child or group | yes            | exits when child exits | none               | no            |
| s6-overlay      | yes, ordered stop     | yes            | halt in `finish`, or CMD | `dependencies.d` + readiness | no (scripts may) |
| supervisord     | per program `stopsignal` | not documented in pages read | no documented option; event listener | `priority` only | no; needs Python |
| Rust launcher   | own code              | own code       | own code               | own code           | no            |

tini and dumb-init each supervise one child, so each still needs a wrapper
(shell script or Rust launcher) that owns the two servers.

## 5. Open points that touch other tickets

- The back-end needs a graceful-shutdown hook for any option to stop it
  cleanly (section 1). Without it, a stop ends the process at once.
- `init_dev()` runs on every start and rebuilds the DB (map note); data-at-start
  ticket.
- A back-end health route does not exist; the health-check ticket and the
  edge-contract ticket decide where a probe points.
- Bind address `127.0.0.1:8080` suits SSR-to-back-end calls inside one
  container only.
