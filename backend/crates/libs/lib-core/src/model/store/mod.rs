// region:    --- Modules

pub(in crate::model) mod dbx;

mod pool;
mod sea_sql;

pub use pool::{new_db_pool, Db};
pub(in crate::model) use sea_sql::sea_sql;

// endregion: --- Modules
