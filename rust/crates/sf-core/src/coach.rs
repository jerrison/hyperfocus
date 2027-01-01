//! Coach memory, syncs, threads and messages, plus local rule-based replies
//! (port of `packages/core/src/coach.ts` for GTD-408).

use crate::date::{add_days, date_key_of_timestamp, start_of_week_on, to_date_key};
use crate::domain::{SyncSession, SyncSessionStatus};
use chrono::{Datelike, Timelike};
use std::str::FromStr;
use crate::domain::{DateKey, WeekStart};
use crate::recurrence::{expand_blocks, BlockOccurrence};
use crate::domain::{
    Block, BlockType, CoachMemoryEntry, CoachMemoryKind, CoachMemorySource, CoachMessage,
    CoachMessageRole, CoachMessageSource, CoachSync, CoachSyncKind, CoachThread, CoachThreadKind,
    FocusSession, FocusSessionStatus, Goal, GoalKind, Milestone, Season, SeasonStatus, Task,
    Timestamp,
};
use crate::error::Result;
use crate::ids::{CoachMemoryId, CoachMessageId, CoachThreadId, GoalId, LoopId, TaskId};
use crate::tasks::goal_progress;
use chrono::Local;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CoachReadStatus {
    OnTrack,
    NeedsSomeAdjustments,
    NeedsMajorAdjustments,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CoachGoalLineStatus {
    OnTrack,
    NeedsAttention,
    OffTrack,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CoachGoalLine {
    pub goal_id: GoalId,
    pub goal_name: String,
    pub color: String,
    pub status: CoachGoalLineStatus,
    pub progress: u32,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CoachRead {
    pub status: CoachReadStatus,
    pub label: String,
    pub summary: String,
    pub goal_lines: Vec<CoachGoalLine>,
    pub focus_score: u32,
    pub week_focus_minutes: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WeeklyGoalMinutes {
    pub goal_id: Option<GoalId>,
    pub goal_name: String,
    pub color: String,
    pub minutes: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WeeklyBestDay {
    pub date_key: DateKey,
    pub minutes: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct WeeklySummary {
    pub focus_minutes: u32,
    pub focus_score: u32,
    pub completed_blocks: u32,
    pub total_blocks: u32,
    pub completed_tasks: u32,
    pub open_tasks: u32,
    pub by_goal: Vec<WeeklyGoalMinutes>,
    pub top_goal_name: Option<String>,
    pub best_day: Option<WeeklyBestDay>,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DailyPlanItem {
    pub kind: DailyPlanItemKind,
    pub title: String,
    pub time_label: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DailyPlanItemKind {
    Block,
    Task,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DailyPlan {
    pub today_blocks: Vec<BlockOccurrence>,
    pub planned_tasks: Vec<Task>,
    pub open_tasks: Vec<Task>,
    pub next_up: Option<DailyPlanItem>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CoachMemoryQuestion {
    pub key: String,
    pub question: String,
    pub placeholder: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CoachSuggestion {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub prompt: String,
}

#[derive(Clone, Debug)]
pub struct CoachContext {
    pub today_key: DateKey,
    pub now: Timestamp,
    pub profile_name: String,
    pub season: Option<Season>,
    pub goals: Vec<Goal>,
    pub milestones: Vec<Milestone>,
    pub tasks: Vec<Task>,
    pub blocks: Vec<Block>,
    pub focus_sessions: Vec<FocusSession>,
    pub memory: Vec<CoachMemoryEntry>,
    pub syncs: Vec<CoachSync>,
    pub language: String,
    pub week_starts_on: WeekStart,
}

pub fn coach_memory_questions() -> Vec<CoachMemoryQuestion> {
    vec![
        CoachMemoryQuestion { key: "focusTime".into(), question: "When do you focus best?".into(), placeholder: "Early morning, after a walk".into() },
        CoachMemoryQuestion { key: "energyDrain".into(), question: "What drains your energy?".into(), placeholder: "Back-to-back meetings".into() },
        CoachMemoryQuestion { key: "energyGive".into(), question: "What gives you energy?".into(), placeholder: "Finishing a hard problem".into() },
        CoachMemoryQuestion { key: "seasonFocus".into(), question: "What matters most to you this season?".into(), placeholder: "Shipping the calendar".into() },
        CoachMemoryQuestion { key: "workStyle".into(), question: "How do you like to plan your day?".into(), placeholder: "One big block in the morning".into() },
        CoachMemoryQuestion { key: "accountability".into(), question: "How should your coach keep you accountable?".into(), placeholder: "A gentle nudge at the end of the day".into() },
    ]
}

pub fn coach_suggestions() -> Vec<CoachSuggestion> {
    vec![
        CoachSuggestion { id: "week".into(), title: "How's my week going?".into(), subtitle: "Goal progress and where your time went".into(), prompt: "How's my week going?".into() },
        CoachSuggestion { id: "loop".into(), title: "Set up a loop".into(), subtitle: "Your coach runs it on a schedule".into(), prompt: "Set up a loop".into() },
        CoachSuggestion { id: "first".into(), title: "What should I do first?".into(), subtitle: "Your next open block or task".into(), prompt: "What should I do first?".into() },
        CoachSuggestion { id: "plan".into(), title: "Plan my day".into(), subtitle: "Run a daily sync".into(), prompt: "Plan my day".into() },
        CoachSuggestion { id: "review".into(), title: "Review my week".into(), subtitle: "Run a weekly sync".into(), prompt: "Review my week".into() },
        CoachSuggestion { id: "change".into(), title: "Tell me what to change".into(), subtitle: "Propose a plan change".into(), prompt: "Tell me what to change".into() },
        CoachSuggestion { id: "tomorrow".into(), title: "Prepare for tomorrow".into(), subtitle: "Preview tomorrow and line up your first block".into(), prompt: "Prepare for tomorrow".into() },
        CoachSuggestion { id: "nextweek".into(), title: "Plan next week".into(), subtitle: "Pick what matters next week".into(), prompt: "Plan next week".into() },
    ]
}

pub fn ensure_coach_syncs(store: &crate::store::LocalStore) -> Result<Vec<CoachSync>> {
    ensure_coach_syncs_at(store, &Timestamp::now())
}

pub fn ensure_coach_syncs_at(store: &crate::store::LocalStore, now: &Timestamp) -> Result<Vec<CoachSync>> {
    let existing = store.coach_syncs.list()?;
    let now = now.clone();
    let mut created: Vec<CoachSync> = Vec::new();
    let defaults = [
        (CoachSyncKind::Daily, "daily", "Daily sync", "Review today's plan and pick one thing to finish.", vec![1u8, 2, 3, 4, 5], "08:00"),
        (CoachSyncKind::Weekly, "weekly", "Weekly review", "Review the week and choose what to change next week.", vec![5u8], "16:30"),
    ];
    for (kind, id, name, instructions, weekdays, time) in defaults.iter() {
        if existing.iter().any(|s| s.id == *id) { continue; }
        let sync = CoachSync {
            id: id.to_string(),
            kind: *kind,
            name: name.to_string(),
            enabled: true,
            time: time.to_string(),
            weekdays: weekdays.clone(),
            instructions: instructions.to_string(),
            built_in: true,
            created_at: now.clone(),
            updated_at: now.clone(),
        };
        store.coach_syncs.save(&sync)?;
        created.push(sync);
    }
    let mut all: Vec<CoachSync> = existing.into_iter().chain(created.into_iter()).collect();
    all.sort_by(|a, b| {
        let rank = |s: &CoachSync| { if s.id == "daily" { 0 } else if s.id == "weekly" { 1 } else { 2 } };
        rank(a).cmp(&rank(b)).then_with(|| a.created_at.as_str().cmp(b.created_at.as_str())).then_with(|| a.id.cmp(&b.id))
    });
    Ok(all)
}

pub fn save_coach_sync(store: &crate::store::LocalStore, sync: &CoachSync, now: &Timestamp) -> Result<CoachSync> {
    let mut next = sync.clone();
    next.updated_at = now.clone();
    store.coach_syncs.save(&next)?;
    Ok(next)
}

#[derive(Clone, Debug)]
pub struct CreateCoachSyncInput {
    pub kind: CoachSyncKind,
    pub name: String,
    pub time: Option<String>,
    pub weekdays: Option<Vec<u8>>,
    pub instructions: Option<String>,
    pub enabled: Option<bool>,
}

pub fn create_coach_sync(store: &crate::store::LocalStore, input: CreateCoachSyncInput, now: &Timestamp) -> Result<CoachSync> {
    let daily = input.kind == CoachSyncKind::Daily;
    let name = input.name.trim().to_string();
    let sync = CoachSync {
        id: uuid::Uuid::new_v4().to_string(),
        kind: input.kind,
        name: if name.is_empty() { if daily { "Daily sync".into() } else { "Weekly sync".into() } } else { name },
        enabled: input.enabled.unwrap_or(true),
        time: input.time.unwrap_or_else(|| if daily { "08:00".into() } else { "16:30".into() }),
        weekdays: input.weekdays.unwrap_or_else(|| if daily { vec![1, 2, 3, 4, 5] } else { vec![5] }),
        instructions: input.instructions.unwrap_or_default(),
        built_in: false,
        created_at: now.clone(),
        updated_at: now.clone(),
    };
    store.coach_syncs.save(&sync)?;
    Ok(sync)
}

pub fn delete_coach_sync(store: &crate::store::LocalStore, id: &str) -> Result<()> {
    if id == "daily" || id == "weekly" {
        return Ok(());
    }
    store.coach_syncs.delete(id)
}

pub fn list_coach_memory(store: &crate::store::LocalStore) -> Result<Vec<CoachMemoryEntry>> {
    let mut entries = store.coach_memory.list()?;
    entries.sort_by(|a, b| a.created_at.as_str().cmp(b.created_at.as_str()).then_with(|| a.id.cmp(&b.id)));
    Ok(entries)
}

#[derive(Clone, Debug, Default)]
pub struct AddCoachMemoryInput {
    pub text: String,
    pub kind: Option<CoachMemoryKind>,
    pub source: Option<CoachMemorySource>,
    pub question_key: Option<String>,
    pub now: Option<Timestamp>,
}

pub fn add_coach_memory(store: &crate::store::LocalStore, input: AddCoachMemoryInput) -> Result<CoachMemoryEntry> {
    let now = input.now.unwrap_or_else(Timestamp::now);
    let text = input.text.trim().to_string();
    if text.is_empty() {
        return Err(crate::error::CoreError::validation("Memory text is required"));
    }
    let existing = store.coach_memory.list()?;
    if let Some(key) = &input.question_key {
        if let Some(match_) = existing.iter().find(|e| e.question_key.as_deref() == Some(key)) {
            let mut updated = match_.clone();
            updated.text = text.clone();
            updated.kind = input.kind.unwrap_or(match_.kind);
            updated.source = input.source.unwrap_or(match_.source);
            updated.updated_at = Some(now.clone());
            store.coach_memory.save(&updated)?;
            return Ok(updated);
        }
    }
    let entry = CoachMemoryEntry {
        id: CoachMemoryId::new(),
        question_key: input.question_key.clone(),
        text,
        kind: input.kind.unwrap_or(CoachMemoryKind::Fact),
        source: input.source.unwrap_or(CoachMemorySource::Manual),
        created_at: now.clone(),
        updated_at: None,
    };
    store.coach_memory.save(&entry)?;
    Ok(entry)
}

pub fn delete_coach_memory(store: &crate::store::LocalStore, id: &str) -> Result<()> {
    store.coach_memory.delete(id)
}

pub fn list_coach_threads(store: &crate::store::LocalStore) -> Result<Vec<CoachThread>> {
    let mut threads = store.coach_threads.list()?;
    threads.sort_by(|a, b| b.updated_at.as_str().cmp(a.updated_at.as_str()).then_with(|| a.id.cmp(&b.id)));
    Ok(threads)
}

pub fn get_coach_messages(store: &crate::store::LocalStore, thread_id: &CoachThreadId) -> Result<Vec<CoachMessage>> {
    let messages = store.coach_messages.list()?;
    let mut filtered: Vec<CoachMessage> = messages.into_iter().filter(|m| m.thread_id == *thread_id).collect();
    filtered.sort_by(|a, b| a.created_at.as_str().cmp(b.created_at.as_str()).then_with(|| a.id.cmp(&b.id)));
    Ok(filtered)
}

#[derive(Clone, Debug)]
pub struct CreateCoachThreadInput {
    pub title: Option<String>,
    pub body: Option<String>,
    pub kind: Option<CoachThreadKind>,
    pub loop_id: Option<LoopId>,
}

pub fn create_coach_thread(store: &crate::store::LocalStore, input: CreateCoachThreadInput) -> Result<CoachThread> {
    create_coach_thread_at(store, input, &Timestamp::now())
}

pub fn create_coach_thread_at(store: &crate::store::LocalStore, input: CreateCoachThreadInput, now: &Timestamp) -> Result<CoachThread> {
    let now = now.clone();
    let title = if input.title.as_deref().unwrap_or("").trim().is_empty() {
        input.body.clone().unwrap_or_default().trim().to_string()
    } else {
        input.title.clone().unwrap_or_default().trim().to_string()
    };
    let title = if title.trim().is_empty() { "New conversation".to_string() } else { title };
    let thread = CoachThread {
        id: CoachThreadId::new(),
        title,
        kind: input.kind.unwrap_or(CoachThreadKind::Chat),
        loop_id: input.loop_id,
        created_at: now.clone(),
        updated_at: now,
    };
    store.coach_threads.save(&thread)?;
    Ok(thread)
}

pub fn delete_coach_thread(store: &crate::store::LocalStore, thread_id: &CoachThreadId) -> Result<()> {
    let messages = store.coach_messages.list()?;
    for m in messages.iter() {
        if m.thread_id == *thread_id {
            store.coach_messages.delete(&m.id.to_string())?;
        }
    }
    let sessions = store.sync_sessions.list()?;
    for s in sessions.iter() {
        if s.thread_id == Some(*thread_id) {
            store.sync_sessions.delete(&s.id.to_string())?;
        }
    }
    store.coach_threads.delete(&thread_id.to_string())
}

#[derive(Clone, Debug)]
pub struct AppendCoachMessageInput {
    pub thread_id: CoachThreadId,
    pub role: CoachMessageRole,
    pub body: String,
    pub suggestions: Vec<String>,
    pub proposal: Option<crate::domain::CoachProposal>,
    pub source: Option<CoachMessageSource>,
    pub now: Option<Timestamp>,
    pub attachments: Vec<crate::domain::JournalAttachment>,
}

pub fn append_coach_message(store: &crate::store::LocalStore, input: AppendCoachMessageInput) -> Result<CoachMessage> {
    // A prompt and its reply can be appended in the same millisecond; bump the timestamp so
    // loading sorts them by append order rather than by their random ids.
    let requested = input.now.unwrap_or_else(Timestamp::now);
    let latest = store
        .coach_messages
        .list()?
        .iter()
        .filter(|m| m.thread_id == input.thread_id)
        .map(|m| m.created_at.to_millis())
        .max();
    let now = match latest {
        Some(latest) if requested.to_millis() <= latest => Timestamp::from_millis(latest + 1),
        _ => requested,
    };
    let message = CoachMessage {
        id: CoachMessageId::new(),
        thread_id: input.thread_id.clone(),
        role: input.role,
        body: input.body.trim().to_string(),
        created_at: now.clone(),
        suggestions: input.suggestions,
        proposal: input.proposal,
        attachments: input.attachments,
        source: input.source.unwrap_or(CoachMessageSource::Local),
    };
    store.coach_messages.save(&message)?;
    if let Some(mut thread) = store.coach_threads.get(&input.thread_id.to_string())? {
        thread.updated_at = now;
        if thread.title == "New conversation" && input.role == CoachMessageRole::User {
            // TypeScript slices 48 UTF-16 code units; match that so the title keeps the same text.
            let body = input.body.trim();
            let mut end = 0;
            let mut units = 0;
            for (index, ch) in body.char_indices() {
                let width = ch.len_utf16();
                if units + width > 48 {
                    break;
                }
                units += width;
                end = index + ch.len_utf8();
            }
            thread.title = body[..end].to_string();
            if thread.title.is_empty() { thread.title = "New conversation".to_string(); }
        }
        store.coach_threads.save(&thread)?;
    }
    Ok(message)
}

pub fn load_coach_context(store: &crate::store::LocalStore) -> Result<CoachContext> {
    load_coach_context_at(store, &Timestamp::now())
}

pub fn load_coach_context_at(store: &crate::store::LocalStore, now: &Timestamp) -> Result<CoachContext> {
    let settings = store.app_settings.get("app")?.unwrap_or_else(crate::domain::default_app_settings);
    let seasons = store.seasons.list()?;
    let active = seasons.into_iter().find(|s| s.status == SeasonStatus::Active);
    let now = now.clone();
    let today_key = to_date_key(now.to_datetime().with_timezone(&Local).date_naive());
    Ok(CoachContext {
        today_key,
        now: now.clone(),
        profile_name: if settings.profile.display_name.trim().is_empty() { "Friend".to_string() } else { settings.profile.display_name.trim().to_string() },
        season: active,
        goals: store.goals.list()?,
        milestones: store.milestones.list()?,
        tasks: store.tasks.list()?,
        blocks: store.blocks.list()?,
        focus_sessions: store.focus_sessions.list()?,
        memory: store.coach_memory.list()?,
        syncs: ensure_coach_syncs_at(store, &now)?,
        language: settings.coach.language.clone(),
        week_starts_on: settings.time.week_starts_on,
    })
}

pub fn compute_coach_read(ctx: &CoachContext) -> CoachRead {
    let season_goals: Vec<Goal> = crate::tasks::sort_goals(
        &ctx.goals.iter().filter(|g| g.kind == GoalKind::Season && !g.archived).cloned().collect::<Vec<_>>(),
    );
    let mut goal_lines: Vec<CoachGoalLine> = Vec::new();
    for goal in &season_goals {
        let progress = goal_progress(goal.id, &ctx.tasks, &ctx.milestones, &ctx.today_key);
        let total = progress.total_tasks + progress.total_milestones;
        let done = progress.completed_tasks + progress.completed_milestones;
        let fraction = if total == 0 { 0.0 } else { done as f64 / total as f64 };
        let status = if total == 0 {
            CoachGoalLineStatus::NeedsAttention
        } else if fraction >= 0.6 {
            CoachGoalLineStatus::OnTrack
        } else if fraction >= 0.3 {
            CoachGoalLineStatus::NeedsAttention
        } else {
            CoachGoalLineStatus::OffTrack
        };
        let text = if total == 0 {
            "No tasks or milestones planned yet.".to_string()
        } else if status == CoachGoalLineStatus::OnTrack {
            "is on track.".to_string()
        } else if status == CoachGoalLineStatus::NeedsAttention {
            "needs attention this week.".to_string()
        } else {
            "needs a fresh plan.".to_string()
        };
        goal_lines.push(CoachGoalLine {
            goal_id: goal.id.clone(),
            goal_name: goal.name.clone(),
            color: goal.color.clone(),
            status,
            progress: (fraction * 100.0).round() as u32,
            text,
        });
    }
    let focus_score = crate::focus_score::compute_focus_score(&ctx.today_key, &ctx.blocks, &ctx.tasks);
    let goal_average = if goal_lines.is_empty() {
        focus_score.score
    } else {
        (goal_lines.iter().map(|l| l.progress as f64).sum::<f64>() / goal_lines.len() as f64).round() as u32
    };
    let combined = ((goal_average as f64 + focus_score.score as f64) / 2.0).round() as u32;
    let status = if combined >= 70 {
        CoachReadStatus::OnTrack
    } else if combined >= 40 {
        CoachReadStatus::NeedsSomeAdjustments
    } else {
        CoachReadStatus::NeedsMajorAdjustments
    };
    let label = match status {
        CoachReadStatus::OnTrack => "On track".to_string(),
        CoachReadStatus::NeedsSomeAdjustments => "Needs some adjustments".to_string(),
        CoachReadStatus::NeedsMajorAdjustments => "Needs major adjustments".to_string(),
    };
    let summary = match status {
        CoachReadStatus::OnTrack => "Most of your focused time went where you planned it. I'd keep the sessions that work and hold one more block for what slipped.".to_string(),
        CoachReadStatus::NeedsSomeAdjustments => "A few things slipped this week. Pick one goal to protect tomorrow and move the rest without guilt.".to_string(),
        CoachReadStatus::NeedsMajorAdjustments => "Your plan and your time are out of step. Let's pick one thing that matters and give it a real block.".to_string(),
    };
    CoachRead {
        status,
        label,
        summary,
        goal_lines,
        focus_score: focus_score.score,
        week_focus_minutes: week_focus_minutes(ctx),
    }
}

fn week_focus_minutes(ctx: &CoachContext) -> u32 {
    let (start, end) = week_range(ctx.today_key.clone(), ctx.week_starts_on);
    let mut ms: i64 = 0;
    for session in &ctx.focus_sessions {
        if session.status != FocusSessionStatus::Ended { continue; }
        let Some(ended_at) = &session.ended_at else { continue; };
        let key = date_key_of_timestamp(ended_at);
        if key >= start && key <= end {
            ms += session.actual_focus_duration_ms.unwrap_or(0) as i64;
        }
    }
    (ms.max(0) as f64 / 60_000.0).round() as u32
}

fn week_range(today: DateKey, week_starts_on: WeekStart) -> (DateKey, DateKey) {
    let start = start_of_week_on(&today, week_starts_on);
    let end = add_days(&start, 6);
    (start, end)
}

pub fn compute_weekly_summary(ctx: &CoachContext) -> WeeklySummary {
    let (start, end) = week_range(ctx.today_key.clone(), ctx.week_starts_on);
    let occurrences = expand_blocks(&ctx.blocks, &start, &end);
    let completed: Vec<&BlockOccurrence> = occurrences.iter().filter(|o| {
        !o.block.is_all_day && o.block.block_type != BlockType::Protected && !o.block.excluded_from_focus_score && o.block.is_completed
    }).collect();
    let total_blocks: Vec<&BlockOccurrence> = occurrences.iter().filter(|o| {
        !o.block.is_all_day && o.block.block_type != BlockType::Protected && !o.block.excluded_from_focus_score
    }).collect();
    let total_minutes: i64 = total_blocks.iter().map(|o| (o.end_minutes - o.start_minutes).max(0.0) as i64).sum();
    let completed_minutes: i64 = completed.iter().map(|o| (o.end_minutes - o.start_minutes).max(0.0) as i64).sum();
    let focus_score = if total_minutes == 0 { 0 } else { ((completed_minutes * 100) / total_minutes).max(0).min(100) };
    let completed_tasks = ctx.tasks.iter().filter(|t| {
        t.completed_at.is_some() && {
            let key = date_key_of_timestamp(t.completed_at.as_ref().unwrap());
            key >= start && key <= end
        }
    }).count() as u32;
    let open_tasks = ctx.tasks.iter().filter(|t| t.completed_at.is_none() && !t.is_habit).count() as u32;
    let focus_minutes = week_focus_minutes(ctx);

    // Goal breakdown
    let mut goal_map: std::collections::HashMap<Option<GoalId>, WeeklyGoalMinutes> = std::collections::HashMap::new();
    for o in completed.iter() {
        if let Some(goal_id) = &o.block.goal_id {
            let goal = ctx.goals.iter().find(|g| &g.id == goal_id);
            let entry = goal_map.entry(Some(goal_id.clone())).or_insert(WeeklyGoalMinutes {
                goal_id: Some(goal_id.clone()),
                goal_name: goal.map(|g| g.name.clone()).unwrap_or_else(|| "No goal".to_string()),
                color: goal.map(|g| g.color.clone()).unwrap_or_else(|| "gray".to_string()),
                minutes: 0,
            });
            entry.minutes += (o.end_minutes - o.start_minutes).max(0.0) as u32;
        } else {
            let entry = goal_map.entry(None).or_insert(WeeklyGoalMinutes {
                goal_id: None,
                goal_name: "No goal".to_string(),
                color: "gray".to_string(),
                minutes: 0,
            });
            entry.minutes += (o.end_minutes - o.start_minutes).max(0.0) as u32;
        }
    }
    let mut by_goal: Vec<WeeklyGoalMinutes> = goal_map.into_values().collect();
    // Ties fall back to goal id so an unchanged week always ranks the same way.
    by_goal.sort_by(|a, b| {
        b.minutes
            .cmp(&a.minutes)
            .then_with(|| a.goal_id.as_ref().map(|id| id.as_uuid()).cmp(&b.goal_id.as_ref().map(|id| id.as_uuid())))
    });
    let top_goal_name = by_goal.first().map(|g| g.goal_name.clone());

    // Best day from focus sessions
    let mut day_minutes: std::collections::HashMap<DateKey, u32> = std::collections::HashMap::new();
    for session in ctx.focus_sessions.iter() {
        if session.status != FocusSessionStatus::Ended { continue; }
        let key = session.ended_at.as_ref().map(|ts| date_key_of_timestamp(ts));
        let Some(key) = key else { continue; };
        if key < start || key > end { continue; }
        let dur = (session.actual_focus_duration_ms.unwrap_or(0) as f64 / 60_000.0).round() as u32;
        *day_minutes.entry(key).or_insert(0) += dur;
    }
    let best_day = day_minutes
        .into_iter()
        .max_by(|a, b| a.1.cmp(&b.1).then_with(|| b.0.as_str().cmp(a.0.as_str())))
        .map(|(date_key, minutes)| WeeklyBestDay { date_key, minutes });

    let mut parts: Vec<String> = Vec::new();
    parts.push(if completed.is_empty() {
        "No blocks are marked done this week yet.".to_string()
    } else {
        format!("You finished {} of {} blocks this week ({}% follow-through).", completed.len(), total_blocks.len(), focus_score)
    });
    if let Some(name) = &top_goal_name {
        parts.push(format!("Most of your completed time went to “{}”.", name));
    }
    if let Some(bd) = &best_day {
        parts.push(format!("Your best focus day was {} with {} focused minutes.", bd.date_key, bd.minutes));
    }
    parts.push(if open_tasks == 0 {
        "Nothing is left open on your task list.".to_string()
    } else {
        format!("{} open {} still waiting.", open_tasks, if open_tasks == 1 { "task is" } else { "tasks are" })
    });
    let text = parts.join(" ");
    WeeklySummary {
        focus_minutes,
        focus_score: focus_score as u32,
        completed_blocks: completed.len() as u32,
        total_blocks: total_blocks.len() as u32,
        completed_tasks,
        open_tasks,
        by_goal,
        top_goal_name,
        best_day,
        text,
    }
}

pub fn compute_daily_plan(ctx: &CoachContext) -> DailyPlan {
    let today_key = ctx.today_key.clone();
    let archived_goal_ids: Vec<&GoalId> = ctx.goals.iter().filter(|g| g.archived).map(|g| &g.id).collect();
    let task_by_id: Vec<(&TaskId, &Task)> = ctx.tasks.iter().map(|t| (&t.id, t)).collect();
    let mut today_blocks: Vec<BlockOccurrence> = expand_blocks(&ctx.blocks, &today_key, &today_key)
        .into_iter()
        .filter(|o| {
            if o.date_key != today_key { return false; }
            if o.block.is_completed || o.block.is_all_day { return false; }
            if o.block.block_type == BlockType::Protected || o.block.block_type == BlockType::Ritual { return false; }
            if let Some(goal_id) = &o.block.goal_id {
                if archived_goal_ids.contains(&goal_id) { return false; }
            }
            if let Some(task_id) = &o.block.task_id {
                if let Some(task) = task_by_id.iter().find(|(id, _)| **id == *task_id).map(|(_, t)| t) {
                    let completed = if task.is_habit {
                        crate::tasks::is_task_completed_on(task, &today_key)
                    } else {
                        task.completed_at.is_some()
                    };
                    if completed { return false; }
                }
            }
            true
        })
        .collect();
    today_blocks.sort_by(|a, b| a.start_minutes.partial_cmp(&b.start_minutes).unwrap_or(std::cmp::Ordering::Equal).then_with(|| a.block.id.cmp(&b.block.id)));
    let mut planned_tasks: Vec<Task> = ctx.tasks.iter().filter(|t| {
        t.planned_for == Some(today_key.clone())
            && if t.is_habit {
                !crate::tasks::is_task_completed_on(t, &today_key)
            } else {
                t.completed_at.is_none()
            }
            && !(t.goal_id.is_some() && archived_goal_ids.contains(&t.goal_id.as_ref().unwrap()))
    }).cloned().collect();
    planned_tasks.sort_by(|a, b| {
        a.planned_order.unwrap_or(0).cmp(&b.planned_order.unwrap_or(0))
            .then_with(|| a.order.cmp(&b.order))
            .then_with(|| a.created_at.as_str().cmp(b.created_at.as_str()))
            .then_with(|| a.id.cmp(&b.id))
    });
    let end_key = add_days(&today_key, 60);
    let scheduled_task_ids: Vec<TaskId> = expand_blocks(&ctx.blocks, &today_key, &end_key)
        .iter()
        .filter_map(|o| o.block.task_id.clone())
        .collect();
    let mut open_tasks: Vec<Task> = ctx.tasks.iter().filter(|t| {
        t.completed_at.is_none() && !t.is_habit
            && !scheduled_task_ids.iter().any(|id| id == &t.id)
            && !(t.goal_id.is_some() && archived_goal_ids.iter().any(|g| *g == t.goal_id.as_ref().unwrap()))
    }).cloned().collect();
    open_tasks.sort_by(|a, b| a.order.cmp(&b.order)
        .then_with(|| a.created_at.as_str().cmp(b.created_at.as_str()))
        .then_with(|| a.id.cmp(&b.id)));
    let next_up = today_blocks.first().map(|b| DailyPlanItem {
        kind: DailyPlanItemKind::Block,
        title: b.block.title.clone(),
        time_label: Some(format_minutes_label(b.start_minutes as i64)),
    }).or_else(|| planned_tasks.first().map(|t| DailyPlanItem {
        kind: DailyPlanItemKind::Task,
        title: t.title.clone(),
        time_label: None,
    })).or_else(|| open_tasks.first().map(|t| DailyPlanItem {
        kind: DailyPlanItemKind::Task,
        title: t.title.clone(),
        time_label: None,
    }));
    DailyPlan {
        today_blocks,
        planned_tasks,
        open_tasks,
        next_up,
    }
}

fn format_minutes_label(minutes: i64) -> String {
    let total = ((minutes % 1440) + 1440) % 1440;
    let hours = total / 60;
    let mins = total % 60;
    format!("{hours:02}:{mins:02}")
}

// ---- Local replies, proposals and syncs (port of the rest of coach.ts) ----

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CoachReplyAction {
    StartDailySync,
    StartWeeklySync,
    OpenLoops,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CoachReply {
    pub intent: String,
    pub body: String,
    pub suggestions: Vec<String>,
    pub proposal: Option<crate::domain::CoachProposal>,
    pub action: Option<CoachReplyAction>,
    pub memory: Option<(String, CoachMemoryKind)>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CoachUnderstanding {
    pub percent: u32,
    pub answered: u32,
    pub total: u32,
    pub remaining: Vec<CoachMemoryQuestion>,
}

pub fn coach_understanding(memory: &[CoachMemoryEntry]) -> CoachUnderstanding {
    let answered_keys: Vec<&str> = memory.iter().filter_map(|e| e.question_key.as_deref()).collect();
    let questions = coach_memory_questions();
    let total = questions.len() as u32;
    let answered = questions.iter().filter(|q| answered_keys.contains(&q.key.as_str())).count() as u32;
    let remaining = questions
        .iter()
        .filter(|q| !answered_keys.contains(&q.key.as_str()))
        .cloned()
        .collect();
    CoachUnderstanding {
        percent: if total == 0 { 0 } else { (answered as f64 / total as f64 * 100.0).round() as u32 },
        answered,
        total,
        remaining,
    }
}

pub fn coach_greeting(now: &Timestamp) -> &'static str {
    let hour = now.to_datetime().with_timezone(&Local).hour();
    if hour < 12 { "Good morning" } else if hour < 18 { "Good afternoon" } else { "Good evening" }
}

fn memory_value<'a>(ctx: &'a CoachContext, key: &str) -> Option<&'a str> {
    ctx.memory.iter().find(|e| e.question_key.as_deref() == Some(key)).map(|e| e.text.as_str())
}

fn archived_goal_ids(ctx: &CoachContext) -> Vec<GoalId> {
    ctx.goals.iter().filter(|g| g.archived).map(|g| g.id.clone()).collect()
}

fn unscheduled_open_tasks(ctx: &CoachContext) -> Vec<Task> {
    let archived = archived_goal_ids(ctx);
    let end = add_days(&ctx.today_key, 60);
    let scheduled: Vec<TaskId> = expand_blocks(&ctx.blocks, &ctx.today_key, &end)
        .into_iter()
        .filter_map(|o| o.block.task_id.clone())
        .collect();
    crate::tasks::sort_tasks(&ctx.tasks.iter().filter(|t| {
        t.completed_at.is_none()
            && !t.is_habit
            && !scheduled.contains(&t.id)
            && !(t.goal_id.as_ref().is_some_and(|g| archived.contains(g)))
    }).cloned().collect::<Vec<_>>())
}

fn open_occurrences_between(ctx: &CoachContext, start: &DateKey, end: &DateKey) -> Vec<BlockOccurrence> {
    let archived = archived_goal_ids(ctx);
    let mut out: Vec<BlockOccurrence> = expand_blocks(&ctx.blocks, start, end)
        .into_iter()
        .filter(|o| {
            !o.block.is_completed
                && !o.block.is_all_day
                && o.block.block_type != BlockType::Protected
                && !o.block.goal_id.as_ref().is_some_and(|g| archived.contains(g))
        })
        .collect();
    out.sort_by(|a, b| {
        a.date_key.as_str().cmp(b.date_key.as_str())
            .then_with(|| a.start_minutes.total_cmp(&b.start_minutes))
            .then_with(|| a.block.id.cmp(&b.block.id))
    });
    out
}

fn describe_blocks(occurrences: &[BlockOccurrence], max: usize) -> String {
    let shown: Vec<String> = occurrences.iter().take(max)
        .map(|o| format!("{} {}", format_minutes_label(o.start_minutes.round() as i64), o.block.title))
        .collect();
    let rest = occurrences.len().saturating_sub(max);
    if rest > 0 { format!("{} and {} more", shown.join(", "), rest) } else { shown.join(", ") }
}

fn schedule_proposal_for_task(ctx: &CoachContext, task: &Task, date_key: &DateKey, now: &Timestamp) -> crate::domain::CoachProposal {
    let duration = (task.estimated_minutes.unwrap_or(60) as f64).clamp(30.0, 240.0);
    let start = crate::block_editing::find_free_slot(&ctx.blocks, date_key, duration, 9.0 * 60.0);
    let mut payload = serde_json::Map::new();
    payload.insert("taskId".into(), serde_json::json!(task.id.to_string()));
    payload.insert("dateKey".into(), serde_json::json!(date_key.as_str()));
    payload.insert("startMinutes".into(), serde_json::json!(start));
    payload.insert("durationMinutes".into(), serde_json::json!(duration));
    let _ = now;
    crate::domain::CoachProposal {
        id: uuid::Uuid::new_v4().to_string(),
        kind: crate::domain::CoachProposalKind::CreateBlock,
        title: format!("Schedule “{}” on {}", task.title, date_key),
        detail: format!("It has no block yet. I'll hold {}–{} on {} for it.", format_minutes_label(start as i64), format_minutes_label((start + duration) as i64), date_key),
        status: crate::domain::CoachProposalStatus::Pending,
        payload,
    }
}

fn propose_change(ctx: &CoachContext) -> Option<crate::domain::CoachProposal> {
    let tomorrow = add_days(&ctx.today_key, 1);
    let mut overdue: Vec<BlockOccurrence> = expand_blocks(&ctx.blocks, &add_days(&ctx.today_key, -7), &ctx.today_key)
        .into_iter()
        .filter(|o| !o.block.is_completed && !o.block.is_all_day && o.block.block_type != BlockType::Protected && o.date_key <= ctx.today_key)
        .collect();
    overdue.sort_by(|a, b| a.date_key.as_str().cmp(b.date_key.as_str()).then_with(|| a.start_minutes.total_cmp(&b.start_minutes)));
    if let Some(first) = overdue.first() {
        let duration = (first.end_minutes - first.start_minutes).max(15.0);
        let start = first.start_minutes.min(1440.0 - duration);
        let mut payload = serde_json::Map::new();
        payload.insert("blockId".into(), serde_json::json!(first.block.id.to_string()));
        payload.insert("occurrenceDate".into(), serde_json::json!(first.date_key.as_str()));
        payload.insert("dateKey".into(), serde_json::json!(tomorrow.as_str()));
        payload.insert("startMinutes".into(), serde_json::json!(start));
        payload.insert("endMinutes".into(), serde_json::json!(start + duration));
        return Some(crate::domain::CoachProposal {
            id: uuid::Uuid::new_v4().to_string(),
            kind: crate::domain::CoachProposalKind::MoveBlock,
            title: format!("Move “{}” to tomorrow", first.block.title),
            detail: format!(
                "It was planned for {} at {} and is still open. I'll move it to {} at {}.",
                first.date_key, format_minutes_label(first.start_minutes.round() as i64), tomorrow,
                format_minutes_label(start as i64)
            ),
            status: crate::domain::CoachProposalStatus::Pending,
            payload,
        });
    }
    let unscheduled = unscheduled_open_tasks(ctx).into_iter().next()?;
    let duration = (unscheduled.estimated_minutes.unwrap_or(60) as f64).clamp(30.0, 240.0);
    let mut payload = serde_json::Map::new();
    payload.insert("taskId".into(), serde_json::json!(unscheduled.id.to_string()));
    payload.insert("dateKey".into(), serde_json::json!(tomorrow.as_str()));
    payload.insert("startMinutes".into(), serde_json::json!(9.0 * 60.0));
    payload.insert("durationMinutes".into(), serde_json::json!(duration));
    Some(crate::domain::CoachProposal {
        id: uuid::Uuid::new_v4().to_string(),
        kind: crate::domain::CoachProposalKind::CreateBlock,
        title: format!("Schedule “{}” tomorrow", unscheduled.title),
        detail: format!(
            "It has no block on your calendar yet. I'll hold {}–{} on {} for it.",
            format_minutes_label(9 * 60), format_minutes_label(9 * 60 + duration as i64), tomorrow
        ),
        status: crate::domain::CoachProposalStatus::Pending,
        payload,
    })
}

fn reply(intent: &str, body: String, suggestions: Vec<&str>, proposal: Option<crate::domain::CoachProposal>, action: Option<CoachReplyAction>, memory: Option<(String, CoachMemoryKind)>) -> CoachReply {
    CoachReply {
        intent: intent.into(),
        body,
        suggestions: suggestions.into_iter().map(|s| s.to_string()).collect(),
        proposal,
        action,
        memory,
    }
}

pub fn respond_locally(ctx: &CoachContext, prompt: &str) -> CoachReply {
    let text = prompt.trim();
    let name = ctx.profile_name.as_str();
    let base: Vec<&str> = vec!["How's my week going?", "What should I do first?", "Tell me what to change"];
    let greeting = coach_greeting(&ctx.now);
    let re = |pattern: &str| regex::Regex::new(pattern).expect("valid coach pattern");

    if let Some(captures) = re(r"(?i)^(?:remember(?:\s+that)?|note that|keep in mind)\b[\s:,]*(.*)$").captures(text) {
        let memory_text = captures.get(1).map(|m| m.as_str().trim().to_string()).unwrap_or_default();
        if memory_text.is_empty() {
            return reply("remember", "What should I remember? Try “Remember that I focus best in the morning.”".into(), base, None, None, None);
        }
        return reply(
            "remember",
            format!("I'll remember that: “{memory_text}”. You can edit or remove it any time in Coach settings."),
            base, None, None,
            Some((memory_text, CoachMemoryKind::Fact)),
        );
    }
    if re(r"(?i)(what do you (know|remember)|my memory|coach memory)").is_match(text) {
        if ctx.memory.is_empty() {
            let mut suggestions = vec!["Remember that I focus best in the morning"];
            suggestions.extend(base.clone());
            return reply("memory", "I don't know much about you yet. Answer a few questions in Coach settings and I'll tailor my suggestions.".into(), suggestions, None, None, None);
        }
        let lines: Vec<String> = ctx.memory.iter().map(|e| format!("• {}", e.text)).collect();
        return reply("memory", format!("Here's what I know about you:\n{}", lines.join("\n")), base, None, None, None);
    }
    if re(r"(?i)(how('s| is) my week|week going|how did (my|the) week|week look)").is_match(text) {
        let summary = compute_weekly_summary(ctx);
        return reply("weeklySummary", summary.text, vec!["Review my week", "What should I do first?", "Tell me what to change"], None, None, None);
    }
    if re(r"(?i)(what should i do (first|next)|what'?s next|what next|first thing)").is_match(text) {
        let plan = compute_daily_plan(ctx);
        let focus_time = memory_value(ctx, "focusTime");
        let Some(next_up) = plan.next_up else {
            return reply("nextUp", "Nothing is scheduled or waiting today. Tell me what’s on your plate and I’ll help you turn it into tasks.".into(), vec!["Plan my day", "Set up a loop"], None, None, None);
        };
        let when = next_up.time_label.as_ref().map(|t| format!(" at {t}")).unwrap_or_default();
        let note = focus_time.map(|v| format!(" You told me you focus best {} — protect that window if you can.", v.to_lowercase())).unwrap_or_default();
        let kind = if next_up.kind == DailyPlanItemKind::Block { "block" } else { "task" };
        return reply("nextUp", format!("Start with “{}”{when}. It's the next open {kind} on your plan.{note}", next_up.title), vec!["Plan my day", "How's my week going?", "Tell me what to change"], None, None, None);
    }
    if re(r"(?i)(prepare for tomorrow|plan tomorrow|tomorrow'?s plan)").is_match(text) {
        let tomorrow = add_days(&ctx.today_key, 1);
        let occurrences = open_occurrences_between(ctx, &tomorrow, &tomorrow);
        let archived = archived_goal_ids(ctx);
        let mut planned: Vec<Task> = ctx.tasks.iter().filter(|t| {
            t.planned_for == Some(tomorrow.clone())
                && if t.is_habit { !crate::tasks::is_task_completed_on(t, &tomorrow) } else { t.completed_at.is_none() }
                && !t.goal_id.as_ref().is_some_and(|g| archived.contains(g))
        }).cloned().collect();
        planned.sort_by(|a, b| a.planned_order.unwrap_or(0).cmp(&b.planned_order.unwrap_or(0)).then_with(|| a.order.cmp(&b.order)));
        let open_task = unscheduled_open_tasks(ctx).into_iter().next();
        let mut parts: Vec<String> = Vec::new();
        parts.push(if occurrences.is_empty() {
            "Tomorrow has no blocks yet.".to_string()
        } else {
            format!("Tomorrow has {} open {}: {}.", occurrences.len(), if occurrences.len() == 1 { "block" } else { "blocks" }, describe_blocks(&occurrences, 4))
        });
        if !planned.is_empty() {
            parts.push(format!("Planned tasks: {}.", planned.iter().take(3).map(|t| format!("“{}”", t.title)).collect::<Vec<_>>().join(", ")));
        }
        let proposal = open_task.as_ref().map(|t| schedule_proposal_for_task(ctx, t, &tomorrow, &ctx.now));
        if proposal.is_some() {
            parts.push(format!("Want me to hold a block for “{}”? Keep it or skip it.", open_task.as_ref().map(|t| t.title.as_str()).unwrap_or("")));
        } else if occurrences.is_empty() {
            parts.push("Tell me what’s on your plate and I’ll turn it into tasks.".into());
        }
        return reply("prepareTomorrow", parts.join(" "), vec!["Plan next week", "What should I do first?", "How's my week going?"], proposal, None, None);
    }
    if re(r"(?i)(plan next week|next week'?s plan|plan for next week|maximize next week)").is_match(text) {
        let start = start_of_week_on(&add_days(&ctx.today_key, 7), ctx.week_starts_on);
        let end = add_days(&start, 6);
        let occurrences = open_occurrences_between(ctx, &start, &end);
        let open_task = unscheduled_open_tasks(ctx).into_iter().next();
        let mut minutes: Vec<(String, f64)> = Vec::new();
        for o in &occurrences {
            let Some(goal) = o.block.goal_id.as_ref().and_then(|id| ctx.goals.iter().find(|g| &g.id == id)) else { continue; };
            let mins = (o.end_minutes - o.start_minutes).max(0.0);
            if let Some(entry) = minutes.iter_mut().find(|(name, _)| *name == goal.name) { entry.1 += mins; } else { minutes.push((goal.name.clone(), mins)); }
        }
        minutes.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        let read = compute_coach_read(ctx);
        let struggling = read.goal_lines.iter().find(|l| l.status != CoachGoalLineStatus::OnTrack);
        let mut parts: Vec<String> = Vec::new();
        parts.push(if occurrences.is_empty() {
            format!("Next week ({start} to {end}) is open.")
        } else {
            format!("Next week ({start} to {end}) has {} {} planned.", occurrences.len(), if occurrences.len() == 1 { "block" } else { "blocks" })
        });
        if let Some((name, _)) = minutes.first() { parts.push(format!("Most planned time goes to “{name}”.")); }
        if let Some(line) = struggling { parts.push(format!("“{}” needs attention ({}% done).", line.goal_name, line.progress)); }
        let proposal = open_task.as_ref().map(|t| schedule_proposal_for_task(ctx, t, &start, &ctx.now));
        if proposal.is_some() {
            parts.push(format!("I can hold a block for “{}” — keep it or skip it.", open_task.as_ref().map(|t| t.title.as_str()).unwrap_or("")));
        } else {
            parts.push("Pick one thing that matters and give it a real block.".into());
        }
        return reply("planNextWeek", parts.join(" "), vec!["Review my week", "Prepare for tomorrow", "What should I do first?"], proposal, None, None);
    }
    if re(r"(?i)(plan my day|daily sync|start daily|daily review)").is_match(text) {
        return reply("dailySync", "Let's run your daily sync. I'll ask you two quick questions and turn your answers into a plan for today.".into(), vec![], None, Some(CoachReplyAction::StartDailySync), None);
    }
    if re(r"(?i)(review my week|weekly sync|start weekly|weekly review)").is_match(text) {
        return reply("weeklySync", "Let's run your weekly sync. I'll ask how the week went, then we'll pick what to change next week.".into(), vec![], None, Some(CoachReplyAction::StartWeeklySync), None);
    }
    if re(r"(?i)(set up a loop|new loop|loops?\b)").is_match(text) {
        return reply("loops", "Loops are routines I run for you on a schedule — a morning brief, a nudge for open tasks, or a weekly focus trend. Open Toolkit › Loops to pick a template or build your own.".into(), vec!["Open loops", "How's my week going?"], None, Some(CoachReplyAction::OpenLoops), None);
    }
    if re(r"(?i)(tell me what to change|what should i change|change my plan|adjust my plan|fix my plan|what to change)").is_match(text) {
        let Some(proposal) = propose_change(ctx) else {
            return reply("proposeChange", "Nothing looks off right now — your open work is already on the calendar. Add a task or tell me what’s on your plate.".into(), base, None, None, None);
        };
        let body = format!("Here's one change that would help: {} Keep it or skip it.", proposal.detail);
        return reply("proposeChange", body, vec![], Some(proposal), None, None);
    }
    if let Some(captures) = re(r"(?i)^(?:add task|add a task|remind me to|todo)[:\s]+(.+)$").captures(text) {
        let title = captures.get(1).map(|m| m.as_str().trim().to_string()).unwrap_or_default();
        let inbox = ctx.goals.iter().find(|g| g.kind == GoalKind::Inbox && !g.archived);
        let mut payload = serde_json::Map::new();
        payload.insert("title".into(), serde_json::json!(title));
        payload.insert("goalId".into(), serde_json::json!(inbox.map(|g| g.id.to_string())));
        let proposal = crate::domain::CoachProposal {
            id: uuid::Uuid::new_v4().to_string(),
            kind: crate::domain::CoachProposalKind::CreateTask,
            title: format!("Add “{title}” to Inbox"),
            detail: format!("I'll add “{title}” as a task in {}.", inbox.map(|g| g.name.as_str()).unwrap_or("Inbox")),
            status: crate::domain::CoachProposalStatus::Pending,
            payload,
        };
        let body = format!("I can add that for you: {} Keep it or skip it.", proposal.detail);
        return reply("createTask", body, vec![], Some(proposal), None, None);
    }
    if re(r"(?i)^(hi|hello|hey|good (morning|afternoon|evening))\b").is_match(text) {
        return reply("greeting", format!("{greeting}, {name}. What's on your mind?"), vec!["How's my week going?", "What should I do first?", "Set up a loop"], None, None, None);
    }
    if re(r"(?i)(help|what can you do|who are you)").is_match(text) {
        return reply("help", format!("I'm your local coach, {name}. I work offline with your calendar, tasks and season. Ask me how your week is going, what to do first, to plan your day or review your week, or tell me what to change. You can also say “Remember that…” and I'll keep it in your coach memory."), base, None, None, None);
    }
    let note = memory_value(ctx, "focusTime").map(|v| format!(" You told me you focus best {}.", v.to_lowercase())).unwrap_or_default();
    reply("fallback", format!("I'm your local coach, so I answer from your calendar, tasks and season.{note} Try “How's my week going?”, “What should I do first?”, or “Tell me what to change.”"), base, None, None, None)
}

// ---- Plan my day, sync prompts and weekly review CTA ----

pub const PLAN_MY_DAY_TASK_LIMIT: usize = 6;
pub const WEEKLY_REVIEW_CUTOFF_HOUR: u32 = 14;

#[derive(Clone, Debug, PartialEq)]
pub struct PlanMyDayTask {
    pub kind: DailyPlanItemKind,
    pub title: String,
    pub task_id: Option<TaskId>,
    pub block_id: Option<crate::ids::BlockId>,
    pub start_minutes: Option<f64>,
    pub end_minutes: Option<f64>,
    pub estimated_minutes: Option<u32>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PlanMyDay {
    pub tasks: Vec<PlanMyDayTask>,
    pub omitted: usize,
}

pub fn plan_my_day(ctx: &CoachContext) -> PlanMyDay {
    let plan = compute_daily_plan(ctx);
    let mut items: Vec<PlanMyDayTask> = Vec::new();
    let mut seen_tasks: Vec<TaskId> = Vec::new();
    let mut seen_titles: Vec<String> = Vec::new();
    let push = |item: PlanMyDayTask, items: &mut Vec<PlanMyDayTask>, seen_tasks: &mut Vec<TaskId>, seen_titles: &mut Vec<String>| {
        if let Some(id) = &item.task_id {
            if seen_tasks.contains(id) { return; }
            seen_tasks.push(id.clone());
        } else {
            let key = item.title.trim().to_lowercase();
            if seen_titles.contains(&key) { return; }
        }
        seen_titles.push(item.title.trim().to_lowercase());
        items.push(item);
    };
    for o in &plan.today_blocks {
        push(PlanMyDayTask {
            kind: DailyPlanItemKind::Block,
            title: o.block.title.clone(),
            task_id: o.block.task_id.clone(),
            block_id: Some(o.block.id.clone()),
            start_minutes: Some(o.start_minutes),
            end_minutes: Some(o.end_minutes),
            estimated_minutes: Some((o.end_minutes - o.start_minutes).round().max(0.0) as u32),
        }, &mut items, &mut seen_tasks, &mut seen_titles);
    }
    let scheduled: Vec<TaskId> = plan.today_blocks.iter().filter_map(|o| o.block.task_id.clone()).collect();
    for task in &plan.planned_tasks {
        if scheduled.contains(&task.id) { continue; }
        push(PlanMyDayTask {
            kind: DailyPlanItemKind::Task,
            title: task.title.clone(),
            task_id: Some(task.id.clone()),
            block_id: None,
            start_minutes: None,
            end_minutes: None,
            estimated_minutes: task.estimated_minutes,
        }, &mut items, &mut seen_tasks, &mut seen_titles);
    }
    for task in &plan.open_tasks {
        push(PlanMyDayTask {
            kind: DailyPlanItemKind::Task,
            title: task.title.clone(),
            task_id: Some(task.id.clone()),
            block_id: None,
            start_minutes: None,
            end_minutes: None,
            estimated_minutes: task.estimated_minutes,
        }, &mut items, &mut seen_tasks, &mut seen_titles);
    }
    let omitted = items.len().saturating_sub(PLAN_MY_DAY_TASK_LIMIT);
    items.truncate(PLAN_MY_DAY_TASK_LIMIT);
    PlanMyDay { tasks: items, omitted }
}

pub fn effective_sync_day_key(now: &Timestamp, cutoff_hour: u32) -> DateKey {
    let local = now.to_datetime().with_timezone(&Local);
    let key = to_date_key(local.date_naive());
    if local.hour() < cutoff_hour { add_days(&key, -1) } else { key }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WeeklyReviewCta {
    pub date: DateKey,
    pub sync_id: String,
    pub label: String,
    pub detail: String,
}

pub fn weekly_review_cta(syncs: &[CoachSync], sessions: &[SyncSession], now: &Timestamp) -> Option<WeeklyReviewCta> {
    let weekly = syncs.iter().find(|s| s.kind == CoachSyncKind::Weekly && s.enabled)?;
    let local = now.to_datetime().with_timezone(&Local);
    let today = to_date_key(local.date_naive());
    let effective = effective_sync_day_key(now, WEEKLY_REVIEW_CUTOFF_HOUR);
    let weekdays: Vec<u8> = if weekly.weekdays.is_empty() { vec![0, 1, 2, 3, 4, 5, 6] } else { weekly.weekdays.clone() };
    let mut parts = weekly.time.split(':');
    let hours: i64 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    let minutes: i64 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    let sync_minutes = hours * 60 + minutes;
    let now_minutes = local.hour() as i64 * 60 + local.minute() as i64;
    for offset in 0..8 {
        let date_key = add_days(&effective, -offset);
        let weekday = crate::date::from_date_key(&date_key).weekday().num_days_from_sunday() as u8;
        if !weekdays.contains(&weekday) { continue; }
        if date_key == today && now_minutes < sync_minutes { return None; }
        let done = sessions.iter().any(|s| s.kind == CoachSyncKind::Weekly && s.status == SyncSessionStatus::Completed && s.date >= date_key && s.date <= today);
        if done { return None; }
        return Some(WeeklyReviewCta {
            date: date_key.clone(),
            sync_id: weekly.id.clone(),
            label: "Review week".into(),
            detail: format!("Your weekly review for {date_key} is ready."),
        });
    }
    None
}

pub fn sync_questions(kind: CoachSyncKind) -> Vec<&'static str> {
    match kind {
        CoachSyncKind::Daily => vec!["What's one thing you want to finish today?", "What might get in the way today?"],
        CoachSyncKind::Weekly => vec!["How did this week go — what worked and what slipped?", "What will you change next week?"],
    }
}

pub fn find_active_sync(store: &crate::store::LocalStore, kind: CoachSyncKind, today: &DateKey, sync_id: Option<&str>) -> Result<Option<SyncSession>> {
    Ok(store.sync_sessions.list()?.into_iter().find(|s| {
        s.kind == kind && &s.date == today && s.status == SyncSessionStatus::InProgress
            && sync_id.is_none_or(|id| s.sync_id.as_deref() == Some(id))
    }))
}

pub fn is_sync_scheduled_now(sync: &CoachSync, now: &Timestamp) -> bool {
    if !sync.enabled { return false; }
    let local = now.to_datetime().with_timezone(&Local);
    let weekday = local.weekday().num_days_from_sunday() as u8;
    if !sync.weekdays.is_empty() && !sync.weekdays.contains(&weekday) { return false; }
    let mut parts = sync.time.split(':');
    let hours: i64 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    let minutes: i64 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    local.hour() as i64 * 60 + local.minute() as i64 >= hours * 60 + minutes
}

pub fn sync_prompt_due(syncs: &[CoachSync], sessions: &[SyncSession], now: &Timestamp) -> Option<CoachSync> {
    let today = to_date_key(now.to_datetime().with_timezone(&Local).date_naive());
    for sync in syncs {
        if !is_sync_scheduled_now(sync, now) { continue; }
        let done = sessions.iter().any(|s| {
            s.kind == sync.kind && s.date == today && s.status == SyncSessionStatus::Completed
                && s.sync_id.as_deref() == Some(sync.id.as_str())
        });
        if !done { return Some(sync.clone()); }
    }
    None
}

pub fn sync_due(store: &crate::store::LocalStore, kind: CoachSyncKind, today: &DateKey) -> Result<bool> {
    let syncs = ensure_coach_syncs(store)?;
    if !syncs.iter().any(|s| s.kind == kind && s.enabled) { return Ok(false); }
    let sessions = store.sync_sessions.list()?;
    Ok(!sessions.iter().any(|s| s.kind == kind && &s.date == today))
}

#[derive(Clone, Debug, PartialEq)]
pub struct StartSyncResult {
    pub session: SyncSession,
    pub thread: CoachThread,
    pub messages: Vec<CoachMessage>,
}

pub fn start_sync(store: &crate::store::LocalStore, kind: CoachSyncKind, now: &Timestamp, sync_id: Option<&str>) -> Result<StartSyncResult> {
    let today = to_date_key(now.to_datetime().with_timezone(&Local).date_naive());
    let syncs = ensure_coach_syncs_at(store, now)?;
    let requested = sync_id.and_then(|id| syncs.iter().find(|s| s.id == id).cloned());
    if let Some(r) = &requested {
        if !r.enabled { return Err(crate::error::CoreError::validation("That sync is paused.")); }
    }
    let sync = requested
        .or_else(|| syncs.iter().find(|s| s.id == kind_id(kind) && s.enabled).cloned())
        .or_else(|| syncs.iter().find(|s| s.kind == kind && s.enabled).cloned())
        .or_else(|| syncs.iter().find(|s| s.id == kind_id(kind)).cloned());
    if let Some(existing) = find_active_sync(store, kind, &today, sync.as_ref().map(|s| s.id.as_str()))? {
        if let Some(thread_id) = &existing.thread_id {
            if let Some(thread) = store.coach_threads.get(&thread_id.to_string())? {
                let messages = get_coach_messages(store, &thread.id)?;
                return Ok(StartSyncResult { session: existing, thread, messages });
            }
        }
    }
    let label = sync.as_ref().map(|s| s.name.clone()).unwrap_or_else(|| match kind {
        CoachSyncKind::Daily => "Daily sync".into(),
        CoachSyncKind::Weekly => "Weekly sync".into(),
    });
    let thread_kind = match kind {
        CoachSyncKind::Daily => CoachThreadKind::DailySync,
        CoachSyncKind::Weekly => CoachThreadKind::WeeklySync,
    };
    let thread = create_coach_thread_at(store, CreateCoachThreadInput {
        title: Some(format!("{label} · {today}")),
        body: None,
        kind: Some(thread_kind),
        loop_id: None,
    }, now)?;
    let session = SyncSession {
        id: crate::ids::SyncSessionId::new(),
        kind,
        sync_id: sync.as_ref().map(|s| s.id.clone()),
        date: today.clone(),
        thread_id: Some(thread.id.clone()),
        status: SyncSessionStatus::InProgress,
        answers: vec![],
        summary: None,
        started_at: now.clone(),
        completed_at: None,
    };
    store.sync_sessions.save(&session)?;
    let question = sync_questions(kind).first().copied().unwrap_or("");
    let greeting = if let Some(s) = sync.as_ref().filter(|s| !s.built_in) {
        format!("Ready for {}?", s.name)
    } else {
        match kind {
            CoachSyncKind::Daily => "Ready for our sync?".into(),
            CoachSyncKind::Weekly => "Ready for our weekly sync?".into(),
        }
    };
    let instructions = sync.as_ref().map(|s| s.instructions.trim().to_string()).filter(|s| !s.is_empty());
    let body = match instructions {
        Some(text) => format!("{greeting} {question}\n\n{text}"),
        None => format!("{greeting} {question}"),
    };
    let message = append_coach_message(store, AppendCoachMessageInput {
        thread_id: thread.id.clone(),
        role: CoachMessageRole::Coach,
        body,
        suggestions: vec![],
        proposal: None,
        source: None,
        attachments: vec![],
        now: Some(now.clone()),
    })?;
    Ok(StartSyncResult { session, thread, messages: vec![message] })
}

fn kind_id(kind: CoachSyncKind) -> &'static str {
    match kind {
        CoachSyncKind::Daily => "daily",
        CoachSyncKind::Weekly => "weekly",
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct AnswerSyncResult {
    pub session: SyncSession,
    pub messages: Vec<CoachMessage>,
    pub completed: bool,
}

pub fn answer_sync(store: &crate::store::LocalStore, session_id: &crate::ids::SyncSessionId, answer: &str, now: &Timestamp) -> Result<AnswerSyncResult> {
    let Some(session) = store.sync_sessions.get(&session_id.to_string())? else {
        return Err(crate::error::CoreError::validation("Sync session not found"));
    };
    if session.status == SyncSessionStatus::Completed {
        return Err(crate::error::CoreError::validation("This sync is already complete."));
    }
    let Some(thread_id) = session.thread_id.clone() else {
        return Err(crate::error::CoreError::validation("Sync session has no thread"));
    };
    let trimmed = answer.trim().to_string();
    let questions = sync_questions(session.kind);
    let mut messages: Vec<CoachMessage> = Vec::new();
    messages.push(append_coach_message(store, AppendCoachMessageInput {
        thread_id: thread_id.clone(),
        role: CoachMessageRole::User,
        body: if trimmed.is_empty() { "(no answer)".into() } else { trimmed.clone() },
        suggestions: vec![],
        proposal: None,
        source: None,
        attachments: vec![],
        now: Some(now.clone()),
    })?);
    let mut answers = session.answers.clone();
    let question = questions.get(answers.len()).copied().unwrap_or("").to_string();
    answers.push(crate::domain::SyncAnswer { question, answer: trimmed.clone() });
    if answers.len() < questions.len() {
        let next_question = questions.get(answers.len()).copied().unwrap_or("");
        let ctx = load_coach_context_at(store, now)?;
        let plan = compute_daily_plan(&ctx);
        let ack = match session.kind {
            CoachSyncKind::Daily => format!("Got it — “{trimmed}”. You have {} open {} today.", plan.today_blocks.len(), if plan.today_blocks.len() == 1 { "block" } else { "blocks" }),
            CoachSyncKind::Weekly => format!("Thanks. {}", compute_weekly_summary(&ctx).text),
        };
        messages.push(append_coach_message(store, AppendCoachMessageInput {
            thread_id: thread_id.clone(),
            role: CoachMessageRole::Coach,
            body: format!("{ack}\n\n{next_question}"),
            suggestions: vec![],
            proposal: None,
            source: None,
            attachments: vec![],
            now: Some(now.clone()),
        })?);
        let mut updated = session.clone();
        updated.answers = answers;
        store.sync_sessions.save(&updated)?;
        return Ok(AnswerSyncResult { session: updated, messages, completed: false });
    }
    let ctx = load_coach_context_at(store, now)?;
    let summary: String;
    if session.kind == CoachSyncKind::Daily {
        let plan = compute_daily_plan(&ctx);
        let next = plan.next_up.as_ref().map(|n| format!("Start with “{}”.", n.title)).unwrap_or_else(|| "Add a block for it when you are ready.".into());
        let day_plan = plan_my_day(&ctx);
        let plan_line = if day_plan.tasks.is_empty() {
            String::new()
        } else {
            let titles = day_plan.tasks.iter().map(|t| format!("“{}”", t.title)).collect::<Vec<_>>().join(", ");
            let omitted = if day_plan.omitted > 0 {
                format!(" {} more {} waiting outside today's plan.", day_plan.omitted, if day_plan.omitted == 1 { "task is" } else { "tasks are" })
            } else { String::new() };
            format!(" Your plan fits {} {}: {}.{omitted}", day_plan.tasks.len(), if day_plan.tasks.len() == 1 { "task" } else { "tasks" }, titles)
        };
        summary = format!(
            "Today's plan: {}. Watch out for {}. {next}{plan_line}",
            answers.first().map(|a| a.answer.clone()).filter(|a| !a.is_empty()).unwrap_or_else(|| "pick one thing that matters".into()),
            answers.get(1).map(|a| a.answer.clone()).filter(|a| !a.is_empty()).unwrap_or_else(|| "the usual distractions".into()),
        );
    } else {
        let weekly = compute_weekly_summary(&ctx);
        let next_week = answers.get(1).map(|a| a.answer.clone()).filter(|a| !a.is_empty()).unwrap_or_else(|| "keep what worked and change one thing".into());
        summary = format!("{} Next week: {}.", weekly.text, next_week);
        let mut went_well: Vec<String> = Vec::new();
        if weekly.total_blocks > 0 {
            went_well.push(format!("You finished {} of {} blocks this week ({}% follow-through).", weekly.completed_blocks, weekly.total_blocks, weekly.focus_score));
        }
        if let Some(a) = answers.first().filter(|a| !a.answer.is_empty()) { went_well.push(format!("What worked: {}", a.answer)); }
        if let Some(bd) = &weekly.best_day { went_well.push(format!("Your best focus day was {} with {} focused minutes.", bd.date_key, bd.minutes)); }
        if went_well.is_empty() { went_well.push("You made time to review your week.".into()); }
        let mut not_well: Vec<String> = Vec::new();
        let slipped = weekly.total_blocks.saturating_sub(weekly.completed_blocks);
        if slipped > 0 { not_well.push(format!("{slipped} {} slipped this week.", if slipped == 1 { "block" } else { "blocks" })); }
        if weekly.open_tasks > 0 { not_well.push(format!("{} open {} still waiting.", weekly.open_tasks, if weekly.open_tasks == 1 { "task is" } else { "tasks are" })); }
        let mut recommendations = vec![format!("Next week: {next_week}.")];
        recommendations.push(match &weekly.top_goal_name {
            Some(name) => format!("Protect time for “{name}”."),
            None => "Block one thing that matters next week.".into(),
        });
        crate::reports::create_weekly_report(store, crate::reports::WeeklyReportInput {
            date_key: session.date.clone(),
            summary: summary.clone(),
            went_well: went_well.into_iter().take(4).collect(),
            not_well,
            recommendations,
            raw_text: Some(answers.iter().map(|a| format!("{} {}", a.question, a.answer)).collect::<Vec<_>>().join("\n")),
            now: Some(now.clone()),
        })?;
    }
    let mut updated = session.clone();
    updated.answers = answers;
    updated.status = SyncSessionStatus::Completed;
    updated.summary = Some(summary.clone());
    updated.completed_at = Some(now.clone());
    store.sync_sessions.save(&updated)?;
    messages.push(append_coach_message(store, AppendCoachMessageInput {
        thread_id,
        role: CoachMessageRole::Coach,
        body: summary,
        suggestions: match session.kind {
            CoachSyncKind::Daily => vec!["What should I do first?".into(), "How's my week going?".into()],
            CoachSyncKind::Weekly => vec!["Plan my day".into(), "Tell me what to change".into()],
        },
        proposal: None,
        source: None,
        attachments: vec![],
        now: Some(now.clone()),
    })?);
    Ok(AnswerSyncResult { session: updated, messages, completed: true })
}

pub fn list_sync_sessions(store: &crate::store::LocalStore) -> Result<Vec<SyncSession>> {
    let mut sessions = store.sync_sessions.list()?;
    sessions.sort_by(|a, b| b.started_at.as_str().cmp(a.started_at.as_str()).then_with(|| a.id.cmp(&b.id)));
    Ok(sessions)
}

// ---- Applying coach proposals and asking the coach ----

#[derive(Clone, Debug, PartialEq)]
pub struct ApplyProposalResult {
    pub applied: bool,
    pub message: String,
    pub block_id: Option<crate::ids::BlockId>,
}

pub fn apply_coach_proposal(store: &crate::store::LocalStore, proposal: &crate::domain::CoachProposal, now: &Timestamp) -> Result<ApplyProposalResult> {
    let messages = store.coach_messages.list()?;
    let stored = messages.iter().find(|m| m.proposal.as_ref().is_some_and(|p| p.id == proposal.id)).and_then(|m| m.proposal.clone());
    let current = stored.unwrap_or_else(|| proposal.clone());
    if current.status != crate::domain::CoachProposalStatus::Pending {
        return Ok(ApplyProposalResult { applied: false, message: "This change was already settled.".into(), block_id: None });
    }
    let result = apply_proposal(store, &current, now)?;
    if result.applied {
        for message in messages {
            if let Some(p) = message.proposal.as_ref().filter(|p| p.id == current.id) {
                let mut kept = message.clone();
                kept.proposal = Some(crate::domain::CoachProposal { status: crate::domain::CoachProposalStatus::Kept, ..p.clone() });
                store.coach_messages.save(&kept)?;
            }
        }
    }
    Ok(result)
}

fn payload_str<'a>(payload: &'a serde_json::Map<String, serde_json::Value>, key: &str) -> Option<&'a str> {
    payload.get(key).and_then(|v| v.as_str())
}

fn payload_f64(payload: &serde_json::Map<String, serde_json::Value>, key: &str) -> Option<f64> {
    payload.get(key).and_then(|v| v.as_f64())
}

fn apply_proposal(store: &crate::store::LocalStore, proposal: &crate::domain::CoachProposal, now: &Timestamp) -> Result<ApplyProposalResult> {
    match proposal.kind {
        crate::domain::CoachProposalKind::MoveBlock => {
            let (Some(block_id), Some(date_key), Some(start), Some(end)) = (
                payload_str(&proposal.payload, "blockId"),
                payload_str(&proposal.payload, "dateKey"),
                payload_f64(&proposal.payload, "startMinutes"),
                payload_f64(&proposal.payload, "endMinutes"),
            ) else {
                return Ok(ApplyProposalResult { applied: false, message: "That block is no longer available.".into(), block_id: None });
            };
            let Some(block) = store.blocks.get(block_id)? else {
                return Ok(ApplyProposalResult { applied: false, message: "That block is no longer available.".into(), block_id: None });
            };
            let date_key = DateKey::new(date_key)?;
            if let Some(occurrence_date) = payload_str(&proposal.payload, "occurrenceDate").and_then(|v| DateKey::new(v).ok()) {
                if let Some(split) = crate::recurrence::split_block_occurrence(&block, &occurrence_date) {
                    store.blocks.save(&split.series)?;
                    let moved = Block {
                        start_time: crate::date::timestamp_for(&date_key, start),
                        end_time: crate::date::timestamp_for(&date_key, end),
                        ..split.single
                    };
                    store.blocks.save(&moved)?;
                    return Ok(ApplyProposalResult { applied: true, message: format!("Moved “{}” to {}.", block.title, date_key), block_id: Some(moved.id) });
                }
            }
            let moved = Block {
                start_time: crate::date::timestamp_for(&date_key, start),
                end_time: crate::date::timestamp_for(&date_key, end),
                ..block.clone()
            };
            store.blocks.save(&moved)?;
            Ok(ApplyProposalResult { applied: true, message: format!("Moved “{}” to {}.", block.title, date_key), block_id: Some(moved.id) })
        }
        crate::domain::CoachProposalKind::CreateBlock => {
            let (Some(task_id), Some(date_key), Some(start)) = (
                payload_str(&proposal.payload, "taskId"),
                payload_str(&proposal.payload, "dateKey"),
                payload_f64(&proposal.payload, "startMinutes"),
            ) else {
                return Ok(ApplyProposalResult { applied: false, message: "That task is no longer available.".into(), block_id: None });
            };
            let Some(task) = store.tasks.get(task_id)? else {
                return Ok(ApplyProposalResult { applied: false, message: "That task is no longer available.".into(), block_id: None });
            };
            let duration = payload_f64(&proposal.payload, "durationMinutes").unwrap_or(60.0);
            let block = crate::block_editing::create_block(crate::block_editing::CreateBlockInput {
                title: task.title.clone(),
                date_key: DateKey::new(date_key)?,
                start_minutes: start,
                end_minutes: start + duration,
                block_type: Some(BlockType::Task),
                goal_id: task.goal_id.clone(),
                task_id: Some(task.id.clone()),
                ..Default::default()
            });
            store.blocks.save(&block)?;
            Ok(ApplyProposalResult { applied: true, message: format!("Scheduled “{}” on {}.", task.title, date_key), block_id: Some(block.id) })
        }
        crate::domain::CoachProposalKind::CreateTask => {
            let Some(title) = payload_str(&proposal.payload, "title").map(|t| t.trim().to_string()).filter(|t| !t.is_empty()) else {
                return Ok(ApplyProposalResult { applied: false, message: "That task has no title.".into(), block_id: None });
            };
            let goal_id = payload_str(&proposal.payload, "goalId").and_then(|v| GoalId::from_str(v).ok());
            let existing = store.tasks.list()?;
            let order = crate::tasks::next_order(existing.iter().filter(|t| t.goal_id == goal_id).map(|t| t.order));
            let task = crate::tasks::create_task(crate::tasks::CreateTaskInput {
                title: title.clone(),
                goal_id,
                order: Some(order),
                now: Some(now.clone()),
                ..Default::default()
            });
            store.tasks.save(&task)?;
            Ok(ApplyProposalResult { applied: true, message: format!("Added “{title}” to your tasks."), block_id: None })
        }
        crate::domain::CoachProposalKind::CompleteTask => {
            let Some(task_id) = payload_str(&proposal.payload, "taskId") else {
                return Ok(ApplyProposalResult { applied: false, message: "That task is no longer available.".into(), block_id: None });
            };
            let Some(mut task) = store.tasks.get(task_id)? else {
                return Ok(ApplyProposalResult { applied: false, message: "That task is no longer available.".into(), block_id: None });
            };
            task.completed_at = Some(now.clone());
            store.tasks.save(&task)?;
            Ok(ApplyProposalResult { applied: true, message: format!("Marked “{}” done.", task.title), block_id: None })
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct AskCoachResult {
    pub thread: Option<CoachThread>,
    pub user_message: Option<CoachMessage>,
    pub coach_message: Option<CoachMessage>,
    pub reply: CoachReply,
    pub used_provider: bool,
}

pub fn ask_coach(store: &crate::store::LocalStore, prompt: &str, thread_id: Option<&CoachThreadId>, attachments: Vec<crate::domain::JournalAttachment>, now: &Timestamp) -> Result<AskCoachResult> {
    let trimmed = prompt.trim().to_string();
    if trimmed.is_empty() && attachments.is_empty() {
        return Err(crate::error::CoreError::validation("A prompt is required"));
    }
    let ctx = load_coach_context_at(store, now)?;
    let has_photo = attachments.iter().any(|a| a.kind == crate::domain::JournalAttachmentKind::Photo);
    let has_voice = attachments.iter().any(|a| a.kind == crate::domain::JournalAttachmentKind::Voice);
    let fallback_prompt = if has_photo { "I shared a photo with you." } else { "I shared a voice note with you." };
    let mut reply = respond_locally(&ctx, if trimmed.is_empty() { fallback_prompt } else { &trimmed });
    if !attachments.is_empty() && reply.intent == "fallback" {
        let lead = if has_photo && has_voice { "I got your photo and voice note. " } else if has_photo { "I can see the photo you shared. " } else { "I got your voice note. " };
        reply.body = format!("{lead}{}", reply.body);
    }
    if matches!(reply.action, Some(CoachReplyAction::StartDailySync | CoachReplyAction::StartWeeklySync)) {
        return Ok(AskCoachResult { thread: None, user_message: None, coach_message: None, reply, used_provider: false });
    }
    let title_source = if !trimmed.is_empty() {
        trimmed.clone()
    } else if has_photo { "Shared a photo".to_string() } else { "Shared a voice note".to_string() };
    let thread = match thread_id.and_then(|id| store.coach_threads.get(&id.to_string()).ok().flatten()) {
        Some(thread) => thread,
        None => create_coach_thread_at(store, CreateCoachThreadInput { title: Some(title_source.chars().take(48).collect()), body: None, kind: None, loop_id: None }, now)?,
    };
    let body = if !trimmed.is_empty() { trimmed.clone() } else if has_photo { "Shared a photo".to_string() } else { "Shared a voice note".to_string() };
    let user_message = append_coach_message(store, AppendCoachMessageInput {
        thread_id: thread.id.clone(),
        role: CoachMessageRole::User,
        body,
        suggestions: vec![],
        proposal: None,
        source: None,
        attachments: attachments.clone(),
        now: Some(now.clone()),
    })?;
    let settings = store.app_settings.get("app")?.unwrap_or_else(crate::domain::default_app_settings);
    let provider = settings.coach.provider;
    if crate::provider::provider_configured(&provider) {
        let recent: Vec<CoachMessage> = get_coach_messages(store, &thread.id)?.into_iter().rev().take(12).collect::<Vec<_>>().into_iter().rev().collect();
        let messages: Vec<crate::provider::CoachProviderMessage> = recent.iter().map(|m| crate::provider::CoachProviderMessage {
            role: if m.role == CoachMessageRole::User { "user".into() } else { "assistant".into() },
            content: m.body.clone(),
            images: m.attachments.iter().filter(|a| a.kind == crate::domain::JournalAttachmentKind::Photo).map(|a| (a.data_url.clone(), a.name.clone())).collect(),
        }).collect();
        let request = crate::provider::CoachProviderRequest {
            system: crate::provider::build_coach_system_prompt(&ctx),
            messages,
            settings: provider.clone(),
            timeout_ms: None,
        };
        match crate::provider::open_ai_compatible_complete(&request) {
            Ok(answer) => {
                if let Some((text, kind)) = reply.memory.clone() {
                    add_coach_memory(store, AddCoachMemoryInput { text, kind: Some(kind), source: Some(CoachMemorySource::Chat), question_key: None, now: Some(now.clone()) })?;
                }
                let coach_message = append_coach_message(store, AppendCoachMessageInput {
                    thread_id: thread.id.clone(),
                    role: CoachMessageRole::Coach,
                    body: answer.clone(),
                    suggestions: reply.suggestions.clone(),
                    proposal: reply.proposal.clone(),
                    source: Some(CoachMessageSource::Llm),
                    attachments: vec![],
                    now: Some(now.clone()),
                })?;
                reply.body = answer;
                return Ok(AskCoachResult { thread: Some(thread), user_message: Some(user_message), coach_message: Some(coach_message), reply, used_provider: true });
            }
            Err(_) => {
                let body = format!("{}\n\nYour provider couldn't be reached, so I answered locally.", reply.body);
                let coach_message = append_coach_message(store, AppendCoachMessageInput {
                    thread_id: thread.id.clone(),
                    role: CoachMessageRole::Coach,
                    body: body.clone(),
                    suggestions: reply.suggestions.clone(),
                    proposal: reply.proposal.clone(),
                    source: Some(CoachMessageSource::Local),
                    attachments: vec![],
                    now: Some(now.clone()),
                })?;
                if let Some((text, kind)) = reply.memory.clone() {
                    add_coach_memory(store, AddCoachMemoryInput { text, kind: Some(kind), source: Some(CoachMemorySource::Chat), question_key: None, now: Some(now.clone()) })?;
                }
                reply.body = body;
                return Ok(AskCoachResult { thread: Some(thread), user_message: Some(user_message), coach_message: Some(coach_message), reply, used_provider: false });
            }
        }
    }
    if let Some((text, kind)) = reply.memory.clone() {
        add_coach_memory(store, AddCoachMemoryInput { text, kind: Some(kind), source: Some(CoachMemorySource::Chat), question_key: None, now: Some(now.clone()) })?;
    }
    let coach_message = append_coach_message(store, AppendCoachMessageInput {
        thread_id: thread.id.clone(),
        role: CoachMessageRole::Coach,
        body: reply.body.clone(),
        suggestions: reply.suggestions.clone(),
        proposal: reply.proposal.clone(),
        source: Some(CoachMessageSource::Local),
        attachments: vec![],
        now: Some(now.clone()),
    })?;
    Ok(AskCoachResult { thread: Some(thread), user_message: Some(user_message), coach_message: Some(coach_message), reply, used_provider: false })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn coach_memory_questions_has_six_entries() {
        assert_eq!(coach_memory_questions().len(), 6);
    }

    #[test]
    fn coach_suggestions_has_eight_entries() {
        assert_eq!(coach_suggestions().len(), 8);
    }

    #[test]
    fn add_coach_memory_rejects_blank_text() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("store.json");
        let adapter = Arc::new(crate::json_file_storage::JsonFileStorageAdapter::from_path(&path));
        let store = crate::store::LocalStore::new(adapter);
        let input = AddCoachMemoryInput { text: "  ".into(), ..Default::default() };
        assert!(add_coach_memory(&store, input).is_err());
    }

    fn dk(value: &str) -> DateKey {
        DateKey::new(value).unwrap()
    }

    fn ts(day: &str, minutes: f64) -> Timestamp {
        crate::date::timestamp_for(&dk(day), minutes)
    }

    fn goal(name: &str, order: u32) -> Goal {
        Goal {
            id: GoalId::new(),
            name: name.into(),
            kind: GoalKind::Season,
            color: "blue".into(),
            icon: "target".into(),
            archived: false,
            completed_at: None,
            order,
            created_at: ts("2026-12-20", 0.0),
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
            created_at: ts("2026-12-20", 0.0),
        }
    }

    fn block(title: &str, day: &str, start: f64, end: f64, kind: BlockType, completed: bool) -> Block {
        crate::block_editing::create_block(crate::block_editing::CreateBlockInput {
            title: title.into(),
            date_key: dk(day),
            start_minutes: start,
            end_minutes: end,
            block_type: Some(kind),
            is_completed: completed,
            ..Default::default()
        })
    }

    fn session(day: &str, focus_ms: u64) -> FocusSession {
        FocusSession {
            id: crate::ids::FocusSessionId::new(),
            block_id: None,
            task_id: None,
            status: FocusSessionStatus::Ended,
            started_at: ts(day, 480.0),
            planned_duration_ms: Some(3_600_000),
            pauses: vec![],
            ended_at: Some(ts(day, 540.0)),
            actual_focus_duration_ms: Some(focus_ms),
            pomodoro: None,
            duration_offset_ms: 0,
            focus_quality: None,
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

    fn ctx(today: &str) -> CoachContext {
        CoachContext {
            today_key: dk(today),
            now: ts(today, 600.0),
            profile_name: "Friend".into(),
            season: None,
            goals: vec![],
            milestones: vec![],
            tasks: vec![],
            blocks: vec![],
            focus_sessions: vec![],
            memory: vec![],
            syncs: vec![],
            language: "auto".into(),
            week_starts_on: WeekStart::Monday,
        }
    }

    fn store_in(dir: &tempfile::TempDir) -> crate::store::LocalStore {
        let adapter = Arc::new(crate::json_file_storage::JsonFileStorageAdapter::from_path(dir.path().join("store.json")));
        crate::store::LocalStore::new(adapter)
    }

    // Greptile P1 on PR #32: byte 48 fell inside a multibyte character and panicked the first send.
    #[test]
    fn opening_message_title_truncates_on_char_boundary() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        let thread = create_coach_thread(&store, CreateCoachThreadInput { title: None, body: None, kind: None, loop_id: None }).unwrap();
        let body = format!("{}é tail", "a".repeat(47));
        append_coach_message(&store, AppendCoachMessageInput {
            thread_id: thread.id,
            role: CoachMessageRole::User,
            body,
            suggestions: vec![],
            proposal: None,
            source: None,
            attachments: vec![],
            now: None,
        })
        .unwrap();
        let saved = store.coach_threads.get(&thread.id.to_string()).unwrap().unwrap();
        assert_eq!(saved.title, format!("{}é", "a".repeat(47)));
    }

    // Greptile P2 on PR #32: yesterday's completion hid a habit planned for today.
    #[test]
    fn daily_plan_keeps_habit_unfinished_today() {
        let mut c = ctx("2026-12-27");
        let mut habit = task("Meditate");
        habit.is_habit = true;
        habit.planned_for = Some(dk("2026-12-27"));
        habit.completed_at = Some(ts("2026-12-26", 480.0));
        c.tasks = vec![habit];
        let plan = compute_daily_plan(&c);
        assert_eq!(plan.planned_tasks.len(), 1);
        assert_eq!(plan.planned_tasks[0].title, "Meditate");
    }

    // Greptile P2 on PR #32: 69.5 rounded down to 69 and read "Needs some adjustments".
    #[test]
    fn coach_read_rounds_combined_score() {
        let mut c = ctx("2026-12-27");
        let g = goal("Ship", 0);
        let mut tasks: Vec<Task> = (0..5).map(|i| {
            let mut t = task(&format!("Task {i}"));
            t.goal_id = Some(g.id.clone());
            t
        }).collect();
        for t in tasks.iter_mut().take(3) {
            t.completed_at = Some(ts("2026-12-26", 480.0));
        }
        c.goals = vec![g];
        c.tasks = tasks;
        c.blocks = vec![
            block("Done", "2026-12-27", 540.0, 619.0, BlockType::Task, true),
            block("Open", "2026-12-27", 620.0, 641.0, BlockType::Task, false),
        ];
        let read = compute_coach_read(&c);
        assert_eq!(read.focus_score, 79);
        assert_eq!(read.goal_lines[0].progress, 60);
        assert_eq!(read.status, CoachReadStatus::OnTrack);
    }

    // Greptile P2 on PR #32: a prompt and its reply in the same millisecond sorted by random id.
    #[test]
    fn messages_in_same_millisecond_keep_append_order() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_in(&dir);
        let thread = create_coach_thread(&store, CreateCoachThreadInput { title: None, body: None, kind: None, loop_id: None }).unwrap();
        let at = ts("2026-12-27", 600.0);
        for role in [CoachMessageRole::User, CoachMessageRole::Coach] {
            append_coach_message(&store, AppendCoachMessageInput {
                thread_id: thread.id,
                role,
                body: format!("{role:?}"),
                suggestions: vec![],
                proposal: None,
                source: None,
            attachments: vec![],
            now: Some(at.clone()),
            })
            .unwrap();
        }
        let messages = get_coach_messages(&store, &thread.id).unwrap();
        let roles: Vec<CoachMessageRole> = messages.iter().map(|m| m.role).collect();
        assert_eq!(roles, vec![CoachMessageRole::User, CoachMessageRole::Coach]);
        assert_eq!(messages[1].created_at.to_millis(), at.to_millis() + 1);
    }

    // Greptile P2 on PR #32: goal lines came back in storage order, not the saved ranking.
    #[test]
    fn coach_read_orders_goals_by_saved_order() {
        let mut c = ctx("2026-12-27");
        let first = goal("First", 1);
        let second = goal("Second", 2);
        c.goals = vec![second.clone(), first.clone()];
        let read = compute_coach_read(&c);
        let names: Vec<&str> = read.goal_lines.iter().map(|l| l.goal_name.as_str()).collect();
        assert_eq!(names, vec!["First", "Second"]);
    }

    // Greptile P2 on PR #32: 90 seconds of focus reported one minute instead of two.
    #[test]
    fn weekly_focus_minutes_round_to_nearest() {
        let mut c = ctx("2026-12-27");
        c.focus_sessions = vec![session("2026-12-24", 90_000)];
        assert_eq!(compute_coach_read(&c).week_focus_minutes, 2);
        assert_eq!(compute_weekly_summary(&c).focus_minutes, 2);
    }

    // Greptile P2 on PR #32: follow-through named the all-block count next to the counted total.
    #[test]
    fn weekly_summary_follow_through_uses_counted_blocks() {
        let mut c = ctx("2026-12-27");
        c.blocks = vec![block("Done", "2026-12-23", 540.0, 600.0, BlockType::Task, true)];
        for day in 21..=27 {
            c.blocks.push(block("Protected", &format!("2026-12-{day}"), 420.0, 540.0, BlockType::Protected, true));
        }
        let summary = compute_weekly_summary(&c);
        assert_eq!((summary.completed_blocks, summary.total_blocks), (1, 1));
        assert!(summary.text.starts_with("You finished 1 of 1 blocks this week (100% follow-through)."), "{}", summary.text);
    }

    // Greptile P2 on PR #32: each session lost its partial minute before the day's total was taken.
    #[test]
    fn weekly_best_day_sums_rounded_session_minutes() {
        let mut c = ctx("2026-12-27");
        c.focus_sessions = vec![
            session("2026-12-21", 45_000),
            session("2026-12-21", 45_000),
            session("2026-12-22", 60_000),
        ];
        let best = compute_weekly_summary(&c).best_day.unwrap();
        assert_eq!((best.date_key.as_str(), best.minutes), ("2026-12-21", 2));
    }

    // Greptile P2 on PR #32: tied goals and days fell back to randomized map iteration.
    #[test]
    fn weekly_summary_ties_are_deterministic() {
        let mut c = ctx("2026-12-27");
        let a = goal("Alpha", 0);
        let b = goal("Beta", 0);
        let mut block_a = block("A", "2026-12-23", 540.0, 600.0, BlockType::Task, true);
        block_a.goal_id = Some(a.id.clone());
        let mut block_b = block("B", "2026-12-24", 540.0, 600.0, BlockType::Task, true);
        block_b.goal_id = Some(b.id.clone());
        c.goals = vec![a.clone(), b.clone()];
        c.blocks = vec![block_b, block_a];
        c.focus_sessions = vec![session("2026-12-24", 600_000), session("2026-12-23", 600_000)];
        let summary = compute_weekly_summary(&c);
        let names: Vec<&str> = summary.by_goal.iter().map(|g| g.goal_name.as_str()).collect();
        let (first, second) = if a.id < b.id { ("Alpha", "Beta") } else { ("Beta", "Alpha") };
        assert_eq!(names, vec![first, second]);
        assert_eq!(summary.top_goal_name.as_deref(), Some(first));
        assert_eq!(summary.best_day.unwrap().date_key.as_str(), "2026-12-23");
    }

    #[test]
    fn ensure_coach_syncs_creates_daily_and_weekly() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("store.json");
        let adapter = Arc::new(crate::json_file_storage::JsonFileStorageAdapter::from_path(&path));
        let store = crate::store::LocalStore::new(adapter);
        let syncs = ensure_coach_syncs(&store).unwrap();
        let ids: Vec<&str> = syncs.iter().map(|s| s.id.as_str()).collect();
        assert!(ids.contains(&"daily"));
        assert!(ids.contains(&"weekly"));
    }
}
