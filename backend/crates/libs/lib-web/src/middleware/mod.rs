//! Axum middleware (`mw_` in names): functions that run on each request,
//! before or after its handler. See GLOSSARY.md "Middleware".

pub mod mw_auth;
pub mod mw_req_stamp;
pub mod mw_res_map;
