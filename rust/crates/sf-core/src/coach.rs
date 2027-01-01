//! Coach memory, syncs, threads and messages, plus local rule-based replies
//! (port of `packages/core/src/coach.ts` for GTD-408).

use crate::date::{add_days, date_key_of_timestamp, start_of_week_on, to_date_key};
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
    let existing = store.coach_syncs.list()?;
    let now = Timestamp::now();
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
    let now = Timestamp::now();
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
        attachments: vec![],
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
    let settings = store.app_settings.get("app")?.unwrap_or_else(crate::domain::default_app_settings);
    let seasons = store.seasons.list()?;
    let active = seasons.into_iter().find(|s| s.status == SeasonStatus::Active);
    let now = Timestamp::now();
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
        syncs: ensure_coach_syncs(store)?,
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
