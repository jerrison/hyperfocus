//! Domain model and local data layer for the Superfocus clone (Rust rewrite).
//!
//! Slice 1 (GTD-403) ports the TypeScript `packages/core` foundation: domain
//! types, the local JSON store (`store.json`), sample data, JSON export/import,
//! and the shared date/id helpers. Data shapes stay compatible with the
//! TypeScript app so an existing `store.json` or export imports unchanged.

#[macro_use]
mod macros;

pub mod block_editing;
pub mod blocking;
pub mod blocking_store;
pub mod braindump;
pub mod coach;
pub mod compass;
pub mod budget;
pub mod clock;
pub mod collection;
pub mod data_transfer;
pub mod date;
pub mod desktop;
pub mod domain;
pub mod error;
pub mod focus;
pub mod focus_score;
pub mod focus_store;
pub mod ids;
pub mod json_file_storage;
pub mod journal;
pub mod journal_import;
pub mod kickoff;
pub mod loops;
pub mod mobile_intent;
pub mod music;
pub mod persisted;
pub mod provider;
pub mod recurrence;
pub mod reports;
pub mod seasons;
pub mod reminders;
pub mod seed;
pub mod spotlight;
pub mod storage;
pub mod store;
pub mod stats;
pub mod synth;
pub mod tasks;
pub mod top_thing;
pub mod tracking;
pub mod undo;
pub mod validation;
pub mod websites;
pub mod workspace;

pub use block_editing::*;
pub use blocking::*;
pub use braindump::*;
pub use budget::*;
pub use coach::*;
pub use compass::*;
pub use clock::*;
pub use collection::*;
pub use data_transfer::*;
pub use date::*;
pub use desktop::*;
pub use domain::*;
pub use error::*;
pub use focus::*;
pub use focus_score::*;
pub use focus_store::*;
pub use ids::*;
pub use json_file_storage::*;
pub use journal::*;
pub use journal_import::*;
pub use kickoff::*;
pub use loops::*;
pub use music::*;
pub use persisted::*;
pub use provider::*;
pub use recurrence::*;
pub use reports::*;
pub use seasons::*;
pub use reminders::*;
pub use seed::*;
pub use spotlight::*;
pub use storage::*;
pub use store::*;
pub use stats::*;
pub use synth::*;
pub use tasks::*;
pub use top_thing::*;
pub use tracking::*;
pub use undo::*;
pub use validation::Validate;
pub use websites::*;
pub use workspace::*;

pub const CRATE_NAME: &str = "sf-core";
