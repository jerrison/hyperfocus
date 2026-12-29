use crate::error::{CoreError, Result};

pub trait Validate {
    fn validate(&self) -> Result<()>;
}

pub(crate) fn ensure(condition: bool, message: impl Into<String>) -> Result<()> {
    if condition {
        Ok(())
    } else {
        Err(CoreError::validation(message))
    }
}

pub(crate) fn ensure_non_empty(value: &str, field: &str) -> Result<()> {
    ensure(!value.is_empty(), format!("{field} must not be empty"))
}

pub(crate) fn ensure_range(value: u32, min: u32, max: u32, field: &str) -> Result<()> {
    ensure(
        value >= min && value <= max,
        format!("{field} must be between {min} and {max}"),
    )
}

pub(crate) fn ensure_hh_mm(value: &str, field: &str) -> Result<()> {
    let bytes = value.as_bytes();
    let valid = bytes.len() == 5
        && bytes[0].is_ascii_digit()
        && bytes[1].is_ascii_digit()
        && bytes[2] == b':'
        && bytes[3].is_ascii_digit()
        && bytes[4].is_ascii_digit();
    ensure(valid, format!("{field} must be HH:MM"))
}

pub(crate) fn ensure_tracking_video_file(value: &str, field: &str) -> Result<()> {
    let valid = value
        .strip_prefix("videos/")
        .and_then(|rest| rest.strip_suffix(".mp4"))
        .is_some_and(|stem| !stem.is_empty() && stem.bytes().all(|byte| byte.is_ascii_digit()));
    ensure(valid, format!("{field} must match videos/<number>.mp4"))
}
