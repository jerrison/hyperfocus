//! Domain model and local data layer for the Superfocus clone (Rust rewrite).
//!
//! Slice 1 (GTD-403) ports the TypeScript `packages/core` foundation: domain
//! types, the local JSON store (`store.json`), sample data, JSON export/import,
//! and the shared date/id helpers. Data shapes stay compatible with the
//! TypeScript app so an existing `store.json` or export imports unchanged.

pub const CRATE_NAME: &str = "sf-core";
