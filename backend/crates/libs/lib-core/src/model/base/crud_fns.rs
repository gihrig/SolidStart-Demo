use crate::ctx::Ctx;
use crate::model::base::{
	apply_hygiene, prep_fields_for_create, prep_fields_for_update, Access,
	CommonIden, DbBmc, PublicProjection, LIST_LIMIT_DEFAULT, LIST_LIMIT_MAX,
};
use crate::model::store::sea_sql;
use crate::model::ModelManager;
use crate::model::{Error, Result};
use modql::field::HasSeaFields;
use modql::filter::{FilterGroups, ListOptions};
use sea_query::{Condition, Expr, ExprTrait, PostgresQueryBuilder, Query};
use sea_query_sqlx::SqlxBinder;
use sqlx::postgres::PgRow;
use sqlx::FromRow;
use sqlx::Row;

/// Resolve the row-scoping predicate for `MC` at this `access`, centralizing
/// the root bypass: the root context (`user_id == 0`) is the system identity
/// used for seeding and internal calls and is never scoped. Every other caller
/// gets the entity's `access_scope` hook (which may still be `None`).
fn scope_cond<MC: DbBmc>(ctx: &Ctx, access: Access) -> Option<Condition> {
	if ctx.user_id() == 0 {
		None
	} else {
		MC::access_scope(ctx, access)
	}
}

pub async fn create<MC, E>(ctx: &Ctx, mm: &ModelManager, data: E) -> Result<i64>
where
	MC: DbBmc,
	E: HasSeaFields,
{
	let user_id = ctx.user_id();

	// -- Extract fields (name / sea-query value expression)
	let fields = data.not_none_sea_fields();
	// -- Write-path hygiene: normalize/trim and reject bad free-text input.
	let mut fields = apply_hygiene::<MC>(fields)?;
	prep_fields_for_create::<MC>(&mut fields, user_id);

	// -- Build query
	let (columns, sea_values) = fields.for_sea_insert();
	let mut query = Query::insert();
	query
		.into_table(MC::table_ref())
		.columns(columns)
		.values(sea_values)?
		.returning(Query::returning().columns([CommonIden::Id]));

	// -- Exec query
	let (sql, values) = query.build_sqlx(PostgresQueryBuilder);
	let sqlx_query = sqlx::query_as_with::<_, (i64,), _>(sea_sql(sql), values);
	// NOTE: For now, we will use the _txn for all create.
	//       We could have a with_txn as function argument if perf is an issue (it should not be)
	let (id,) = mm.dbx().fetch_one(sqlx_query).await?;

	Ok(id)
}

pub async fn create_many<MC, E>(
	ctx: &Ctx,
	mm: &ModelManager,
	data: Vec<E>,
) -> Result<Vec<i64>>
where
	MC: DbBmc,
	E: HasSeaFields,
{
	let user_id = ctx.user_id();
	let mut ids = Vec::with_capacity(data.len());

	// Prepare insert query
	let mut query = Query::insert();

	for item in data {
		let fields = item.not_none_sea_fields();
		let mut fields = apply_hygiene::<MC>(fields)?;
		prep_fields_for_create::<MC>(&mut fields, user_id);
		let (columns, sea_values) = fields.for_sea_insert();

		// Append values for each item
		query
			.into_table(MC::table_ref())
			.columns(columns.clone())
			.values(sea_values)?;
	}

	query.returning(Query::returning().columns([CommonIden::Id]));

	// Execute query
	let (sql, values) = query.build_sqlx(PostgresQueryBuilder);
	let sqlx_query = sqlx::query_as_with::<_, (i64,), _>(sea_sql(sql), values);

	let rows = mm.dbx().fetch_all(sqlx_query).await?;

	for row in rows {
		let (id,): (i64,) = row;
		ids.push(id);
	}

	Ok(ids)
}

pub async fn get<MC, E>(ctx: &Ctx, mm: &ModelManager, id: i64) -> Result<E>
where
	MC: DbBmc,
	E: for<'r> FromRow<'r, PgRow> + Unpin + Send,
	E: HasSeaFields,
{
	get_scoped::<MC, E>(ctx, mm, id, Access::Read).await
}

/// Read one row under the **Write** scope (#126): only a caller who may write
/// the row reads it, and any other caller gets `EntityNotFound`, as from
/// [`update`] or [`delete`]. An owner-scoped read, such as the stored text for
/// an edit form, uses it.
pub async fn get_writable<MC, E>(ctx: &Ctx, mm: &ModelManager, id: i64) -> Result<E>
where
	MC: DbBmc,
	E: for<'r> FromRow<'r, PgRow> + Unpin + Send,
	E: HasSeaFields,
{
	get_scoped::<MC, E>(ctx, mm, id, Access::Write).await
}

async fn get_scoped<MC, E>(
	ctx: &Ctx,
	mm: &ModelManager,
	id: i64,
	access: Access,
) -> Result<E>
where
	MC: DbBmc,
	E: for<'r> FromRow<'r, PgRow> + Unpin + Send,
	E: HasSeaFields,
{
	// -- Build query
	let mut query = Query::select();
	query
		.from(MC::table_ref())
		.columns(E::sea_column_refs())
		.cond_where(Expr::col(CommonIden::Id).eq(id));

	// -- Row-scope at this `access`; a non-matching scope yields no row.
	if let Some(scope) = scope_cond::<MC>(ctx, access) {
		query.cond_where(scope);
	}

	// -- Exec query
	let (sql, values) = query.build_sqlx(PostgresQueryBuilder);
	let sqlx_query = sqlx::query_as_with::<_, E, _>(sea_sql(sql), values);
	let entity =
		mm.dbx()
			.fetch_optional(sqlx_query)
			.await?
			.ok_or(Error::EntityNotFound {
				entity: MC::TABLE,
				id,
			})?;

	Ok(entity)
}

pub async fn first<MC, E, F>(
	ctx: &Ctx,
	mm: &ModelManager,
	filter: Option<F>,
	list_options: Option<ListOptions>,
) -> Result<Option<E>>
where
	MC: DbBmc,
	F: Into<FilterGroups>,
	E: for<'r> FromRow<'r, PgRow> + Unpin + Send,
	E: HasSeaFields,
{
	let list_options = match list_options {
		Some(mut list_options) => {
			// Reset the offset/limit
			list_options.offset = None;
			list_options.limit = Some(1);

			// Don't change order_bys if not empty,
			// otherwise, set it to id (creation asc order)
			list_options.order_bys =
				list_options.order_bys.or_else(|| Some("id".into()));

			list_options
		}
		None => ListOptions {
			limit: Some(1),
			offset: None,
			order_bys: Some("id".into()), // default id asc
		},
	};

	list::<MC, E, F>(ctx, mm, filter, Some(list_options))
		.await
		.map(|item| item.into_iter().next())
}

pub async fn list<MC, E, F>(
	ctx: &Ctx,
	mm: &ModelManager,
	filter: Option<F>,
	list_options: Option<ListOptions>,
) -> Result<Vec<E>>
where
	MC: DbBmc,
	F: Into<FilterGroups>,
	E: for<'r> FromRow<'r, PgRow> + Unpin + Send,
	E: HasSeaFields,
{
	// -- Build the query
	let mut query = Query::select();
	query.from(MC::table_ref()).columns(E::sea_column_refs());

	// condition from filter
	if let Some(filter) = filter {
		let filters: FilterGroups = filter.into();
		let cond: Condition = filters.try_into()?;
		query.cond_where(cond);
	}
	// -- Row-scope (owner ∪ public), ANDed with any filter above.
	if let Some(scope) = scope_cond::<MC>(ctx, Access::Read) {
		query.cond_where(scope);
	}
	// list options
	let list_options = compute_list_options(list_options)?;
	list_options.apply_to_sea_query(&mut query);

	// -- Execute the query
	let (sql, values) = query.build_sqlx(PostgresQueryBuilder);

	let sqlx_query = sqlx::query_as_with::<_, E, _>(sea_sql(sql), values);
	let entities = mm.dbx().fetch_all(sqlx_query).await?;

	Ok(entities)
}

/// List an entity as its **public projection** (ADR-0021). Identical to [`list`]
/// but the row type `P` must implement [`PublicProjection`], so the full
/// audit-bearing entity row can never be served from a public read by mistake:
/// `list_public::<CategoryBmc, Category, _>` does not compile — only
/// `CategoryPublic` (audit-free) satisfies the bound. `P: HasSeaFields` selects
/// exactly the projection's columns, so the audit columns are never queried.
pub async fn list_public<MC, P, F>(
	ctx: &Ctx,
	mm: &ModelManager,
	filter: Option<F>,
	list_options: Option<ListOptions>,
) -> Result<Vec<P>>
where
	MC: DbBmc,
	F: Into<FilterGroups>,
	P: PublicProjection,
	P: for<'r> FromRow<'r, PgRow> + Unpin + Send,
	P: HasSeaFields,
{
	list::<MC, P, F>(ctx, mm, filter, list_options).await
}

/// Reject an unknown parent row as a client error before a child write or read
/// (#123): when no `MC` row with this `id` is readable by `ctx`, return a
/// `Validation` error on `field` with `reason` (400), never a foreign-key failure
/// or a silent empty result. The read scope applies, as in [`get`].
pub async fn require_exists<MC>(
	ctx: &Ctx,
	mm: &ModelManager,
	id: i64,
	field: &str,
	reason: &str,
) -> Result<()>
where
	MC: DbBmc,
{
	let mut query = Query::select();
	query
		.from(MC::table_ref())
		.column(CommonIden::Id)
		.cond_where(Expr::col(CommonIden::Id).eq(id));
	if let Some(scope) = scope_cond::<MC>(ctx, Access::Read) {
		query.cond_where(scope);
	}

	let (sql, values) = query.build_sqlx(PostgresQueryBuilder);
	let sqlx_query = sqlx::query_as_with::<_, (i64,), _>(sea_sql(sql), values);
	if mm.dbx().fetch_optional(sqlx_query).await?.is_none() {
		return Err(Error::Validation {
			field: field.to_string(),
			reason: reason.to_string(),
		});
	}

	Ok(())
}

pub async fn count<MC, F>(
	ctx: &Ctx,
	mm: &ModelManager,
	filter: Option<F>,
) -> Result<i64>
where
	MC: DbBmc,
	F: Into<FilterGroups>,
{
	let db = mm.dbx().db();
	// -- Build the query
	let mut query = Query::select()
		.from(MC::table_ref())
		.expr(Expr::col(sea_query::Asterisk).count())
		.to_owned();

	// condition from filter
	if let Some(filter) = filter {
		let filters: FilterGroups = filter.into();
		let cond: Condition = filters.try_into()?;
		query.cond_where(cond);
	}
	// -- Row-scope (owner ∪ public), ANDed with any filter above.
	if let Some(scope) = scope_cond::<MC>(ctx, Access::Read) {
		query.cond_where(scope);
	}

	let (sql, values) = query.build_sqlx(PostgresQueryBuilder);

	let result = sqlx::query_with(sea_sql(sql), values)
		.fetch_one(db)
		.await
		.map_err(|_| Error::CountFail)?;

	let count: i64 = result.try_get("count").map_err(|_| Error::CountFail)?;

	Ok(count)
}

/// The `Validation` error of an update that names no field to change (#187):
/// without it, the update succeeds and only moves `mtime`.
pub fn no_field_to_change() -> Error {
	Error::Validation {
		field: "data".to_string(),
		reason: "no field to change".to_string(),
	}
}

pub async fn update<MC, E>(
	ctx: &Ctx,
	mm: &ModelManager,
	id: i64,
	data: E,
) -> Result<()>
where
	MC: DbBmc,
	E: HasSeaFields,
{
	update_where::<MC, E>(ctx, mm, id, data, None).await
}

/// [`update`] with an extra condition ANDed into the `WHERE` (#187), such as
/// the Caption lock. A row that fails it updates 0 rows, so the result is
/// `EntityNotFound`, as for a row out of scope; the caller picks a finer error.
pub async fn update_where<MC, E>(
	ctx: &Ctx,
	mm: &ModelManager,
	id: i64,
	data: E,
	extra: Option<Condition>,
) -> Result<()>
where
	MC: DbBmc,
	E: HasSeaFields,
{
	// -- Prep Fields
	let fields = data.not_none_sea_fields();
	// -- Write-path hygiene: normalize/trim and reject bad free-text input.
	let mut fields = apply_hygiene::<MC>(fields)?;
	prep_fields_for_update::<MC>(&mut fields, ctx.user_id());

	// -- Build query
	let fields = fields.for_sea_update();
	let mut query = Query::update();
	query
		.table(MC::table_ref())
		.values(fields)
		.cond_where(Expr::col(CommonIden::Id).eq(id));

	// -- Row-scope (owner-only); a non-matching scope updates 0 rows.
	if let Some(scope) = scope_cond::<MC>(ctx, Access::Write) {
		query.cond_where(scope);
	}
	if let Some(extra) = extra {
		query.cond_where(extra);
	}

	// -- Execute query
	let (sql, values) = query.build_sqlx(PostgresQueryBuilder);
	let sqlx_query = sqlx::query_with(sea_sql(sql), values);
	let count = mm.dbx().execute(sqlx_query).await?;

	// -- Check result
	if count == 0 {
		Err(Error::EntityNotFound {
			entity: MC::TABLE,
			id,
		})
	} else {
		Ok(())
	}
}

pub async fn delete<MC>(ctx: &Ctx, mm: &ModelManager, id: i64) -> Result<()>
where
	MC: DbBmc,
{
	// -- Build query
	let mut query = Query::delete();
	query
		.from_table(MC::table_ref())
		.cond_where(Expr::col(CommonIden::Id).eq(id));

	// -- Row-scope (owner-only); a non-matching scope deletes 0 rows.
	if let Some(scope) = scope_cond::<MC>(ctx, Access::Write) {
		query.cond_where(scope);
	}

	// -- Execute query
	let (sql, values) = query.build_sqlx(PostgresQueryBuilder);
	let sqlx_query = sqlx::query_with(sea_sql(sql), values);
	let count = mm.dbx().execute(sqlx_query).await?;

	// -- Check result
	if count == 0 {
		Err(Error::EntityNotFound {
			entity: MC::TABLE,
			id,
		})
	} else {
		Ok(())
	}
}

pub async fn delete_many<MC>(
	ctx: &Ctx,
	mm: &ModelManager,
	ids: Vec<i64>,
) -> Result<u64>
where
	MC: DbBmc,
{
	if ids.is_empty() {
		return Ok(0);
	}

	// -- Atomicity: under the owner Write scope a mixed-ownership id set scopes
	//    out the non-owned ids, so the DELETE removes fewer rows than requested.
	//    Without a transaction the owned ids would be deleted while the count
	//    mismatch below still reports failure (a partial delete masked as an
	//    error). Run on a txn Dbx so a mismatch rolls the whole delete back. (#90)
	let mm = mm.new_with_txn()?;
	mm.dbx().begin_txn().await?;

	// -- Build query
	let mut query = Query::delete();
	query
		.from_table(MC::table_ref())
		.cond_where(Expr::col(CommonIden::Id).is_in(ids.clone()));

	// -- Row-scope (owner-only); scoped-out ids delete 0 rows and the count
	//    mismatch below rolls back and surfaces as EntityNotFound.
	if let Some(scope) = scope_cond::<MC>(ctx, Access::Write) {
		query.cond_where(scope);
	}

	// -- Execute query
	let (sql, values) = query.build_sqlx(PostgresQueryBuilder);
	let sqlx_query = sqlx::query_with(sea_sql(sql), values);
	let result = mm.dbx().execute(sqlx_query).await?;

	// -- Check result
	if result as usize != ids.len() {
		mm.dbx().rollback_txn().await?; // nothing deleted
		Err(Error::EntityNotFound {
			entity: MC::TABLE,
			id: 0, // Using 0 because multiple IDs could be not found, you may want to improve error handling here
		})
	} else {
		mm.dbx().commit_txn().await?;
		Ok(result)
	}
}

pub fn compute_list_options(
	list_options: Option<ListOptions>,
) -> Result<ListOptions> {
	if let Some(mut list_options) = list_options {
		// Validate the limit.
		if let Some(limit) = list_options.limit {
			if limit > LIST_LIMIT_MAX {
				return Err(Error::ListLimitOverMax {
					max: LIST_LIMIT_MAX,
					actual: limit,
				});
			}
		}
		// Set the default limit if no limit
		else {
			list_options.limit = Some(LIST_LIMIT_DEFAULT);
		}
		Ok(list_options)
	}
	// When None, return default
	else {
		Ok(ListOptions {
			limit: Some(LIST_LIMIT_DEFAULT),
			offset: None,
			order_bys: Some("id".into()),
		})
	}
}
