use sqlx::AssertSqlSafe;

/// Mark a SQL string from sea-query's `build_sqlx` as safe for sqlx 0.9,
/// whose `query*` functions take only a `SqlSafeStr` (#354).
///
/// Audit: `build_sqlx` binds every value as a `$n` parameter, so no value
/// is in the string. sea-query quotes every identifier, so a column name
/// from request input (a modql filter or order-by) cannot break out.
/// Raw SQL text (`Expr::cust`, `Func::cust`) is not quoted: give it only
/// fixed strings from code.
///
/// Pass only the `sql` half of a `build_sqlx` result. Never pass a string
/// from `to_string` (values inlined) or from `format!`.
pub(in crate::model) fn sea_sql(sql: String) -> AssertSqlSafe<String> {
	AssertSqlSafe(sql)
}
