use crate::ctx::Ctx;
use crate::model::base::{self, prep_fields_for_update, DbBmc, PublicProjection};
use crate::model::modql_utils::time_to_sea_value;
use crate::model::store::sea_sql;
use crate::model::ModelManager;
use crate::model::{Error, Result};
use lib_auth::pwd::{self, ContentToHash};
use modql::field::{Fields, HasSeaFields, SeaField, SeaFields};
use modql::filter::{
	FilterNodes, ListOptions, OpValsInt64, OpValsString, OpValsValue,
};
use sea_query::{Alias, Expr, ExprTrait, Iden, PostgresQueryBuilder, Query};
use sea_query_sqlx::SqlxBinder;
use serde::{Deserialize, Serialize};
use sqlx::postgres::PgRow;
use sqlx::FromRow;
use ts_rs::TS;
use uuid::Uuid;

// region:    --- User Types
#[derive(
	Clone, Debug, sqlx::Type, derive_more::Display, Deserialize, Serialize, TS,
)]
#[sqlx(type_name = "user_typ")]
#[ts(export, export_to = "UserTyp.d.ts")]
pub enum UserTyp {
	Sys,
	User,
}
impl From<UserTyp> for sea_query::Value {
	fn from(val: UserTyp) -> Self {
		val.to_string().into()
	}
}

#[derive(Clone, Fields, FromRow, Debug, Serialize, TS)]
#[ts(export, export_to = "User.d.ts")]
pub struct User {
	pub id: i64,
	pub username: String,
	pub typ: UserTyp,

	// Persisted avatar URL (#117). Nullable: the system Users (root, demo1) carry
	// none, while the seeded author Users do. The author snapshot on a Post reads
	// it (see `AuthorRef`).
	pub avatar_url: Option<String>,
}

/// The **author snapshot** a content entity carries: the owning User's public
/// identity — `id`, display `name` (the `username`), and `avatar_url`. It is the
/// author half of a `PostView` (and, later, `CaptionView` / `CommentView`), so a
/// consumer renders authorship without a second read.
///
/// A public projection (ADR-0021): it carries no audit columns. `name` is the
/// User's `username`; the query aliases it so a rename of the wire field does not
/// touch the column.
#[derive(Debug, Clone, FromRow, Serialize, TS)]
#[ts(export, export_to = "AuthorRef.d.ts")]
pub struct AuthorRef {
	pub id: i64,
	pub name: String,
	pub avatar_url: Option<String>,
}

impl PublicProjection for AuthorRef {}

impl AuthorRef {
	/// The snapshot for an owner whose user row is missing: the bare id with
	/// an empty name and no avatar.
	pub fn unknown(id: i64) -> Self {
		Self {
			id,
			name: String::new(),
			avatar_url: None,
		}
	}
}

#[derive(Deserialize)]
pub struct UserForCreate {
	pub username: String,
	pub pwd_clear: String,
}

#[derive(Fields)]
pub struct UserForInsert {
	pub username: String,
}

#[derive(Clone, FromRow, Fields, Debug)]
pub struct UserForLogin {
	pub id: i64,
	pub username: String,

	// -- pwd and token info
	pub pwd: Option<String>, // encrypted, #_scheme_id_#....
	pub pwd_salt: Uuid,
	pub token_salt: Uuid,
}

#[derive(Clone, FromRow, Fields, Debug)]
pub struct UserForAuth {
	pub id: i64,
	pub username: String,

	// -- token info
	pub token_salt: Uuid,
}

/// Marker trait
pub trait UserBy: HasSeaFields + for<'r> FromRow<'r, PgRow> + Unpin + Send {}

impl UserBy for User {}
impl UserBy for UserForLogin {}
impl UserBy for UserForAuth {}

// Note: Since the entity properties Iden will be given by modql
//       UserIden does not have to be exhaustive, but just have the columns
//       we use in our specific code.
#[derive(Iden)]
enum UserIden {
	Id,
	Username,
	Pwd,
	AvatarUrl,
}

#[derive(FilterNodes, Deserialize, Default, Debug)]
pub struct UserFilter {
	pub id: Option<OpValsInt64>,

	pub username: Option<OpValsString>,

	pub cid: Option<OpValsInt64>,
	#[modql(to_sea_value_fn = "time_to_sea_value")]
	pub ctime: Option<OpValsValue>,
	pub mid: Option<OpValsInt64>,
	#[modql(to_sea_value_fn = "time_to_sea_value")]
	pub mtime: Option<OpValsValue>,
}

// endregion: --- User Types

// region:    --- UserBmc

pub struct UserBmc;

impl DbBmc for UserBmc {
	const TABLE: &'static str = "user";

	/// An unsafe `avatar_url` is rejected on write (ADR-0019).
	fn url_fields() -> &'static [&'static str] {
		&["avatar_url"]
	}
}

impl UserBmc {
	pub async fn create(
		ctx: &Ctx,
		mm: &ModelManager,
		user_c: UserForCreate,
	) -> Result<i64> {
		let UserForCreate {
			username,
			pwd_clear,
		} = user_c;

		// -- Create the user row
		let user_fi = UserForInsert {
			username: username.to_string(),
		};

		// Start the transaction
		let mm = mm.new_with_txn()?;

		mm.dbx().begin_txn().await?;

		let user_id = base::create::<Self, _>(ctx, &mm, user_fi).await.map_err(
			|model_error| {
				Error::resolve_unique_violation(
					model_error,
					Some(|table: &str, constraint: &str| {
						if table == "user" && constraint.contains("username") {
							Some(Error::UserAlreadyExists { username })
						} else {
							None // Error::UniqueViolation will be created by resolve_unique_violation
						}
					}),
				)
			},
		)?;

		// -- Update the database
		Self::update_pwd(ctx, &mm, user_id, &pwd_clear).await?;

		// Commit the transaction
		mm.dbx().commit_txn().await?;

		Ok(user_id)
	}

	pub async fn get<E>(ctx: &Ctx, mm: &ModelManager, id: i64) -> Result<E>
	where
		E: UserBy,
	{
		base::get::<Self, _>(ctx, mm, id).await
	}

	pub async fn first_by_username<E>(
		_ctx: &Ctx,
		mm: &ModelManager,
		username: &str,
	) -> Result<Option<E>>
	where
		E: UserBy,
	{
		// -- Build query
		let mut query = Query::select();
		query
			.from(Self::table_ref())
			.columns(E::sea_idens())
			.and_where(Expr::col(UserIden::Username).eq(username));

		// -- Execute query
		let (sql, values) = query.build_sqlx(PostgresQueryBuilder);

		let sqlx_query = sqlx::query_as_with::<_, E, _>(sea_sql(sql), values);
		let entity = mm.dbx().fetch_optional(sqlx_query).await?;

		Ok(entity)
	}

	pub async fn list(
		ctx: &Ctx,
		mm: &ModelManager,
		filter: Option<Vec<UserFilter>>,
		list_options: Option<ListOptions>,
	) -> Result<Vec<User>> {
		base::list::<Self, _, _>(ctx, mm, filter, list_options).await
	}

	/// Batch-resolve the author snapshots for a set of owner ids (#117). One
	/// `WHERE id IN (...)` read, portable across the Postgres/Turso seam
	/// (ADR-0012) — never one query per author. Returns an `AuthorRef` per found
	/// id, in no guaranteed order; the caller keys them by `id`. An empty id set
	/// makes no query. `name` is the User's `username`, aliased in the SELECT so
	/// the wire field name is decoupled from the column.
	pub async fn author_refs_by_ids(
		_ctx: &Ctx,
		mm: &ModelManager,
		ids: &[i64],
	) -> Result<Vec<AuthorRef>> {
		if ids.is_empty() {
			return Ok(Vec::new());
		}

		// -- Build query
		let mut query = Query::select();
		query
			.from(Self::table_ref())
			.column(UserIden::Id)
			.expr_as(Expr::col(UserIden::Username), Alias::new("name"))
			.column(UserIden::AvatarUrl)
			.and_where(Expr::col(UserIden::Id).is_in(ids.iter().copied()));

		// -- Execute query
		let (sql, values) = query.build_sqlx(PostgresQueryBuilder);
		let sqlx_query =
			sqlx::query_as_with::<_, AuthorRef, _>(sea_sql(sql), values);
		let refs = mm.dbx().fetch_all(sqlx_query).await?;

		Ok(refs)
	}

	/// The current User's **profile** (#119): the `ctx` User's author snapshot,
	/// which the nav avatar reads. A ctx with no User row is `EntityNotFound`.
	pub async fn get_profile(ctx: &Ctx, mm: &ModelManager) -> Result<AuthorRef> {
		let id = ctx.user_id();
		Self::author_refs_by_ids(ctx, mm, &[id]).await?.pop().ok_or(
			Error::EntityNotFound {
				entity: Self::TABLE,
				id,
			},
		)
	}

	pub async fn update_pwd(
		ctx: &Ctx,
		mm: &ModelManager,
		id: i64,
		pwd_clear: &str,
	) -> Result<()> {
		// -- Prep password
		let user: UserForLogin = Self::get(ctx, mm, id).await?;
		let pwd = pwd::hash_pwd(ContentToHash {
			content: pwd_clear.to_string(),
			salt: user.pwd_salt,
		})
		.await?;

		// -- Prep the data
		let mut fields = SeaFields::new(vec![SeaField::new(UserIden::Pwd, pwd)]);
		prep_fields_for_update::<Self>(&mut fields, ctx.user_id());

		// -- Build query
		let fields = fields.for_sea_update();
		let mut query = Query::update();
		query
			.table(Self::table_ref())
			.values(fields)
			.and_where(Expr::col(UserIden::Id).eq(id));

		// -- Exec query
		let (sql, values) = query.build_sqlx(PostgresQueryBuilder);
		let sqlx_query = sqlx::query_with(sea_sql(sql), values);
		let _count = mm.dbx().execute(sqlx_query).await?;

		Ok(())
	}

	/// TODO: For User, deletion will require a soft-delete approach:
	///       - Set `deleted: true`.
	///       - Change `username` to "DELETED-_user_id_".
	///       - Clear any other UUIDs or PII (Personally Identifiable Information).
	///       - The automatically set `mid`/`mtime` will record who performed the deletion.
	///       - It's likely necessary to record this action in a `um_change_log` (a user management change audit table).
	///       - Remove or clean up any user-specific assets (messages, etc.).
	pub async fn delete(ctx: &Ctx, mm: &ModelManager, id: i64) -> Result<()> {
		base::delete::<Self>(ctx, mm, id).await
	}
}

// endregion: --- UserBmc

// region:    --- Tests

#[cfg(test)]
mod tests {
	pub type Result<T> = core::result::Result<T, Error>;
	pub type Error = Box<dyn std::error::Error>; // For tests.

	use super::*;
	use crate::_dev_utils;
	use serial_test::serial;

	#[serial]
	#[tokio::test]
	async fn test_create_ok() -> Result<()> {
		// -- Setup & Fixtures
		let mm = _dev_utils::init_test().await;
		let ctx = Ctx::root_ctx();
		let fx_username = "test_create_ok-user-01";
		let fx_pwd_clear = "test_create_ok pwd 01";

		// -- Exec
		let user_id = UserBmc::create(
			&ctx,
			&mm,
			UserForCreate {
				username: fx_username.to_string(),
				pwd_clear: fx_pwd_clear.to_string(),
			},
		)
		.await?;

		// -- Check
		let user: UserForLogin = UserBmc::get(&ctx, &mm, user_id).await?;
		assert_eq!(user.username, fx_username);

		// -- Clean
		UserBmc::delete(&ctx, &mm, user_id).await?;

		Ok(())
	}

	/// A username has at most 32 characters (#203): 32 pass, 33 fail.
	#[serial]
	#[tokio::test]
	async fn test_create_username_max_32() -> Result<()> {
		// -- Setup & Fixtures
		let mm = _dev_utils::init_test().await;
		let ctx = Ctx::root_ctx();
		let fx_username_32 = "test_create_username_max_32-0032";
		let fx_username_33 = "test_create_username_max_32-00033";
		assert_eq!(fx_username_32.len(), 32);
		assert_eq!(fx_username_33.len(), 33);

		// -- Exec & Check: 32 characters pass.
		let user_id = UserBmc::create(
			&ctx,
			&mm,
			UserForCreate {
				username: fx_username_32.to_string(),
				pwd_clear: "welcome".to_string(),
			},
		)
		.await?;
		let user: UserForLogin = UserBmc::get(&ctx, &mm, user_id).await?;
		assert_eq!(user.username, fx_username_32);

		// -- Exec & Check: 33 characters fail.
		let res = UserBmc::create(
			&ctx,
			&mm,
			UserForCreate {
				username: fx_username_33.to_string(),
				pwd_clear: "welcome".to_string(),
			},
		)
		.await;
		assert!(res.is_err(), "a 33-character username must fail");

		// -- Clean
		UserBmc::delete(&ctx, &mm, user_id).await?;

		Ok(())
	}

	#[serial]
	#[tokio::test]
	async fn test_first_ok_demo1() -> Result<()> {
		// -- Setup & Fixtures
		let mm = _dev_utils::init_test().await;
		let ctx = Ctx::root_ctx();
		let fx_username = "demo1";

		// -- Exec
		let user: User = UserBmc::first_by_username(&ctx, &mm, fx_username)
			.await?
			.ok_or("Should have user 'demo1'")?;

		// -- Check
		assert_eq!(user.username, fx_username);

		Ok(())
	}

	/// The profile is the current User's author snapshot (seeded author Lisa).
	#[serial]
	#[tokio::test]
	async fn test_get_profile_ok() -> Result<()> {
		// -- Setup & Fixtures
		let mm = _dev_utils::init_test().await;
		let ctx = Ctx::new(1)?; // the seeded author User "Lisa"

		// -- Exec
		let profile = UserBmc::get_profile(&ctx, &mm).await?;

		// -- Check
		assert_eq!(profile.id, 1);
		assert_eq!(profile.name, "Lisa");
		assert_eq!(
			profile.avatar_url.as_deref(),
			Some("https://img.icons8.com/doodle/96/null/lisa-simpson.png")
		);

		Ok(())
	}

	/// A ctx whose User does not exist has no profile: `EntityNotFound`.
	#[serial]
	#[tokio::test]
	async fn test_get_profile_unknown_user_not_found() -> Result<()> {
		// -- Setup & Fixtures
		let mm = _dev_utils::init_test().await;
		let ctx = Ctx::new(999_999)?;

		// -- Exec
		let res = UserBmc::get_profile(&ctx, &mm).await;

		// -- Check
		assert!(
			matches!(
				&res,
				Err(crate::model::Error::EntityNotFound {
					entity: "user",
					id: 999_999
				})
			),
			"got {res:?}"
		);

		Ok(())
	}

	/// An unsafe `avatar_url` is rejected by the shared write path, and the
	/// stored value is unchanged. No RPC writes the avatar yet, so this drives
	/// the `base::update` path every future avatar write goes through.
	#[serial]
	#[tokio::test]
	async fn test_avatar_url_unsafe_rejected() -> Result<()> {
		#[derive(Fields)]
		struct AvatarForUpdate {
			avatar_url: Option<String>,
		}

		// -- Setup & Fixtures
		let mm = _dev_utils::init_test().await;
		let ctx = Ctx::root_ctx();

		// -- Exec
		let res = base::update::<UserBmc, _>(
			&ctx,
			&mm,
			1,
			AvatarForUpdate {
				avatar_url: Some("javascript:alert(1)".to_string()),
			},
		)
		.await;

		// -- Check
		assert!(
			matches!(&res, Err(crate::model::Error::Validation { field, reason })
				if field == "avatar_url" && reason.contains("unsafe URL")),
			"got {res:?}"
		);
		let user: User = UserBmc::get(&ctx, &mm, 1).await?;
		assert_eq!(
			user.avatar_url.as_deref(),
			Some("https://img.icons8.com/doodle/96/null/lisa-simpson.png")
		);

		Ok(())
	}
}

// endregion: --- Tests
