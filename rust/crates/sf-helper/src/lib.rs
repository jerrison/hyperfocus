//! Rust port of the macOS `sffocuswatch` helper (GTD-406).
//!
//! The crate keeps argument parsing, privacy rules, shield policy, dry-run
//! contract reports and frame listing pure so they can be tested without
//! touching the screen or other apps. The `mac` module holds the objc2
//! implementations that talk to AppKit, CoreGraphics, AVFoundation and
//! CoreVideo.

pub mod args;
pub mod contract;
pub mod frames;
pub mod policy;
pub mod privacy;

#[cfg(target_os = "macos")]
pub mod mac;

pub const HELPER_VERSION: &str = "1.1.0";
pub const SCREENSHOT_INTERVAL_SEC: f64 = 10.0;
pub const HEARTBEAT_INTERVAL_SEC: f64 = 5.0;
pub const AFK_THRESHOLD_SEC: f64 = 180.0;
pub const JPEG_QUALITY: f64 = 0.6;
pub const MAX_VIDEO_WIDTH: usize = 1280;
