# Research: rust-landlock (wayfinder #372, ticket #374)

Subject: <https://github.com/landlock-lsm/rust-landlock>. Researched 2026-12-12
against the repo's `main` and crate `landlock` 0.4.8, and this repo at commit
`3bd7266037e5defb074d382701a0c97400c5e13d`. Facts only; the adopt or reject
decision is ticket #383.

## What it is

A safe Rust wrapper over the Landlock system calls. The README says:

> This Rust crate provides a safe abstraction for the Landlock system calls along with some helpers.

`Cargo.toml` of the crate: `version = "0.4.8"`, `license = "MIT OR Apache-2.0"`,
`rust-version = "1.77"`. Dependencies: `enumflags2 = "0.7"`, `libc = "0.2.186"`,
`thiserror = "2.0"`. It defines no optional features. Landlock is a Linux
kernel feature, so the crate does nothing useful on other OSes.

Landlock is a self-restriction: the process restricts itself, and its children
inherit the rules. No root is needed. Source: kernel doc
<https://docs.kernel.org/userspace-api/landlock.html>.

## 1. What would Landlock restrict in `web-server`?

Landlock restricts the process that applies it: filesystem access by path
hierarchy, and TCP bind and connect by port. It does not replace container
isolation; it limits what a compromised `web-server` could do inside the
container.

What the kernel doc says it can restrict:

- Filesystem (ABI 1+): `LANDLOCK_ACCESS_FS_EXECUTE`, `WRITE_FILE`, `READ_FILE`,
  `READ_DIR`, `REMOVE_DIR`, `REMOVE_FILE`, `MAKE_*` (char, dir, reg, sock, fifo,
  block, sym). `REFER` (ABI 2), `TRUNCATE` (ABI 3), `IOCTL_DEV` (ABI 5).
- TCP (ABI 4): `LANDLOCK_ACCESS_NET_BIND_TCP` (local port) and
  `LANDLOCK_ACCESS_NET_CONNECT_TCP` (remote port).
- UDP (ABI 10): bind and connect/send.
- Scopes (ABI 6): abstract UNIX sockets and signals.

What the kernel doc says it does not restrict (limitations):

> Sandboxed threads cannot modify filesystem topology via `mount()` or `pivot_root()`. `chroot()` is not denied.

and `chdir`, `stat`, `flock`, `chmod`, `chown`, `setxattr`, `utime`, `fcntl`,
`access` are listed as not yet restrictable. Files opened before enforcement
stay usable. Network rules match ports only, not IP addresses.

Thread scope. The crate doc says:

> By default `landlock_restrict_self()` only restricts the calling thread.

The server uses `#[tokio::main]` with the `full` feature (multi-thread runtime):

```
backend/crates/services/web-server/src/main.rs:20  #[tokio::main]
backend/crates/services/web-server/Cargo.toml      tokio = { workspace = true, features = ["full"] }
backend/Cargo.toml:77                              tokio = { version = "1.54.1", features = ["full"] }
```

So the rules must be applied before the runtime spawns worker threads (new
threads inherit), or use the crate's `all_threads()` (kernel ABI 8, Linux 7.0)
which "atomically enforce[s] the configuration on every thread of the process".
`#[tokio::main]` creates workers before `main` runs, so a call inside `main`
needs `all_threads()` or a manual runtime built after restriction. (Inference
from the two quotes above; not tested.)

## 2. Paths and ports `web-server` needs

Read from the code, current state.

### Ports

Listen (bind TCP):

```
backend/crates/services/web-server/src/main.rs:49
	let listener = TcpListener::bind("127.0.0.1:8080").await.unwrap();
```

Port 8080, hard coded. The edge sends `/api/*` and `/ws` here:

```
Caddyfile:22-27
	handle /api/* {
		reverse_proxy localhost:8080
	}
	handle /ws {
		reverse_proxy localhost:8080
	}
```

Connect (TCP): PostgreSQL only. The URL comes from the environment, so the
port is known only at runtime:

```
backend/crates/libs/lib-core/src/config.rs:26
			DB_URL: get_env("SERVICE_DB_URL")?,
backend/crates/libs/lib-core/src/model/store/pool.rs:13
		.connect(&core_config().DB_URL)
```

The dev value is `SERVICE_DB_URL="postgres://app_user:dev_only_pwd@localhost/app_db"`
(`backend/.cargo/config.toml`), no port in the URL, so the default 5432. A
deployed URL may name another host and port, so the Landlock rule must be
built from the parsed `SERVICE_DB_URL` (or a separate env var).

No other outbound network use was found. A search of `backend/crates` and
`backend/Cargo.toml` for `reqwest`, `TcpStream`, `UdpSocket`, `tls`,
`std::process`, `tokio::process` returned no hit. `sqlx` is built without a
TLS feature:

```
backend/Cargo.toml:74
sqlx = { version = "0.9.1", features = ["postgres", "runtime-tokio", "uuid"] }
```

DNS for a DB host name: TCP/UDP to port 53 is a connect to a remote port.
Name resolution through libc reads `/etc/resolv.conf`, `/etc/hosts`,
`/etc/nsswitch.conf` (general glibc behavior; not checked against the chosen
base image). A musl or IP-literal setup changes this. Landlock TCP connect
rules cover ABI 4+, UDP rules only ABI 10 (Linux 7.2), so on kernels before 7.2
DNS over UDP is not restricted by Landlock.

### Filesystem

Read the static folder (front-end assets, fallback route):

```
backend/crates/services/web-server/src/config.rs:21
			WEB_FOLDER: get_env("SERVICE_WEB_FOLDER")?,
backend/crates/services/web-server/src/app.rs:44
		.fallback_service(routes_static::serve_dir(&web_config().WEB_FOLDER))
backend/crates/libs/lib-web/src/routes/routes_static.rs:13
	any_service(ServeDir::new(web_folder).not_found_service(handle_404.into_service()))
```

The dev value is `SERVICE_WEB_FOLDER="web-folder/"`, with the comment "In
deployed images, probably use absolute path." (`backend/.cargo/config.toml`).
Needs read of that directory tree (`READ_FILE`, `READ_DIR`). Per the map, the
edge routes non-API paths to the front-end, so this folder may be unused in
the image; that is for the packaging tickets.

Dev DB init, runs on every start today:

```
backend/crates/services/web-server/src/main.rs:34
	_dev_utils::init_dev().await;
backend/crates/libs/lib-core/src/_dev_utils/dev_db.rs:19
const SQL_DIR: &str = "sql/dev_initial";
backend/crates/libs/lib-core/src/_dev_utils/dev_db.rs:40
	let current_dir = std::env::current_dir().unwrap();
backend/crates/libs/lib-core/src/_dev_utils/dev_db.rs:58
	let mut paths: Vec<PathBuf> = fs::read_dir(sql_dir)?
backend/crates/libs/lib-core/src/_dev_utils/dev_db.rs:101
	let content = fs::read_to_string(file)?;
```

Reads `sql/dev_initial/*.sql` under the current directory (or three levels up
from a `crates` path). It also connects with hard coded dev credentials:

```
backend/crates/libs/lib-core/src/_dev_utils/dev_db.rs:14
const PG_DEV_POSTGRES_URL: &str = "postgres://postgres:welcome@localhost/postgres";
```

So today the binary also needs read access to `sql/dev_initial/` and
connect to `localhost:5432`. If the data-at-start ticket removes
`init_dev()` from deployed starts, these rules go away. No write access to the
filesystem was found: the search for `File::create`, `tokio::fs`, `temp_dir`
returned no hit. Logging goes through `tracing_subscriber::fmt()` (stdout).

Also needed by any process: the executable itself and its shared libraries
(`EXECUTE`/`READ_FILE`) if dynamically linked, which the packaging tickets
decide (musl/static changes this).

Summary of an allow list for the current code:

| Kind    | Target                         | Access                    |
|---------|--------------------------------|---------------------------|
| bind    | TCP 8080                       | `BIND_TCP`                |
| connect | TCP DB port (default 5432)     | `CONNECT_TCP`             |
| fs      | `SERVICE_WEB_FOLDER` tree      | read file, read dir       |
| fs      | `sql/dev_initial/` (dev init)  | read file, read dir       |
| fs      | `/etc/resolv.conf`, `/etc/hosts` (if a host name is used) | read file |
| fs      | binary and libs                | read, execute             |

## 3. How much code does it add?

Not measured; no prototype was built. The API shape, from the crate docs and
`examples/sandboxer.rs`:

```rust
let mut ruleset = Ruleset::default().handle_access(AccessFs::from_all(abi))?;
let mut ruleset_created = ruleset
    .create()?
    .add_rules(PathEnv::new(ENV_FS_RO_NAME, AccessFs::from_read(abi))?.iter())?
    .add_rules(PathEnv::new(ENV_FS_RW_NAME, AccessFs::from_all(abi))?.iter())?;
let status = ruleset_created
    .set_compatibility(CompatLevel::HardRequirement)
    .log_new_exec(force_log)?
    .set_compatibility(CompatLevel::BestEffort)
    .restrict_self()
    .expect("Failed to enforce ruleset");
```

(quoted from the sandboxer example). The crate also has `PathBeneath` (file
hierarchy rule) and `NetPort` (port rule). A rule set for the table above is
one `Ruleset` chain with about five `add_rule` calls, plus parsing the DB port
from `SERVICE_DB_URL`, plus a status check. That is an estimate of tens of
lines in one new module; it is not a measurement.

Costs besides lines of code:

- One new direct dependency (`landlock`), with 3 transitive crates
  (`enumflags2`, `libc`, `thiserror`). The repo has a cargo-deny gate and a
  pin-everything policy, so the license (MIT OR Apache-2.0) and the lockfile
  entry go through `cgs deny` (not run here).
- Rule paths must track the image layout. A path missing at start makes the
  `PathBeneath::new` open fail, which the code must handle.
- A test that proves the restriction works needs a Linux kernel with Landlock
  (CI `ubuntu-latest` is Linux; macOS dev machines cannot run it, since the
  crate wraps Linux syscalls).

## 4. Kernel versions

From the crate's `ABI` enum (`src/compat.rs`):

| ABI | Linux | Adds (kernel doc)                   |
|-----|-------|-------------------------------------|
| V1  | 5.13  | base filesystem rights              |
| V2  | 5.19  | `FS_REFER`                          |
| V3  | 6.2   | `FS_TRUNCATE`                       |
| V4  | 6.7   | TCP bind and connect rules          |
| V5  | 6.10  | `FS_IOCTL_DEV`                      |
| V6  | 6.12  | scope: abstract UNIX sockets, signals |
| V7  | 6.15  | audit logging control               |
| V8  | 7.0   | `RESTRICT_SELF_TSYNC` (all threads) |
| V9  | 7.1   | `FS_RESOLVE_UNIX` (pathname sockets)|
| V10 | 7.2   | UDP rules                           |

The crate doc says its features are "available as of Linux 7.2" (ABI v10).
For this server: filesystem rules need Linux 5.13+. TCP port rules need 6.7+.
Multi-thread enforcement through `all_threads()` needs 7.0+; on older kernels
the restriction can instead be applied before worker threads start.

### How to check server1

The kernel doc gives these checks (run on the host; containers share the host
kernel):

- Version of the ABI: `landlock_create_ruleset(NULL, 0, LANDLOCK_CREATE_RULESET_VERSION)`;
  "A negative return means Landlock is unavailable."
- Build and boot: `CONFIG_SECURITY_LANDLOCK=y` and `landlock` in `CONFIG_LSM`;
  otherwise boot with `lsm=landlock,[...]`.
- Log: `dmesg | grep landlock || journalctl -kb -g landlock`. A working system
  logs "landlock: Up and running."

Also useful, not taken from the sources above and not verified: `uname -r`
(compare with the table), and `cat /sys/kernel/security/lsm` (lists active
LSMs). The crate gives the same answer from inside the process:
`restrict_self()` returns a status that shows the enforced level (section 6).

Server1's kernel is not known; this research did not log in to it.

## 5. Container runtime support

Landlock is a kernel feature, so a container sees what the host kernel has.
The question for a runtime is whether its syscall filter blocks the three
Landlock syscalls. Checked the default seccomp profiles (fetched 2026-12-12):

- Docker (moby) `seccomp/default.json`: `landlock_add_rule`,
  `landlock_create_ruleset`, `landlock_restrict_self` are in the first
  `SCMP_ACT_ALLOW` group, with no `args`, `includes` or capability
  conditions. The profile's `defaultAction` is `SCMP_ACT_ERRNO`, so before they
  were listed the calls would fail.
- Podman (containers/common) `pkg/seccomp/seccomp.json`: the same three names
  are in an `SCMP_ACT_ALLOW` entry with empty `args` and `includes`.

Both profiles are the current `main` of each project. An older Docker or
Podman release may ship an older profile without these names; the profile
version of the server1 runtime was not checked. A custom seccomp profile, or
`--security-opt seccomp=unconfined` changes this.

The crate sets `PR_SET_NO_NEW_PRIVS` by default:

> RestrictSelf::apply() enforces PR_SET_NO_NEW_PRIVS by default.

(code comment in `src/lib.rs` tests) and the doc says "This `prctl(2)` call is
never ignored". A container started with `no-new-privileges` is unaffected.
Setuid binaries in the process tree stop working after restriction.

Not checked: other runtimes (containerd without Docker, CRI-O, gVisor),
AppArmor or SELinux interplay, Cloudflare tunnel (not involved at runtime).

## 6. What happens on a kernel without Landlock?

Detection in the crate (private `LandlockStatus::current()`):

- `EOPNOTSUPP` maps to `LandlockStatus::NotEnabled`: "Landlock is supported but not enabled (`EOPNOTSUPP`)."
- Any other negative return maps to `LandlockStatus::NotImplemented`: "not built into the running kernel: `ENOSYS`".

The default compatibility level is `BestEffort`:

> Takes into account the build requests if they are supported by the running system, or silently ignores them otherwise. Never returns a compatibility error.

So with defaults, on a kernel without Landlock the server starts and runs
unrestricted. `restrict_self()` still returns `Ok`, with a status whose
`ruleset` is `RulesetStatus::NotEnforced`:

```
FullyEnforced      All requested restrictions are enforced.
PartiallyEnforced  Some requested restrictions are enforced, following a best-effort approach.
NotEnforced        The running system doesn't support Landlock or a subset of the requested Landlock features.
```

The same applies in part: a kernel with Landlock ABI 1 to 3 and a TCP rule in
the set yields `PartiallyEnforced` (filesystem enforced, TCP rule dropped).
`CompatLevel::HardRequirement` makes unsupported features an error instead, so
the process can refuse to start. The sandboxer example does that check:

```rust
    if status.ruleset == RulesetStatus::NotEnforced {
        bail!("The ruleset cannot be enforced at all");
    }
```

The code, not the crate, then chooses between warn-and-run and fail-closed.
The kernel doc adds `EAFNOSUPPORT` when a network rule is added on a kernel
without `CONFIG_INET`; it "can safely be ignored".

## Sources

- Kernel doc: <https://docs.kernel.org/userspace-api/landlock.html>
- Crate docs: <https://docs.rs/landlock/latest/landlock/> and repo
  `src/compat.rs`, `src/lib.rs`, `src/ruleset.rs`, `examples/sandboxer.rs`,
  `Cargo.toml` on `main` of <https://github.com/landlock-lsm/rust-landlock>
- Docker profile: <https://github.com/moby/profiles/blob/main/seccomp/default.json>
- Podman profile: <https://github.com/containers/common/blob/main/pkg/seccomp/seccomp.json>
- This repo at `3bd7266`, files quoted inline above.
