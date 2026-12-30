//! Recurrence rules and block occurrence expansion (port of `recurrence.ts`
//! plus the series helpers from `blockEditing.ts`).

use crate::date::{
    add_days, date_key_of_timestamp, date_key_of_timestamp_in, from_date_key, minutes_between,
    start_of_week, timestamp_for, timestamp_for_in_checked, timestamp_minutes_of_day,
    timestamp_minutes_of_day_in, try_add_days,
};
use crate::domain::{Block, DateKey, Timestamp};
use crate::ids::BlockId;
use chrono::{Datelike, Duration, Local, LocalResult, Offset, TimeZone, Timelike, Utc};
use std::collections::HashSet;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RecurrenceFrequency {
    Daily,
    Weekly,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RecurrenceRule {
    pub frequency: RecurrenceFrequency,
    pub interval: u32,
    pub weekdays: Option<Vec<u8>>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct BlockOccurrence {
    pub block: Block,
    pub date_key: DateKey,
    pub start_time: Timestamp,
    pub end_time: Timestamp,
    pub start_minutes: f64,
    pub end_minutes: f64,
    pub is_recurring: bool,
}

const WEEKDAY_CODES: [(&str, u8); 7] = [
    ("SU", 0),
    ("MO", 1),
    ("TU", 2),
    ("WE", 3),
    ("TH", 4),
    ("FR", 5),
    ("SA", 6),
];
const WEEKDAY_CODES_BY_INDEX: [&str; 7] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const WEEKDAY_SHORT: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_LONG: [&str; 7] = [
    "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday",
];

pub fn weekday_of(key: &DateKey) -> u8 {
    from_date_key(key).weekday().num_days_from_sunday() as u8
}

pub fn day_number(key: &DateKey) -> i64 {
    let epoch = chrono::NaiveDate::from_ymd_opt(1970, 1, 1).expect("valid epoch");
    (from_date_key(key) - epoch).num_days()
}

pub fn parse_recurrence(rule: Option<&str>) -> Option<RecurrenceRule> {
    let rule = rule?;
    let trimmed = rule.trim();
    if trimmed.is_empty() {
        return None;
    }
    let shortcut = trimmed.to_ascii_lowercase();
    match shortcut.as_str() {
        "daily" => {
            return Some(RecurrenceRule {
                frequency: RecurrenceFrequency::Daily,
                interval: 1,
                weekdays: None,
            })
        }
        "weekly" => {
            return Some(RecurrenceRule {
                frequency: RecurrenceFrequency::Weekly,
                interval: 1,
                weekdays: None,
            })
        }
        "weekdays" => {
            return Some(RecurrenceRule {
                frequency: RecurrenceFrequency::Weekly,
                interval: 1,
                weekdays: Some(vec![1, 2, 3, 4, 5]),
            })
        }
        "weekends" => {
            return Some(RecurrenceRule {
                frequency: RecurrenceFrequency::Weekly,
                interval: 1,
                weekdays: Some(vec![0, 6]),
            })
        }
        _ => {}
    }
    let mut parts = std::collections::BTreeMap::new();
    for chunk in trimmed.split(';') {
        let mut split = chunk.split('=');
        if let (Some(key), Some(value)) = (split.next(), split.next()) {
            let key = key.trim().to_ascii_uppercase();
            let value = value.trim().to_ascii_uppercase();
            if !key.is_empty() && !value.is_empty() {
                parts.insert(key, value);
            }
        }
    }
    let frequency = match parts.get("FREQ").map(String::as_str) {
        Some("DAILY") => RecurrenceFrequency::Daily,
        Some("WEEKLY") => RecurrenceFrequency::Weekly,
        _ => return None,
    };
    let interval = parts
        .get("INTERVAL")
        .and_then(|value| value.parse::<f64>().ok())
        .filter(|value| value.is_finite() && *value >= 1.0)
        .map(|value| value.floor() as u32)
        .unwrap_or(1);
    let mut weekdays: Option<Vec<u8>> = None;
    if let Some(by_day) = parts.get("BYDAY") {
        let parsed: Vec<u8> = by_day
            .split(',')
            .filter_map(|code| {
                let code = code.trim();
                WEEKDAY_CODES
                    .iter()
                    .find(|(name, _)| *name == code)
                    .map(|(_, day)| *day)
            })
            .collect();
        if !parsed.is_empty() {
            weekdays = Some(parsed);
        }
    }
    Some(RecurrenceRule {
        frequency,
        interval,
        weekdays,
    })
}

pub fn has_recurrence(block: &Block) -> bool {
    block
        .recurrence
        .as_deref()
        .is_some_and(|rule| !rule.trim().is_empty())
}

pub fn recurrence_count(rule: Option<&str>) -> Option<u32> {
    let rule = rule?;
    for chunk in rule.trim().split(';') {
        let mut split = chunk.split('=');
        if let (Some(key), Some(value)) = (split.next(), split.next()) {
            let key = key.trim();
            let value = value.trim();
            if key.is_empty() || value.is_empty() {
                continue;
            }
            if key.eq_ignore_ascii_case("COUNT") {
                let parsed = value.parse::<f64>().ok()?;
                if parsed.is_finite() && parsed >= 1.0 {
                    return Some(parsed.floor().min(u32::MAX as f64) as u32);
                }
                return None;
            }
        }
    }
    None
}

pub fn matches_recurrence(rule: &RecurrenceRule, date_key: &DateKey, series_start_key: &DateKey) -> bool {
    if date_key < series_start_key {
        return false;
    }
    let diff_days = day_number(date_key) - day_number(series_start_key);
    if rule.frequency == RecurrenceFrequency::Daily {
        return diff_days % rule.interval as i64 == 0;
    }
    let weekday = weekday_of(date_key);
    match &rule.weekdays {
        Some(days) => {
            if !days.contains(&weekday) {
                return false;
            }
        }
        None => {
            if weekday != weekday_of(series_start_key) {
                return false;
            }
        }
    }
    if rule.interval == 1 {
        return true;
    }
    let weeks = (day_number(&start_of_week(date_key)) - day_number(&start_of_week(series_start_key))) / 7;
    weeks % rule.interval as i64 == 0
}

pub fn expand_block(block: &Block, range_start: &DateKey, range_end: &DateKey) -> Vec<BlockOccurrence> {
    expand_block_in(&Local, block, range_start, range_end)
}

pub fn expand_block_in<Tz: TimeZone>(
    timezone: &Tz,
    block: &Block,
    range_start: &DateKey,
    range_end: &DateKey,
) -> Vec<BlockOccurrence> {
    if Timestamp::new(block.start_time.as_str()).is_err()
        || Timestamp::new(block.end_time.as_str()).is_err()
    {
        return Vec::new();
    }
    let series_start_key = date_key_of_timestamp_in(timezone, &block.start_time);
    let start_minutes = if block.is_all_day {
        0.0
    } else {
        timestamp_minutes_of_day_in(timezone, &block.start_time)
    };
    let duration = if block.is_all_day {
        minutes_between(&block.start_time, &block.end_time).max(1440.0)
    } else {
        minutes_between(&block.start_time, &block.end_time).max(15.0)
    };
    let rule = parse_recurrence(block.recurrence.as_deref());

    let Some(rule) = rule else {
        let end_minutes = start_minutes + duration;
        let last_covered = add_days(
            &series_start_key,
            ((end_minutes / 1440.0).ceil() as i64 - 1).max(0),
        );
        if &series_start_key > range_end || &last_covered < range_start {
            return Vec::new();
        }
        return vec![BlockOccurrence {
            block: block.clone(),
            date_key: series_start_key,
            start_time: block.start_time.clone(),
            end_time: block.end_time.clone(),
            start_minutes,
            end_minutes,
            is_recurring: false,
        }];
    };

    let exceptions: HashSet<&DateKey> = block.recurrence_exceptions.iter().collect();
    let limit = recurrence_count(block.recurrence.as_deref());
    let mut occurrences = Vec::new();
    let push_occurrence = |occurrences: &mut Vec<BlockOccurrence>, cursor: &DateKey| {
        let Some(start_time) = timestamp_for_in_checked(timezone, cursor, start_minutes) else {
            return;
        };
        let Some(end_time) =
            timestamp_for_in_checked(timezone, cursor, start_minutes + duration)
        else {
            return;
        };
        occurrences.push(BlockOccurrence {
            block: block.clone(),
            date_key: cursor.clone(),
            start_time,
            end_time,
            start_minutes,
            end_minutes: start_minutes + duration,
            is_recurring: true,
        });
    };
    match limit {
        None => {
            let first = if range_start < &series_start_key {
                series_start_key.clone()
            } else {
                range_start.clone()
            };
            let mut cursor = first;
            while &cursor <= range_end {
                if !exceptions.contains(&cursor) && matches_recurrence(&rule, &cursor, &series_start_key) {
                    push_occurrence(&mut occurrences, &cursor);
                }
                let Some(next) = try_add_days(&cursor, 1) else {
                    break;
                };
                cursor = next;
            }
        }
        Some(limit) => {
            let mut matched: u32 = 0;
            let mut cursor = series_start_key.clone();
            while &cursor <= range_end {
                if matches_recurrence(&rule, &cursor, &series_start_key) {
                    matched += 1;
                    if matched > limit {
                        break;
                    }
                    if &cursor >= range_start && !exceptions.contains(&cursor) {
                        push_occurrence(&mut occurrences, &cursor);
                    }
                }
                let Some(next) = try_add_days(&cursor, 1) else {
                    break;
                };
                cursor = next;
            }
        }
    }
    occurrences
}

pub fn expand_blocks(blocks: &[Block], range_start: &DateKey, range_end: &DateKey) -> Vec<BlockOccurrence> {
    let mut out: Vec<BlockOccurrence> = blocks
        .iter()
        .flat_map(|block| expand_block(block, range_start, range_end))
        .collect();
    out.sort_by(|a, b| {
        a.start_time
            .to_utc()
            .cmp(&b.start_time.to_utc())
            .then_with(|| a.block.id.to_string().cmp(&b.block.id.to_string()))
    });
    out
}

#[derive(Clone)]
pub struct SplitBlockOccurrenceResult {
    pub series: Block,
    pub single: Block,
}

pub fn split_block_occurrence(block: &Block, occurrence_date: &DateKey) -> Option<SplitBlockOccurrenceResult> {
    if !has_recurrence(block) {
        return None;
    }
    let occurrence = expand_block(block, occurrence_date, occurrence_date)
        .into_iter()
        .find(|item| item.block.id == block.id)?;
    let mut exceptions = block.recurrence_exceptions.clone();
    if !exceptions.contains(occurrence_date) {
        exceptions.push(occurrence_date.clone());
    }
    let series = Block {
        recurrence_exceptions: exceptions,
        ..block.clone()
    };
    let single = Block {
        id: BlockId::new(),
        start_time: timestamp_for(occurrence_date, occurrence.start_minutes),
        end_time: timestamp_for(occurrence_date, occurrence.end_minutes),
        is_completed: false,
        recurrence: None,
        recurrence_exceptions: Vec::new(),
        ..block.clone()
    };
    Some(SplitBlockOccurrenceResult { series, single })
}

pub fn normalize_recurrence_rule(rule: &str) -> String {
    let shortcut = rule.trim().to_ascii_lowercase();
    match shortcut.as_str() {
        "daily" => "FREQ=DAILY".to_string(),
        "weekly" => "FREQ=WEEKLY".to_string(),
        "weekdays" => "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR".to_string(),
        "weekends" => "FREQ=WEEKLY;BYDAY=SU,SA".to_string(),
        _ => rule.to_string(),
    }
}

pub fn without_recurrence_count(rule: &str) -> String {
    normalize_recurrence_rule(rule)
        .split(';')
        .map(|part| part.trim())
        .filter(|part| !part.is_empty())
        .filter(|part| !part.to_ascii_uppercase().starts_with("COUNT="))
        .collect::<Vec<_>>()
        .join(";")
}

pub fn with_recurrence_count(rule: &str, count: u32) -> String {
    let mut parts: Vec<String> = normalize_recurrence_rule(rule)
        .split(';')
        .map(|part| part.trim().to_string())
        .filter(|part| !part.is_empty())
        .filter(|part| !part.to_ascii_uppercase().starts_with("COUNT="))
        .collect();
    parts.push(format!("COUNT={}", count.max(1)));
    parts.join(";")
}

pub fn ensure_recurrence_includes_date(rule: &str, date_key: &DateKey) -> String {
    let normalized = normalize_recurrence_rule(rule);
    let Some(parsed) = parse_recurrence(Some(&normalized)) else {
        return normalized;
    };
    if parsed.frequency != RecurrenceFrequency::Weekly {
        return normalized;
    }
    let Some(weekdays) = parsed.weekdays else {
        return normalized;
    };
    let weekday = weekday_of(date_key);
    if weekdays.contains(&weekday) {
        return normalized;
    }
    let mut merged = weekdays;
    merged.push(weekday);
    merged.sort_unstable();
    merged.dedup();
    let mut parts: Vec<String> = normalized
        .split(';')
        .map(|part| part.trim().to_string())
        .filter(|part| !part.is_empty())
        .filter(|part| !part.to_ascii_uppercase().starts_with("BYDAY="))
        .collect();
    let codes: Vec<&str> = merged
        .iter()
        .filter_map(|day| WEEKDAY_CODES_BY_INDEX.get(*day as usize).copied())
        .collect();
    parts.push(format!("BYDAY={}", codes.join(",")));
    parts.join(";")
}

pub fn shift_contained_weekdays(rule: &str, delta_days: i64, affected_dates: &[DateKey]) -> String {
    let normalized = normalize_recurrence_rule(rule);
    let Some(parsed) = parse_recurrence(Some(&normalized)) else {
        return normalized;
    };
    if parsed.frequency != RecurrenceFrequency::Weekly {
        return normalized;
    }
    let Some(weekdays) = parsed.weekdays else {
        return normalized;
    };
    let shift = ((delta_days % 7) + 7) % 7;
    if shift == 0 {
        return normalized;
    }
    let affected: HashSet<u8> = affected_dates.iter().map(weekday_of).collect();
    let mut mapped: Vec<u8> = weekdays
        .iter()
        .map(|day| {
            if affected.contains(day) {
                ((*day as i64 + shift) % 7) as u8
            } else {
                *day
            }
        })
        .collect();
    mapped.sort_unstable();
    mapped.dedup();
    let mut parts: Vec<String> = normalized
        .split(';')
        .map(|part| part.trim().to_string())
        .filter(|part| !part.is_empty())
        .filter(|part| !part.to_ascii_uppercase().starts_with("BYDAY="))
        .collect();
    let codes: Vec<&str> = mapped
        .iter()
        .filter_map(|day| WEEKDAY_CODES_BY_INDEX.get(*day as usize).copied())
        .collect();
    parts.push(format!("BYDAY={}", codes.join(",")));
    parts.join(";")
}

fn resolve_local_timestamp_in<Tz: TimeZone>(
    timezone: &Tz,
    local: chrono::NaiveDateTime,
) -> Timestamp {
    let instant = match timezone.from_local_datetime(&local) {
        LocalResult::Single(dt) => dt.with_timezone(&Utc),
        LocalResult::Ambiguous(earliest, _) => earliest.with_timezone(&Utc),
        LocalResult::None => {
            let offset = timezone
                .from_local_datetime(&(local - Duration::days(1)))
                .earliest()
                .map(|local| local.offset().fix().local_minus_utc())
                .unwrap_or(0);
            Utc.from_utc_datetime(&local) - Duration::seconds(offset as i64)
        }
    };
    timestamp_from_utc_clamped(instant)
}

fn timestamp_from_utc_clamped(instant: chrono::DateTime<Utc>) -> Timestamp {
    let year = instant.year();
    if year > 9999 {
        return Timestamp::new("9999-12-31T23:59:59.999Z").expect("valid max timestamp");
    }
    if year < 0 {
        return Timestamp::new("0000-01-01T00:00:00.000Z").expect("valid min timestamp");
    }
    Timestamp::from_utc(instant)
}

pub fn shift_timestamp(timestamp: &Timestamp, delta_days: i64, delta_minutes: f64) -> Timestamp {
    shift_timestamp_in(&Local, timestamp, delta_days, delta_minutes)
}

pub fn shift_timestamp_in<Tz: TimeZone>(
    timezone: &Tz,
    timestamp: &Timestamp,
    delta_days: i64,
    delta_minutes: f64,
) -> Timestamp {
    if delta_days == 0 && delta_minutes == 0.0 {
        return timestamp.clone();
    }
    let local = timestamp.to_datetime().with_timezone(timezone).naive_local();
    let day_instant = if delta_days == 0 {
        timestamp.clone()
    } else {
        match Duration::try_days(delta_days).and_then(|offset| local.checked_add_signed(offset)) {
            Some(shifted) => resolve_local_timestamp_in(timezone, shifted),
            None if delta_days > 0 => {
                Timestamp::new("9999-12-31T23:59:59.999Z").expect("valid max timestamp")
            }
            None => Timestamp::new("0000-01-01T00:00:00.000Z").expect("valid min timestamp"),
        }
    };
    if delta_minutes == 0.0 {
        return day_instant;
    }
    let after_days = day_instant.to_datetime().with_timezone(timezone).naive_local();
    let minute_target = (after_days.minute() as f64 + delta_minutes).trunc() as i64;
    let minute_delta = minute_target - after_days.minute() as i64;
    if minute_delta == 0 {
        return day_instant;
    }
    let Some(offset) = Duration::try_minutes(minute_delta) else {
        return day_instant;
    };
    match after_days.checked_add_signed(offset) {
        Some(shifted) => resolve_local_timestamp_in(timezone, shifted),
        None if minute_delta > 0 => {
            Timestamp::new("9999-12-31T23:59:59.999Z").expect("valid max timestamp")
        }
        None => Timestamp::new("0000-01-01T00:00:00.000Z").expect("valid min timestamp"),
    }
}

pub fn count_occurrences_before(block: &Block, occurrence_date: &DateKey) -> u32 {
    let Some(rule) = parse_recurrence(block.recurrence.as_deref()) else {
        return 0;
    };
    let series_start = date_key_of_timestamp(&block.start_time);
    if occurrence_date <= &series_start {
        return 0;
    }
    let limit = recurrence_count(block.recurrence.as_deref());
    let mut count = 0;
    let mut cursor = series_start.clone();
    while &cursor < occurrence_date {
        if matches_recurrence(&rule, &cursor, &series_start) {
            count += 1;
            if limit.is_some_and(|limit| count >= limit) {
                break;
            }
        }
        let Some(next) = try_add_days(&cursor, 1) else {
            break;
        };
        cursor = next;
    }
    count
}

pub fn truncate_series_before(block: &Block, occurrence_date: &DateKey) -> Option<Block> {
    block.recurrence.as_ref()?;
    let count_before = count_occurrences_before(block, occurrence_date);
    if count_before == 0 {
        return None;
    }
    let existing = recurrence_count(block.recurrence.as_deref());
    if existing.is_some_and(|existing| count_before >= existing) {
        return Some(block.clone());
    }
    Some(Block {
        recurrence: Some(with_recurrence_count(
            block.recurrence.as_deref().unwrap_or(""),
            count_before,
        )),
        ..block.clone()
    })
}

#[derive(Clone)]
pub struct SplitSeriesResult {
    pub before: Option<Block>,
    pub following: Block,
}

pub fn split_series_for_following(block: &Block, occurrence_date: &DateKey) -> Option<SplitSeriesResult> {
    let recurrence = block.recurrence.as_deref().filter(|rule| !rule.trim().is_empty())?;
    let count_before = count_occurrences_before(block, occurrence_date);
    let existing = recurrence_count(Some(recurrence));
    let before = if count_before > 0 {
        truncate_series_before(block, occurrence_date)
    } else {
        None
    };
    let remaining = existing.map(|existing| existing.saturating_sub(count_before));
    let rule = match remaining {
        Some(remaining) => with_recurrence_count(recurrence, remaining.max(1)),
        None => normalize_recurrence_rule(recurrence),
    };
    let next_occurrence = expand_block(block, occurrence_date, &add_days(occurrence_date, 366))
        .into_iter()
        .next();
    let start_date = next_occurrence
        .as_ref()
        .map(|item| item.date_key.clone())
        .unwrap_or_else(|| occurrence_date.clone());
    let start_minutes = next_occurrence
        .as_ref()
        .map(|item| item.start_minutes)
        .unwrap_or_else(|| timestamp_minutes_of_day(&block.start_time));
    let duration = next_occurrence
        .as_ref()
        .map(|item| item.end_minutes - item.start_minutes)
        .unwrap_or_else(|| minutes_between(&block.start_time, &block.end_time).max(15.0));
    let following = Block {
        id: BlockId::new(),
        start_time: timestamp_for(&start_date, start_minutes),
        end_time: timestamp_for(&start_date, start_minutes + duration),
        is_completed: false,
        recurrence: Some(rule),
        recurrence_exceptions: block
            .recurrence_exceptions
            .iter()
            .filter(|date| *date > occurrence_date)
            .cloned()
            .collect(),
        ..block.clone()
    };
    Some(SplitSeriesResult { before, following })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RecurrenceInput {
    pub frequency: RecurrenceFrequency,
    pub interval: u32,
    pub weekdays: Option<Vec<u8>>,
    pub count: Option<u32>,
}

pub fn build_recurrence(input: &RecurrenceInput) -> String {
    let interval = input.interval.max(1);
    let mut parts = vec![match input.frequency {
        RecurrenceFrequency::Daily => "FREQ=DAILY".to_string(),
        RecurrenceFrequency::Weekly => "FREQ=WEEKLY".to_string(),
    }];
    if interval > 1 {
        parts.push(format!("INTERVAL={interval}"));
    }
    if input.frequency == RecurrenceFrequency::Weekly {
        if let Some(weekdays) = &input.weekdays {
            let mut days = weekdays.clone();
            days.sort_unstable();
            days.dedup();
            let codes: Vec<&str> = days
                .iter()
                .filter_map(|day| WEEKDAY_CODES_BY_INDEX.get(*day as usize).copied())
                .collect();
            if !codes.is_empty() {
                parts.push(format!("BYDAY={}", codes.join(",")));
            }
        }
    }
    if let Some(count) = input.count.filter(|count| *count >= 1) {
        parts.push(format!("COUNT={count}"));
    }
    parts.join(";")
}

pub fn describe_recurrence(rule: Option<&str>) -> Option<String> {
    let rule = rule?;
    let parsed = parse_recurrence(Some(rule))?;
    let label = if parsed.frequency == RecurrenceFrequency::Daily {
        if parsed.interval == 1 {
            "Every day".to_string()
        } else {
            format!("Every {} days", parsed.interval)
        }
    } else {
        match &parsed.weekdays {
            None => {
                if parsed.interval == 1 {
                    "Every week".to_string()
                } else {
                    format!("Every {} weeks", parsed.interval)
                }
            }
            Some(weekdays) => {
                let mut days = weekdays.clone();
                days.sort_unstable();
                let key = days
                    .iter()
                    .map(|day| day.to_string())
                    .collect::<Vec<_>>()
                    .join(",");
                if parsed.interval == 1 && key == "1,2,3,4,5" {
                    "Every weekday".to_string()
                } else if parsed.interval == 1 && key == "0,6" {
                    "Weekends".to_string()
                } else if days.len() == 1 {
                    let day = WEEKDAY_LONG[days[0] as usize];
                    if parsed.interval == 1 {
                        format!("Every {day}")
                    } else {
                        format!("Every {} weeks on {day}", parsed.interval)
                    }
                } else {
                    let prefix = if parsed.interval == 1 {
                        "Every".to_string()
                    } else {
                        format!("Every {} weeks on", parsed.interval)
                    };
                    let names: Vec<&str> = days
                        .iter()
                        .filter_map(|day| WEEKDAY_SHORT.get(*day as usize).copied())
                        .collect();
                    format!("{prefix} {}", names.join(", "))
                }
            }
        }
    };
    match recurrence_count(Some(rule)) {
        None => Some(label),
        Some(count) => Some(format!(
            "{label} · {count} {}",
            if count == 1 { "time" } else { "times" }
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::date::add_days;
    use crate::domain::{BlockSource, BlockType};
    use crate::ids::BlockId;

    fn dk(value: &str) -> DateKey {
        DateKey::new(value).unwrap()
    }

    fn make_block(title: &str, date: &str, start: f64, end: f64, recurrence: Option<&str>) -> Block {
        Block {
            id: BlockId::new(),
            title: title.into(),
            notes: String::new(),
            block_type: BlockType::Task,
            start_time: timestamp_for(&dk(date), start),
            end_time: timestamp_for(&dk(date), end),
            goal_id: None,
            task_id: None,
            is_completed: false,
            is_all_day: false,
            ritual: None,
            recurrence: recurrence.map(str::to_string),
            recurrence_exceptions: vec![],
            excluded_from_focus_score: false,
            energy_rating: None,
            reflection: None,
            source: BlockSource::Local,
            external_id: None,
        }
    }

    #[test]
    fn describes_common_rules_in_plain_words() {
        assert_eq!(describe_recurrence(None), None);
        assert_eq!(describe_recurrence(Some("")), None);
        assert_eq!(describe_recurrence(Some("FREQ=DAILY")).as_deref(), Some("Every day"));
        assert_eq!(describe_recurrence(Some("FREQ=DAILY;INTERVAL=3")).as_deref(), Some("Every 3 days"));
        assert_eq!(describe_recurrence(Some("FREQ=WEEKLY")).as_deref(), Some("Every week"));
        assert_eq!(describe_recurrence(Some("FREQ=WEEKLY;INTERVAL=2")).as_deref(), Some("Every 2 weeks"));
        assert_eq!(
            describe_recurrence(Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")).as_deref(),
            Some("Every weekday")
        );
        assert_eq!(describe_recurrence(Some("FREQ=WEEKLY;BYDAY=SA,SU")).as_deref(), Some("Weekends"));
        assert_eq!(describe_recurrence(Some("FREQ=WEEKLY;BYDAY=MO")).as_deref(), Some("Every Monday"));
        assert_eq!(
            describe_recurrence(Some("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO")).as_deref(),
            Some("Every 2 weeks on Monday")
        );
        assert_eq!(
            describe_recurrence(Some("FREQ=WEEKLY;BYDAY=MO,WE,FR")).as_deref(),
            Some("Every Mon, Wed, Fri")
        );
        assert_eq!(
            describe_recurrence(Some("FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH")).as_deref(),
            Some("Every 2 weeks on Tue, Thu")
        );
    }

    #[test]
    fn includes_the_occurrence_count_when_present() {
        assert_eq!(recurrence_count(Some("FREQ=DAILY;COUNT=5")), Some(5));
        assert_eq!(recurrence_count(Some("FREQ=DAILY")), None);
        assert_eq!(
            describe_recurrence(Some("FREQ=DAILY;COUNT=1")).as_deref(),
            Some("Every day · 1 time")
        );
        assert_eq!(
            describe_recurrence(Some("FREQ=DAILY;COUNT=5")).as_deref(),
            Some("Every day · 5 times")
        );
    }

    #[test]
    fn builds_rules_that_parse_back_to_the_same_description() {
        assert_eq!(
            build_recurrence(&RecurrenceInput {
                frequency: RecurrenceFrequency::Daily,
                interval: 1,
                weekdays: None,
                count: None
            }),
            "FREQ=DAILY"
        );
        assert_eq!(
            build_recurrence(&RecurrenceInput {
                frequency: RecurrenceFrequency::Daily,
                interval: 3,
                weekdays: None,
                count: None
            }),
            "FREQ=DAILY;INTERVAL=3"
        );
        assert_eq!(
            build_recurrence(&RecurrenceInput {
                frequency: RecurrenceFrequency::Weekly,
                interval: 1,
                weekdays: Some(vec![5, 1, 3]),
                count: None
            }),
            "FREQ=WEEKLY;BYDAY=MO,WE,FR"
        );
        let rule = build_recurrence(&RecurrenceInput {
            frequency: RecurrenceFrequency::Weekly,
            interval: 2,
            weekdays: Some(vec![2, 4]),
            count: Some(4),
        });
        assert_eq!(rule, "FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;COUNT=4");
        assert_eq!(
            describe_recurrence(Some(&rule)).as_deref(),
            Some("Every 2 weeks on Tue, Thu · 4 times")
        );
    }

    #[test]
    fn stops_expanding_a_recurring_block_at_its_count() {
        let block = make_block("lunch", "2026-12-21", 675.0, 750.0, Some("FREQ=DAILY;COUNT=3"));
        let dates: Vec<String> = expand_blocks(&[block.clone()], &dk("2026-12-21"), &dk("2027-01-10"))
            .into_iter()
            .map(|item| item.date_key.as_str().to_string())
            .collect();
        assert_eq!(dates, ["2026-12-21", "2026-12-22", "2026-12-23"]);
        let mut with_exception = block.clone();
        with_exception.recurrence_exceptions = vec![dk("2026-12-22")];
        let dates: Vec<String> = expand_blocks(&[with_exception], &dk("2026-12-21"), &dk("2027-01-10"))
            .into_iter()
            .map(|item| item.date_key.as_str().to_string())
            .collect();
        assert_eq!(dates, ["2026-12-21", "2026-12-23"]);
    }

    #[test]
    fn counts_occurrences_before_a_date_and_truncates_a_series() {
        let block = make_block("lunch", "2026-12-21", 675.0, 750.0, Some("FREQ=DAILY"));
        assert_eq!(count_occurrences_before(&block, &dk("2026-12-21")), 0);
        assert_eq!(count_occurrences_before(&block, &dk("2026-12-23")), 2);
        assert_eq!(count_occurrences_before(&block, &dk("2026-12-24")), 3);
        let truncated = truncate_series_before(&block, &dk("2026-12-23")).unwrap();
        assert_eq!(truncated.recurrence.as_deref(), Some("FREQ=DAILY;COUNT=2"));
        let dates: Vec<String> = expand_blocks(&[truncated], &dk("2026-12-21"), &dk("2026-12-25"))
            .into_iter()
            .map(|item| item.date_key.as_str().to_string())
            .collect();
        assert_eq!(dates, ["2026-12-21", "2026-12-22"]);
        assert!(truncate_series_before(&block, &dk("2026-12-21")).is_none());
        assert_eq!(
            with_recurrence_count("FREQ=WEEKLY;BYDAY=MO,WE;COUNT=9", 4),
            "FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4"
        );
    }

    #[test]
    fn splits_a_series_for_this_and_following_edits() {
        let block = make_block(
            "Deep work",
            "2026-12-21",
            540.0,
            660.0,
            Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"),
        );
        let split = split_series_for_following(&block, &dk("2026-12-23")).unwrap();
        assert_eq!(
            split.before.as_ref().unwrap().recurrence.as_deref(),
            Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=2")
        );
        assert_ne!(split.following.id, block.id);
        assert_eq!(
            split.following.recurrence.as_deref(),
            Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")
        );
        let before_dates: Vec<String> = expand_blocks(
            &[split.before.clone().unwrap()],
            &dk("2026-12-21"),
            &dk("2026-12-25"),
        )
        .into_iter()
        .map(|item| item.date_key.as_str().to_string())
        .collect();
        assert_eq!(before_dates, ["2026-12-21", "2026-12-22"]);
        let following_dates: Vec<String> =
            expand_blocks(&[split.following.clone()], &dk("2026-12-21"), &dk("2026-12-25"))
                .into_iter()
                .map(|item| item.date_key.as_str().to_string())
                .collect();
        assert_eq!(following_dates, ["2026-12-23", "2026-12-24", "2026-12-25"]);

        let counted = make_block("lunch", "2026-12-21", 675.0, 750.0, Some("FREQ=DAILY;COUNT=5"));
        let counted_split = split_series_for_following(&counted, &dk("2026-12-23")).unwrap();
        assert_eq!(
            counted_split.before.as_ref().unwrap().recurrence.as_deref(),
            Some("FREQ=DAILY;COUNT=2")
        );
        assert_eq!(
            counted_split.following.recurrence.as_deref(),
            Some("FREQ=DAILY;COUNT=3")
        );
        assert_eq!(
            expand_blocks(&[counted_split.following], &dk("2026-12-21"), &dk("2027-01-10")).len(),
            3
        );

        let first = split_series_for_following(&block, &dk("2026-12-21")).unwrap();
        assert!(first.before.is_none());
        assert_eq!(first.following.recurrence, block.recurrence);
    }

    #[test]
    fn splits_one_occurrence_out_of_a_series() {
        let block = make_block(
            "Deep work",
            "2026-12-21",
            540.0,
            660.0,
            Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"),
        );
        let split = split_block_occurrence(&block, &dk("2026-12-23")).unwrap();
        assert!(split.series.recurrence_exceptions.contains(&dk("2026-12-23")));
        assert!(split.single.recurrence.is_none());
        assert_eq!(date_key_of_timestamp(&split.single.start_time), dk("2026-12-23"));
        assert_eq!(timestamp_minutes_of_day(&split.single.start_time), 540.0);
        assert_eq!(timestamp_minutes_of_day(&split.single.end_time), 660.0);
        assert!(split_block_occurrence(&make_block("x", "2026-12-21", 0.0, 60.0, None), &dk("2026-12-21")).is_none());
    }

    #[test]
    fn expands_daily_and_weekly_rules_matching_weekdays() {
        let weekly = make_block(
            "Deep work",
            "2026-12-21",
            540.0,
            660.0,
            Some("FREQ=WEEKLY;BYDAY=MO,WE,FR"),
        );
        let dates: Vec<String> = expand_blocks(&[weekly], &dk("2026-12-21"), &dk("2026-12-27"))
            .into_iter()
            .map(|item| item.date_key.as_str().to_string())
            .collect();
        assert_eq!(dates, ["2026-12-21", "2026-12-23", "2026-12-25"]);

        let biweekly = make_block("Standup", "2026-12-21", 540.0, 570.0, Some("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO"));
        let dates: Vec<String> = expand_blocks(&[biweekly], &dk("2026-12-21"), &dk("2027-01-10"))
            .into_iter()
            .map(|item| item.date_key.as_str().to_string())
            .collect();
        assert_eq!(dates, ["2026-12-21", "2027-01-04"]);
    }

    #[test]
    fn all_day_blocks_cover_a_full_day_and_expand_across_days() {
        let mut block = make_block("Winter break", "2026-12-25", 0.0, 1440.0, None);
        block.is_all_day = true;
        let occurrences = expand_block(&block, &dk("2026-12-25"), &dk("2026-12-25"));
        assert_eq!(occurrences.len(), 1);
        assert_eq!(occurrences[0].start_minutes, 0.0);
        assert_eq!(occurrences[0].end_minutes, 1440.0);
        assert!(expand_block(&block, &dk("2026-12-26"), &dk("2026-12-26")).is_empty());
    }

    #[test]
    fn shift_timestamp_moves_days_and_minutes() {
        let start = timestamp_for(&dk("2026-12-23"), 540.0);
        let shifted = shift_timestamp(&start, 1, 60.0);
        assert_eq!(date_key_of_timestamp(&shifted), dk("2026-12-24"));
        assert_eq!(timestamp_minutes_of_day(&shifted), 600.0);
        let shifted_back = shift_timestamp(&start, -1, -90.0);
        assert_eq!(date_key_of_timestamp(&shifted_back), dk("2026-12-22"));
        assert_eq!(timestamp_minutes_of_day(&shifted_back), 450.0);
        let _ = add_days(&dk("2026-12-23"), 1);
    }

    #[test]
    fn shift_timestamp_matches_js_dst_and_fractional_minutes() {
        use chrono::FixedOffset;
        use chrono_tz::America::Los_Angeles;
        let spring = Timestamp::new("2026-03-07T10:30:00.000Z").unwrap();
        let shifted = shift_timestamp_in(&Los_Angeles, &spring, 1, -60.0);
        assert_eq!(shifted.as_str(), "2026-03-08T10:30:00.000Z");
        let fractional = Timestamp::new("2026-12-21T17:00:30.000Z").unwrap();
        let shifted = shift_timestamp_in(&Los_Angeles, &fractional, 0, 59.5);
        assert_eq!(shifted.as_str(), "2026-12-21T17:59:30.000Z");
        let pacific = FixedOffset::west_opt(8 * 3600).unwrap();
        let base = Timestamp::new("2026-12-21T17:30:30.000Z").unwrap();
        for (delta, expected) in [
            (-0.5, "2026-12-21T17:29:30.000Z"),
            (-1.5, "2026-12-21T17:28:30.000Z"),
            (59.5, "2026-12-21T18:29:30.000Z"),
        ] {
            assert_eq!(
                shift_timestamp_in(&pacific, &base, 0, delta).as_str(),
                expected,
                "delta {delta}"
            );
        }
        let local = shift_timestamp(&fractional, 0, 59.5);
        assert_eq!(local.as_str(), "2026-12-21T17:59:30.000Z");
    }

    #[test]
    fn expansion_and_counts_terminate_at_max_date() {
        let max = dk("9999-12-31");
        let daily = make_block("Daily", "9999-12-30", 540.0, 600.0, Some("FREQ=DAILY"));
        let occurrences = expand_block(&daily, &dk("9999-12-01"), &max);
        assert_eq!(occurrences.len(), 2);
        assert_eq!(occurrences[0].date_key.as_str(), "9999-12-30");
        assert_eq!(occurrences[1].date_key.as_str(), "9999-12-31");
        assert!(occurrences
            .iter()
            .all(|occurrence| DateKey::new(occurrence.date_key.as_str()).is_ok()));
        assert_eq!(count_occurrences_before(&daily, &max), 1);
        let late = make_block("Late", "9999-12-31", 9.0 * 60.0, 10.0 * 60.0, Some("FREQ=DAILY"));
        let occurrences = expand_block(&late, &max, &max);
        assert_eq!(occurrences.len(), 1);
        assert_eq!(occurrences[0].date_key.as_str(), "9999-12-31");
        assert!(occurrences
            .iter()
            .all(|occurrence| DateKey::new(occurrence.date_key.as_str()).is_ok()));
    }

    #[test]
    fn expansion_checks_utc_year_bounds_in_the_given_timezone() {
        use chrono_tz::America::Los_Angeles;
        use chrono_tz::Asia::Tokyo;
        let make_block_at = |title: &str, start: &str, end: &str, recurrence: Option<&str>| Block {
            id: BlockId::new(),
            title: title.into(),
            notes: String::new(),
            block_type: BlockType::Task,
            start_time: Timestamp::new(start).unwrap(),
            end_time: Timestamp::new(end).unwrap(),
            goal_id: None,
            task_id: None,
            is_completed: false,
            is_all_day: false,
            ritual: None,
            recurrence: recurrence.map(str::to_string),
            recurrence_exceptions: vec![],
            excluded_from_focus_score: false,
            energy_rating: None,
            reflection: None,
            source: BlockSource::Local,
            external_id: None,
        };
        let la = make_block_at(
            "LA late",
            "9999-12-31T07:00:00.000Z",
            "9999-12-31T07:30:00.000Z",
            Some("FREQ=DAILY"),
        );
        let occurrences = expand_block_in(&Los_Angeles, &la, &dk("9999-12-30"), &dk("9999-12-31"));
        assert_eq!(
            occurrences.len(),
            1,
            "the occurrence that would resolve to year 10000 UTC must be skipped"
        );
        assert_eq!(occurrences[0].date_key.as_str(), "9999-12-30");
        assert!(occurrences.iter().all(|occurrence| {
            Timestamp::new(occurrence.start_time.as_str()).is_ok()
                && Timestamp::new(occurrence.end_time.as_str()).is_ok()
        }));

        let tokyo = make_block_at(
            "Tokyo late",
            "9999-12-31T14:00:00.000Z",
            "9999-12-31T15:30:00.000Z",
            Some("FREQ=DAILY"),
        );
        let occurrences = expand_block_in(&Tokyo, &tokyo, &dk("9999-12-31"), &dk("9999-12-31"));
        assert_eq!(
            occurrences.len(),
            1,
            "a Tokyo occurrence ending after local midnight but within UTC 9999 must be kept"
        );
        assert_eq!(occurrences[0].start_minutes, 23.0 * 60.0);
        assert_eq!(occurrences[0].end_minutes, 24.0 * 60.0 + 30.0);
        assert!(Timestamp::new(occurrences[0].start_time.as_str()).is_ok());
        assert!(Timestamp::new(occurrences[0].end_time.as_str()).is_ok());
    }

    #[test]
    fn shift_timestamp_clamps_utc_years_outside_four_digits() {
        let max = Timestamp::new("9999-12-31T23:00:00.000Z").unwrap();
        let shifted = shift_timestamp_in(&Utc, &max, 1, 0.0);
        assert!(Timestamp::new(shifted.as_str()).is_ok(), "{shifted}");
        assert!(shifted.as_str().starts_with("9999-12-31"));
        let min = Timestamp::new("0000-01-01T00:30:00.000Z").unwrap();
        let shifted = shift_timestamp_in(&Utc, &min, -1, 0.0);
        assert!(Timestamp::new(shifted.as_str()).is_ok(), "{shifted}");
        assert!(shifted.as_str().starts_with("0000-01-01"));
    }

    #[test]
    fn recurrence_parser_matches_typescript_chunk_edge_cases() {
        assert_eq!(recurrence_count(Some("COUNT=;COUNT=5")), Some(5));
        assert_eq!(recurrence_count(Some("FREQ=DAILY;COUNT=abc")), None);
        let rule = parse_recurrence(Some("FREQ=WEEKLY=BAD")).expect("weekly rule");
        assert_eq!(rule.frequency, RecurrenceFrequency::Weekly);
    }
}
