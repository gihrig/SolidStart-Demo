# Coding standards - Back-end

The shared rules are in the root `CODING_STANDARDS.md`. The rules below apply
to the back-end only. Paths are relative to `backend/`.

Short names in the code:

- A Bmc (Backend Model Controller) holds the SQL and rules for one entity,
  such as `PostBmc`.
- `ctx` is a `Ctx`: the id of the User who makes the request.
- `mm` is a `ModelManager`: the model's handle to the database.
- `mw` starts the name of an Axum middleware: a function that runs on each
  request.
- `ws` is the WebSocket that carries each Feed to the browser.

The root `GLOSSARY.md` defines these names in full. It also defines the domain
words, such as Post, Feed and poke.

## Return a `Result`, do not panic

A panic is allowed in a test, and in startup before the server takes its first
request. Everywhere else, return a `Result` and let `?` carry the error up. A
`Result` reaches the client as a typed error. A panic does not. The config
loaders panic at startup on purpose:

```rust
CoreConfig::load_from_env().unwrap_or_else(|ex| {
	panic!("FATAL - WHILE LOADING CONF - Cause: {ex:?}")
```

## Check user text on the write path

Each Bmc that stores free text declares `hygiene_rules`: one `FieldHygiene`
for each field, with its `max_len` and `required` flag. `base` applies them on
each create and update. A C0 or C1 control character, a zero-width or
bidi-override character, or an over-cap value fails with `Error::Validation`
(ADR-0019). Tab, newline and the joiners ZWJ and ZWNJ are allowed.

## Authorization goes through `access_scope`

A Bmc that needs a row scope returns it from `DbBmc::access_scope`
(ADR-0014). An RPC handler does not compare `owner_id` itself. A scope miss
is `EntityNotFound`, never "forbidden". So a caller learns nothing about ids
it cannot see.

## An RPC handler calls a Bmc, not SQL

A handler in `crates/services/web-server/src/web/rpcs/` unpacks the params,
calls the Bmc and builds the result. The SQL and the entity rules live in
`crates/libs/lib-core/src/model/`.
`create_post` shows the shape:

```rust
let id = PostBmc::create(&ctx, &mm, data).await?;
```

A query in the handler splits the entity's rules across two crates. The
model tests then stop covering it.

## A public read returns a public projection

A read on `/api/rpc-public` returns a type that implements `PublicProjection`,
such as `PostView` (ADR-0021). It never carries the actor ids (`cid`, `mid`).
It carries a time (`ctime`, `mtime`) only when the UI shows that time, as
`CommentView` does.

## Related writes run in one transaction

Two writes that must both land, or neither, run in one transaction.
`PostBmc::create` writes the Post and its Category links this way:

```rust
let mm = mm.new_with_txn()?;
mm.dbx().begin_txn().await?;
let post_id = base::create::<Self, _>(ctx, &mm, post_c).await?;
insert_category_links(ctx, &mm, post_id, &category_ids).await?;
mm.dbx().commit_txn().await?;
```

## Cap every list query

A list has a bound. If a request sends no limit, `base` applies
`LIST_LIMIT_DEFAULT` (1000). A limit over `LIST_LIMIT_MAX` (5000) fails with
`ListLimitOverMax`. A list query outside `base` applies the same caps.
Paging is #176.

## A delete is a hard delete

A delete is a hard delete. The database cascades it to every row under it,
other Users' rows too (ADR-0032). The model does not mark a row deleted, and
does not delete the rows under it itself.

## A write pokes its feed on commit

A mutation returns `PokedRpcResult`. It can build one only from the receipt
of its own feed's poke (ADR-0016). The poke fires after the write commits,
before the re-get. The compiler checks the receipt. The reviewer checks the
order.

## Test through the Bmc or the router, against real Postgres

A model test calls the Bmc with a real `ModelManager`, as
`test_get_post_assembles_view` does. An HTTP test drives the shared `app()`
router with `axum-test`, as `test_web_login_rpc_logoff_ok` does. Do not mock
the database or a Bmc. A test with such a mock passes when the SQL is wrong.

## A secret stays in the config

A secret comes from the environment through a config struct: `CoreConfig`,
`AuthConfig` or `WebConfig`. It never goes into a log, an error the client
sees, or a TS binding. The keys in `.cargo/config.toml` are for localhost dev
only.

## Rules the tools enforce

These tools check the back-end. ADR-0035 says when each tool runs and whether
it blocks. `cgs check` runs rustfmt and clippy locally.

| Rule                                | Tool            | Config                                 |
| ----------------------------------- | --------------- | -------------------------------------- |
| No `unsafe` code                    | rustc           | `Cargo.toml`: `unsafe_code = "forbid"` |
| Each clippy lint passes             | clippy          | `all = "warn"`, run with `-D warnings` |
| `result_large_err` is allowed       | clippy          | `Cargo.toml` override                  |
| `uninlined_format_args` is allowed  | clippy          | `Cargo.toml` override                  |
| A test does not assert `is_ok()`    | clippy          | `assertions_on_result_states`          |
| An `#[ignore]` gives a reason       | clippy          | `ignore_without_reason`                |
| Tabs (2 columns), width 100         | stable rustfmt  | `rustfmt.toml`; ADR-0036               |
| No advisory, unmaintained or yanked | `cgs audit`     | `--deny warnings`; `.cargo/audit.toml` |
| Each license is on the allow list   | `cgs deny`      | `deny.toml` `[licenses] allow`         |
| No wildcard version                 | `cgs deny`      | `deny.toml`: `wildcards = "deny"`      |
| Crates come from crates.io only     | `cgs deny`      | `unknown-registry`, `unknown-git` deny |
| Committed bindings match the types  | bindings-drift  | `cargo test export_bindings` + diff    |
| The release binary lists its crates | cargo-auditable | `cgs auditable`                        |

Report-only: `cargo-udeps`, `cargo-geiger`, `cargo-fallow` and `cargo-mutants`.
They report and do not block.
