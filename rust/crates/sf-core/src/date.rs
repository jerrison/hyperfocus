use crate::domain::{DateKey, Timestamp, WeekStart};
use chrono::{DateTime, Datelike, Duration, Local, LocalResult, Months, NaiveDate, Offset, TimeZone, Timelike, Utc};

pub fn to_date_key(date: NaiveDate) -> DateKey {
    DateKey::from_naive_date(date)
}

pub fn from_date_key(key: &DateKey) -> NaiveDate {
    key.to_naive_date()
}

pub fn today_key() -> DateKey {
    to_date_key(Local::now().date_naive())
}

pub fn try_add_days(key: &DateKey, days: i64) -> Option<DateKey> {
    let duration = Duration::try_days(days)?;
    let date = from_date_key(key).checked_add_signed(duration)?;
    DateKey::new(date.format("%Y-%m-%d").to_string()).ok()
}

pub fn add_days(key: &DateKey, days: i64) -> DateKey {
    try_add_days(key, days).unwrap_or_else(|| {
        DateKey::new(if days >= 0 { "9999-12-31" } else { "0000-01-01" })
            .expect("clamped date key is valid")
    })
}

pub fn add_months(key: &DateKey, months: i32) -> DateKey {
    let date = from_date_key(key);
    let next = if months >= 0 {
        date.checked_add_months(Months::new(months as u32))
    } else {
        date.checked_sub_months(Months::new(months.unsigned_abs()))
    };
    match next {
        Some(next) if (0..=9999).contains(&next.year()) => to_date_key(next),
        _ if months >= 0 => DateKey::new("9999-12-31").expect("max date key is valid"),
        _ => DateKey::new("0000-01-01").expect("min date key is valid"),
    }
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
    let start = from_date_key(&start_of_month(key));
    match start.checked_add_months(Months::new(1)) {
        Some(next) if next.year() <= 9999 => add_days(&to_date_key(next), -1),
        _ => DateKey::new("9999-12-31").expect("max date key is valid"),
    }
}

pub fn month_grid_keys_on(key: &DateKey, week_starts_on: WeekStart) -> Vec<DateKey> {
    let start = start_of_week_on(&start_of_month(key), week_starts_on);
    let end = end_of_week_on(&end_of_month(key), week_starts_on);
    let end_date = from_date_key(&end);
    let mut keys = Vec::new();
    let mut cursor = start;
    while from_date_key(&cursor) <= end_date {
        keys.push(cursor.clone());
        let Some(next) = try_add_days(&cursor, 1) else {
            break;
        };
        cursor = next;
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

pub fn date_key_of_timestamp_in<Tz: TimeZone>(timezone: &Tz, timestamp: &Timestamp) -> DateKey {
    to_date_key(timestamp.to_datetime().with_timezone(timezone).date_naive())
}

pub fn minutes_of_day<Tz: TimeZone>(date: DateTime<Tz>) -> f64 {
    date.hour() as f64 * 60.0 + date.minute() as f64 + date.second() as f64 / 60.0
}

pub fn timestamp_for(date_key: &DateKey, minutes: f64) -> Timestamp {
    timestamp_for_in(&Local, date_key, minutes)
}

fn resolve_wall_clock_in<Tz: TimeZone>(
    timezone: &Tz,
    date_key: &DateKey,
    minutes: f64,
) -> Option<DateTime<Utc>> {
    let midnight = from_date_key(date_key).and_hms_opt(0, 0, 0)?;
    let rounded = (minutes + 0.5).floor();
    if !rounded.is_finite() {
        return None;
    }
    let offset = Duration::try_minutes(rounded as i64)?;
    let wall_clock = midnight.checked_add_signed(offset)?;
    let instant = match timezone.from_local_datetime(&wall_clock) {
        LocalResult::Single(local) => local.with_timezone(&Utc),
        LocalResult::Ambiguous(earliest, _) => earliest.with_timezone(&Utc),
        LocalResult::None => {
            let pre_transition_offset = timezone
                .from_local_datetime(&(wall_clock - Duration::days(1)))
                .earliest()
                .map(|local| local.offset().fix().local_minus_utc())
                .unwrap_or(0);
            Utc.from_utc_datetime(&wall_clock) - Duration::seconds(pre_transition_offset as i64)
        }
    };
    Some(instant)
}

/// Mirrors the TypeScript `timestampFor`: adds the rounded minutes to the local
/// wall-clock midnight of `date_key`, then resolves that wall-clock time in
/// `timezone`. Ambiguous fall-back times pick the earlier offset; nonexistent
/// spring-forward times resolve with the pre-transition offset, as JavaScript's
/// `Date` does.
pub fn timestamp_for_in<Tz: TimeZone>(timezone: &Tz, date_key: &DateKey, minutes: f64) -> Timestamp {
    let instant = resolve_wall_clock_in(timezone, date_key, minutes)
        .expect("timestamp out of supported range");
    Timestamp::from_utc(instant)
}

pub fn timestamp_for_in_checked<Tz: TimeZone>(
    timezone: &Tz,
    date_key: &DateKey,
    minutes: f64,
) -> Option<Timestamp> {
    let instant = resolve_wall_clock_in(timezone, date_key, minutes)?;
    if !(0..=9999).contains(&instant.year()) {
        return None;
    }
    Some(Timestamp::from_utc(instant))
}

pub fn timestamp_minutes_of_day(timestamp: &Timestamp) -> f64 {
    minutes_of_day(timestamp.to_datetime().with_timezone(&Local))
}

pub fn timestamp_minutes_of_day_in<Tz: TimeZone>(timezone: &Tz, timestamp: &Timestamp) -> f64 {
    minutes_of_day(timestamp.to_datetime().with_timezone(timezone))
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
    fn timestamp_for_uses_local_wall_clock_time_across_dst_transitions() {
        use chrono_tz::America::Los_Angeles;
        let tz = Los_Angeles;
        let spring = dk("2026-03-08");
        assert_eq!(timestamp_for_in(&tz, &spring, 0.0).as_str(), "2026-03-08T08:00:00.000Z");
        assert_eq!(timestamp_for_in(&tz, &spring, 9.0 * 60.0).as_str(), "2026-03-08T16:00:00.000Z");
        assert_eq!(
            timestamp_for_in(&tz, &spring, 2.0 * 60.0 + 30.0).as_str(),
            "2026-03-08T10:30:00.000Z"
        );
        let fall = dk("2026-11-01");
        assert_eq!(
            timestamp_for_in(&tz, &fall, 60.0 + 30.0).as_str(),
            "2026-11-01T08:30:00.000Z"
        );
        assert_eq!(timestamp_for_in(&tz, &fall, 10.0 * 60.0).as_str(), "2026-11-01T18:00:00.000Z");
        assert_eq!(
            timestamp_for_in(&tz, &dk("2026-12-26"), 9.0 * 60.0).as_str(),
            "2026-12-26T17:00:00.000Z"
        );
    }

    #[test]
    fn minutes_between_clamps_negative_spans_and_handles_fractional_minutes() {
        let start = Timestamp::new("2026-12-26T18:00:00.000Z").unwrap();
        let end = Timestamp::new("2026-12-26T18:30:30.000Z").unwrap();
        assert_eq!(minutes_between(&start, &end), 30.5);
        assert_eq!(minutes_between(&end, &start), 0.0);
    }

    #[test]
    fn month_arithmetic_stays_in_representable_range() {
        assert_eq!(add_months(&dk("9999-12-15"), 1).as_str(), "9999-12-31");
        assert_eq!(add_months(&dk("0000-01-15"), -1).as_str(), "0000-01-01");
        assert_eq!(end_of_month(&dk("9999-12-15")).as_str(), "9999-12-31");
        assert!(DateKey::new(add_months(&dk("2026-01-15"), -1).as_str()).is_ok());
    }

    #[test]
    fn try_add_days_rejects_out_of_range_and_add_days_clamps() {
        assert_eq!(try_add_days(&dk("9999-12-31"), 1), None);
        assert_eq!(add_days(&dk("9999-12-31"), 1).as_str(), "9999-12-31");
        assert_eq!(try_add_days(&dk("0001-01-01"), -1).unwrap().as_str(), "0000-12-31");
        assert_eq!(try_add_days(&dk("0000-01-01"), -1), None);
        assert_eq!(add_days(&dk("0000-01-01"), -1).as_str(), "0000-01-01");
        assert_eq!(try_add_days(&dk("2026-12-31"), 1).unwrap().as_str(), "2027-01-01");
        assert_eq!(try_add_days(&dk("2026-01-01"), -1).unwrap().as_str(), "2025-12-31");
    }

    #[test]
    fn today_key_is_a_valid_date_key() {
        let today = today_key();
        assert_eq!(DateKey::new(today.as_str()).unwrap(), today);
    }
}
