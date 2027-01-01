//! egui/eframe screens, theme, and widgets for the Rust rewrite (GTD-404).

pub mod app;
pub mod audio;
pub mod blocking;
pub mod calendar;
pub mod coach;
pub mod focus;
pub mod goals;
pub mod grid;
pub mod icons;
pub mod journal;
pub mod season;
pub mod shield;
pub mod state;
pub mod tasks;
pub mod theme;
pub mod widgets;
pub mod windows;

pub use app::SfApp;
pub const CRATE_NAME: &str = "sf-ui";
