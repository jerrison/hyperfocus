//! Desktop shell for the Rust rewrite: windows, tray, shortcuts, blocking,
//! and the helper bridge (GTD-404+).
//!
//! Slice 1 (GTD-403) only establishes the workspace crate.

fn main() {
    println!(
        "sf-desktop {} (workspace stub; {} and {} linked)",
        env!("CARGO_PKG_VERSION"),
        sf_core::CRATE_NAME,
        sf_ui::CRATE_NAME
    );
}
