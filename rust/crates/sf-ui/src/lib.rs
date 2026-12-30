//! egui/eframe screens, theme, and widgets for the Rust rewrite (GTD-404).

pub mod app;
pub mod calendar;
pub mod goals;
pub mod grid;
pub mod icons;
pub mod season;
pub mod state;
pub mod tasks;
pub mod theme;
pub mod widgets;

pub use app::SfApp;
pub const CRATE_NAME: &str = "sf-ui";
