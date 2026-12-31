//! Stats page summary (port of `packages/core/src/stats.ts` for GTD-409).

use crate::coach::{compute_coach_read, CoachContext, CoachRead};
use crate::date::{
    add_days, add_months, date_key_of_timestamp, end_of_month, end_of_week_on, start_of_month,
    start_of_week_on,
};
use crate::domain::{
    Block, BlockType, DateKey, EnergyRating, FocusSession, FocusSessionStatus, Goal, Milestone,
    Season, Task, Timestamp, WeekStart,
};
use crate::focus_score::compute_focus_score;
use crate::ids::{GoalId, TaskId};
use crate::recurrence::expand_blocks;
use crate::tasks::is_task_completed_on;
use std::collections::HashSet;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StatsPeriod {
    Today,
    Week,
    Month,
    Season,
}

impl StatsPeriod {
    pub fn label(self) -> &'static str {
        match self {
            StatsPeriod::Today => "Today",
            StatsPeriod::Week => "Week",
            StatsPeriod::Month => "Month",
            StatsPeriod::Season => "Season",
        }
    }
}

pub const STATS_PERIODS: [StatsPeriod; 4] = [
    StatsPeriod::Today,
    StatsPeriod::Week,
    StatsPeriod::Month,
    StatsPeriod::Season,
];

pub const HABIT_SUMMARY_DAY_OPTIONS: [u32; 3] = [7, 14, 30];

pub fn normalize_habit_summary_days(days: Option<f64>) -> u32 {
    let Some(days) = days.filter(|value| value.is_finite()) else {
        return 7;
    };
    HABIT_SUMMARY_DAY_OPTIONS
        .iter()
        .copied()
        .fold(7, |best, option| {
            if (option as f64 - days).abs() < (best as f64 - days).abs() {
                option
            } else {
                best
            }
        })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StatsRange {
    pub start: DateKey,
    pub end: DateKey,
    pub label: String,
}

pub fn stats_range(
    period: StatsPeriod,
    today_key: &DateKey,
    week_starts_on: WeekStart,
    season: Option<&Season>,
) -> StatsRange {
    match period {
        StatsPeriod::Today => StatsRange {
            start: today_key.clone(),
            end: today_key.clone(),
            label: "Today".into(),
        },
        StatsPeriod::Week => StatsRange {
            start: start_of_week_on(today_key, week_starts_on),
            end: end_of_week_on(today_key, week_starts_on),
            label: "This week".into(),
        },
        StatsPeriod::Month => StatsRange {
            start: start_of_month(today_key),
            end: end_of_month(today_key),
            label: "This month".into(),
        },
        StatsPeriod::Season => match season {
            Some(season) => StatsRange {
                start: season.start_date.clone(),
                end: season.end_date.clone(),
                label: season.name.clone(),
            },
            None => StatsRange {
                start: today_key.clone(),
                end: today_key.clone(),
                label: "No active season".into(),
            },
        },
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct StatsGoalTime {
    pub goal_id: Option<GoalId>,
    pub goal_name: String,
    pub color: String,
    pub minutes: u32,
    pub share: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct StatsHabit {
    pub task_id: TaskId,
    pub title: String,
    pub goal_id: Option<GoalId>,
    pub color: Option<String>,
    pub completed_today: bool,
    pub completions: u32,
    pub consistency: f64,
    pub summary_completions: u32,
    pub summary_consistency: f64,
    pub last7: Vec<bool>,
    pub recent: Vec<bool>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StatsDay {
    pub date_key: DateKey,
    pub focused_minutes: u32,
    pub focus_score: u32,
    pub completed_minutes: i64,
    pub planned_minutes: i64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct StatsEnergy {
    pub energizing: u32,
    pub draining: u32,
    pub total: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct StatsSummary {
    pub period: StatsPeriod,
    pub range: StatsRange,
    pub coach_read: CoachRead,
    pub focused_minutes: u32,
    pub focus_sessions: u32,
    pub focus_score: u32,
    pub previous_focus_score: Option<u32>,
    pub focus_score_trend: Option<i64>,
    pub completed_minutes: i64,
    pub planned_minutes: i64,
    pub focus_quality: Option<u32>,
    pub focus_quality_sessions: u32,
    pub completed_tasks: u32,
    pub open_tasks: u32,
    pub where_time_went: Vec<StatsGoalTime>,
    pub habits: Vec<StatsHabit>,
    pub habit_summary_days: u32,
    pub energy: StatsEnergy,
    pub daily: Vec<StatsDay>,
    pub has_data: bool,
}

#[derive(Clone, Debug)]
pub struct ComputeStatsInput {
    pub period: StatsPeriod,
    pub today_key: DateKey,
    pub now: Option<Timestamp>,
    pub week_starts_on: Option<WeekStart>,
    pub season: Option<Season>,
    pub goals: Vec<Goal>,
    pub milestones: Vec<Milestone>,
    pub tasks: Vec<Task>,
    pub blocks: Vec<Block>,
    pub focus_sessions: Vec<FocusSession>,
    pub habit_summary_days: Option<f64>,
}

fn days_between(start: &DateKey, end: &DateKey) -> Vec<DateKey> {
    let mut days = Vec::new();
    let mut cursor = start.clone();
    // Same 1000-day cap as the TypeScript reference.
    while &cursor <= end && days.len() < 1000 {
        days.push(cursor.clone());
        cursor = add_days(&cursor, 1);
    }
    days
}

fn last_n_days(today_key: &DateKey, count: u32) -> Vec<DateKey> {
    (0..count as i64)
        .map(|index| add_days(today_key, index - (count as i64 - 1)))
        .collect()
}

fn previous_range_of(period: StatsPeriod, range: &StatsRange) -> (DateKey, DateKey) {
    match period {
        StatsPeriod::Today => {
            let yesterday = add_days(&range.start, -1);
            (yesterday.clone(), yesterday)
        }
        StatsPeriod::Week => (add_days(&range.start, -7), add_days(&range.end, -7)),
        StatsPeriod::Month => {
            let previous_month = add_months(&range.start, -1);
            let end = end_of_month(&previous_month);
            (previous_month, end)
        }
        StatsPeriod::Season => {
            let length = days_between(&range.start, &range.end).len() as i64;
            let end = add_days(&range.start, -1);
            (add_days(&end, -(length - 1)), end)
        }
    }
}

fn score_from_minutes(completed_minutes: i64, total_minutes: i64) -> Option<u32> {
    if total_minutes == 0 {
        return None;
    }
    let value = ((completed_minutes as f64 / total_minutes as f64) * 100.0).round();
    Some(value.clamp(0.0, 100.0) as u32)
}

fn add_energy_rating(energy: &mut StatsEnergy, rating: Option<EnergyRating>) {
    match rating {
        Some(EnergyRating::Energizing) => energy.energizing += 1,
        Some(EnergyRating::Draining) => energy.draining += 1,
        None => {}
    }
}

fn focus_score_for_days(days: &[DateKey], blocks: &[Block], tasks: &[Task]) -> (i64, i64) {
    let mut completed_minutes = 0i64;
    let mut total_minutes = 0i64;
    for date_key in days {
        let score = compute_focus_score(date_key, blocks, tasks);
        completed_minutes += score.detail.completed_minutes;
        total_minutes += score.detail.total_minutes;
    }
    (completed_minutes, total_minutes)
}

struct GoalMs {
    key: String,
    goal_id: Option<GoalId>,
    goal_name: String,
    color: String,
    ms: i64,
}

fn add_goal_ms(
    goal_ms: &mut Vec<GoalMs>,
    goals: &[Goal],
    goal_id: Option<&GoalId>,
    ms: i64,
) {
    if ms <= 0 {
        return;
    }
    let goal = goal_id.and_then(|id| goals.iter().find(|goal| &goal.id == id));
    let key = goal
        .map(|goal| goal.id.to_string())
        .unwrap_or_else(|| "none".to_string());
    let entry = match goal_ms.iter_mut().find(|entry| entry.key == key) {
        Some(entry) => entry,
        None => {
            goal_ms.push(GoalMs {
                key: key.clone(),
                goal_id: goal.map(|goal| goal.id),
                goal_name: goal.map(|goal| goal.name.clone()).unwrap_or_else(|| "No goal".into()),
                color: goal.map(|goal| goal.color.clone()).unwrap_or_else(|| "gray".into()),
                ms: 0,
            });
            goal_ms.last_mut().expect("just pushed")
        }
    };
    entry.ms += ms;
}

pub fn compute_stats(input: &ComputeStatsInput) -> StatsSummary {
    let week_starts_on = input.week_starts_on.unwrap_or(WeekStart::Monday);
    let now = input.now.clone().unwrap_or_else(Timestamp::now);
    let range = stats_range(input.period, &input.today_key, week_starts_on, input.season.as_ref());
    let has_range = input.period != StatsPeriod::Season || input.season.is_some();
    let days = if has_range {
        days_between(&range.start, &range.end)
    } else {
        Vec::new()
    };
    let day_set: HashSet<&DateKey> = days.iter().collect();
    let habit_summary_days = normalize_habit_summary_days(input.habit_summary_days);
    let recent_days = last_n_days(&input.today_key, habit_summary_days);

    let coach_read = compute_coach_read(&CoachContext {
        today_key: input.today_key.clone(),
        now,
        profile_name: "Friend".into(),
        season: input.season.clone(),
        goals: input.goals.clone(),
        milestones: input.milestones.clone(),
        tasks: input.tasks.clone(),
        blocks: input.blocks.clone(),
        focus_sessions: input.focus_sessions.clone(),
        memory: Vec::new(),
        syncs: Vec::new(),
        language: "auto".into(),
        week_starts_on,
    });

    let ended_sessions: Vec<&FocusSession> = input
        .focus_sessions
        .iter()
        .filter(|session| {
            session.status == FocusSessionStatus::Ended
                && session
                    .ended_at
                    .as_ref()
                    .is_some_and(|ended_at| day_set.contains(&date_key_of_timestamp(ended_at)))
        })
        .collect();
    let mut focused_ms = 0i64;
    let mut quality_sum = 0i64;
    let mut quality_count = 0u32;
    for session in &ended_sessions {
        focused_ms += session.actual_focus_duration_ms.unwrap_or(0) as i64;
        if let Some(quality) = session.focus_quality {
            quality_sum += quality as i64;
            quality_count += 1;
        }
    }

    let mut focused_by_day: Vec<(DateKey, i64)> = Vec::new();
    for session in &ended_sessions {
        let Some(ended_at) = &session.ended_at else { continue };
        let key = date_key_of_timestamp(ended_at);
        let entry = match focused_by_day.iter_mut().find(|(day, _)| day == &key) {
            Some(entry) => entry,
            None => {
                focused_by_day.push((key, 0));
                focused_by_day.last_mut().expect("just pushed")
            }
        };
        entry.1 += session.actual_focus_duration_ms.unwrap_or(0) as i64;
    }

    let mut completed_minutes = 0i64;
    let mut total_minutes = 0i64;
    let daily: Vec<StatsDay> = days
        .iter()
        .map(|date_key| {
            let score = compute_focus_score(date_key, &input.blocks, &input.tasks);
            completed_minutes += score.detail.completed_minutes;
            total_minutes += score.detail.total_minutes;
            let day_ms = focused_by_day
                .iter()
                .find(|(day, _)| day == date_key)
                .map(|(_, ms)| *ms)
                .unwrap_or(0);
            StatsDay {
                date_key: date_key.clone(),
                focused_minutes: (day_ms as f64 / 60_000.0).round() as u32,
                focus_score: score.score,
                completed_minutes: score.detail.completed_minutes,
                planned_minutes: score.detail.total_minutes,
            }
        })
        .collect();
    let focus_score = score_from_minutes(completed_minutes, total_minutes).unwrap_or(0);
    let (previous_start, previous_end) = previous_range_of(input.period, &range);
    let (previous_completed, previous_total) = if has_range {
        focus_score_for_days(
            &days_between(&previous_start, &previous_end),
            &input.blocks,
            &input.tasks,
        )
    } else {
        (0, 0)
    };
    let previous_focus_score = score_from_minutes(previous_completed, previous_total);
    let focus_score_trend = match previous_focus_score {
        Some(previous) if total_minutes != 0 => Some(focus_score as i64 - previous as i64),
        _ => None,
    };

    let mut energy = StatsEnergy::default();
    let mut rated_block_ids: HashSet<String> = HashSet::new();
    for session in &ended_sessions {
        if session.energy_rating.is_none() {
            continue;
        }
        add_energy_rating(&mut energy, session.energy_rating);
        if let Some(block_id) = &session.block_id {
            rated_block_ids.insert(block_id.to_string());
        }
    }
    if has_range {
        let occurrences = expand_blocks(&input.blocks, &range.start, &range.end);
        for occurrence in occurrences
            .iter()
            .filter(|occurrence| &occurrence.date_key >= &range.start && &occurrence.date_key <= &range.end)
        {
            let block = &occurrence.block;
            if block.energy_rating.is_none() || rated_block_ids.contains(&block.id.to_string()) {
                continue;
            }
            rated_block_ids.insert(block.id.to_string());
            add_energy_rating(&mut energy, block.energy_rating);
        }
    }
    energy.total = energy.energizing + energy.draining;

    let mut goal_ms: Vec<GoalMs> = Vec::new();
    for session in &ended_sessions {
        let block = session
            .block_id
            .and_then(|id| input.blocks.iter().find(|block| block.id == id));
        let task = session
            .task_id
            .and_then(|id| input.tasks.iter().find(|task| task.id == id));
        let goal_id = block
            .and_then(|block| block.goal_id.as_ref())
            .or_else(|| task.and_then(|task| task.goal_id.as_ref()));
        add_goal_ms(
            &mut goal_ms,
            &input.goals,
            goal_id,
            session.actual_focus_duration_ms.unwrap_or(0) as i64,
        );
    }
    let has_positive_goal_ms = goal_ms
        .iter()
        .any(|entry| (entry.ms as f64 / 60_000.0).round() > 0.0);
    if has_range && !has_positive_goal_ms {
        goal_ms.clear();
        let occurrences = expand_blocks(&input.blocks, &range.start, &range.end);
        for occurrence in occurrences.iter().filter(|occurrence| {
            &occurrence.date_key >= &range.start
                && &occurrence.date_key <= &range.end
                && occurrence.block.is_completed
                && !occurrence.block.is_all_day
                && occurrence.block.block_type != BlockType::Protected
                && !occurrence.block.excluded_from_focus_score
        }) {
            let task = occurrence
                .block
                .task_id
                .and_then(|id| input.tasks.iter().find(|task| task.id == id));
            let goal_id = occurrence
                .block
                .goal_id
                .as_ref()
                .or_else(|| task.and_then(|task| task.goal_id.as_ref()));
            let minutes = (occurrence.end_minutes - occurrence.start_minutes).max(0.0);
            add_goal_ms(&mut goal_ms, &input.goals, goal_id, (minutes * 60_000.0).round() as i64);
        }
    }
    let goal_minutes: Vec<(Option<GoalId>, String, String, u32)> = goal_ms
        .iter()
        .map(|entry| {
            (
                entry.goal_id.clone(),
                entry.goal_name.clone(),
                entry.color.clone(),
                (entry.ms as f64 / 60_000.0).round() as u32,
            )
        })
        .filter(|(_, _, _, minutes)| *minutes > 0)
        .collect();
    let total_goal_minutes: u64 = goal_minutes.iter().map(|(_, _, _, minutes)| *minutes as u64).sum();
    let mut where_time_went: Vec<StatsGoalTime> = goal_minutes
        .iter()
        .map(|(goal_id, goal_name, color, minutes)| StatsGoalTime {
            goal_id: goal_id.clone(),
            goal_name: goal_name.clone(),
            color: color.clone(),
            minutes: *minutes,
            share: if total_goal_minutes == 0 {
                0.0
            } else {
                *minutes as f64 / total_goal_minutes as f64
            },
        })
        .collect();
    // Ties compare case-insensitively so ordering matches the TypeScript app's localeCompare.
    where_time_went.sort_by(|a, b| {
        b.minutes
            .cmp(&a.minutes)
            .then_with(|| a.goal_name.to_lowercase().cmp(&b.goal_name.to_lowercase()))
            .then_with(|| a.goal_name.cmp(&b.goal_name))
    });

    let archived_goal_ids: HashSet<GoalId> = input
        .goals
        .iter()
        .filter(|goal| goal.archived)
        .map(|goal| goal.id)
        .collect();
    let completed_tasks = input
        .tasks
        .iter()
        .filter(|task| {
            !task.is_habit
                && task
                    .completed_at
                    .as_ref()
                    .is_some_and(|completed_at| day_set.contains(&date_key_of_timestamp(completed_at)))
        })
        .count() as u32;
    let open_tasks = input
        .tasks
        .iter()
        .filter(|task| !task.is_habit && task.completed_at.is_none())
        .count() as u32;

    let seven_days = last_n_days(&input.today_key, 7);
    let elapsed_days: Vec<&DateKey> = days.iter().filter(|day| *day <= &input.today_key).collect();
    let mut habit_tasks: Vec<&Task> = input
        .tasks
        .iter()
        .filter(|task| {
            task.is_habit
                && task
                    .goal_id
                    .as_ref()
                    .map_or(true, |goal_id| !archived_goal_ids.contains(goal_id))
        })
        .collect();
    habit_tasks.sort_by(|a, b| {
        a.order
            .cmp(&b.order)
            .then_with(|| a.created_at.as_str().cmp(b.created_at.as_str()))
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    let habits: Vec<StatsHabit> = habit_tasks
        .iter()
        .map(|task| {
            let goal = task
                .goal_id
                .as_ref()
                .and_then(|goal_id| input.goals.iter().find(|goal| &goal.id == goal_id));
            let completions = elapsed_days
                .iter()
                .filter(|day| is_task_completed_on(task, day))
                .count() as u32;
            let summary_completions = recent_days
                .iter()
                .filter(|day| is_task_completed_on(task, day))
                .count() as u32;
            StatsHabit {
                task_id: task.id,
                title: task.title.clone(),
                goal_id: task.goal_id.clone(),
                color: goal.map(|goal| goal.color.clone()),
                completed_today: is_task_completed_on(task, &input.today_key),
                completions,
                consistency: if elapsed_days.is_empty() {
                    0.0
                } else {
                    completions as f64 / elapsed_days.len() as f64
                },
                summary_completions,
                summary_consistency: if recent_days.is_empty() {
                    0.0
                } else {
                    summary_completions as f64 / recent_days.len() as f64
                },
                last7: seven_days
                    .iter()
                    .map(|day| is_task_completed_on(task, day))
                    .collect(),
                recent: recent_days
                    .iter()
                    .map(|day| is_task_completed_on(task, day))
                    .collect(),
            }
        })
        .collect();

    let has_data = has_range
        && (!ended_sessions.is_empty() || completed_tasks > 0 || !habits.is_empty() || total_minutes > 0);

    StatsSummary {
        period: input.period,
        range,
        coach_read,
        focused_minutes: (focused_ms as f64 / 60_000.0).round() as u32,
        focus_sessions: ended_sessions.len() as u32,
        focus_score,
        previous_focus_score,
        focus_score_trend,
        completed_minutes,
        planned_minutes: total_minutes,
        focus_quality: if quality_count == 0 {
            None
        } else {
            Some((quality_sum as f64 / quality_count as f64).round() as u32)
        },
        focus_quality_sessions: quality_count,
        completed_tasks,
        open_tasks,
        where_time_went,
        habits,
        habit_summary_days,
        energy,
        daily,
        has_data,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::date::timestamp_for;
    use crate::domain::{
        BlockSource, FocusSessionStatus, GoalKind, SeasonStatus,
    };
    use crate::ids::{BlockId, FocusSessionId, GoalId, SeasonId, TaskId};

    fn dk(value: &str) -> DateKey {
        DateKey::new(value).unwrap()
    }

    fn ts_at(day: &str, minutes: f64) -> Timestamp {
        timestamp_for(&dk(day), minutes)
    }

    fn goal(name: &str, kind: GoalKind, color: &str) -> Goal {
        Goal {
            id: GoalId::new(),
            name: name.into(),
            kind,
            color: color.into(),
            icon: "target".into(),
            archived: false,
            completed_at: None,
            order: 0,
            created_at: ts_at("2026-12-27", 0.0),
        }
    }

    fn task(title: &str) -> Task {
        Task {
            id: TaskId::new(),
            title: title.into(),
            notes: String::new(),
            goal_id: None,
            milestone_id: None,
            estimated_minutes: None,
            deadline: None,
            planned_for: None,
            planned_order: None,
            is_habit: false,
            recurrence: None,
            completed_at: None,
            completion_dates: vec![],
            order: 0,
            created_at: ts_at("2026-12-27", 0.0),
        }
    }

    fn block(title: &str, day: &str, start: f64, end: f64, completed: bool) -> Block {
        Block {
            id: BlockId::new(),
            title: title.into(),
            notes: String::new(),
            block_type: BlockType::Task,
            start_time: ts_at(day, start),
            end_time: ts_at(day, end),
            goal_id: None,
            task_id: None,
            is_completed: completed,
            is_all_day: false,
            ritual: None,
            recurrence: None,
            recurrence_exceptions: vec![],
            excluded_from_focus_score: false,
            energy_rating: None,
            reflection: None,
            source: BlockSource::Local,
            external_id: None,
        }
    }

    fn session(day: &str, focus_ms: u64, quality: Option<u8>) -> FocusSession {
        FocusSession {
            id: FocusSessionId::new(),
            block_id: None,
            task_id: None,
            status: FocusSessionStatus::Ended,
            started_at: ts_at(day, 480.0),
            planned_duration_ms: Some(3_600_000),
            pauses: vec![],
            ended_at: Some(ts_at(day, 540.0)),
            actual_focus_duration_ms: Some(focus_ms),
            pomodoro: None,
            duration_offset_ms: 0,
            focus_quality: quality,
            label: None,
            assessment: None,
            energy_rating: None,
            reflection: None,
            task_finished: None,
            summary_dismissed_at: None,
            block_end_dismissed: false,
            occurrence_date: None,
        }
    }

    fn season() -> Season {
        Season {
            id: SeasonId::new(),
            name: "Winter 2026".into(),
            number: 1,
            start_date: dk("2026-12-01"),
            end_date: dk("2027-02-28"),
            status: SeasonStatus::Active,
            manifesto: None,
            manifesto_signer_name: None,
            manifesto_signed_at: None,
            wrapped_at: None,
            keep_coach_memory: true,
            created_at: ts_at("2026-12-27", 0.0),
        }
    }

    fn input(period: StatsPeriod) -> ComputeStatsInput {
        ComputeStatsInput {
            period,
            today_key: dk("2026-12-27"),
            now: Some(ts_at("2026-12-27", 600.0)),
            week_starts_on: None,
            season: None,
            goals: vec![],
            milestones: vec![],
            tasks: vec![],
            blocks: vec![],
            focus_sessions: vec![],
            habit_summary_days: None,
        }
    }

    #[test]
    fn stats_ranges_cover_today_week_month_and_season() {
        let today = dk("2026-12-27");
        let today_range = stats_range(StatsPeriod::Today, &today, WeekStart::Monday, None);
        assert_eq!((today_range.start.as_str(), today_range.end.as_str(), today_range.label.as_str()), ("2026-12-27", "2026-12-27", "Today"));

        let week = stats_range(StatsPeriod::Week, &today, WeekStart::Monday, None);
        assert_eq!((week.start.as_str(), week.end.as_str(), week.label.as_str()), ("2026-12-21", "2026-12-27", "This week"));

        let sunday_week = stats_range(StatsPeriod::Week, &today, WeekStart::Sunday, None);
        assert_eq!((sunday_week.start.as_str(), sunday_week.end.as_str()), ("2026-12-27", "2027-01-02"));

        let month = stats_range(StatsPeriod::Month, &today, WeekStart::Monday, None);
        assert_eq!((month.start.as_str(), month.end.as_str(), month.label.as_str()), ("2026-12-01", "2026-12-31", "This month"));

        let season_range = stats_range(StatsPeriod::Season, &today, WeekStart::Monday, Some(&season()));
        assert_eq!((season_range.start.as_str(), season_range.end.as_str(), season_range.label.as_str()), ("2026-12-01", "2027-02-28", "Winter 2026"));

        let no_season = stats_range(StatsPeriod::Season, &today, WeekStart::Monday, None);
        assert_eq!((no_season.start.as_str(), no_season.end.as_str(), no_season.label.as_str()), ("2026-12-27", "2026-12-27", "No active season"));
    }

    #[test]
    fn weekly_stats_summarise_focus_quality_and_where_time_went() {
        let studio = goal("Studio", GoalKind::Season, "blue");
        let health = goal("Health", GoalKind::Support, "orange");
        let deep = {
            let mut block = block("Deep work", "2026-12-27", 660.0, 720.0, true);
            block.goal_id = Some(studio.id);
            block
        };
        let mut run = task("Morning run");
        run.goal_id = Some(health.id);
        run.is_habit = true;
        run.completion_dates = vec![dk("2026-12-25"), dk("2026-12-26"), dk("2026-12-27")];
        run.completed_at = Some(ts_at("2026-12-27", 420.0));
        let mut open_task = task("Open task");
        open_task.goal_id = Some(studio.id);
        let mut done_task = task("Done task");
        done_task.goal_id = Some(studio.id);
        done_task.completed_at = Some(ts_at("2026-12-27", 540.0));

        let mut first = session("2026-12-27", 3_600_000, Some(90));
        first.block_id = Some(deep.id);
        let mut second = session("2026-12-26", 1_800_000, Some(70));
        second.task_id = Some(run.id);
        let mut old = session("2026-11-30", 3_600_000, Some(100));
        old.block_id = Some(deep.id);

        let mut stats_input = input(StatsPeriod::Week);
        stats_input.season = Some(season());
        stats_input.goals = vec![studio.clone(), health.clone()];
        stats_input.tasks = vec![run, open_task, done_task];
        stats_input.blocks = vec![deep];
        stats_input.focus_sessions = vec![first, second, old];
        let stats = compute_stats(&stats_input);

        assert_eq!((stats.range.start.as_str(), stats.range.end.as_str(), stats.range.label.as_str()), ("2026-12-21", "2026-12-27", "This week"));
        assert_eq!(stats.focused_minutes, 90);
        assert_eq!(stats.focus_sessions, 2);
        assert_eq!(stats.focus_quality, Some(80));
        assert_eq!(stats.focus_score, 100);
        assert_eq!(stats.completed_tasks, 1);
        assert_eq!(stats.open_tasks, 1);
        assert_eq!(stats.where_time_went.len(), 2);
        assert_eq!((stats.where_time_went[0].goal_id, stats.where_time_went[0].goal_name.as_str(), stats.where_time_went[0].minutes), (Some(studio.id), "Studio", 60));
        assert!((stats.where_time_went[0].share - 2.0 / 3.0).abs() < 1e-9);
        assert_eq!((stats.where_time_went[1].goal_id, stats.where_time_went[1].goal_name.as_str(), stats.where_time_went[1].minutes), (Some(health.id), "Health", 30));
        assert!((stats.where_time_went[1].share - 1.0 / 3.0).abs() < 1e-9);

        assert_eq!(stats.habits.len(), 1);
        let habit = &stats.habits[0];
        assert_eq!(habit.title, "Morning run");
        assert!(habit.completed_today);
        assert_eq!(habit.completions, 3);
        assert!((habit.consistency - 3.0 / 7.0).abs() < 1e-9);
        assert_eq!(habit.last7, vec![false, false, false, false, true, true, true]);

        assert_eq!(stats.daily.len(), 7);
        let today = stats.daily.iter().find(|day| day.date_key == dk("2026-12-27")).unwrap();
        assert_eq!(today.focused_minutes, 60);
        assert_eq!(today.focus_score, 100);
        assert_eq!(today.completed_minutes, 60);
        assert_eq!(today.planned_minutes, 60);
    }

    #[test]
    fn completed_blocks_stand_in_for_where_time_went_without_sessions() {
        let studio = goal("Studio", GoalKind::Season, "blue");
        let mut done = block("Deep work", "2026-12-27", 660.0, 750.0, true);
        done.goal_id = Some(studio.id);
        let mut stats_input = input(StatsPeriod::Today);
        stats_input.goals = vec![studio.clone()];
        stats_input.blocks = vec![done];
        let stats = compute_stats(&stats_input);
        assert_eq!(stats.where_time_went.len(), 1);
        assert_eq!((stats.where_time_went[0].goal_id, stats.where_time_went[0].goal_name.as_str(), stats.where_time_went[0].minutes), (Some(studio.id), "Studio", 90));
        assert_eq!(stats.where_time_went[0].share, 1.0);
    }

    #[test]
    fn empty_period_has_zeroed_metrics_and_no_data() {
        let stats = compute_stats(&input(StatsPeriod::Today));
        assert_eq!(stats.focused_minutes, 0);
        assert_eq!(stats.focus_sessions, 0);
        assert_eq!(stats.focus_quality, None);
        assert_eq!(stats.previous_focus_score, None);
        assert_eq!(stats.focus_score_trend, None);
        assert_eq!(stats.energy, StatsEnergy::default());
        assert!(!stats.has_data);
        assert!(stats.where_time_went.is_empty());
        assert!(stats.daily.len() == 1);
    }

    #[test]
    fn compares_focus_score_with_the_previous_period() {
        let today_done = block("Today", "2026-12-27", 540.0, 600.0, true);
        let yesterday_open = block("Yesterday", "2026-12-26", 540.0, 600.0, false);
        let mut stats_input = input(StatsPeriod::Today);
        stats_input.blocks = vec![today_done, yesterday_open];
        let stats = compute_stats(&stats_input);
        assert_eq!(stats.focus_score, 100);
        assert_eq!(stats.previous_focus_score, Some(0));
        assert_eq!(stats.focus_score_trend, Some(100));

        // No planned time today means no trend, even if yesterday had a score.
        let mut empty_today = input(StatsPeriod::Today);
        empty_today.blocks = vec![block("Yesterday", "2026-12-26", 540.0, 600.0, true)];
        let empty = compute_stats(&empty_today);
        assert_eq!(empty.focus_score, 0);
        assert_eq!(empty.previous_focus_score, Some(100));
        assert_eq!(empty.focus_score_trend, None);
    }

    #[test]
    fn counts_energy_ratings_once_from_sessions_and_blocks() {
        let mut rated = block("Rated", "2026-12-27", 660.0, 720.0, true);
        rated.energy_rating = Some(EnergyRating::Energizing);
        let mut rated_session = session("2026-12-27", 3_600_000, Some(90));
        rated_session.block_id = Some(rated.id);
        rated_session.energy_rating = Some(EnergyRating::Energizing);
        let mut block_only = block("Block only", "2026-12-26", 660.0, 720.0, true);
        block_only.energy_rating = Some(EnergyRating::Draining);
        let mut stats_input = input(StatsPeriod::Week);
        stats_input.blocks = vec![rated, block_only];
        stats_input.focus_sessions = vec![rated_session];
        let stats = compute_stats(&stats_input);
        assert_eq!(stats.energy, StatsEnergy { energizing: 1, draining: 1, total: 2 });
    }

    #[test]
    fn habits_measure_consistency_over_elapsed_days_and_summary_days() {
        let mut run = task("Morning run");
        run.is_habit = true;
        run.completion_dates = vec![dk("2026-12-21"), dk("2026-12-22"), dk("2026-12-27")];
        let mut stats_input = input(StatsPeriod::Week);
        stats_input.today_key = dk("2026-12-23");
        stats_input.tasks = vec![run];
        stats_input.habit_summary_days = Some(14.0);
        let stats = compute_stats(&stats_input);
        let habit = &stats.habits[0];
        assert_eq!(habit.completions, 2);
        assert!((habit.consistency - 2.0 / 3.0).abs() < 1e-9);
        assert_eq!(habit.summary_completions, 2);
        assert!((habit.summary_consistency - 2.0 / 14.0).abs() < 1e-9);
        assert_eq!(habit.recent.len(), 14);
    }

    #[test]
    fn normalizes_habit_summary_days_to_supported_options() {
        assert_eq!(normalize_habit_summary_days(None), 7);
        assert_eq!(normalize_habit_summary_days(Some(f64::NAN)), 7);
        assert_eq!(normalize_habit_summary_days(Some(10.0)), 7);
        assert_eq!(normalize_habit_summary_days(Some(12.0)), 14);
        assert_eq!(normalize_habit_summary_days(Some(30.0)), 30);
    }

    #[test]
    fn has_data_reflects_sessions_tasks_habits_and_planned_time() {
        let mut planned_only = input(StatsPeriod::Today);
        planned_only.blocks = vec![block("Planned", "2026-12-27", 660.0, 720.0, false)];
        assert!(compute_stats(&planned_only).has_data);

        let mut excluded = input(StatsPeriod::Today);
        let mut event = block("Event", "2026-12-27", 780.0, 840.0, false);
        event.block_type = BlockType::Event;
        event.excluded_from_focus_score = true;
        excluded.blocks = vec![event];
        assert!(!compute_stats(&excluded).has_data);

        let mut habit_only = input(StatsPeriod::Today);
        let mut habit = task("Habit");
        habit.is_habit = true;
        habit_only.tasks = vec![habit];
        assert!(compute_stats(&habit_only).has_data);

        let mut session_only = input(StatsPeriod::Today);
        session_only.focus_sessions = vec![session("2026-12-27", 3_000_000, Some(80))];
        assert!(compute_stats(&session_only).has_data);
    }

    #[test]
    fn season_without_active_season_is_empty() {
        let mut stats_input = input(StatsPeriod::Season);
        stats_input.blocks = vec![block("Work", "2026-12-27", 660.0, 720.0, true)];
        let stats = compute_stats(&stats_input);
        assert!(stats.daily.is_empty());
        assert_eq!(stats.planned_minutes, 0);
        assert!(!stats.has_data);
    }

    #[test]
    fn compares_month_with_previous_calendar_month_and_season_with_earlier_window() {
        let month_done = block("This month", "2026-12-27", 660.0, 720.0, true);
        let last_month_open = block("Last month", "2026-11-30", 660.0, 720.0, false);
        let mut month_input = input(StatsPeriod::Month);
        month_input.blocks = vec![month_done, last_month_open];
        let month = compute_stats(&month_input);
        assert_eq!(month.previous_focus_score, Some(0));
        assert_eq!(month.focus_score_trend, Some(100));

        let mut long = season();
        long.start_date = dk("2026-12-01");
        long.end_date = dk("2027-02-28");
        let inside = block("Inside", "2026-12-27", 660.0, 720.0, true);
        let before = block("Before", "2026-11-30", 660.0, 720.0, true);
        let mut season_input = input(StatsPeriod::Season);
        season_input.season = Some(long);
        season_input.blocks = vec![inside, before];
        let season_stats = compute_stats(&season_input);
        assert_eq!(season_stats.focus_score, 100);
        assert_eq!(season_stats.previous_focus_score, Some(100));
        assert_eq!(season_stats.focus_score_trend, Some(0));
    }

    #[test]
    fn rounds_where_time_went_once_per_goal_and_drops_zero_minutes() {
        let mut first = session("2026-12-27", 30_000, Some(80));
        first.actual_focus_duration_ms = Some(30_000);
        let mut second = session("2026-12-27", 30_000, Some(80));
        second.actual_focus_duration_ms = Some(30_000);
        let mut stats_input = input(StatsPeriod::Today);
        stats_input.focus_sessions = vec![first, second];
        let stats = compute_stats(&stats_input);
        assert_eq!(stats.focused_minutes, 1);
        assert_eq!(stats.where_time_went.len(), 1);
        assert_eq!(stats.where_time_went[0].goal_name, "No goal");
        assert_eq!(stats.where_time_went[0].minutes, 1);

        let mut tiny = input(StatsPeriod::Today);
        let mut small = session("2026-12-27", 20_000, Some(80));
        small.actual_focus_duration_ms = Some(20_000);
        tiny.focus_sessions = vec![small];
        let tiny_stats = compute_stats(&tiny);
        assert_eq!(tiny_stats.focused_minutes, 0);
        assert!(tiny_stats.where_time_went.is_empty());
    }

    #[test]
    fn attributes_completed_blocks_to_their_task_goal_when_the_block_has_none() {
        let studio = goal("Studio", GoalKind::Season, "blue");
        let mut linked = task("Deep work");
        linked.goal_id = Some(studio.id);
        let mut done = block("Deep work", "2026-12-27", 660.0, 720.0, true);
        done.task_id = Some(linked.id);
        let mut stats_input = input(StatsPeriod::Today);
        stats_input.goals = vec![studio.clone()];
        stats_input.tasks = vec![linked];
        stats_input.blocks = vec![done];
        let stats = compute_stats(&stats_input);
        assert_eq!(stats.where_time_went.len(), 1);
        assert_eq!(stats.where_time_went[0].goal_id, Some(studio.id));
        assert_eq!(stats.where_time_went[0].minutes, 60);
    }

    #[test]
    fn counts_a_recurring_block_energy_rating_once_per_period() {
        let mut recurring = block("Recurring", "2026-12-21", 660.0, 720.0, true);
        recurring.recurrence = Some("FREQ=DAILY".into());
        recurring.energy_rating = Some(EnergyRating::Energizing);
        let mut stats_input = input(StatsPeriod::Week);
        stats_input.blocks = vec![recurring];
        let stats = compute_stats(&stats_input);
        assert_eq!(stats.energy, StatsEnergy { energizing: 1, draining: 0, total: 1 });
    }

    #[test]
    fn tied_goals_sort_case_insensitively_like_the_typescript_app() {
        let beta = goal("Beta", GoalKind::Season, "blue");
        let alpha = goal("alpha", GoalKind::Support, "green");
        let mut first = block("Beta work", "2026-12-27", 660.0, 690.0, true);
        first.goal_id = Some(beta.id);
        let mut second = block("Alpha work", "2026-12-27", 700.0, 730.0, true);
        second.goal_id = Some(alpha.id);
        let mut stats_input = input(StatsPeriod::Today);
        stats_input.goals = vec![beta, alpha];
        stats_input.blocks = vec![first, second];
        let stats = compute_stats(&stats_input);
        let names: Vec<&str> = stats.where_time_went.iter().map(|entry| entry.goal_name.as_str()).collect();
        assert_eq!(names, vec!["alpha", "Beta"]);
    }

    #[test]
    fn long_season_includes_every_day() {
        let mut long = season();
        long.start_date = dk("2026-01-01");
        long.end_date = dk("2027-12-31");
        let mut stats_input = input(StatsPeriod::Season);
        stats_input.season = Some(long);
        let stats = compute_stats(&stats_input);
        assert_eq!(stats.daily.len(), 730);
    }
}
