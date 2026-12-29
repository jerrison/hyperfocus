use crate::domain::{DateKey, Timestamp, WeekStart};
use chrono::{DateTime, Datelike, Duration, Local, LocalResult, Months, NaiveDate, TimeZone, Timelike, Utc};

pub fn to_date_key(date: NaiveDate) -> DateKey {
    DateKey::from_naive_date(date)
}

pub fn from_date_key(key: &DateKey) -> NaiveDate {
    key.to_naive_date()
}

pub fn today_key() -> DateKey {
    to_date_key(Local::now().date_naive())
}

pub fn add_days(key: &DateKey, days: i64) -> DateKey {
    to_date_key(from_date_key(key) + Duration::days(days))
}

pub fn add_months(key: &DateKey, months: i32) -> DateKey {
    let date = from_date_key(key);
    let next = if months >= 0 {
        date.checked_add_months(Months::new(months as u32))
    } else {
        date.checked_sub_months(Months::new(months.unsigned_abs()))
    }
    .expect("date key out of supported range");
    to_date_key(next)
}

pub fn start_of_week_on(key: &DateKey, week_starts_on: WeekStart) -> DateKey {
    let date = from_date_key(key);
    let offset = match week_starts_on {
        WeekStart::Monday => date.weekday().num_days_from_monday() as i64,
        WeekStart::Sunday => date.weekday().num_days_from_sunday() as i64,
    };
    add_days(key, -offset)
}

pub fn end_of_week_on(key: &DateKey, week_starts_on: WeekStart) -> DateKey {
    add_days(&start_of_week_on(key, week_starts_on), 6)
}

pub fn start_of_week(key: &DateKey) -> DateKey {
    start_of_week_on(key, WeekStart::Monday)
}

pub fn end_of_week(key: &DateKey) -> DateKey {
    end_of_week_on(key, WeekStart::Monday)
}

pub fn start_of_month(key: &DateKey) -> DateKey {
    let date = from_date_key(key);
    to_date_key(NaiveDate::from_ymd_opt(date.year(), date.month(), 1).expect("valid first of month"))
}

pub fn end_of_month(key: &DateKey) -> DateKey {
    let next_month = from_date_key(&start_of_month(key))
        .checked_add_months(Months::new(1))
        .expect("next month in range");
    add_days(&to_date_key(next_month), -1)
}

pub fn month_grid_keys_on(key: &DateKey, week_starts_on: WeekStart) -> Vec<DateKey> {
    let start = start_of_week_on(&start_of_month(key), week_starts_on);
    let end = end_of_week_on(&end_of_month(key), week_starts_on);
    let end_date = from_date_key(&end);
    let mut keys = Vec::new();
    let mut cursor = start;
    while from_date_key(&cursor) <= end_date {
        keys.push(cursor.clone());
        cursor = add_days(&cursor, 1);
    }
    keys
}

pub fn month_grid_keys(key: &DateKey) -> Vec<DateKey> {
    month_grid_keys_on(key, WeekStart::Monday)
}

pub fn is_same_month(a: &DateKey, b: &DateKey) -> bool {
    a.as_str()[..7] == b.as_str()[..7]
}

pub fn date_key_of_timestamp(timestamp: &Timestamp) -> DateKey {
    to_date_key(timestamp.to_datetime().with_timezone(&Local).date_naive())
}

pub fn minutes_of_day(date: DateTime<Local>) -> f64 {
    date.hour() as f64 * 60.0 + date.minute() as f64 + date.second() as f64 / 60.0
}

pub fn timestamp_for(date_key: &DateKey, minutes: f64) -> Timestamp {
    let naive = from_date_key(date_key)
        .and_hms_opt(0, 0, 0)
        .expect("midnight is a valid time");
    let midnight_utc = match Local.from_local_datetime(&naive) {
        LocalResult::Single(local) => local.with_timezone(&Utc),
        LocalResult::Ambiguous(earliest, _) => earliest.with_timezone(&Utc),
        LocalResult::None => {
            let shifted = naive + Duration::hours(1);
            match Local.from_local_datetime(&shifted) {
                LocalResult::Single(local) => local.with_timezone(&Utc),
                LocalResult::Ambiguous(earliest, _) => earliest.with_timezone(&Utc),
                LocalResult::None => Local.from_utc_datetime(&naive).with_timezone(&Utc),
            }
        }
    };
    let rounded = (minutes + 0.5).floor() as i64;
    Timestamp::from_utc(midnight_utc + Duration::minutes(rounded))
}

pub fn minutes_between(start_time: &Timestamp, end_time: &Timestamp) -> f64 {
    let start = start_time.to_datetime().timestamp_millis();
    let end = end_time.to_datetime().timestamp_millis();
    ((end - start).max(0) as f64) / 60_000.0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dk(value: &str) -> DateKey {
        DateKey::new(value).unwrap()
    }

    #[test]
    fn starts_weeks_on_monday_by_default() {
        assert_eq!(start_of_week(&dk("2026-12-26")).as_str(), "2026-12-21");
        assert_eq!(end_of_week(&dk("2026-12-26")).as_str(), "2026-12-27");
        assert_eq!(start_of_week(&dk("2026-12-21")).as_str(), "2026-12-21");
        assert_eq!(start_of_week(&dk("2026-12-27")).as_str(), "2026-12-21");
        assert_eq!(start_of_week_on(&dk("2026-12-27"), WeekStart::Sunday).as_str(), "2026-12-27");
        assert_eq!(end_of_week_on(&dk("2026-12-27"), WeekStart::Sunday).as_str(), "2027-01-02");
    }

    #[test]
    fn builds_a_month_grid_that_covers_whole_weeks() {
        let keys = month_grid_keys(&dk("2026-12-26"));
        assert_eq!(keys.first().unwrap().as_str(), "2026-11-30");
        assert_eq!(keys.last().unwrap().as_str(), "2027-01-03");
        assert_eq!(keys.len(), 35);
        let sunday_keys = month_grid_keys_on(&dk("2026-12-26"), WeekStart::Sunday);
        assert_eq!(sunday_keys.first().unwrap().as_str(), "2026-11-29");
        assert_eq!(sunday_keys.last().unwrap().as_str(), "2027-01-02");
        assert_eq!(sunday_keys.len(), 35);
    }

    #[test]
    fn adds_days_and_months_across_boundaries() {
        assert_eq!(add_days(&dk("2026-12-31"), 1).as_str(), "2027-01-01");
        assert_eq!(add_days(&dk("2026-12-01"), -1).as_str(), "2026-11-30");
        assert_eq!(add_months(&dk("2026-12-26"), 1).as_str(), "2027-01-26");
        assert_eq!(add_months(&dk("2026-01-31"), 1).as_str(), "2026-02-28");
        assert_eq!(add_months(&dk("2024-02-29"), 12).as_str(), "2025-02-28");
        assert_eq!(add_months(&dk("2026-03-31"), -1).as_str(), "2026-02-28");
        assert_eq!(add_months(&dk("2026-01-15"), -1).as_str(), "2025-12-15");
    }

    #[test]
    fn month_bounds_and_same_month() {
        assert_eq!(start_of_month(&dk("2026-12-26")).as_str(), "2026-12-01");
        assert_eq!(end_of_month(&dk("2026-12-26")).as_str(), "2026-12-31");
        assert_eq!(end_of_month(&dk("2024-02-10")).as_str(), "2024-02-29");
        assert!(is_same_month(&dk("2026-12-01"), &dk("2026-12-31")));
        assert!(!is_same_month(&dk("2026-12-31"), &dk("2027-01-01")));
    }

    #[test]
    fn round_trips_timestamps_and_date_keys() {
        let timestamp = timestamp_for(&dk("2026-12-26"), 11.0 * 60.0 + 15.0);
        assert_eq!(date_key_of_timestamp(&timestamp).as_str(), "2026-12-26");
        assert_eq!(to_date_key(from_date_key(&dk("2026-12-26"))).as_str(), "2026-12-26");
        let parsed = timestamp.to_datetime();
        assert_eq!(parsed.with_timezone(&Local).hour(), 11);
        assert_eq!(parsed.with_timezone(&Local).minute(), 15);
    }

    #[test]
    fn minutes_between_clamps_negative_spans_and_handles_fractional_minutes() {
        let start = Timestamp::new("2026-12-26T18:00:00.000Z").unwrap();
        let end = Timestamp::new("2026-12-26T18:30:30.000Z").unwrap();
        assert_eq!(minutes_between(&start, &end), 30.5);
        assert_eq!(minutes_between(&end, &start), 0.0);
    }

    #[test]
    fn today_key_is_a_valid_date_key() {
        let today = today_key();
        assert_eq!(DateKey::new(today.as_str()).unwrap(), today);
    }
}
