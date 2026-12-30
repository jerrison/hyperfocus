//! Brain-dump parsing and task creation, ported from `braindump.ts` for GTD-407.

use crate::date::add_days;
use crate::domain::{DateKey, Goal, GoalKind, Task, Timestamp};
use crate::error::Result;
use crate::ids::GoalId;
use crate::store::LocalStore;
use crate::tasks::{create_task, next_order, CreateTaskInput};
use chrono::Datelike;
use regex::Regex;
use std::collections::HashSet;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BraindumpDraft {
    pub key: String,
    pub title: String,
    pub goal_id: Option<GoalId>,
    pub goal_name: Option<String>,
    pub estimated_minutes: Option<u32>,
    pub deadline: Option<DateKey>,
    pub notes: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BraindumpHighlightKind {
    Title,
    Date,
    Duration,
    Goal,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BraindumpHighlight {
    pub draft_key: String,
    pub kind: BraindumpHighlightKind,
    pub start: usize,
    pub end: usize,
    pub text: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct BraindumpResult {
    pub drafts: Vec<BraindumpDraft>,
    pub skipped_lines: usize,
    pub had_content: bool,
    pub highlights: Vec<BraindumpHighlight>,
}

#[derive(Clone, Debug)]
struct TextSegment {
    text: String,
    start: usize,
}

#[derive(Clone, Copy, Debug)]
struct TextRange {
    start: usize,
    end: usize,
}

const STOPWORDS: &[&str] = &[
    "the", "and", "for", "with", "that", "this", "from", "into", "about", "have", "need",
    "todo", "task", "some", "then", "also", "just", "make", "get", "all", "one", "out", "not",
    "but", "are", "was", "will", "can", "should", "must", "today", "tomorrow", "week",
];

fn weekday(value: &str) -> Option<u32> {
    match value {
        "sunday" | "sun" => Some(0),
        "monday" | "mon" => Some(1),
        "tuesday" | "tue" | "tues" => Some(2),
        "wednesday" | "wed" => Some(3),
        "thursday" | "thu" | "thur" | "thurs" => Some(4),
        "friday" | "fri" => Some(5),
        "saturday" | "sat" => Some(6),
        _ => None,
    }
}

fn next_weekday(today: &DateKey, weekday: u32, include_today: bool) -> DateKey {
    let current = today.to_naive_date().weekday().num_days_from_sunday();
    let mut delta = (weekday + 7 - current) % 7;
    if delta == 0 && !include_today {
        delta = 7;
    }
    add_days(today, delta as i64)
}

fn valid_date_key(value: &str) -> Option<DateKey> {
    DateKey::new(value).ok()
}

fn strip_list_marker(value: &str) -> String {
    let trimmed = value.trim_start();
    if Regex::new(r"^[-*•]\s*$").unwrap().is_match(trimmed)
        || Regex::new(r"^\d+[.)]\s*$").unwrap().is_match(trimmed)
    {
        return String::new();
    }
    let value = Regex::new(r"^[-*•]\s*").unwrap().replace(trimmed, "").into_owned();
    let value = Regex::new(r"^\d+[.)]\s+").unwrap().replace(&value, "").into_owned();
    Regex::new(r"^\[\s*[xX ]?\s*\]\s*")
        .unwrap()
        .replace(&value, "")
        .trim()
        .to_string()
}

fn split_lines(text: &str) -> Vec<TextSegment> {
    let abbreviations = Regex::new(concat!(
        r"(?i)\b(?:Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|No|Fig|approx|dept|Inc|Ltd|Co|",
        r"Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\."
    ))
    .unwrap();
    let numbered = Regex::new(r"^(\s*\d+[.)])\s+").unwrap();
    let sentence_end = Regex::new(r"[.!?]\s+").unwrap();
    let mut segments = Vec::new();
    let mut line_start = 0;
    for raw_line in text.split('\n') {
        let protected = abbreviations
            .replace_all(raw_line, |captures: &regex::Captures<'_>| {
                format!("{}\0", &captures[0][..captures[0].len() - 1])
            })
            .into_owned();
        let protected = numbered
            .replace(&protected, |captures: &regex::Captures<'_>| {
                let whitespace_bytes = captures[0].len() - captures[1].len();
                format!("{}{}", &captures[1], "\u{1}".repeat(whitespace_bytes))
            })
            .into_owned();
        let push_part = |from: usize, to: usize, segments: &mut Vec<TextSegment>| {
            let restored = protected[from..to].replace('\0', ".").replace('\u{1}', " ");
            let trimmed = restored.trim();
            if trimmed.is_empty() {
                return;
            }
            let leading = restored.len() - restored.trim_start().len();
            segments.push(TextSegment {
                text: trimmed.to_string(),
                start: line_start + from + leading,
            });
        };
        let mut cursor = 0;
        for matched in sentence_end.find_iter(&protected) {
            let next = protected[matched.end()..].chars().next();
            if next.is_some_and(char::is_uppercase) {
                push_part(cursor, matched.start(), &mut segments);
                cursor = matched.end();
            }
        }
        push_part(cursor, protected.len(), &mut segments);
        line_start += raw_line.len() + 1;
    }
    segments
}

struct DeadlineResult {
    deadline: Option<DateKey>,
    range: Option<TextRange>,
}

fn parse_deadline(text: &str, today: &DateKey) -> DeadlineResult {
    let iso = Regex::new(r"(?i)\b(?:by|due(?:\s+by)?|before)\s+(\d{4}-\d{2}-\d{2})\b").unwrap();
    if let Some(captures) = iso.captures(text) {
        if let Some(date) = valid_date_key(&captures[1]) {
            let matched = captures.get(0).unwrap();
            return DeadlineResult {
                deadline: Some(date),
                range: Some(TextRange { start: matched.start(), end: matched.end() }),
            };
        }
    }
    let slash = Regex::new(r"(?i)\b(?:by|due(?:\s+by)?|before)\s+(\d{1,2})/(\d{1,2})\b").unwrap();
    if let Some(captures) = slash.captures(text) {
        let year = today.as_str()[..4].parse::<i32>().unwrap();
        let month = captures[1].parse::<u32>().unwrap();
        let day = captures[2].parse::<u32>().unwrap();
        let candidate = DateKey::new(format!("{year:04}-{month:02}-{day:02}")).ok();
        if let Some(candidate) = candidate {
            let date = if candidate < *today {
                DateKey::new(format!("{:04}-{month:02}-{day:02}", year + 1))
                    .unwrap_or_else(|_| add_days(&candidate, 365))
            } else {
                candidate
            };
            let matched = captures.get(0).unwrap();
            return DeadlineResult {
                deadline: Some(date),
                range: Some(TextRange { start: matched.start(), end: matched.end() }),
            };
        }
    }
    let words = Regex::new(concat!(
        r"(?i)\b(?:by|due(?:\s+by)?|before)\s+(today|tonight|tomorrow|next week|",
        r"next\s+(?:sun(?:day)?|mon(?:day)?|tues?(?:day)?|wed(?:nesday)?|thu(?:rs?)?(?:day)?|fri(?:day)?|sat(?:urday)?)|",
        r"(?:sun(?:day)?|mon(?:day)?|tues?(?:day)?|wed(?:nesday)?|thu(?:rs?)?(?:day)?|fri(?:day)?|sat(?:urday)?))\b"
    ))
    .unwrap();
    if let Some(captures) = words.captures(text) {
        let token = captures[1].to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ");
        let date = match token.as_str() {
            "today" | "tonight" => Some(today.clone()),
            "tomorrow" => Some(add_days(today, 1)),
            "next week" => Some(add_days(today, 7)),
            _ => {
                let weekday_token = token.strip_prefix("next ").unwrap_or(&token);
                weekday(weekday_token).map(|day| next_weekday(today, day, !token.starts_with("next ")))
            }
        };
        if let Some(date) = date {
            let matched = captures.get(0).unwrap();
            return DeadlineResult {
                deadline: Some(date),
                range: Some(TextRange { start: matched.start(), end: matched.end() }),
            };
        }
    }
    let bare = Regex::new(r"(?i)\b(today|tonight|tomorrow)\b").unwrap();
    if let Some(captures) = bare.captures(text) {
        let date = if captures[1].eq_ignore_ascii_case("tomorrow") {
            add_days(today, 1)
        } else {
            today.clone()
        };
        let matched = captures.get(0).unwrap();
        return DeadlineResult {
            deadline: Some(date),
            range: Some(TextRange { start: matched.start(), end: matched.end() }),
        };
    }
    DeadlineResult { deadline: None, range: None }
}

struct EstimateResult {
    minutes: Option<u32>,
    range: Option<TextRange>,
}

fn parse_estimate(text: &str) -> EstimateResult {
    let hours = Regex::new(r"(?i)\b(?:for\s+)?(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b").unwrap();
    if let Some(captures) = hours.captures(text) {
        let minutes = captures[1].parse::<f64>().ok().map(|hours| (hours * 60.0).round());
        if let Some(minutes) = minutes.filter(|minutes| *minutes > 0.0 && *minutes <= u32::MAX as f64) {
            let matched = captures.get(0).unwrap();
            return EstimateResult {
                minutes: Some(minutes as u32),
                range: Some(TextRange { start: matched.start(), end: matched.end() }),
            };
        }
    }
    let minutes = Regex::new(r"(?i)\b(?:for\s+)?(\d+)\s*(?:m|min|mins|minute|minutes)\b").unwrap();
    if let Some(captures) = minutes.captures(text) {
        let value = captures[1].parse::<u32>().ok();
        if let Some(value) = value.filter(|value| *value > 0) {
            let matched = captures.get(0).unwrap();
            return EstimateResult {
                minutes: Some(value),
                range: Some(TextRange { start: matched.start(), end: matched.end() }),
            };
        }
    }
    EstimateResult { minutes: None, range: None }
}

fn normalize(value: &str) -> String {
    value
        .to_lowercase()
        .chars()
        .map(|ch| if ch.is_ascii_alphanumeric() || ch.is_whitespace() { ch } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn match_goal_token(token: &str, goals: &[Goal]) -> Option<Goal> {
    let query = normalize(token);
    if query.is_empty() {
        return None;
    }
    let candidates = goals
        .iter()
        .filter(|goal| !goal.archived && goal.kind != GoalKind::Inbox)
        .collect::<Vec<_>>();
    candidates
        .iter()
        .find(|goal| normalize(&goal.name) == query)
        .or_else(|| candidates.iter().find(|goal| normalize(&goal.name).starts_with(&query)))
        .or_else(|| candidates.iter().find(|goal| normalize(&goal.name).contains(&query)))
        .map(|goal| (*goal).clone())
}

fn auto_assign_goal(title: &str, goals: &[Goal]) -> Option<Goal> {
    let title_words = normalize(title)
        .split(' ')
        .filter(|word| word.len() > 2 && !STOPWORDS.contains(word))
        .map(str::to_string)
        .collect::<HashSet<_>>();
    if title_words.is_empty() {
        return None;
    }
    let mut best: Option<(Goal, usize)> = None;
    let mut tie = false;
    for goal in goals {
        if goal.archived || goal.kind == GoalKind::Inbox {
            continue;
        }
        let goal_words = normalize(&goal.name)
            .split(' ')
            .filter(|word| word.len() > 2 && !STOPWORDS.contains(word))
            .map(str::to_string)
            .collect::<Vec<_>>();
        let mut score = 0;
        for word in goal_words {
            if title_words.contains(&word) {
                score += 1;
            } else if word.len() >= 5
                && title_words.iter().any(|candidate| candidate.starts_with(&word[..5]))
            {
                score += 1;
            }
        }
        if score == 0 {
            continue;
        }
        if best.as_ref().is_none_or(|(_, best_score)| score > *best_score) {
            best = Some((goal.clone(), score));
            tie = false;
        } else if best.as_ref().is_some_and(|(_, best_score)| score == *best_score) {
            tie = true;
        }
    }
    if tie { None } else { best.map(|(goal, _)| goal) }
}

fn clean_title(value: &str) -> String {
    let stripped = strip_list_marker(value);
    let collapsed = stripped.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed
        .trim_matches(|ch: char| ch.is_whitespace() || ",;:-–—.!?".contains(ch))
        .trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let mut chars = trimmed.chars();
    let first = chars.next().unwrap().to_uppercase().collect::<String>();
    format!("{first}{}", chars.as_str())
}

fn strip_list_marker_with_offset(value: &str) -> (String, usize) {
    let start = value.len() - value.trim_start().len();
    let rest = &value[start..];
    if Regex::new(r"^[-*•]\s*$").unwrap().is_match(rest)
        || Regex::new(r"^\d+[.)]\s*$").unwrap().is_match(rest)
    {
        return (String::new(), start);
    }
    let mut cursor = start;
    if let Some(matched) = Regex::new(r"^[-*•]\s+").unwrap().find(&value[cursor..]) {
        cursor += matched.len();
    } else if let Some(matched) = Regex::new(r"^\d+[.)]\s+").unwrap().find(&value[cursor..]) {
        cursor += matched.len();
    }
    if let Some(matched) = Regex::new(r"^\[\s*[xX ]?\s*\]\s*").unwrap().find(&value[cursor..]) {
        cursor += matched.len();
    }
    let end = value.trim_end().len();
    (value[cursor..end].to_string(), cursor)
}

#[derive(Clone, Debug)]
pub struct ParseBraindumpInput<'a> {
    pub goals: &'a [Goal],
    pub today_key: DateKey,
    pub auto_assign_goals: bool,
}

pub fn parse_braindump(text: &str, input: ParseBraindumpInput<'_>) -> BraindumpResult {
    let source = text.replace("\r\n", "\n");
    let lines = split_lines(&source);
    let inbox = input
        .goals
        .iter()
        .find(|goal| goal.kind == GoalKind::Inbox && !goal.archived);
    let mut result = BraindumpResult {
        had_content: !lines.is_empty(),
        ..BraindumpResult::default()
    };
    let mut seen = HashSet::new();
    for segment in lines {
        let (stripped, offset) = strip_list_marker_with_offset(&segment.text);
        let mut working = stripped;
        if working.is_empty() || !working.chars().any(char::is_alphanumeric) {
            result.skipped_lines += 1;
            continue;
        }
        let mut map = (0..working.len()).map(|position| segment.start + offset + position).collect::<Vec<_>>();
        let draft_key = format!("draft-{}", result.drafts.len());
        let mut draft_highlights = Vec::new();
        let mut add_highlight = |kind: BraindumpHighlightKind, start: usize, end: usize, map: &[usize]| {
            if end <= start || end > map.len() {
                return;
            }
            let mut run_start: Option<usize> = None;
            let mut run_end = 0;
            let flush = |run_start: &mut Option<usize>, run_end: usize, highlights: &mut Vec<BraindumpHighlight>| {
                if let Some(start_position) = run_start.take() {
                    let source_start = map[start_position];
                    let source_end = map[run_end] + 1;
                    highlights.push(BraindumpHighlight {
                        draft_key: draft_key.clone(),
                        kind,
                        start: source_start,
                        end: source_end,
                        text: source[source_start..source_end].to_string(),
                    });
                }
            };
            for position in start..end {
                if run_start.is_some() && map[position] != map[run_end] + 1 {
                    flush(&mut run_start, run_end, &mut draft_highlights);
                }
                if run_start.is_none() {
                    run_start = Some(position);
                }
                run_end = position;
            }
            flush(&mut run_start, run_end, &mut draft_highlights);
        };
        let mut goal = None;
        let goal_token = Regex::new(r"#([\w-]+)").unwrap();
        let goal_match = goal_token
            .captures(&working)
            .and_then(|captures| {
                let matched_goal = match_goal_token(&captures[1], input.goals);
                matched_goal.map(|matched_goal| {
                    let matched = captures.get(0).unwrap();
                    (matched_goal, matched.start(), matched.end())
                })
            });
        if let Some((matched_goal, start, end)) = goal_match {
            goal = Some(matched_goal);
            add_highlight(BraindumpHighlightKind::Goal, start, end, &map);
            working.replace_range(start..end, "");
            map.drain(start..end);
        }
        let deadline = parse_deadline(&working, &input.today_key);
        if let (Some(_), Some(range)) = (&deadline.deadline, deadline.range) {
            add_highlight(BraindumpHighlightKind::Date, range.start, range.end, &map);
            working.replace_range(range.start..range.end, "");
            map.drain(range.start..range.end);
        }
        let estimate = parse_estimate(&working);
        if let (Some(_), Some(range)) = (estimate.minutes, estimate.range) {
            add_highlight(BraindumpHighlightKind::Duration, range.start, range.end, &map);
            working.replace_range(range.start..range.end, "");
            map.drain(range.start..range.end);
        }
        let title = clean_title(&working);
        if title.is_empty() {
            result.skipped_lines += 1;
            continue;
        }
        if !seen.insert(normalize(&title)) {
            result.skipped_lines += 1;
            continue;
        }
        let title_start = working
            .char_indices()
            .find(|(_, ch)| !(ch.is_whitespace() || ",;:-–—".contains(*ch)))
            .map(|(index, _)| index)
            .unwrap_or(working.len());
        let title_end = working
            .char_indices()
            .rev()
            .find(|(_, ch)| !(ch.is_whitespace() || ",;:-–—.!?".contains(*ch)))
            .map(|(index, ch)| index + ch.len_utf8())
            .unwrap_or(title_start);
        add_highlight(BraindumpHighlightKind::Title, title_start, title_end, &map);
        if goal.is_none() && input.auto_assign_goals {
            goal = auto_assign_goal(&title, input.goals);
        }
        if goal.is_none() {
            goal = inbox.cloned();
        }
        result.drafts.push(BraindumpDraft {
            key: draft_key,
            title,
            goal_id: goal.as_ref().map(|goal| goal.id),
            goal_name: goal.map(|goal| goal.name),
            estimated_minutes: estimate.minutes,
            deadline: deadline.deadline,
            notes: String::new(),
        });
        result.highlights.extend(draft_highlights);
    }
    result
}

pub fn apply_braindump(
    store: &LocalStore,
    drafts: &[BraindumpDraft],
    now: Timestamp,
) -> Result<Vec<Task>> {
    let mut existing = store.tasks.list()?;
    let mut created: Vec<Task> = Vec::new();
    for draft in drafts {
        let title = draft.title.trim();
        if title.is_empty() {
            continue;
        }
        let deadline = draft
            .deadline
            .as_ref()
            .and_then(|date| valid_date_key(date.as_str()));
        let order = next_order(
            existing
                .iter()
                .filter(|task| task.goal_id == draft.goal_id)
                .map(|task| task.order),
        );
        let task = create_task(CreateTaskInput {
            title: title.to_string(),
            goal_id: draft.goal_id,
            notes: Some(draft.notes.clone()),
            estimated_minutes: draft.estimated_minutes.filter(|minutes| *minutes > 0),
            deadline,
            order: Some(order),
            now: Some(now.clone()),
            ..CreateTaskInput::default()
        });
        if let Err(error) = store.tasks.save(&task) {
            let mut rollback_errors = Vec::new();
            for created_task in created.iter().rev() {
                if let Err(rollback_error) = store.tasks.delete(&created_task.id.to_string()) {
                    rollback_errors.push(rollback_error.to_string());
                }
            }
            return if rollback_errors.is_empty() {
                Err(error)
            } else {
                Err(crate::error::CoreError::Io(format!(
                    "{error}; rollback also failed: {}",
                    rollback_errors.join("; ")
                )))
            };
        }
        existing.push(task.clone());
        created.push(task);
    }
    Ok(created)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::MemoryStorageAdapter;
    use crate::tasks::{create_goal, CreateGoalInput};

    fn now() -> Timestamp {
        Timestamp::new("2026-12-26T15:00:00.000Z").unwrap()
    }

    fn goals() -> Vec<Goal> {
        vec![
            create_goal(CreateGoalInput {
                name: "Inbox".to_string(),
                kind: GoalKind::Inbox,
                color: "gray".to_string(),
                icon: "inbox".to_string(),
                order: Some(0),
                now: Some(now()),
            }),
            create_goal(CreateGoalInput {
                name: "Fully backtest 5 PMT strategies".to_string(),
                kind: GoalKind::Season,
                color: "teal".to_string(),
                icon: "chart".to_string(),
                order: Some(0),
                now: Some(now()),
            }),
            create_goal(CreateGoalInput {
                name: "Health & Habits".to_string(),
                kind: GoalKind::Support,
                color: "orange".to_string(),
                icon: "activity".to_string(),
                order: Some(1),
                now: Some(now()),
            }),
        ]
    }

    fn parse(text: &str) -> BraindumpResult {
        parse_braindump(
            text,
            ParseBraindumpInput {
                goals: &goals(),
                today_key: DateKey::new("2026-12-26").unwrap(),
                auto_assign_goals: true,
            },
        )
    }

    #[test]
    fn gtd_283_turns_lines_into_drafts_with_estimates_deadlines_and_goals() {
        let result = parse(
            "- Backtest PMT strategy v4 for 90 min by friday\n1. Go for a run tomorrow #health\nEmail Sam about the invoice by 2026-12-30\nBacktest PMT strategy v4 for 90 min by friday\n   ",
        );
        assert_eq!(result.drafts.len(), 3);
        assert_eq!(result.skipped_lines, 1);
        assert_eq!(result.drafts[0].title, "Backtest PMT strategy v4");
        assert_eq!(result.drafts[0].estimated_minutes, Some(90));
        assert_eq!(result.drafts[0].deadline.as_ref().unwrap().as_str(), "2027-01-01");
        assert_eq!(result.drafts[0].goal_name.as_deref(), Some("Fully backtest 5 PMT strategies"));
        assert_eq!(result.drafts[1].title, "Go for a run");
        assert_eq!(result.drafts[1].deadline.as_ref().unwrap().as_str(), "2026-12-27");
        assert_eq!(result.drafts[1].goal_name.as_deref(), Some("Health & Habits"));
        assert_eq!(result.drafts[2].goal_name.as_deref(), Some("Inbox"));
    }

    #[test]
    fn gtd_283_handles_hours_today_next_week_and_goal_tokens() {
        let result = parse("Write the report for 1.5h by today #backtest\nPlan the week by next week");
        assert_eq!(result.drafts[0].title, "Write the report");
        assert_eq!(result.drafts[0].estimated_minutes, Some(90));
        assert_eq!(result.drafts[0].deadline.as_ref().unwrap().as_str(), "2026-12-26");
        assert_eq!(result.drafts[1].deadline.as_ref().unwrap().as_str(), "2027-01-02");
        let off = parse_braindump(
            "Backtest PMT strategy v4",
            ParseBraindumpInput {
                goals: &goals(),
                today_key: DateKey::new("2026-12-26").unwrap(),
                auto_assign_goals: false,
            },
        );
        assert_eq!(off.drafts[0].goal_name.as_deref(), Some("Inbox"));
        assert!(!parse("   \n  ").had_content);
    }

    #[test]
    fn gtd_330_highlights_only_the_source_spans_that_became_task_fields() {
        let input = "- Backtest PMT strategy v4 for 90 min by friday\nEmail Sam about the invoice tomorrow #health\nCall Dr. Smith tomorrow. Plan offsite by 2026-12-30 for 2h #backtest";
        let result = parse(input);
        assert_eq!(result.drafts.len(), 4);
        for highlight in &result.highlights {
            assert_eq!(&input[highlight.start..highlight.end], highlight.text);
            assert!(highlight.start < highlight.end);
        }
        assert!(result.highlights.iter().any(|highlight| {
            highlight.kind == BraindumpHighlightKind::Duration && highlight.text == "for 90 min"
        }));
        assert!(result.highlights.iter().any(|highlight| {
            highlight.kind == BraindumpHighlightKind::Goal && highlight.text == "#health"
        }));
        let split = parse("Call Sam by #health friday");
        assert_eq!(split.drafts[0].title, "Call Sam");
        let goal = split
            .highlights
            .iter()
            .find(|highlight| highlight.kind == BraindumpHighlightKind::Goal)
            .unwrap();
        for date in split
            .highlights
            .iter()
            .filter(|highlight| highlight.kind == BraindumpHighlightKind::Date)
        {
            assert!(!(date.start < goal.end && date.end > goal.start));
            assert!(!date.text.contains("#health"));
        }
    }

    #[test]
    fn gtd_407_oversized_estimates_do_not_panic_and_numbered_highlights_keep_offsets() {
        let oversized = parse("Write the report for 999999999999999999999999 minutes");
        assert_eq!(oversized.drafts.len(), 1);
        assert_eq!(oversized.drafts[0].estimated_minutes, None);

        let input = "1.  Call Sam tomorrow";
        let result = parse(input);
        let title = result
            .highlights
            .iter()
            .find(|highlight| highlight.kind == BraindumpHighlightKind::Title)
            .unwrap();
        assert_eq!(title.start, input.find("Call Sam").unwrap());
        assert_eq!(&input[title.start..title.end], "Call Sam");
    }

    #[test]
    fn gtd_283_preserves_leading_digits_and_handles_abbreviations_and_weekdays() {
        let result = parse("3D print prototype\n2026 taxes\n2FA setup\n1. Call mom\n- Buy milk\n• Water plants\n1) Finish report");
        assert_eq!(
            result.drafts.iter().map(|draft| draft.title.as_str()).collect::<Vec<_>>(),
            vec!["3D print prototype", "2026 taxes", "2FA setup", "Call mom", "Buy milk", "Water plants", "Finish report"]
        );
        let result = parse("Call Dr. Smith tomorrow. Email Sam about the invoice.");
        assert_eq!(
            result.drafts.iter().map(|draft| draft.title.as_str()).collect::<Vec<_>>(),
            vec!["Call Dr. Smith", "Email Sam about the invoice"]
        );
        let friday = parse_braindump(
            "Call mom by friday\nPlan by next friday",
            ParseBraindumpInput {
                goals: &goals(),
                today_key: DateKey::new("2026-12-25").unwrap(),
                auto_assign_goals: true,
            },
        );
        assert_eq!(friday.drafts[0].deadline.as_ref().unwrap().as_str(), "2026-12-25");
        assert_eq!(friday.drafts[1].deadline.as_ref().unwrap().as_str(), "2027-01-01");
    }

    #[test]
    fn gtd_407_slash_deadlines_roll_to_the_same_date_next_leap_year() {
        let result = parse_braindump(
            "File taxes by 2/28",
            ParseBraindumpInput {
                goals: &goals(),
                today_key: DateKey::new("2028-12-26").unwrap(),
                auto_assign_goals: false,
            },
        );
        assert_eq!(result.drafts[0].deadline.as_ref().unwrap().as_str(), "2029-02-28");
    }

    #[test]
    fn gtd_283_ignores_invalid_dates_and_applies_valid_drafts_to_the_store() {
        assert_eq!(parse("File taxes by 2026-13-45").drafts[0].deadline, None);
        assert_eq!(parse("File taxes by 2/31").drafts[0].title, "File taxes by 2/31");
        let store = crate::store::create_local_store(MemoryStorageAdapter::new());
        let goal_list = goals();
        for goal in &goal_list {
            store.goals.save(goal).unwrap();
        }
        let parsed = parse_braindump(
            "Backtest PMT strategy v4 for 45 min by tomorrow\nGo for a run",
            ParseBraindumpInput {
                goals: &goal_list,
                today_key: DateKey::new("2026-12-26").unwrap(),
                auto_assign_goals: true,
            },
        );
        let created = apply_braindump(&store, &parsed.drafts, now()).unwrap();
        assert_eq!(created.len(), 2);
        let stored = store.tasks.list().unwrap();
        let backtest = stored.iter().find(|task| task.title == "Backtest PMT strategy v4").unwrap();
        assert_eq!(backtest.estimated_minutes, Some(45));
        assert_eq!(backtest.deadline.as_ref().unwrap().as_str(), "2026-12-27");
        assert_eq!(backtest.goal_id, Some(goal_list[1].id));
        let invalid = BraindumpDraft {
            estimated_minutes: Some(0),
            deadline: None,
            ..parsed.drafts[0].clone()
        };
        let created = apply_braindump(&store, &[invalid], now()).unwrap();
        assert_eq!(created[0].estimated_minutes, None);
    }
}
