//! Spotlight quick-schedule parsing (port of `packages/core/src/spotlight.ts`).

use crate::date::{date_key_of_timestamp, timestamp_for, to_date_key};
use crate::domain::{DateKey, Timestamp};
use crate::ids::GoalId;
use chrono::{Datelike, Duration, Local, NaiveDate, Timelike};

pub const SPOTLIGHT_MODES: [SpotlightMode; 3] = [SpotlightMode::Task, SpotlightMode::Journal, SpotlightMode::Coach];
pub const SPOTLIGHT_PLACEHOLDER: &str = "Deep work tomorrow at 2pm for 90m #goal";
pub const DEFAULT_QUICK_TASK_DURATION_MINUTES: u32 = 30;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SpotlightMode {
    Task,
    Journal,
    Coach,
}

impl SpotlightMode {
    pub fn as_str(self) -> &'static str {
        match self {
            SpotlightMode::Task => "task",
            SpotlightMode::Journal => "journal",
            SpotlightMode::Coach => "coach",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            SpotlightMode::Task => "Task",
            SpotlightMode::Journal => "Journal",
            SpotlightMode::Coach => "Coach",
        }
    }

    pub fn next(self) -> SpotlightMode {
        match self {
            SpotlightMode::Task => SpotlightMode::Journal,
            SpotlightMode::Journal => SpotlightMode::Coach,
            SpotlightMode::Coach => SpotlightMode::Task,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum QuickTaskMatchType {
    Time,
    Duration,
    Goal,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct QuickTaskMatch {
    pub match_type: QuickTaskMatchType,
    pub text: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum QuickTaskDateKind {
    Planned,
    Deadline,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParsedQuickTask {
    pub title: String,
    pub start_time: Option<Timestamp>,
    pub end_time: Option<Timestamp>,
    pub duration_minutes: Option<u32>,
    pub is_all_day: bool,
    pub date_kind: Option<QuickTaskDateKind>,
    pub goal_id: Option<GoalId>,
    pub goal_title: Option<String>,
    pub raw: String,
    pub matches: Vec<QuickTaskMatch>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct QuickTaskGoal {
    pub id: GoalId,
    pub name: String,
}

#[derive(Clone, Debug, Default)]
pub struct ParseQuickTaskOptions {
    pub now: Option<Timestamp>,
    pub goals: Vec<QuickTaskGoal>,
    pub default_duration_minutes: Option<u32>,
}

#[derive(Clone, Debug)]
struct SpanMatch {
    index: usize,
    length: usize,
    text: String,
}

#[derive(Clone, Debug)]
struct TimeMatch {
    index: usize,
    length: usize,
    text: String,
    hours: u32,
    minutes: u32,
    explicit_date: Option<NaiveDate>,
}

#[derive(Clone, Debug)]
struct DateMatch {
    index: usize,
    length: usize,
    text: String,
    date: NaiveDate,
    explicit_time: Option<(u32, u32)>,
}

fn remove_span(input: &str, index: usize, length: usize) -> String {
    let end = (index + length).min(input.len());
    let joined = format!("{}{}", &input[..index.min(input.len())], &input[end..]);
    joined.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn is_word_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

fn boundary_before(bytes: &[u8], index: usize) -> bool {
    index == 0 || !is_word_byte(bytes[index - 1])
}

fn boundary_after(bytes: &[u8], end: usize) -> bool {
    end >= bytes.len() || !is_word_byte(bytes[end])
}

fn find_word(hay: &str, needle: &str, from: usize) -> Option<usize> {
    let bytes = hay.as_bytes();
    let needle = needle.to_ascii_lowercase();
    let mut start = from;
    while start + needle.len() <= bytes.len() {
        let candidate = hay[start..].to_ascii_lowercase();
        if let Some(offset) = candidate.find(&needle) {
            let index = start + offset;
            let end = index + needle.len();
            if boundary_before(bytes, index) && boundary_after(bytes, end) {
                return Some(index);
            }
            start = index + 1;
        } else {
            return None;
        }
    }
    None
}

fn parse_u32(text: &str) -> Option<u32> {
    text.parse::<u32>().ok()
}

fn parse_number(text: &str) -> Option<f32> {
    let value = text.parse::<f32>().ok()?;
    value.is_finite().then_some(value)
}

fn start_of_day(date: NaiveDate) -> NaiveDate {
    date
}

fn add_days_date(date: NaiveDate, days: i64) -> NaiveDate {
    date + Duration::days(days)
}

fn local_timestamp(date: NaiveDate, hours: u32, minutes: u32) -> Timestamp {
    let key = to_date_key(date);
    let total = hours as f64 * 60.0 + minutes as f64;
    timestamp_for(&key, total)
}

fn end_of_day_timestamp(date: NaiveDate) -> Timestamp {
    let key = to_date_key(date);
    timestamp_for(&key, 24.0 * 60.0 - 1.0 / 60.0)
}

fn now_local(now: &Timestamp) -> chrono::DateTime<Local> {
    now.to_datetime().with_timezone(&Local)
}

pub fn next_quarter_hour(now: &Timestamp) -> Timestamp {
    let local = now_local(now);
    let minutes = local.minute();
    let rounded = (minutes as f64 / 15.0).ceil() as u32 * 15;
    let (hours, mins) = if rounded >= 60 {
        ((local.hour() + 1) % 24, 0)
    } else {
        (local.hour(), rounded)
    };
    let date = local.date_naive();
    let base = local_timestamp(date, hours, mins);
    if local.hour() == 23 && rounded >= 60 {
        let next = add_days_date(date, 1);
        local_timestamp(next, 0, 0)
    } else {
        base
    }
}

fn parse_duration(input: &str) -> Option<(u32, SpanMatch)> {
    let mut from = 0;
    while let Some(index) = find_word(input, "for", from) {
        let after = &input[index + 3..];
        let trimmed = after.trim_start();
        if trimmed.len() < after.len() {
            let ws_len = after.len() - trimmed.len();
            let digits_len = trimmed.bytes().take_while(|byte| byte.is_ascii_digit()).count();
            if digits_len > 0 {
                let mut number_len = digits_len;
                if trimmed.as_bytes().get(digits_len) == Some(&b'.') {
                    let frac = trimmed[digits_len + 1..]
                        .bytes()
                        .take_while(|byte| byte.is_ascii_digit())
                        .count();
                    if frac > 0 {
                        number_len = digits_len + 1 + frac;
                    }
                }
                let number_text = &trimmed[..number_len];
                let rest = &trimmed[number_len..];
                let rest_trimmed = rest.trim_start();
                {
                    let unit_len = rest_trimmed
                        .bytes()
                        .take_while(|byte| byte.is_ascii_alphabetic())
                        .count();
                    let unit = &rest_trimmed[..unit_len];
                    let unit_lower = unit.to_ascii_lowercase();
                    let valid_unit = matches!(
                        unit_lower.as_str(),
                        "m" | "min" | "mins" | "minute" | "minutes" | "h" | "hr" | "hrs" | "hour" | "hours"
                    );
                    if valid_unit {
                        let end = index + 3 + ws_len + number_len + (rest.len() - rest_trimmed.len()) + unit_len;
                        if boundary_after(input.as_bytes(), end) {
                            if let Some(amount) = parse_number(number_text) {
                                if amount > 0.0 {
                                    let minutes = if unit_lower.starts_with('h') {
                                        amount * 60.0
                                    } else {
                                        amount
                                    };
                                    return Some((
                                        minutes.round() as u32,
                                        SpanMatch {
                                            index,
                                            length: end - index,
                                            text: input[index..end].to_string(),
                                        },
                                    ));
                                }
                            }
                        }
                    }
                }
            }
        }
        from = index + 3;
    }
    None
}

fn parse_goal(input: &str, goals: &[QuickTaskGoal]) -> Option<(GoalId, String, SpanMatch)> {
    let hash = input.char_indices().find_map(|(index, character)| {
        if character != '#' {
            return None;
        }
        let rest = &input[index + 1..];
        let token_len = rest.find(char::is_whitespace).unwrap_or(rest.len());
        (token_len > 0).then_some(index)
    })?;
    let rest = &input[hash + 1..];
    let token_len = rest.find(char::is_whitespace).unwrap_or(rest.len());
    let token = rest[..token_len].to_ascii_lowercase().replace('-', " ");
    let normalize = |name: &str| name.to_ascii_lowercase().replace('-', " ");
    let goal = goals.iter().find(|item| normalize(&item.name) == token)?;
    Some((
        goal.id,
        goal.name.clone(),
        SpanMatch {
            index: hash,
            length: 1 + token_len,
            text: input[hash..hash + 1 + token_len].to_string(),
        },
    ))
}

fn parse_meridiem(input: &str) -> Option<TimeMatch> {
    let bytes = input.as_bytes();
    let lower: Vec<u8> = bytes.iter().map(|byte| byte.to_ascii_lowercase()).collect();
    let find_meridiem = |from: usize| -> Option<usize> {
        let mut search = from;
        while search + 2 <= lower.len() {
            let candidate = &lower[search..search + 2];
            let after_ok = boundary_after(bytes, search + 2);
            let before_ok = search == 0 || !(bytes[search - 1].is_ascii_alphabetic() || bytes[search - 1] == b'_');
            if (candidate == b"am" || candidate == b"pm") && after_ok && before_ok {
                return Some(search);
            }
            search += 1;
        }
        None
    };
    let mut next_meridiem = find_meridiem(0);
    while let Some(am_index) = next_meridiem {
        next_meridiem = find_meridiem(am_index + 2);
        let is_pm = &lower[am_index..am_index + 2] == b"pm";
        let mut cursor = am_index;
        while cursor > 0 && bytes[cursor - 1].is_ascii_whitespace() {
            cursor -= 1;
        }
        // Optional :MM
        let mut hour_end = cursor;
        let mut colon_minutes: Option<u32> = None;
        if cursor >= 3 && bytes[cursor - 3] == b':' {
            let minute_digits = &input[cursor - 2..cursor];
            if minute_digits.bytes().all(|byte| byte.is_ascii_digit()) {
                colon_minutes = minute_digits.parse::<u32>().ok();
                hour_end = cursor - 3;
            }
        }
        let mut hour_start = hour_end;
        while hour_start > 0 && bytes[hour_start - 1].is_ascii_digit() && hour_end - hour_start < 2 {
            hour_start -= 1;
        }
        let hour_text = &input[hour_start..hour_end];
        if hour_text.is_empty() || hour_text.len() > 2 {
            continue;
        }
        if hour_start > 0 && is_word_byte(bytes[hour_start - 1]) {
            continue;
        }
        let Some(raw_hour) = parse_u32(hour_text) else {
            continue;
        };
        let minutes = colon_minutes.unwrap_or(0);
        if !(1..=12).contains(&raw_hour) || minutes >= 60 {
            continue;
        }
        let hours = if raw_hour == 12 {
            if is_pm {
                12
            } else {
                0
            }
        } else if is_pm {
            raw_hour + 12
        } else {
            raw_hour
        };
        let mut match_start = hour_start;
        let before = input[..hour_start].to_ascii_lowercase();
        if let Some(prefix) = before.strip_suffix("at ") {
            if prefix.is_empty() || !is_word_byte(prefix.as_bytes()[prefix.len() - 1]) {
                match_start = hour_start - 3;
            }
        }
        return Some(TimeMatch {
            index: match_start,
            length: am_index + 2 - match_start,
            text: input[match_start..am_index + 2].to_string(),
            hours,
            minutes,
            explicit_date: None,
        });
    }
    None
}

fn parse_colon_time(input: &str) -> Option<TimeMatch> {
    let bytes = input.as_bytes();
    let lower = input.to_ascii_lowercase();
    let mut search = 0;
    while let Some(colon) = lower[search..].find(':').map(|offset| search + offset) {
        search = colon + 1;
        if colon < 1 || colon + 3 > bytes.len() {
            continue;
        }
        if !bytes[colon + 1].is_ascii_digit() || !bytes[colon + 2].is_ascii_digit() {
            continue;
        }
        let minute_digits = &input[colon + 1..colon + 3];
        if colon + 3 < bytes.len() && is_word_byte(bytes[colon + 3]) {
            continue;
        }
        let mut hour_start = colon;
        while hour_start > 0 && bytes[hour_start - 1].is_ascii_digit() && colon - hour_start < 2 {
            hour_start -= 1;
        }
        let hour_text = &input[hour_start..colon];
        if hour_text.is_empty() || hour_text.len() > 2 {
            continue;
        }
        if hour_start > 0 && is_word_byte(bytes[hour_start - 1]) {
            continue;
        }
        let Ok(hours) = hour_text.parse::<u32>() else {
            continue;
        };
        let minutes = minute_digits.parse::<u32>().unwrap_or(0);
        if hours > 23 || minutes > 59 {
            continue;
        }
        let mut match_start = hour_start;
        let before = &lower[..hour_start];
        if let Some(prefix) = before.strip_suffix("at ") {
            if prefix.is_empty() || !is_word_byte(prefix.as_bytes()[prefix.len() - 1]) {
                match_start = hour_start - 3;
            }
        }
        return Some(TimeMatch {
            index: match_start,
            length: colon + 3 - match_start,
            text: input[match_start..colon + 3].to_string(),
            hours,
            minutes,
            explicit_date: None,
        });
    }
    None
}

fn parse_bare_hour(input: &str) -> Option<TimeMatch> {
    let bytes = input.as_bytes();
    let mut from = 0;
    while let Some(at) = find_word(input, "at", from) {
        from = at + 2;
        let after = &input[at + 2..];
        let trimmed = after.trim_start();
        if trimmed.len() == after.len() {
            continue;
        }
        let ws_len = after.len() - trimmed.len();
        let digits = trimmed.bytes().take_while(|byte| byte.is_ascii_digit()).count();
        if digits == 0 || digits > 2 {
            continue;
        }
        let end = at + 2 + ws_len + digits;
        if !boundary_after(bytes, end) {
            continue;
        }
        let Some(raw) = parse_u32(&trimmed[..digits]) else {
            continue;
        };
        if raw <= 23 {
            let hours = if (1..=6).contains(&raw) { raw + 12 } else { raw };
            return Some(TimeMatch {
                index: at,
                length: end - at,
                text: input[at..end].to_string(),
                hours,
                minutes: 0,
                explicit_date: None,
            });
        }
    }
    None
}

fn parse_named_time(input: &str) -> Option<TimeMatch> {
    let named: [(&str, u32, u32); 5] = [
        ("noon", 12, 0),
        ("midnight", 0, 0),
        ("morning", 9, 0),
        ("afternoon", 14, 0),
        ("evening", 18, 0),
    ];
    let mut best: Option<TimeMatch> = None;
    for (word, hours, minutes) in named {
        if let Some(index) = find_word(input, word, 0) {
            let candidate = TimeMatch {
                index,
                length: word.len(),
                text: input[index..index + word.len()].to_string(),
                hours,
                minutes,
                explicit_date: None,
            };
            let better = match &best {
                None => true,
                Some(current) => candidate.index < current.index,
            };
            if better {
                best = Some(candidate);
            }
        }
    }
    best
}

fn parse_in_time(input: &str, now: &Timestamp) -> Option<TimeMatch> {
    let mut from = 0;
    while let Some(index) = find_word(input, "in", from) {
        from = index + 2;
        let after = &input[index + 2..];
        let trimmed = after.trim_start();
        if trimmed.len() == after.len() {
            continue;
        }
        let ws_len = after.len() - trimmed.len();
        let digits_len = trimmed.bytes().take_while(|byte| byte.is_ascii_digit()).count();
        if digits_len == 0 {
            continue;
        }
        let mut number_len = digits_len;
        if trimmed.as_bytes().get(digits_len) == Some(&b'.') {
            let frac = trimmed[digits_len + 1..]
                .bytes()
                .take_while(|byte| byte.is_ascii_digit())
                .count();
            if frac > 0 {
                number_len = digits_len + 1 + frac;
            }
        }
        let rest = &trimmed[number_len..];
        let rest_trimmed = rest.trim_start();
        let unit_len = rest_trimmed.bytes().take_while(|byte| byte.is_ascii_alphabetic()).count();
        let unit = rest_trimmed[..unit_len].to_ascii_lowercase();
        if !matches!(
            unit.as_str(),
            "m" | "min" | "mins" | "minute" | "minutes" | "h" | "hr" | "hrs" | "hour" | "hours"
        ) {
            continue;
        }
        let end = index + 2 + ws_len + number_len + (rest.len() - rest_trimmed.len()) + unit_len;
        if !boundary_after(input.as_bytes(), end) {
            continue;
        }
        let Some(amount) = parse_number(&trimmed[..number_len]) else {
            continue;
        };
        if amount <= 0.0 {
            continue;
        }
        let ms = if unit.starts_with('h') {
            (amount * 3_600_000.0) as i64
        } else {
            (amount * 60_000.0) as i64
        };
        let target = now.to_millis() + ms;
        let local = Timestamp::from_millis(target).to_datetime().with_timezone(&Local);
        return Some(TimeMatch {
            index,
            length: end - index,
            text: input[index..end].to_string(),
            hours: local.hour(),
            minutes: local.minute(),
            explicit_date: Some(local.date_naive()),
        });
    }
    None
}

fn parse_time(input: &str, now: &Timestamp) -> Option<TimeMatch> {
    let mut candidates: Vec<TimeMatch> = Vec::new();
    if let Some(item) = parse_meridiem(input) {
        candidates.push(item);
    }
    if let Some(item) = parse_colon_time(input) {
        candidates.push(item);
    }
    if let Some(item) = parse_bare_hour(input) {
        candidates.push(item);
    }
    if let Some(item) = parse_named_time(input) {
        candidates.push(item);
    }
    if let Some(item) = parse_in_time(input, now) {
        candidates.push(item);
    }
    candidates.sort_by(|a, b| a.index.cmp(&b.index).then_with(|| b.length.cmp(&a.length)));
    candidates.into_iter().next()
}

fn make_valid_date(year: i32, month: u32, day: u32) -> Option<NaiveDate> {
    NaiveDate::from_ymd_opt(year, month, day)
}

fn weekday_number(name: &str) -> Option<u32> {
    Some(match name {
        "sunday" | "sun" => 0,
        "monday" | "mon" => 1,
        "tuesday" | "tue" | "tues" => 2,
        "wednesday" | "wed" => 3,
        "thursday" | "thu" | "thur" | "thurs" => 4,
        "friday" | "fri" => 5,
        "saturday" | "sat" => 6,
        _ => return None,
    })
}

fn month_number(name: &str) -> Option<u32> {
    Some(match name {
        "jan" | "january" => 1,
        "feb" | "february" => 2,
        "mar" | "march" => 3,
        "apr" | "april" => 4,
        "may" => 5,
        "jun" | "june" => 6,
        "jul" | "july" => 7,
        "aug" | "august" => 8,
        "sep" | "sept" | "september" => 9,
        "oct" | "october" => 10,
        "nov" | "november" => 11,
        "dec" | "december" => 12,
        _ => return None,
    })
}

const MONTH_WORDS: [&str; 24] = [
    "january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
    "november", "december", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov",
    "dec",
];
const WEEKDAY_WORDS: [&str; 17] = [
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "mon", "tue", "tues",
    "wed", "thu", "thur", "thurs", "fri", "sat", "sun",
];

fn find_first_word(input: &str, words: &[&str]) -> Option<(usize, String)> {
    let mut best: Option<(usize, String)> = None;
    for word in words {
        if let Some(index) = find_word(input, word, 0) {
            let replace = match &best {
                None => true,
                Some((current, _)) => index < *current,
            };
            if replace {
                best = Some((index, word.to_string()));
            }
        }
    }
    best
}

fn parse_weekday_after(input: &str, after: usize) -> Option<(usize, String, u32)> {
    // Match one of the weekday words starting exactly at `after`.
    let rest = &input[after..];
    let lower = rest.to_ascii_lowercase();
    let mut best: Option<(usize, String)> = None;
    for word in WEEKDAY_WORDS {
        if lower.starts_with(word) {
            let end = after + word.len();
            if boundary_after(input.as_bytes(), end) {
                match &best {
                    Some((len, _)) if *len >= word.len() => {}
                    _ => best = Some((word.len(), word.to_string())),
                }
            }
        }
    }
    let (len, word) = best?;
    Some((after, word.clone(), len as u32))
}

fn parse_month_after(input: &str, after: usize) -> Option<(usize, String, usize)> {
    let rest = &input[after..];
    let lower = rest.to_ascii_lowercase();
    let mut best: Option<(usize, String)> = None;
    for word in MONTH_WORDS {
        if lower.starts_with(word) {
            let end = after + word.len();
            if boundary_after(input.as_bytes(), end) {
                match &best {
                    Some((len, _)) if *len >= word.len() => {}
                    _ => best = Some((word.len(), word.to_string())),
                }
            }
        }
    }
    let (len, word) = best?;
    Some((after, word, len))
}

fn parse_date(input: &str, now: &Timestamp) -> Option<DateMatch> {
    let local = now_local(now);
    let today = local.date_naive();
    let now_ms = now.to_millis();
    let mut candidates: Vec<DateMatch> = Vec::new();

    if let Some((index, word)) = find_first_word(input, &["today", "tonight", "tomorrow"]) {
        let length = word.len();
        if word == "tonight" {
            let tonight = local_timestamp(today, 20, 0);
            let date = if now_ms >= tonight.to_millis() {
                add_days_date(today, 1)
            } else {
                today
            };
            candidates.push(DateMatch {
                index,
                length,
                text: input[index..index + length].to_string(),
                date,
                explicit_time: Some((20, 0)),
            });
        } else {
            candidates.push(DateMatch {
                index,
                length,
                text: input[index..index + length].to_string(),
                date: if word == "tomorrow" {
                    add_days_date(today, 1)
                } else {
                    today
                },
                explicit_time: None,
            });
        }
    }

    if let Some(index) = find_word(input, "next", 0) {
        let after = input[index + 4..].trim_start();
        let ws = input[index + 4..].len() - after.len();
        if after.to_ascii_lowercase().starts_with("week") {
            let end = index + 4 + ws + 4;
            if boundary_after(input.as_bytes(), end) {
                candidates.push(DateMatch {
                    index,
                    length: end - index,
                    text: input[index..end].to_string(),
                    date: add_days_date(today, 7),
                    explicit_time: None,
                });
            }
        }
    }

    // in N days/weeks
    let mut from = 0;
    while let Some(index) = find_word(input, "in", from) {
        from = index + 2;
        let after = &input[index + 2..];
        let trimmed = after.trim_start();
        if trimmed.len() == after.len() {
            continue;
        }
        let ws_len = after.len() - trimmed.len();
        let digits = trimmed.bytes().take_while(|byte| byte.is_ascii_digit()).count();
        if digits == 0 {
            continue;
        }
        let rest = &trimmed[digits..];
        let rest_trimmed = rest.trim_start();
        let unit_len = rest_trimmed.bytes().take_while(|byte| byte.is_ascii_alphabetic()).count();
        let unit = rest_trimmed[..unit_len].to_ascii_lowercase();
        if !matches!(unit.as_str(), "d" | "day" | "days" | "w" | "week" | "weeks") {
            continue;
        }
        let end = index + 2 + ws_len + digits + (rest.len() - rest_trimmed.len()) + unit_len;
        if !boundary_after(input.as_bytes(), end) {
            continue;
        }
        let Ok(amount) = trimmed[..digits].parse::<i64>() else {
            continue;
        };
        if amount > 0 {
            let days = if unit.starts_with('w') { amount * 7 } else { amount };
            candidates.push(DateMatch {
                index,
                length: end - index,
                text: input[index..end].to_string(),
                date: add_days_date(today, days),
                explicit_time: None,
            });
            break;
        }
    }

    // ISO date: YYYY-MM-DD
    if let Some(index) = find_iso_date(input) {
        let year: i32 = input[index..index + 4].parse().unwrap_or(0);
        let month: u32 = input[index + 5..index + 7].parse().unwrap_or(1);
        let day: u32 = input[index + 8..index + 10].parse().unwrap_or(1);
        if let Some(date) = make_valid_date(year, month, day) {
            candidates.push(DateMatch {
                index,
                length: 10,
                text: input[index..index + 10].to_string(),
                date,
                explicit_time: None,
            });
        }
    }

    // Month day: "jan 5" / "February 31"
    if let Some((index, word, len)) = find_first_month_word(input) {
        let after = &input[index + len..];
        let trimmed = after.trim_start();
        let ws = after.len() - trimmed.len();
        let digits = trimmed.bytes().take_while(|byte| byte.is_ascii_digit()).count();
        if (1..=2).contains(&digits) {
            let mut end = index + len + ws + digits;
            let ordinal = ["st", "nd", "rd", "th"]
                .iter()
                .find(|suffix| input[end..].to_ascii_lowercase().starts_with(**suffix));
            if let Some(suffix) = ordinal {
                let candidate_end = end + suffix.len();
                if boundary_after(input.as_bytes(), candidate_end) {
                    end = candidate_end;
                }
            }
            if boundary_after(input.as_bytes(), end) {
                if let Some(month) = month_number(&word) {
                    let day: u32 = trimmed[..digits].parse().unwrap_or(1);
                    if (1..=31).contains(&day) {
                        let mut date = make_valid_date(today.year(), month, day);
                        if let Some(value) = date {
                            if value < today {
                                date = make_valid_date(today.year() + 1, month, day);
                            }
                        }
                        if let Some(date) = date {
                            candidates.push(DateMatch {
                                index,
                                length: end - index,
                                text: input[index..end].to_string(),
                                date,
                                explicit_time: None,
                            });
                        }
                    }
                }
            }
        }
    }

    // Day month: "5 jan"
    if let Some((index, digits, word_start, month_len)) = find_day_month(input) {
        {
            let full_end = word_start + month_len;
            let word = input[word_start..full_end].to_string();
            if let Some(month) = month_number(&word) {
                let day: u32 = input[index..index + digits].parse().unwrap_or(1);
                if (1..=31).contains(&day) {
                    let mut date = make_valid_date(today.year(), month, day);
                    if let Some(value) = date {
                        if value < today {
                            date = make_valid_date(today.year() + 1, month, day);
                        }
                    }
                    if let Some(date) = date {
                        candidates.push(DateMatch {
                            index,
                            length: full_end - index,
                            text: input[index..full_end].to_string(),
                            date,
                            explicit_time: None,
                        });
                    }
                }
            }
        }
    }

    // Slash dates: M/D(/YYYY)
    if let Some((index, length, month, day, year)) = find_slash_date(input) {
        let month = month.saturating_sub(1);
        if month <= 11 && (1..=31).contains(&day) {
            let year = match year {
                Some(raw) => {
                    if raw < 100 {
                        2000 + raw
                    } else {
                        raw
                    }
                }
                None => today.year(),
            };
            let mut date = make_valid_date(year, month + 1, day);
            if year_is_missing(input, index, length) {
                if let Some(value) = date {
                    if value < today {
                        date = make_valid_date(year + 1, month + 1, day);
                    }
                }
            }
            if let Some(date) = date {
                candidates.push(DateMatch {
                    index,
                    length,
                    text: input[index..index + length].to_string(),
                    date,
                    explicit_time: None,
                });
            }
        }
    }

    // next weekday
    let mut from = 0;
    while let Some(index) = find_word(input, "next", from) {
        from = index + 4;
        let after = &input[index + 4..];
        let trimmed = after.trim_start();
        let ws = after.len() - trimmed.len();
        if ws == 0 {
            continue;
        }
        if let Some((_, word, len)) = parse_weekday_after(input, index + 4 + ws) {
            if let Some(target) = weekday_number(&word) {
                let current = today.weekday().num_days_from_sunday();
                let mut delta = (target as i64 - current as i64 + 7) % 7;
                if delta == 0 {
                    delta = 7;
                }
                let end = index + 4 + ws + len as usize;
                candidates.push(DateMatch {
                    index,
                    length: end - index,
                    text: input[index..end].to_string(),
                    date: add_days_date(today, delta),
                    explicit_time: None,
                });
            }
        }
    }

    // weekday
    if let Some((index, word)) = find_first_word(input, &WEEKDAY_WORDS) {
        if let Some(target) = weekday_number(&word) {
            let current = today.weekday().num_days_from_sunday();
            let delta = (target as i64 - current as i64 + 7) % 7;
            candidates.push(DateMatch {
                index,
                length: word.len(),
                text: input[index..index + word.len()].to_string(),
                date: add_days_date(today, delta),
                explicit_time: None,
            });
        }
    }

    candidates.sort_by(|a, b| a.index.cmp(&b.index).then_with(|| b.length.cmp(&a.length)));
    candidates.into_iter().next()
}

fn find_iso_date(input: &str) -> Option<usize> {
    let bytes = input.as_bytes();
    for index in 0..bytes.len() {
        if index + 10 > bytes.len() {
            break;
        }
        let window = &bytes[index..index + 10];
        let shape = window[0..4].iter().all(u8::is_ascii_digit)
            && window[4] == b'-'
            && window[5].is_ascii_digit()
            && window[6].is_ascii_digit()
            && window[7] == b'-'
            && window[8].is_ascii_digit()
            && window[9].is_ascii_digit();
        if shape && boundary_before(bytes, index) && boundary_after(bytes, index + 10) {
            return Some(index);
        }
    }
    None
}

fn find_first_month_word(input: &str) -> Option<(usize, String, usize)> {
    let mut best: Option<(usize, String, usize)> = None;
    for word in MONTH_WORDS {
        let mut from = 0;
        while let Some(index) = find_word(input, word, from) {
            from = index + 1;
            match &best {
                Some((current, _, _)) if *current <= index => {}
                _ => best = Some((index, word.to_string(), word.len())),
            }
        }
    }
    best
}

fn find_day_month(input: &str) -> Option<(usize, usize, usize, usize)> {
    let bytes = input.as_bytes();
    for index in 0..bytes.len() {
        if index > 0 && is_word_byte(bytes[index - 1]) {
            continue;
        }
        let digits = bytes[index..].iter().take_while(|byte| byte.is_ascii_digit()).count();
        if digits == 0 || digits > 2 {
            continue;
        }
        let mut cursor = index + digits;
        for suffix in ["st", "nd", "rd", "th"] {
            if input[cursor..].to_ascii_lowercase().starts_with(suffix) {
                cursor += suffix.len();
                break;
            }
        }
        let rest = &input[cursor..];
        let ws = rest.len() - rest.trim_start().len();
        if ws == 0 {
            continue;
        }
        let word_start = cursor + ws;
        if let Some((_, _, len)) = parse_month_after(input, word_start) {
            return Some((index, digits, word_start, len));
        }
    }
    None
}

fn find_slash_date(input: &str) -> Option<(usize, usize, u32, u32, Option<i32>)> {
    let bytes = input.as_bytes();
    for index in 0..bytes.len() {
        if index > 0 && is_word_byte(bytes[index - 1]) {
            continue;
        }
        let month_digits = bytes[index..].iter().take_while(|byte| byte.is_ascii_digit()).count();
        if month_digits == 0 || month_digits > 2 {
            continue;
        }
        let slash = index + month_digits;
        if bytes.get(slash) != Some(&b'/') {
            continue;
        }
        let day_start = slash + 1;
        let day_digits = bytes[day_start..].iter().take_while(|byte| byte.is_ascii_digit()).count();
        if day_digits == 0 || day_digits > 2 {
            continue;
        }
        let mut end = day_start + day_digits;
        let mut year = None;
        if bytes.get(end) == Some(&b'/') {
            let year_start = end + 1;
            let year_digits = bytes[year_start..].iter().take_while(|byte| byte.is_ascii_digit()).count();
            if (2..=4).contains(&year_digits) {
                let raw_end = year_start + year_digits;
                if boundary_after(bytes, raw_end) {
                    year = input[year_start..raw_end].parse::<i32>().ok();
                    end = raw_end;
                }
            }
        }
        if !boundary_after(bytes, end) {
            continue;
        }
        let month: u32 = input[index..index + month_digits].parse().ok()?;
        let day: u32 = input[day_start..day_start + day_digits].parse().ok()?;
        return Some((index, end - index, month, day, year));
    }
    None
}

fn year_is_missing(input: &str, index: usize, length: usize) -> bool {
    !input[index..index + length].contains("/", ) || input[index..index + length].matches('/').count() < 2
}

struct Combined {
    date: Option<NaiveDate>,
    has_explicit_time: bool,
    span: Option<SpanMatch>,
}

fn between_is_adjacent(between: &str) -> bool {
    let lower = between.to_ascii_lowercase();
    let trimmed = lower.trim_start_matches(|c: char| c.is_ascii_whitespace() || c == ',');
    let trimmed = trimmed.trim_end_matches(|c: char| c.is_ascii_whitespace() || c == ',');
    trimmed.is_empty() || matches!(trimmed, "at" | "on" | "by")
}

fn combine_date_and_time(
    input: &str,
    date_match: Option<&DateMatch>,
    time_match: Option<&TimeMatch>,
) -> Combined {
    if let (Some(date_match), Some(time_match)) = (date_match, time_match) {
        let date_start = date_match.index;
        let date_end = date_match.index + date_match.length;
        let time_start = time_match.index;
        let time_end = time_match.index + time_match.length;
        let adjacent_after = time_start >= date_end && between_is_adjacent(&input[date_end..time_start]);
        let adjacent_before = date_start >= time_end && between_is_adjacent(&input[time_end..date_start]);
        if adjacent_after || adjacent_before {
            let start = date_start.min(time_start);
            let end = date_end.max(time_end);
            return Combined {
                date: Some(date_match.date),
                has_explicit_time: true,
                span: Some(SpanMatch {
                    index: start,
                    length: end - start,
                    text: input[start..end].to_string(),
                }),
            };
        }
    }
    if let Some(date_match) = date_match {
        return Combined {
            date: Some(date_match.date),
            has_explicit_time: date_match.explicit_time.is_some(),
            span: Some(SpanMatch {
                index: date_match.index,
                length: date_match.length,
                text: date_match.text.clone(),
            }),
        };
    }
    if let Some(time_match) = time_match {
        return Combined {
            date: time_match.explicit_date,
            has_explicit_time: true,
            span: Some(SpanMatch {
                index: time_match.index,
                length: time_match.length,
                text: time_match.text.clone(),
            }),
        };
    }
    Combined {
        date: None,
        has_explicit_time: false,
        span: None,
    }
}

fn due_prefix(before: &str) -> Option<usize> {
    let trimmed = before.trim_end_matches(|c: char| c.is_ascii_whitespace());
    let ws = before.len() - trimmed.len();
    let lower = trimmed.to_ascii_lowercase();
    for phrase in ["due by", "due", "by"] {
        if lower.ends_with(phrase) {
            let start = trimmed.len() - phrase.len();
            if start == 0 || !is_word_byte(before.as_bytes()[start - 1]) {
                let _ = ws;
                return Some(start);
            }
        }
    }
    None
}

fn strip_trailing_preposition(input: &str) -> String {
    let trimmed = input.trim_end();
    let lower = trimmed.to_ascii_lowercase();
    for word in ["from", "at", "by", "in", "on", "for"] {
        if lower.ends_with(word) {
            let start = trimmed.len() - word.len();
            if start == 0 || !is_word_byte(trimmed.as_bytes()[start - 1]) {
                let head = trimmed[..start].trim_end();
                return head.split_whitespace().collect::<Vec<_>>().join(" ");
            }
        }
    }
    trimmed.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn parse_quick_task(input: &str, options: ParseQuickTaskOptions) -> ParsedQuickTask {
    let now = options.now.unwrap_or_else(Timestamp::now);
    let goals = options.goals;
    let default_duration = options.default_duration_minutes.unwrap_or(DEFAULT_QUICK_TASK_DURATION_MINUTES);
    let raw = input.to_string();
    let mut remaining = input.trim().to_string();
    let mut matches: Vec<QuickTaskMatch> = Vec::new();

    let goal = parse_goal(&remaining, &goals);
    if let Some((_, _, span)) = &goal {
        matches.push(QuickTaskMatch {
            match_type: QuickTaskMatchType::Goal,
            text: span.text.clone(),
        });
        remaining = remove_span(&remaining, span.index, span.length);
    }

    let duration = parse_duration(&remaining);
    if let Some((_, span)) = &duration {
        matches.push(QuickTaskMatch {
            match_type: QuickTaskMatchType::Duration,
            text: span.text.clone(),
        });
        remaining = remove_span(&remaining, span.index, span.length);
    }

    let date_match = parse_date(&remaining, &now);
    let time_match = parse_time(&remaining, &now);
    let combined = combine_date_and_time(&remaining, date_match.as_ref(), time_match.as_ref());

    let mut start_time: Option<Timestamp> = None;
    let mut end_time: Option<Timestamp> = None;
    let mut duration_minutes = duration.as_ref().map(|(minutes, _)| *minutes);
    let mut is_all_day = false;
    let mut date_kind: Option<QuickTaskDateKind> = None;
    let mut date_kind_prefix = false;

    if let Some(base_span) = &combined.span {
        let mut date_span = base_span.clone();
        let before = &remaining[..base_span.index.min(remaining.len())];
        if let Some(due_index) = due_prefix(before) {
            date_kind_prefix = true;
            let end = base_span.index + base_span.length;
            date_span = SpanMatch {
                index: due_index,
                length: end - due_index,
                text: remaining[due_index..end].to_string(),
            };
        }
        matches.push(QuickTaskMatch {
            match_type: QuickTaskMatchType::Time,
            text: date_span.text.clone(),
        });
        remaining = remove_span(&remaining, date_span.index, date_span.length);
    }

    let local_now = now_local(&now);
    if combined.date.is_some() && combined.has_explicit_time {
        let date = combined.date.expect("checked");
        if date_kind_prefix {
            is_all_day = true;
            start_time = Some(local_timestamp(start_of_day(date), 0, 0));
            end_time = Some(end_of_day_timestamp(date));
            date_kind = Some(QuickTaskDateKind::Deadline);
            duration_minutes = None;
        } else {
            let explicit = time_match
                .as_ref()
                .map(|item| (item.hours, item.minutes))
                .or_else(|| date_match.as_ref().and_then(|item| item.explicit_time));
            if let Some((hours, minutes)) = explicit {
                let start = local_timestamp(date, hours, minutes);
                let minutes = duration_minutes.unwrap_or(default_duration);
                duration_minutes = Some(minutes);
                start_time = Some(start.clone());
                end_time = Some(Timestamp::from_millis(start.to_millis() + minutes as i64 * 60_000));
            }
        }
    } else if combined.date.is_some() && !combined.has_explicit_time {
        let date = combined.date.expect("checked");
        if duration_minutes.is_some() && !date_kind_prefix {
            let start = local_timestamp(date, 12, 0);
            let minutes = duration_minutes.unwrap_or(default_duration);
            start_time = Some(start.clone());
            end_time = Some(Timestamp::from_millis(start.to_millis() + minutes as i64 * 60_000));
        } else {
            is_all_day = true;
            start_time = Some(local_timestamp(date, 0, 0));
            end_time = Some(end_of_day_timestamp(date));
            date_kind = Some(if date_kind_prefix {
                QuickTaskDateKind::Deadline
            } else {
                QuickTaskDateKind::Planned
            });
            if date_kind_prefix {
                duration_minutes = None;
            }
        }
    } else if combined.has_explicit_time && time_match.is_some() {
        let time = time_match.as_ref().expect("checked");
        let explicit = date_match
            .as_ref()
            .and_then(|item| item.explicit_time)
            .unwrap_or((time.hours, time.minutes));
        let base_date = if let Some(explicit_date) = time.explicit_date {
            explicit_date
        } else {
            let candidate = local_timestamp(local_now.date_naive(), explicit.0, explicit.1);
            if candidate.to_millis() > now.to_millis() {
                local_now.date_naive()
            } else {
                add_days_date(local_now.date_naive(), 1)
            }
        };
        if date_kind_prefix {
            is_all_day = true;
            start_time = Some(local_timestamp(base_date, 0, 0));
            end_time = Some(end_of_day_timestamp(base_date));
            date_kind = Some(QuickTaskDateKind::Deadline);
            duration_minutes = None;
        } else {
            let start = local_timestamp(base_date, explicit.0, explicit.1);
            let minutes = duration_minutes.unwrap_or(default_duration);
            duration_minutes = Some(minutes);
            start_time = Some(start.clone());
            end_time = Some(Timestamp::from_millis(start.to_millis() + minutes as i64 * 60_000));
        }
    } else if duration_minutes.is_some() {
        let start = next_quarter_hour(&now);
        let minutes = duration_minutes.unwrap_or(default_duration);
        start_time = Some(start.clone());
        end_time = Some(Timestamp::from_millis(start.to_millis() + minutes as i64 * 60_000));
    }

    let mut title = strip_trailing_preposition(&remaining);
    if title.is_empty() {
        title = "Untitled".to_string();
    }

    ParsedQuickTask {
        title,
        start_time,
        end_time,
        duration_minutes,
        is_all_day,
        date_kind,
        goal_id: goal.as_ref().map(|(id, _, _)| *id),
        goal_title: goal.as_ref().map(|(_, title, _)| title.clone()),
        raw,
        matches,
    }
}

pub fn goal_token_query(input: &str) -> Option<String> {
    let hash = input.rfind('#')?;
    let rest = &input[hash + 1..];
    if rest.chars().any(|c| c.is_whitespace()) {
        return None;
    }
    Some(rest.to_string())
}

pub fn strip_token(input: &str, token: &str) -> String {
    match input.find(token) {
        Some(index) => remove_span(input, index, token.len()),
        None => input.to_string(),
    }
}

pub fn filter_goals_for_token(goals: &[QuickTaskGoal], query: &str) -> Vec<QuickTaskGoal> {
    let normalized = query.to_ascii_lowercase();
    if normalized.is_empty() {
        return goals.to_vec();
    }
    goals
        .iter()
        .filter(|goal| {
            let name = goal.name.to_ascii_lowercase();
            name.starts_with(&normalized) || name.contains(&normalized)
        })
        .cloned()
        .collect()
}

pub fn format_quick_task_when(parsed: &ParsedQuickTask) -> Option<String> {
    let start = parsed.start_time.as_ref()?;
    let local = start.to_datetime().with_timezone(&Local);
    let date_label = format!("{}, {}", local.format("%a"), format_month_day(local.month(), local.day()));
    if parsed.is_all_day {
        return Some(format!("{date_label} · All day"));
    }
    let time = format_clock_time(local.hour(), local.minute());
    match &parsed.end_time {
        Some(end) => {
            let end_local = end.to_datetime().with_timezone(&Local);
            Some(format!(
                "{date_label} · {time} – {}",
                format_clock_time(end_local.hour(), end_local.minute())
            ))
        }
        None => Some(format!("{date_label} · {time}")),
    }
}

fn format_month_day(month: u32, day: u32) -> String {
    let name = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ][(month.clamp(1, 12) - 1) as usize];
    format!("{name} {day}")
}

pub fn format_clock_time(hour: u32, minute: u32) -> String {
    let suffix = if hour >= 12 { "PM" } else { "AM" };
    let display = match hour % 12 {
        0 => 12,
        value => value,
    };
    format!("{display}:{minute:02} {suffix}")
}

pub fn quick_task_date_key(parsed: &ParsedQuickTask) -> Option<DateKey> {
    parsed.start_time.as_ref().map(date_key_of_timestamp)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Local;

    fn now() -> Timestamp {
        timestamp_for(&DateKey::new("2026-12-26").unwrap(), 10.0 * 60.0 + 7.0)
    }

    fn goals() -> Vec<QuickTaskGoal> {
        vec![
            QuickTaskGoal {
                id: GoalId::from_uuid(uuid::Uuid::from_u128(1)),
                name: "Inbox".into(),
            },
            QuickTaskGoal {
                id: GoalId::from_uuid(uuid::Uuid::from_u128(2)),
                name: "Fully backtest 5 PMT strategies".into(),
            },
        ]
    }

    fn parse(input: &str) -> ParsedQuickTask {
        parse_quick_task(
            input,
            ParseQuickTaskOptions {
                now: Some(now()),
                goals: goals(),
                default_duration_minutes: None,
            },
        )
    }

    fn parse_at(input: &str, at: Timestamp) -> ParsedQuickTask {
        parse_quick_task(
            input,
            ParseQuickTaskOptions {
                now: Some(at),
                goals: goals(),
                default_duration_minutes: None,
            },
        )
    }

    fn local(ts: &Timestamp) -> (String, u32, u32) {
        let local = ts.to_datetime().with_timezone(&Local);
        (
            local.date_naive().format("%Y-%m-%d").to_string(),
            local.hour(),
            local.minute(),
        )
    }

    fn date_of(input: &str) -> Option<(String, u32, u32)> {
        parse(input).start_time.as_ref().map(local)
    }

    #[test]
    fn parses_the_placeholder_example() {
        let parsed = parse("Deep work tomorrow at 2pm for 90m #inbox");
        assert_eq!(parsed.title, "Deep work");
        assert_eq!(parsed.start_time.as_ref().map(local), Some(("2026-12-27".into(), 14, 0)));
        assert_eq!(parsed.end_time.as_ref().map(local), Some(("2026-12-27".into(), 15, 30)));
        assert_eq!(parsed.duration_minutes, Some(90));
        assert!(!parsed.is_all_day);
        assert_eq!(parsed.date_kind, None);
        let inbox = &goals()[0];
        assert_eq!(parsed.goal_id, Some(inbox.id));
        assert_eq!(parsed.goal_title.as_deref(), Some("Inbox"));
        let matches: Vec<_> = parsed
            .matches
            .iter()
            .map(|item| (item.match_type, item.text.as_str()))
            .collect();
        assert_eq!(
            matches,
            [
                (QuickTaskMatchType::Goal, "#inbox"),
                (QuickTaskMatchType::Duration, "for 90m"),
                (QuickTaskMatchType::Time, "tomorrow at 2pm"),
            ]
        );
        assert_eq!(SPOTLIGHT_PLACEHOLDER, "Deep work tomorrow at 2pm for 90m #goal");
    }

    #[test]
    fn keeps_a_plain_title_and_parses_durations() {
        let parsed = parse("Buy milk");
        assert_eq!(parsed.title, "Buy milk");
        assert!(parsed.start_time.is_none());
        assert!(parsed.end_time.is_none());
        assert_eq!(parsed.duration_minutes, None);
        assert!(!parsed.is_all_day);
        assert_eq!(parsed.date_kind, None);
        assert!(parsed.matches.is_empty());

        let parsed = parse("Write report for 45m");
        assert_eq!(parsed.title, "Write report");
        assert_eq!(parsed.start_time.as_ref().map(local), Some(("2026-12-26".into(), 10, 15)));
        assert_eq!(parsed.end_time.as_ref().map(local), Some(("2026-12-26".into(), 11, 0)));
        assert_eq!(parsed.duration_minutes, Some(45));
        assert_eq!(parsed.matches[0].text, "for 45m");

        assert_eq!(parse("Deep work for 1.5h").duration_minutes, Some(90));
        assert_eq!(parse("Deep work for 2 hours").duration_minutes, Some(120));
        assert_eq!(parse("Deep work for 30 minutes").duration_minutes, Some(30));
        assert_eq!(parse("Deep work for 90 min").duration_minutes, Some(90));
    }

    #[test]
    fn parses_time_only_and_rolls_past_times_to_tomorrow() {
        let today = parse("Call mom at 3pm");
        assert_eq!(today.start_time.as_ref().map(local), Some(("2026-12-26".into(), 15, 0)));
        assert_eq!(today.end_time.as_ref().map(local), Some(("2026-12-26".into(), 15, 30)));
        assert_eq!(today.duration_minutes, Some(30));
        assert_eq!(today.title, "Call mom");
        let past = parse("Call mom at 9am");
        assert_eq!(past.start_time.as_ref().map(local), Some(("2026-12-27".into(), 9, 0)));

        assert_eq!(date_of("Deep work at 14:00 for 1.5h"), Some(("2026-12-26".into(), 14, 0)));
        assert_eq!(
            parse("Deep work at 14:00 for 1.5h").end_time.as_ref().map(local),
            Some(("2026-12-26".into(), 15, 30))
        );
        assert_eq!(date_of("Deep work at 2"), Some(("2026-12-26".into(), 14, 0)));
        assert_eq!(date_of("Deep work at 9"), Some(("2026-12-27".into(), 9, 0)));
        assert_eq!(date_of("Standup at 9:30"), Some(("2026-12-27".into(), 9, 30)));
    }

    #[test]
    fn parses_named_times_and_all_day_dates() {
        assert_eq!(date_of("Lunch at noon"), Some(("2026-12-26".into(), 12, 0)));
        assert_eq!(date_of("Deploy at midnight"), Some(("2026-12-27".into(), 0, 0)));
        assert_eq!(date_of("Review in the morning"), Some(("2026-12-27".into(), 9, 0)));
        assert_eq!(date_of("Call tonight"), Some(("2026-12-26".into(), 20, 0)));

        let parsed = parse("Lunch tomorrow");
        assert_eq!(parsed.title, "Lunch");
        assert!(parsed.is_all_day);
        assert_eq!(parsed.date_kind, Some(QuickTaskDateKind::Planned));
        assert_eq!(parsed.start_time.as_ref().map(local), Some(("2026-12-27".into(), 0, 0)));
        assert_eq!(parsed.duration_minutes, None);
        assert_eq!(quick_task_date_key(&parsed).unwrap().as_str(), "2026-12-27");
    }

    #[test]
    fn marks_due_and_by_dates_as_deadlines() {
        let parsed = parse("Submit taxes due by friday");
        assert_eq!(parsed.title, "Submit taxes");
        assert!(parsed.is_all_day);
        assert_eq!(parsed.date_kind, Some(QuickTaskDateKind::Deadline));
        assert_eq!(parsed.start_time.as_ref().map(local), Some(("2027-01-01".into(), 0, 0)));
        assert_eq!(parsed.matches[0].text, "due by friday");
        let by = parse("Send invoice by tomorrow");
        assert_eq!(by.title, "Send invoice");
        assert_eq!(by.date_kind, Some(QuickTaskDateKind::Deadline));
        assert_eq!(by.start_time.as_ref().map(local), Some(("2026-12-27".into(), 0, 0)));

        let timed = parse("Submit taxes due by friday at 5pm");
        assert_eq!(timed.title, "Submit taxes");
        assert!(timed.is_all_day);
        assert_eq!(timed.date_kind, Some(QuickTaskDateKind::Deadline));
        assert_eq!(timed.start_time.as_ref().map(local), Some(("2027-01-01".into(), 0, 0)));
        assert_eq!(timed.duration_minutes, None);
        assert_eq!(timed.matches[0].text, "due by friday at 5pm");
        let by = parse("Send invoice by tomorrow at 9am");
        assert_eq!(by.title, "Send invoice");
        assert!(by.is_all_day);
        assert_eq!(by.date_kind, Some(QuickTaskDateKind::Deadline));
    }

    #[test]
    fn parses_weekdays_next_week_and_in_durations() {
        let saturday = timestamp_for(&DateKey::new("2026-12-26").unwrap(), 600.0);
        let start = |input: &str| parse_at(input, saturday.clone()).start_time.as_ref().map(local);
        assert_eq!(start("Review monday"), Some(("2026-12-28".into(), 0, 0)));
        assert_eq!(start("Review next monday"), Some(("2026-12-28".into(), 0, 0)));
        assert_eq!(start("Review saturday"), Some(("2026-12-26".into(), 0, 0)));
        assert_eq!(start("Review next saturday"), Some(("2027-01-02".into(), 0, 0)));
        let plan = parse_at("Plan sprint next monday at 9am for 1h", saturday.clone());
        assert_eq!(plan.title, "Plan sprint");
        assert_eq!(plan.duration_minutes, Some(60));
        assert_eq!(plan.start_time.as_ref().map(local), Some(("2026-12-28".into(), 9, 0)));

        assert_eq!(date_of("Plan next week"), Some(("2027-01-02".into(), 0, 0)));
        assert!(parse("Plan next week").is_all_day);
        assert_eq!(date_of("Follow up in 3 days"), Some(("2026-12-29".into(), 0, 0)));
        assert!(parse("Follow up in 3 days").is_all_day);
        assert_eq!(date_of("Call in 2 hours"), Some(("2026-12-26".into(), 12, 7)));
        assert_eq!(parse("Call in 2 hours").end_time.as_ref().map(local), Some(("2026-12-26".into(), 12, 37)));
        assert_eq!(date_of("Stretch in 30 minutes"), Some(("2026-12-26".into(), 10, 37)));
    }

    #[test]
    fn parses_month_names_day_month_iso_and_slash_dates() {
        assert_eq!(date_of("Dentist jan 5 at 10am"), Some(("2027-01-05".into(), 10, 0)));
        assert_eq!(date_of("Dentist 5 jan at 10am"), Some(("2027-01-05".into(), 10, 0)));
        assert_eq!(date_of("Retro on 2027-01-05"), Some(("2027-01-05".into(), 0, 0)));
        assert_eq!(parse("Retro on 2027-01-05").title, "Retro");
        assert_eq!(date_of("Party 12/31"), Some(("2026-12-31".into(), 0, 0)));
        assert_eq!(date_of("Party 1/2"), Some(("2027-01-02".into(), 0, 0)));
    }

    #[test]
    fn supports_time_before_date_and_date_with_duration() {
        assert_eq!(date_of("Deep work 2pm friday"), Some(("2027-01-01".into(), 14, 0)));
        let workshop = parse("Workshop tomorrow for 2h");
        assert_eq!(workshop.start_time.as_ref().map(local), Some(("2026-12-27".into(), 12, 0)));
        assert_eq!(workshop.end_time.as_ref().map(local), Some(("2026-12-27".into(), 14, 0)));
        assert!(!workshop.is_all_day);
    }

    #[test]
    fn matches_goals_and_keeps_unknown_hashtags() {
        let matched = parse("Backtest #fully-backtest-5-pmt-strategies");
        assert_eq!(matched.goal_id, Some(goals()[1].id));
        assert_eq!(matched.title, "Backtest");
        let unknown = parse("Deep work #unknown");
        assert_eq!(unknown.goal_id, None);
        assert_eq!(unknown.title, "Deep work #unknown");
    }

    #[test]
    fn parses_non_ascii_input_without_panicking() {
        let cafe = parse("Café at 2pm");
        assert_eq!(cafe.title, "Café");
        assert_eq!(date_of("Café at 2pm"), Some(("2026-12-26".into(), 14, 0)));
        let rocket = parse("Plan 🚀 launch at 2pm");
        assert_eq!(rocket.title, "Plan 🚀 launch");
        assert_eq!(date_of("Plan 🚀 launch at 2pm"), Some(("2026-12-26".into(), 14, 0)));
        let cjk = parse("写报告 tomorrow at 9am");
        assert_eq!(cjk.title, "写报告");
        assert_eq!(date_of("写报告 tomorrow at 9am"), Some(("2026-12-27".into(), 9, 0)));
        assert_eq!(parse("写报告").title, "写报告");
        assert_eq!(parse("12:é meeting").title, "12:é meeting");
        assert_eq!(parse("12:é meeting").start_time, None);
        let leading = parse("9:30 standup");
        assert_eq!(leading.title, "standup");
        assert_eq!(leading.start_time.as_ref().map(local), Some(("2026-12-27".into(), 9, 30)));
        assert_eq!(parse("É at 2pm").title, "É");
        assert_eq!(parse("2pm Café").title, "Café");
    }

    #[test]
    fn matches_goal_after_an_unmatched_hash() {
        let matched = parse("# foo #fully-backtest-5-pmt-strategies");
        assert_eq!(matched.goal_id, Some(goals()[1].id));
        assert_eq!(matched.title, "# foo");
        let spaced = parse("Plan # fully-backtest-5-pmt-strategies");
        assert_eq!(spaced.goal_id, None);
        assert_eq!(spaced.title, "Plan # fully-backtest-5-pmt-strategies");
    }

    #[test]
    fn falls_back_to_untitled_and_strips_prepositions() {
        assert_eq!(parse("tomorrow").title, "Untitled");
        assert_eq!(parse("for 30m").title, "Untitled");
        assert_eq!(parse("Review on 2027-01-05").title, "Review");
        assert_eq!(parse("Deep work at 2pm").title, "Deep work");

        let on_friday = parse("Deep work at 2pm on friday");
        assert_eq!(on_friday.title, "Deep work");
        assert_eq!(on_friday.start_time.as_ref().map(local), Some(("2027-01-01".into(), 14, 0)));
        assert_eq!(on_friday.end_time.as_ref().map(local), Some(("2027-01-01".into(), 14, 30)));
        let by_friday = parse("Deep work friday by 2pm");
        assert_eq!(by_friday.title, "Deep work");
        assert_eq!(by_friday.start_time.as_ref().map(local), Some(("2027-01-01".into(), 14, 0)));
    }

    #[test]
    fn tonight_rolls_over_and_invalid_dates_are_ignored() {
        let evening = timestamp_for(&DateKey::new("2026-12-26").unwrap(), 18.0 * 60.0);
        let late = timestamp_for(&DateKey::new("2026-12-26").unwrap(), 21.0 * 60.0);
        assert_eq!(
            parse_at("Deep work tonight", evening.clone()).start_time.as_ref().map(local),
            Some(("2026-12-26".into(), 20, 0))
        );
        assert_eq!(
            parse_at("Deep work tonight", late.clone()).start_time.as_ref().map(local),
            Some(("2026-12-27".into(), 20, 0))
        );
        assert_eq!(
            parse_at("Deep work tonight at 9pm", evening).start_time.as_ref().map(local),
            Some(("2026-12-26".into(), 21, 0))
        );
        assert!(parse("Deep work on 2026-02-31").start_time.is_none());
        assert!(parse("Deep work on 4/31").start_time.is_none());
        assert!(parse("Deep work on February 31").start_time.is_none());
        assert_eq!(date_of("Deep work on 2026-02-28"), Some(("2026-02-28".into(), 0, 0)));
    }

    #[test]
    fn spotlight_helpers() {
        assert_eq!(goal_token_query("Deep work #inb").as_deref(), Some("inb"));
        assert_eq!(goal_token_query("Deep work #").as_deref(), Some(""));
        assert_eq!(goal_token_query("Deep work"), None);
        let all = filter_goals_for_token(&goals(), "");
        assert_eq!(all.len(), 2);
        let filtered = filter_goals_for_token(&goals(), "in");
        assert_eq!(filtered[0].name, "Inbox");
        let backtest = filter_goals_for_token(&goals(), "backtest");
        assert_eq!(backtest[0].name, "Fully backtest 5 PMT strategies");
        assert_eq!(strip_token("Deep work #inb", "#inb"), "Deep work");
        assert_eq!(strip_token("Deep work", "#inb"), "Deep work");

        let quarter = next_quarter_hour(&timestamp_for(&DateKey::new("2026-12-26").unwrap(), 600.0));
        assert_eq!(local(&quarter), ("2026-12-26".into(), 10, 0));
        let quarter = next_quarter_hour(&timestamp_for(&DateKey::new("2026-12-26").unwrap(), 601.0));
        assert_eq!(local(&quarter), ("2026-12-26".into(), 10, 15));
        let quarter = next_quarter_hour(&timestamp_for(&DateKey::new("2026-12-26").unwrap(), 646.0));
        assert_eq!(local(&quarter), ("2026-12-26".into(), 11, 0));
        let quarter = next_quarter_hour(&timestamp_for(&DateKey::new("2026-12-26").unwrap(), 1430.0));
        assert_eq!(local(&quarter), ("2026-12-27".into(), 0, 0));

        let timed = parse("Deep work tomorrow at 2pm for 90m");
        let when = format_quick_task_when(&timed).unwrap();
        assert!(when.contains('–'), "{when}");
        let all_day = format_quick_task_when(&parse("Lunch tomorrow")).unwrap();
        assert!(all_day.contains("All day"), "{all_day}");
        assert_eq!(format_quick_task_when(&parse("Buy milk")), None);
    }
}
