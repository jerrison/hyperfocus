//! Injectable clock so date-sensitive logic and tests do not depend on the
//! machine's real local clock or timezone.

use crate::date::{date_key_of_timestamp, to_date_key};
use crate::domain::{DateKey, Timestamp};
use chrono::{Local, NaiveDate, TimeZone, Utc};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;

pub trait Clock: Send + Sync {
    fn now(&self) -> Timestamp;

    fn today(&self) -> DateKey {
        date_key_of_timestamp(&self.now())
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> Timestamp {
        Timestamp::now()
    }

    fn today(&self) -> DateKey {
        to_date_key(Local::now().date_naive())
    }
}

/// A settable clock for tests. `at_local_date` pins a wall-clock time in the
/// current local timezone so that the date key stays the same in every `TZ`.
#[derive(Clone, Debug)]
pub struct TestClock {
    ms: Arc<AtomicI64>,
}

impl TestClock {
    pub fn from_millis(ms: i64) -> Self {
        Self {
            ms: Arc::new(AtomicI64::new(ms)),
        }
    }

    pub fn at_local_date(date: &DateKey, hour: u32, minute: u32) -> Self {
        let naive: NaiveDate = date.to_naive_date();
        let wall = naive
            .and_hms_opt(hour.min(23), minute.min(59), 0)
            .expect("valid wall clock time");
        let instant = Local
            .from_local_datetime(&wall)
            .earliest()
            .map(|local| local.with_timezone(&Utc))
            .unwrap_or_else(|| Utc.from_utc_datetime(&wall));
        Self::from_millis(instant.timestamp_millis())
    }

    pub fn now_ms(&self) -> i64 {
        self.ms.load(Ordering::SeqCst)
    }

    pub fn set_ms(&self, ms: i64) {
        self.ms.store(ms, Ordering::SeqCst);
    }

    pub fn advance_ms(&self, delta_ms: i64) {
        self.ms.fetch_add(delta_ms, Ordering::SeqCst);
    }

    pub fn advance_secs(&self, seconds: i64) {
        self.advance_ms(seconds * 1000);
    }
}

impl Clock for TestClock {
    fn now(&self) -> Timestamp {
        Timestamp::from_millis(self.now_ms())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_clock_keeps_its_local_date_in_any_timezone() {
        let date = DateKey::new("2026-12-29").unwrap();
        let clock = TestClock::at_local_date(&date, 10, 0);
        assert_eq!(clock.today(), date);
        assert_eq!(date_key_of_timestamp(&clock.now()), date);
        clock.advance_secs(60);
        assert_eq!(clock.today(), date);
    }

    #[test]
    fn system_clock_is_valid() {
        let clock = SystemClock;
        assert!(clock.now().as_str().ends_with('Z'));
        assert_eq!(clock.today().as_str().len(), 10);
    }
}
