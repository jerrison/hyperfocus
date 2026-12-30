//! Block reminders, reminder window copy, budget heads-up and desktop notices
//! (port of `packages/core/src/reminders.ts`).

use crate::domain::{DateKey, DismissedKeys, NoticeType};
use std::collections::HashSet;

pub const REMINDER_LINGER_MS: i64 = 10 * 60_000;
pub const REMINDER_NOW_MS: i64 = 60_000;
pub const DEFAULT_BLOCK_REMINDERS_ENABLED: bool = true;
pub const DEFAULT_BLOCK_REMINDERS_LEAD_SECONDS: u32 = 120;
pub const BUDGET_HEADS_UP_MINUTES: i64 = 5;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReminderBlockKind {
    Task,
    Event,
    DailySync,
    WeeklySync,
}

impl ReminderBlockKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ReminderBlockKind::Task => "task",
            ReminderBlockKind::Event => "event",
            ReminderBlockKind::DailySync => "dailySync",
            ReminderBlockKind::WeeklySync => "weeklySync",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReminderCandidateBlock {
    pub block_id: String,
    pub start_ms: i64,
    pub kind: Option<ReminderBlockKind>,
}

pub fn reminder_dismiss_key(block_id: &str, start_ms: i64) -> String {
    format!("{block_id}:{start_ms}")
}

pub fn pick_reminder_candidate<T: Clone>(
    blocks: &[T],
    block_id: impl Fn(&T) -> &str,
    start_ms: impl Fn(&T) -> i64,
    lead_seconds: u32,
    now_ms: i64,
    dismissed: &HashSet<String>,
) -> Option<T> {
    let lead_ms = lead_seconds as i64 * 1_000;
    blocks
        .iter()
        .filter(|block| {
            let id = block_id(block);
            let start = start_ms(block);
            !dismissed.contains(id)
                && !dismissed.contains(&reminder_dismiss_key(id, start))
                && now_ms >= start - lead_ms
                && now_ms < start + REMINDER_LINGER_MS
        })
        .min_by_key(|block| start_ms(block))
        .cloned()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReminderPhase {
    Countdown,
    Now,
    Linger,
    Expired,
}

impl ReminderPhase {
    pub fn as_str(self) -> &'static str {
        match self {
            ReminderPhase::Countdown => "countdown",
            ReminderPhase::Now => "now",
            ReminderPhase::Linger => "linger",
            ReminderPhase::Expired => "expired",
        }
    }
}

pub fn reminder_phase(start_ms: i64, now_ms: i64) -> ReminderPhase {
    if now_ms < start_ms {
        ReminderPhase::Countdown
    } else if now_ms < start_ms + REMINDER_NOW_MS {
        ReminderPhase::Now
    } else if now_ms < start_ms + REMINDER_LINGER_MS {
        ReminderPhase::Linger
    } else {
        ReminderPhase::Expired
    }
}

pub fn reminder_countdown(start_ms: i64, now_ms: i64) -> String {
    let total_seconds = ((start_ms - now_ms) as f64 / 1_000.0).ceil().max(0.0) as i64;
    let minutes = total_seconds / 60;
    let seconds = total_seconds % 60;
    format!("{minutes}:{seconds:02}")
}

pub fn reminder_subline(phase: ReminderPhase, start_ms: i64, now_ms: i64) -> String {
    match phase {
        ReminderPhase::Countdown => format!("Starts in {}", reminder_countdown(start_ms, now_ms)),
        ReminderPhase::Now => "Starts now".to_string(),
        _ => {
            let minutes = ((now_ms - start_ms) / 60_000).max(1);
            format!("Started {minutes} min ago")
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReminderAction {
    Start,
    Join,
    OpenSync,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ReminderCta {
    pub label: &'static str,
    pub action: ReminderAction,
}

pub fn reminder_cta(kind: ReminderBlockKind, session_running: bool) -> Option<ReminderCta> {
    match kind {
        ReminderBlockKind::DailySync | ReminderBlockKind::WeeklySync => Some(ReminderCta {
            label: "Start",
            action: ReminderAction::OpenSync,
        }),
        ReminderBlockKind::Task | ReminderBlockKind::Event => {
            if session_running {
                None
            } else {
                Some(ReminderCta {
                    label: "Start focus",
                    action: ReminderAction::Start,
                })
            }
        }
    }
}

pub fn reminder_progress(start_ms: i64, lead_seconds: u32, now_ms: i64) -> f64 {
    let lead_ms = lead_seconds as i64 * 1_000;
    if lead_ms <= 0 {
        return 1.0;
    }
    (1.0 - (start_ms - now_ms) as f64 / lead_ms as f64).clamp(0.0, 1.0)
}

pub fn rollover_dismissed(dismissed: &DismissedKeys, day: &DateKey) -> DismissedKeys {
    if &dismissed.day == day {
        dismissed.clone()
    } else {
        DismissedKeys {
            day: day.clone(),
            keys: Vec::new(),
        }
    }
}

pub fn budget_heads_up_key(title: &str) -> String {
    format!("budget:{}", title.trim().to_lowercase())
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BudgetHeadsUpResult {
    pub key: String,
    pub minutes_left: i64,
    pub message: String,
}

pub fn budget_heads_up(
    title: &str,
    limit_minutes: f64,
    used_minutes: f64,
    warned: &HashSet<String>,
) -> Option<BudgetHeadsUpResult> {
    let key = budget_heads_up_key(title);
    if warned.contains(&key) {
        return None;
    }
    let remaining = limit_minutes - used_minutes;
    if remaining <= 0.0 || remaining > BUDGET_HEADS_UP_MINUTES as f64 {
        return None;
    }
    let minutes_left = remaining.ceil() as i64;
    Some(BudgetHeadsUpResult {
        key,
        minutes_left,
        message: format!(
            "{minutes_left} {} left on {} today",
            if minutes_left == 1 { "minute" } else { "minutes" },
            title
        ),
    })
}

pub fn desktop_notice_cta_label(notice_type: NoticeType, route: Option<&str>) -> Option<&'static str> {
    route?;
    Some(match notice_type {
        NoticeType::MeetingReport | NoticeType::WritingReport | NoticeType::WeeklyReport | NoticeType::SeasonReport => {
            "View report"
        }
        _ => "Open",
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: i64 = 60_000;

    fn start() -> i64 {
        crate::date::timestamp_for(&DateKey::new("2026-12-26").unwrap(), 600.0).to_millis()
    }

    fn block(id: &str, start_ms: i64) -> ReminderCandidateBlock {
        ReminderCandidateBlock {
            block_id: id.to_string(),
            start_ms,
            kind: Some(ReminderBlockKind::Task),
        }
    }

    fn pick(blocks: &[ReminderCandidateBlock], now_ms: i64, dismissed: &HashSet<String>) -> Option<String> {
        pick_reminder_candidate(blocks, |b| b.block_id.as_str(), |b| b.start_ms, 120, now_ms, dismissed)
            .map(|block| block.block_id)
    }

    #[test]
    fn defaults_to_on_with_a_120_second_lead() {
        assert!(DEFAULT_BLOCK_REMINDERS_ENABLED);
        assert_eq!(DEFAULT_BLOCK_REMINDERS_LEAD_SECONDS, 120);
        let start = start();
        assert_eq!(reminder_dismiss_key("block-1", start), format!("block-1:{start}"));
    }

    #[test]
    fn picks_the_earliest_block_inside_the_lead_window() {
        let start = start();
        let blocks = vec![
            block("later", start + 10 * MIN),
            block("soon", start + 60_000),
            block("past-window", start - 20 * MIN),
        ];
        assert_eq!(pick(&blocks, start, &HashSet::new()).as_deref(), Some("soon"));
    }

    #[test]
    fn shows_from_120_seconds_before_until_ten_minutes_after() {
        let start = start();
        let blocks = vec![block("a", start)];
        let dismissed = HashSet::new();
        assert_eq!(pick(&blocks, start - 121_000, &dismissed), None);
        assert_eq!(pick(&blocks, start - 120_000, &dismissed).as_deref(), Some("a"));
        assert_eq!(pick(&blocks, start, &dismissed).as_deref(), Some("a"));
        assert_eq!(pick(&blocks, start + REMINDER_LINGER_MS - 1, &dismissed).as_deref(), Some("a"));
        assert_eq!(pick(&blocks, start + REMINDER_LINGER_MS, &dismissed), None);
    }

    #[test]
    fn skips_blocks_dismissed_by_id_or_key() {
        let start = start();
        let blocks = vec![block("a", start)];
        let by_id: HashSet<String> = ["a".to_string()].into_iter().collect();
        assert_eq!(pick(&blocks, start, &by_id), None);
        let by_key: HashSet<String> = [reminder_dismiss_key("a", start)].into_iter().collect();
        assert_eq!(pick(&blocks, start, &by_key), None);
    }

    #[test]
    fn reports_phases_and_copy() {
        let start = start();
        assert_eq!(reminder_phase(start, start - 60_000), ReminderPhase::Countdown);
        assert_eq!(reminder_phase(start, start), ReminderPhase::Now);
        assert_eq!(reminder_phase(start, start + 30_000), ReminderPhase::Now);
        assert_eq!(reminder_phase(start, start + 60_000), ReminderPhase::Linger);
        assert_eq!(reminder_phase(start, start + REMINDER_LINGER_MS), ReminderPhase::Expired);
        assert_eq!(reminder_countdown(start, start - 90_000), "1:30");
        assert_eq!(reminder_countdown(start, start - 5_000), "0:05");
        assert_eq!(reminder_countdown(start, start + 5_000), "0:00");
        assert_eq!(reminder_subline(ReminderPhase::Countdown, start, start - 90_000), "Starts in 1:30");
        assert_eq!(reminder_subline(ReminderPhase::Now, start, start), "Starts now");
        assert_eq!(reminder_subline(ReminderPhase::Linger, start, start + 3 * MIN), "Started 3 min ago");
    }

    #[test]
    fn chooses_cta_and_progress() {
        assert_eq!(
            reminder_cta(ReminderBlockKind::Task, false),
            Some(ReminderCta {
                label: "Start focus",
                action: ReminderAction::Start
            })
        );
        assert_eq!(reminder_cta(ReminderBlockKind::Task, true), None);
        assert_eq!(reminder_cta(ReminderBlockKind::Event, true), None);
        assert_eq!(
            reminder_cta(ReminderBlockKind::DailySync, false),
            Some(ReminderCta {
                label: "Start",
                action: ReminderAction::OpenSync
            })
        );
        assert_eq!(
            reminder_cta(ReminderBlockKind::WeeklySync, true),
            Some(ReminderCta {
                label: "Start",
                action: ReminderAction::OpenSync
            })
        );
        let start = start();
        assert_eq!(reminder_progress(start, 120, start - 120_000), 0.0);
        assert_eq!(reminder_progress(start, 120, start - 60_000), 0.5);
        assert_eq!(reminder_progress(start, 120, start), 1.0);
        assert_eq!(reminder_progress(start, 0, start - 10_000), 1.0);
    }

    #[test]
    fn rolls_dismissed_keys_over_at_midnight() {
        let dismissed = DismissedKeys {
            day: DateKey::new("2026-12-26").unwrap(),
            keys: vec!["a".into()],
        };
        assert_eq!(
            rollover_dismissed(&dismissed, &DateKey::new("2026-12-26").unwrap()),
            dismissed
        );
        let next = rollover_dismissed(&dismissed, &DateKey::new("2026-12-27").unwrap());
        assert_eq!(next.day.as_str(), "2026-12-27");
        assert!(next.keys.is_empty());
    }

    #[test]
    fn warns_five_minutes_before_the_budget_limit_once_per_day() {
        assert_eq!(BUDGET_HEADS_UP_MINUTES, 5);
        assert_eq!(budget_heads_up("Reddit", 30.0, 24.0, &HashSet::new()), None);
        let warned = HashSet::new();
        let result = budget_heads_up("Reddit", 30.0, 26.0, &warned).expect("heads-up");
        assert_eq!(result.key, budget_heads_up_key("Reddit"));
        assert_eq!(result.minutes_left, 4);
        assert_eq!(result.message, "4 minutes left on Reddit today");
        let warned: HashSet<String> = [budget_heads_up_key("Reddit")].into_iter().collect();
        assert_eq!(budget_heads_up("Reddit", 30.0, 26.0, &warned), None);
        assert_eq!(budget_heads_up("Reddit", 30.0, 30.0, &HashSet::new()), None);
        assert_eq!(
            budget_heads_up("Reddit", 30.0, 25.0, &HashSet::new()).unwrap().minutes_left,
            5
        );
        assert_eq!(
            budget_heads_up("Reddit", 30.0, 29.0, &HashSet::new()).unwrap().message,
            "1 minute left on Reddit today"
        );
    }

    #[test]
    fn notice_cta_labels() {
        assert_eq!(
            desktop_notice_cta_label(NoticeType::MeetingReport, Some("/journal")),
            Some("View report")
        );
        assert_eq!(
            desktop_notice_cta_label(NoticeType::WritingReport, Some("/journal")),
            Some("View report")
        );
        assert_eq!(
            desktop_notice_cta_label(NoticeType::CoachReminder, Some("/coach")),
            Some("Open")
        );
        assert_eq!(desktop_notice_cta_label(NoticeType::System, Some("/")), Some("Open"));
        assert_eq!(desktop_notice_cta_label(NoticeType::CoachReminder, None), None);
    }
}
