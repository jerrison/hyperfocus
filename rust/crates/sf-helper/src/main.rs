//! Rust port of the macOS `sffocuswatch` helper (GTD-406+).
//!
//! Slice 1 (GTD-403) only establishes the workspace crate.

fn main() {
    println!("sf-helper {}", env!("CARGO_PKG_VERSION"));
}
