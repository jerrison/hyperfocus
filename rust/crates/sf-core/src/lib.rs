//! Domain model and local data layer for the Superfocus clone (Rust rewrite).
//!
//! Slice 1 (GTD-403) ports the TypeScript `packages/core` foundation: domain
//! types, the local JSON store (`store.json`), sample data, JSON export/import,
//! and the shared date/id helpers. Data shapes stay compatible with the
//! TypeScript app so an existing `store.json` or export imports unchanged.

#[macro_use]
mod macros;

pub mod collection;
pub mod data_transfer;
pub mod date;
pub mod domain;
pub mod error;
pub mod ids;
pub mod json_file_storage;
pub mod persisted;
pub mod seasons;
pub mod seed;
pub mod storage;
pub mod store;
pub mod tracking;
pub mod validation;

pub use collection::*;
pub use data_transfer::*;
pub use date::*;
pub use domain::*;
pub use error::*;
pub use ids::*;
pub use json_file_storage::*;
pub use persisted::*;
pub use seasons::*;
pub use seed::*;
pub use storage::*;
pub use store::*;
pub use tracking::*;
pub use validation::Validate;

pub const CRATE_NAME: &str = "sf-core";
