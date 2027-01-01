//! Coach loops: templates, schedules and runs (port of `packages/core/src/loops.ts`).

use crate::coach::{
    append_coach_message, compute_daily_plan, compute_weekly_summary, create_coach_thread,
    load_coach_context_at, AppendCoachMessageInput, CoachContext, CreateCoachThreadInput,
};
use crate::date::{add_days, date_key_of_timestamp, to_date_key};
use crate::domain::{
    CoachMessage, CoachMessageRole, CoachThread, CoachThreadKind, DateKey, FocusSessionStatus,
    Loop, LoopRun, LoopRunStatus, LoopSchedule, Timestamp,
};
use crate::error::{CoreError, Result};
use crate::ids::{LoopId, LoopRunId};
use chrono::{Datelike, Local, Timelike};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LoopTemplate {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub schedule: LoopSchedule,
    pub time: &'static str,
    pub weekdays: &'static [u8],
    pub instructions: &'static str,
}

pub const LOOP_TEMPLATES: &[LoopTemplate] = &[
    LoopTemplate {
        id: "morning-brief",
        name: "Morning brief",
        description: "Five lines on today: your meetings, the one block worth protecting, and what can wait.",
        schedule: LoopSchedule::Daily,
        time: "07:45",
        weekdays: &[1, 2, 3, 4, 5],
        instructions: "Summarize today: open blocks, planned tasks, and the one block worth protecting.",
    },
    LoopTemplate {
        id: "never-miss-a-task",
        name: "Never miss a task",
        description: "Turns the promises and requests hiding in your email and team chat into tasks.",
        schedule: LoopSchedule::Daily,
        time: "09:00",
        weekdays: &[1, 2, 3, 4, 5],
        instructions: "List open tasks and anything due soon.",
    },
    LoopTemplate {
        id: "focus-trend",
        name: "Focus trend",
        description: "One chart: your focused time per day this week against last week.",
        schedule: LoopSchedule::Weekly,
        time: "16:30",
        weekdays: &[5],
        instructions: "Compare focused time this week against last week.",
    },
    LoopTemplate {
        id: "weekly-review",
        name: "Weekly review",
        description: "A short recap of what got done and what to carry into next week.",
        schedule: LoopSchedule::Weekly,
        time: "16:00",
        weekdays: &[5],
        instructions: "Recap completed work and open items for next week.",
    },
    LoopTemplate {
        id: "daily-wrap",
        name: "Wrap your day",
        description: "Close the loop on today and pick tomorrow’s first block.",
        schedule: LoopSchedule::Daily,
        time: "17:30",
        weekdays: &[1, 2, 3, 4, 5],
        instructions: "Review what got done today and suggest tomorrow’s first block.",
    },
];

pub fn loop_template(id: Option<&str>) -> Option<&'static LoopTemplate> {
    let id = id?;
    LOOP_TEMPLATES.iter().find(|template| template.id == id)
}

pub fn create_loop_from_template(template_id: &str, now: &Timestamp) -> Result<Loop> {
    let template = loop_template(Some(template_id))
        .ok_or_else(|| CoreError::validation(format!("Unknown loop template: {template_id}")))?;
    Ok(Loop {
        id: LoopId::new(),
        name: template.name.to_string(),
        description: template.description.to_string(),
        template_id: Some(template.id.to_string()),
        schedule: template.schedule,
        time: template.time.to_string(),
        weekdays: template.weekdays.to_vec(),
        enabled: true,
        instructions: template.instructions.to_string(),
        last_run_at: None,
        created_at: now.clone(),
        updated_at: now.clone(),
    })
}

#[derive(Clone, Debug)]
pub struct CreateCustomLoopInput {
    pub name: String,
    pub description: Option<String>,
    pub schedule: Option<LoopSchedule>,
    pub time: Option<String>,
    pub weekdays: Option<Vec<u8>>,
    pub instructions: Option<String>,
    pub enabled: Option<bool>,
}

pub fn create_custom_loop(input: CreateCustomLoopInput, now: &Timestamp) -> Result<Loop> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(CoreError::validation("A loop needs a name"));
    }
    let schedule = input.schedule.unwrap_or(LoopSchedule::Daily);
    Ok(Loop {
        id: LoopId::new(),
        name,
        description: input.description.map(|d| d.trim().to_string()).unwrap_or_default(),
        template_id: None,
        schedule,
        time: input.time.unwrap_or_else(|| "09:00".to_string()),
        weekdays: if schedule == LoopSchedule::Once {
            Vec::new()
        } else {
            input.weekdays.unwrap_or_else(|| vec![1, 2, 3, 4, 5])
        },
        enabled: input.enabled.unwrap_or(true),
        instructions: input.instructions.map(|i| i.trim().to_string()).unwrap_or_default(),
        last_run_at: None,
        created_at: now.clone(),
        updated_at: now.clone(),
    })
}

pub fn list_loops(store: &crate::store::LocalStore) -> Result<Vec<Loop>> {
    let mut loops = store.loops.list()?;
    loops.sort_by(|a, b| {
        a.created_at
            .as_str()
            .cmp(b.created_at.as_str())
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    Ok(loops)
}

/// Single-threaded store writes make the TypeScript write lock unnecessary here.
pub fn save_loop(store: &crate::store::LocalStore, loop_: &Loop, now: &Timestamp) -> Result<Loop> {
    let existing = store.loops.get(&loop_.id.to_string())?;
    let last_run_at = match (&existing, &loop_.last_run_at) {
        (Some(existing), Some(incoming)) if existing.last_run_at.as_ref().map_or(false, |e| e > incoming) => {
            existing.last_run_at.clone()
        }
        (Some(existing), None) if existing.last_run_at.is_some() => existing.last_run_at.clone(),
        _ => loop_.last_run_at.clone(),
    };
    let mut next = loop_.clone();
    next.last_run_at = last_run_at;
    if next.schedule == LoopSchedule::Once {
        next.weekdays = Vec::new();
    }
    next.updated_at = now.clone();
    store.loops.save(&next)?;
    Ok(next)
}

pub fn delete_loop(store: &crate::store::LocalStore, id: &LoopId) -> Result<()> {
    let id_text = id.to_string();
    for run in store.loop_runs.list()? {
        if run.loop_id == *id {
            store.loop_runs.delete(&run.id.to_string())?;
        }
    }
    let threads = store.coach_threads.list()?;
    let messages = store.coach_messages.list()?;
    for thread in threads {
        if thread.loop_id.as_ref() != Some(id) {
            continue;
        }
        for message in &messages {
            if message.thread_id == thread.id {
                store.coach_messages.delete(&message.id.to_string())?;
            }
        }
        store.coach_threads.delete(&thread.id.to_string())?;
    }
    store.loops.delete(&id_text)
}

pub fn list_loop_runs(store: &crate::store::LocalStore, loop_id: Option<&LoopId>) -> Result<Vec<LoopRun>> {
    let mut runs: Vec<LoopRun> = store
        .loop_runs
        .list()?
        .into_iter()
        .filter(|run| loop_id.map_or(true, |id| &run.loop_id == id))
        .collect();
    runs.sort_by(|a, b| {
        b.started_at
            .as_str()
            .cmp(a.started_at.as_str())
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    Ok(runs)
}

pub fn parse_loop_time(time: &str) -> i64 {
    let mut parts = time.split(':');
    let hours: i64 = parts.next().and_then(|h| h.parse().ok()).unwrap_or(0);
    let minutes: i64 = parts.next().and_then(|m| m.parse().ok()).unwrap_or(0);
    hours * 60 + minutes
}

pub fn is_loop_due(loop_: &Loop, now: &Timestamp) -> bool {
    if !loop_.enabled {
        return false;
    }
    let local = now.to_datetime().with_timezone(&Local);
    let today_key = to_date_key(local.date_naive());
    // JS getDay(): Sunday is 0; chrono weekday number: Monday is 1.
    let weekday = local.weekday().num_days_from_sunday() as u8;
    let minutes = local.hour() as i64 * 60 + local.minute() as i64;
    if loop_.schedule == LoopSchedule::Once {
        if loop_.last_run_at.is_some() {
            return false;
        }
        if !loop_.weekdays.is_empty() && !loop_.weekdays.contains(&weekday) {
            return false;
        }
        return minutes >= parse_loop_time(&loop_.time);
    }
    if !loop_.weekdays.contains(&weekday) {
        return false;
    }
    if minutes < parse_loop_time(&loop_.time) {
        return false;
    }
    let Some(last_run_at) = &loop_.last_run_at else {
        return true;
    };
    date_key_of_timestamp(last_run_at) < today_key
}

fn focus_minutes_between(ctx: &CoachContext, start: &DateKey, end: &DateKey) -> u32 {
    let mut ms: i64 = 0;
    for session in &ctx.focus_sessions {
        if session.status != FocusSessionStatus::Ended {
            continue;
        }
        let Some(ended_at) = &session.ended_at else { continue; };
        let key = date_key_of_timestamp(ended_at);
        if key >= *start && key <= *end {
            ms += session.actual_focus_duration_ms.unwrap_or(0) as i64;
        }
    }
    (ms.max(0) as f64 / 60_000.0).round() as u32
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LoopSummaryStatus {
    Ok,
    SkippedEmpty,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LoopSummary {
    pub status: LoopSummaryStatus,
    pub summary: String,
}

fn plural(count: usize, one: &str, many: &str) -> String {
    format!("{count} {}", if count == 1 { one } else { many })
}

pub fn build_loop_summary(loop_: &Loop, ctx: &CoachContext) -> LoopSummary {
    let plan = compute_daily_plan(ctx);
    let template_id = loop_.template_id.as_deref().unwrap_or("");
    let ok = |summary: String| LoopSummary { status: LoopSummaryStatus::Ok, summary };
    let skipped = |summary: &str| LoopSummary { status: LoopSummaryStatus::SkippedEmpty, summary: summary.to_string() };
    if template_id == "morning-brief" {
        if plan.today_blocks.is_empty() && plan.planned_tasks.is_empty() {
            return skipped("Nothing is scheduled today yet. Add a block or a task and I will brief you next time.");
        }
        let mut lines = vec![format!(
            "Today: {} and {} planned {}.",
            plural(plan.today_blocks.len(), "open block", "open blocks"),
            plan.planned_tasks.len(),
            if plan.planned_tasks.len() == 1 { "task" } else { "tasks" }
        )];
        for occurrence in plan.today_blocks.iter().take(4) {
            let hours = (occurrence.start_minutes / 60.0).floor() as i64;
            let mins = occurrence.start_minutes as i64 % 60;
            lines.push(format!("• {hours:02}:{mins:02} {}", occurrence.block.title));
        }
        if let Some(next_up) = &plan.next_up {
            lines.push(format!("Protect your first block: “{}”.", next_up.title));
        }
        return ok(lines.join("\n"));
    }
    if template_id == "never-miss-a-task" {
        let open = &plan.open_tasks;
        if open.is_empty() {
            return skipped("No open tasks — you are all caught up.");
        }
        let mut lines = vec![format!("{}:", plural(open.len(), "open task", "open tasks"))];
        for task in open.iter().take(6) {
            lines.push(format!("• {}", task.title));
        }
        if open.len() > 6 {
            lines.push(format!("…and {} more.", open.len() - 6));
        }
        return ok(lines.join("\n"));
    }
    if template_id == "focus-trend" {
        let this_week = focus_minutes_between(ctx, &add_days(&ctx.today_key, -6), &ctx.today_key);
        let last_week = focus_minutes_between(ctx, &add_days(&ctx.today_key, -13), &add_days(&ctx.today_key, -7));
        if this_week == 0 && last_week == 0 {
            return skipped("No focus sessions yet. Start a focus session and I will chart your trend.");
        }
        let delta = this_week as i64 - last_week as i64;
        let trend = if delta == 0 {
            "the same as last week".to_string()
        } else if delta > 0 {
            format!("up {delta} min from last week")
        } else {
            format!("down {} min from last week", delta.abs())
        };
        return ok(format!("Focus trend: {this_week} focused minutes in the last 7 days — {trend} (last week: {last_week} min)."));
    }
    if template_id == "weekly-review" {
        return ok(compute_weekly_summary(ctx).text);
    }
    if template_id == "daily-wrap" {
        let completed = ctx
            .blocks
            .iter()
            .filter(|b| b.is_completed && !b.is_all_day && date_key_of_timestamp(&b.start_time) == ctx.today_key)
            .count();
        let open = plan.today_blocks.len();
        if completed == 0 && open == 0 {
            return skipped("Nothing on today’s calendar to wrap up.");
        }
        let tomorrow = add_days(&ctx.today_key, 1);
        let first_tomorrow = plan.open_tasks.first().or_else(|| plan.planned_tasks.first());
        let suggestion = first_tomorrow
            .map(|t| format!(" Tomorrow, start with “{}”.", t.title))
            .unwrap_or_default();
        return ok(format!("Today: {completed} done, {open} still open.{suggestion} ({tomorrow})"));
    }
    let open = plan.open_tasks.len();
    let blocks = plan.today_blocks.len();
    if open == 0 && blocks == 0 {
        return skipped("Nothing to report right now — your day is clear.");
    }
    let custom = loop_.instructions.trim();
    let base = format!(
        "Today: {}, {}.",
        plural(blocks, "open block", "open blocks"),
        plural(open, "open task", "open tasks")
    );
    ok(if custom.is_empty() { base } else { format!("Custom loop: {custom}\n{base}") })
}

#[derive(Clone, Debug)]
pub struct RunLoopResult {
    pub run: LoopRun,
    pub loop_: Loop,
    pub thread: Option<CoachThread>,
    pub message: Option<CoachMessage>,
}

fn deleted_loop_result(loop_: &Loop, run: &LoopRun, now: &Timestamp) -> RunLoopResult {
    let mut failed = run.clone();
    failed.status = LoopRunStatus::Failed;
    failed.ended_at = Some(now.clone());
    failed.summary = "Loop deleted".into();
    RunLoopResult { run: failed, loop_: loop_.clone(), thread: None, message: None }
}

pub fn run_loop_in_store(store: &crate::store::LocalStore, loop_id: &LoopId, now: &Timestamp) -> Result<RunLoopResult> {
    let Some(loop_) = store.loops.get(&loop_id.to_string())? else {
        return Err(CoreError::validation("Loop not found"));
    };
    let running = LoopRun {
        id: LoopRunId::new(),
        loop_id: loop_.id.clone(),
        status: LoopRunStatus::Running,
        started_at: now.clone(),
        ended_at: None,
        summary: String::new(),
        thread_id: None,
    };
    store.loop_runs.save(&running)?;
    let outcome = (|| -> Result<RunLoopResult> {
        let ctx = load_coach_context_at(store, now)?;
        let result = build_loop_summary(&loop_, &ctx);
        if store.loops.get(&loop_id.to_string())?.is_none() {
            store.loop_runs.delete(&running.id.to_string())?;
            return Ok(deleted_loop_result(&loop_, &running, now));
        }
        let thread = create_coach_thread(store, CreateCoachThreadInput {
            title: Some(format!("{} · {}", loop_.name, ctx.today_key)),
            body: None,
            kind: Some(CoachThreadKind::Loop),
            loop_id: Some(loop_.id.clone()),
        })?;
        let message = append_coach_message(store, AppendCoachMessageInput {
            thread_id: thread.id,
            role: CoachMessageRole::Coach,
            body: result.summary.clone(),
            suggestions: vec!["What should I do first?".into(), "How's my week going?".into()],
            proposal: None,
            source: None,
            attachments: vec![],
            now: Some(now.clone()),
        })?;
        let mut run = running.clone();
        run.status = match result.status {
            LoopSummaryStatus::Ok => LoopRunStatus::Ok,
            LoopSummaryStatus::SkippedEmpty => LoopRunStatus::SkippedEmpty,
        };
        run.ended_at = Some(now.clone());
        run.summary = result.summary;
        run.thread_id = Some(thread.id);
        store.loop_runs.save(&run)?;
        let Some(latest) = store.loops.get(&loop_id.to_string())? else {
            store.coach_messages.delete(&message.id.to_string())?;
            store.coach_threads.delete(&thread.id.to_string())?;
            store.loop_runs.delete(&run.id.to_string())?;
            return Ok(deleted_loop_result(&loop_, &run, now));
        };
        let mut touched = latest;
        touched.last_run_at = Some(now.clone());
        let updated = save_loop(store, &touched, now)?;
        if store.loops.get(&loop_id.to_string())?.is_none() {
            store.coach_messages.delete(&message.id.to_string())?;
            store.coach_threads.delete(&thread.id.to_string())?;
            store.loop_runs.delete(&run.id.to_string())?;
            return Ok(deleted_loop_result(&loop_, &run, now));
        }
        Ok(RunLoopResult { run, loop_: updated, thread: Some(thread), message: Some(message) })
    })();
    match outcome {
        Ok(result) => Ok(result),
        Err(error) => {
            let mut failed = running;
            failed.status = LoopRunStatus::Failed;
            failed.ended_at = Some(now.clone());
            failed.summary = error.to_string();
            store.loop_runs.save(&failed)?;
            let Some(mut latest) = store.loops.get(&loop_id.to_string())? else {
                store.loop_runs.delete(&failed.id.to_string())?;
                return Ok(RunLoopResult { run: failed, loop_: loop_, thread: None, message: None });
            };
            latest.last_run_at = Some(now.clone());
            let updated = save_loop(store, &latest, now)?;
            if store.loops.get(&loop_id.to_string())?.is_none() {
                store.loop_runs.delete(&failed.id.to_string())?;
                return Ok(RunLoopResult { run: failed, loop_: loop_, thread: None, message: None });
            }
            Ok(RunLoopResult { run: failed, loop_: updated, thread: None, message: None })
        }
    }
}

pub fn run_due_loops(store: &crate::store::LocalStore, now: &Timestamp) -> Result<Vec<RunLoopResult>> {
    let mut results = Vec::new();
    for loop_ in list_loops(store)? {
        if is_loop_due(&loop_, now) {
            results.push(run_loop_in_store(store, &loop_.id, now)?);
        }
    }
    Ok(results)
}

pub fn loop_schedule_label(loop_: &Loop) -> String {
    let day_names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    let mut days: Vec<u8> = loop_.weekdays.clone();
    days.sort();
    let day_labels: Vec<&str> = days.iter().map(|d| day_names.get(*d as usize).copied().unwrap_or("")).collect();
    if loop_.schedule == LoopSchedule::Once {
        return format!("Once at {}", loop_.time);
    }
    if loop_.schedule == LoopSchedule::Weekly {
        if day_labels.len() > 1 {
            return format!("Every {} at {}", day_labels.join(", "), loop_.time);
        }
        let day = day_labels.first().copied().unwrap_or("Monday");
        return format!("Every {day} at {}", loop_.time);
    }
    if day_labels.len() == 5 && [1u8, 2, 3, 4, 5].iter().all(|d| loop_.weekdays.contains(d)) {
        return format!("Every weekday at {}", loop_.time);
    }
    if day_labels.len() == 7 {
        return format!("Every day at {}", loop_.time);
    }
    format!("Every {} at {}", day_labels.join(", "), loop_.time)
}
