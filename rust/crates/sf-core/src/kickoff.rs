//! Season kickoff conversation (port of `packages/core/src/kickoff.ts`).

use crate::block_editing::{create_block, find_free_slot, ritual_recurrence, CreateBlockInput};
use crate::coach::{
    add_coach_memory, append_coach_message, compute_coach_read, compute_daily_plan,
    create_coach_thread_at, ensure_coach_syncs_at, get_coach_messages, load_coach_context_at,
    save_coach_sync, AddCoachMemoryInput, AppendCoachMessageInput, CreateCoachThreadInput,
};
use crate::compass::generate_compass_assessment;
use crate::date::{add_days, from_date_key, to_date_key};
use crate::domain::{
    Block, BlockType, CoachKickoff, CoachKickoffStatus, CoachMemoryKind, CoachMemorySource,
    CoachMessage, CoachMessageRole, CoachThread, CoachThreadKind, CompassAssessment, DateKey, Ritual,
    Timestamp,
};
use crate::error::{CoreError, Result};
use chrono::{Datelike, Local};

pub const KICKOFF_STEPS: &[(&str, &str)] = &[
    ("welcome", "Season kickoff"),
    ("seasonFocus", "What matters this season"),
    ("focusTime", "When you focus best"),
    ("plan", "Plan the rest of today"),
    ("syncs", "Set up your Coach syncs"),
    ("done", "You’re set up"),
];

pub const KICKOFF_WELCOME: &str = "Last thing: let's kick off your coaching. A 5–10 minute conversation to set your season up and put your Coach syncs on the calendar.";
pub const KICKOFF_DAILY_SYNC_TITLE: &str = "Daily Coach sync";
pub const KICKOFF_DAILY_SYNC_TIME: &str = "17:30";
pub const KICKOFF_DAILY_SYNC_START: f64 = 17.0 * 60.0 + 30.0;
pub const KICKOFF_DAILY_SYNC_MINUTES: f64 = 15.0;
pub const KICKOFF_WEEKLY_SYNC_TITLE: &str = "Weekly Coach sync";
pub const KICKOFF_WEEKLY_SYNC_TIME: &str = "20:00";
pub const KICKOFF_WEEKLY_SYNC_START: f64 = 20.0 * 60.0;
pub const KICKOFF_WEEKLY_SYNC_MINUTES: f64 = 30.0;
pub const KICKOFF_BLOCK_TITLE: &str = "Season kickoff";

fn format_clock_minutes(minutes: f64) -> String {
    let total = ((minutes.round() as i64 % 1440) + 1440) % 1440;
    format!("{:02}:{:02}", total / 60, total % 60)
}

fn task_block_slot(blocks: &[Block], date_key: &DateKey, estimated_minutes: Option<u32>) -> (f64, f64) {
    let duration = estimated_minutes.unwrap_or(60).clamp(30, 240) as f64;
    (find_free_slot(blocks, date_key, duration, 9.0 * 60.0), duration)
}

pub fn kickoff_cta_label(status: CoachKickoffStatus) -> Option<&'static str> {
    match status {
        CoachKickoffStatus::Completed => None,
        CoachKickoffStatus::InProgress | CoachKickoffStatus::Later => Some("Continue kickoff"),
        CoachKickoffStatus::NotStarted => Some("Kick off your Season"),
    }
}

pub fn get_coach_kickoff(store: &crate::store::LocalStore) -> Result<CoachKickoff> {
    Ok(store.coach_kickoff.get("kickoff")?.unwrap_or_default())
}

pub fn save_coach_kickoff(store: &crate::store::LocalStore, patch: impl FnOnce(&mut CoachKickoff)) -> Result<CoachKickoff> {
    let mut next = get_coach_kickoff(store)?;
    patch(&mut next);
    next.id = "kickoff".to_string();
    store.coach_kickoff.save(&next)?;
    Ok(next)
}

#[derive(Clone, Debug)]
pub struct StartKickoffResult {
    pub kickoff: CoachKickoff,
    pub thread: CoachThread,
    pub messages: Vec<CoachMessage>,
}

pub fn start_kickoff(store: &crate::store::LocalStore, now: &Timestamp) -> Result<StartKickoffResult> {
    let current = get_coach_kickoff(store)?;
    if current.status == CoachKickoffStatus::Completed {
        if let Some(thread_id) = &current.thread_id {
            if let Some(thread) = store.coach_threads.get(&thread_id.to_string())? {
                let messages = get_coach_messages(store, &thread.id)?;
                return Ok(StartKickoffResult { kickoff: current, thread, messages });
            }
        }
    }
    if matches!(current.status, CoachKickoffStatus::InProgress | CoachKickoffStatus::Later) {
        if let Some(thread_id) = &current.thread_id {
            if let Some(thread) = store.coach_threads.get(&thread_id.to_string())? {
                let resumed = if current.status == CoachKickoffStatus::Later {
                    save_coach_kickoff(store, |k| k.status = CoachKickoffStatus::InProgress)?
                } else {
                    current
                };
                let messages = get_coach_messages(store, &thread.id)?;
                return Ok(StartKickoffResult { kickoff: resumed, thread, messages });
            }
        }
    }
    let thread = create_coach_thread_at(
        store,
        CreateCoachThreadInput { title: Some("Season kickoff".into()), body: None, kind: Some(CoachThreadKind::Kickoff), loop_id: None },
        now,
    )?;
    let mut messages = Vec::new();
    messages.push(append_coach_message(store, AppendCoachMessageInput {
        thread_id: thread.id,
        role: CoachMessageRole::Coach,
        body: KICKOFF_WELCOME.to_string(),
        suggestions: vec![],
        proposal: None,
        source: None,
        attachments: vec![],
        now: Some(now.clone()),
    })?);
    messages.push(append_coach_message(store, AppendCoachMessageInput {
        thread_id: thread.id,
        role: CoachMessageRole::Coach,
        body: "What matters most to you this season?\n\nYou can skip this and answer later in Coach settings.".into(),
        suggestions: vec![],
        proposal: None,
        source: None,
        attachments: vec![],
        now: Some(now.clone()),
    })?);
    let started_at = current.started_at.clone().unwrap_or_else(|| now.clone());
    let kickoff = save_coach_kickoff(store, |k| {
        k.status = CoachKickoffStatus::InProgress;
        k.step = 1;
        k.thread_id = Some(thread.id);
        k.started_at = Some(started_at);
        k.completed_at = None;
    })?;
    Ok(StartKickoffResult { kickoff, thread, messages })
}

#[derive(Clone, Debug)]
pub struct AnswerKickoffInput {
    pub step: u32,
    pub answer: Option<String>,
    pub skip: bool,
    pub now: Option<Timestamp>,
}

#[derive(Clone, Debug)]
pub struct AnswerKickoffResult {
    pub kickoff: CoachKickoff,
    pub messages: Vec<CoachMessage>,
}

pub fn answer_kickoff_question(store: &crate::store::LocalStore, input: AnswerKickoffInput) -> Result<AnswerKickoffResult> {
    let now = input.now.unwrap_or_else(Timestamp::now);
    let current = get_coach_kickoff(store)?;
    let Some(thread_id) = current.thread_id.clone().filter(|_| current.status == CoachKickoffStatus::InProgress) else {
        return Err(CoreError::validation("Start the kickoff first."));
    };
    let step_id = KICKOFF_STEPS.get(input.step as usize).map(|(id, _)| *id);
    let memory_key = match step_id {
        Some("seasonFocus") => "seasonFocus",
        Some("focusTime") => "focusTime",
        _ => return Err(CoreError::validation("That kickoff step has no question.")),
    };
    let answer = input.answer.unwrap_or_default().trim().to_string();
    let use_answer = !answer.is_empty() && !input.skip;
    let mut messages = Vec::new();
    let mut answers = current.answers.clone();
    if use_answer {
        add_coach_memory(store, AddCoachMemoryInput {
            text: answer.clone(),
            kind: Some(CoachMemoryKind::Preference),
            source: Some(CoachMemorySource::Answer),
            question_key: Some(memory_key.to_string()),
            now: Some(now.clone()),
        })?;
        answers.insert(memory_key.to_string(), answer.clone());
    }
    messages.push(append_coach_message(store, AppendCoachMessageInput {
        thread_id,
        role: CoachMessageRole::User,
        body: if use_answer { answer.clone() } else { "Skip".into() },
        suggestions: vec![],
        proposal: None,
        source: None,
        attachments: vec![],
        now: Some(now.clone()),
    })?);
    if step_id == Some("seasonFocus") {
        messages.push(append_coach_message(store, AppendCoachMessageInput {
            thread_id,
            role: CoachMessageRole::Coach,
            body: "When do you focus best?\n\nFor example: “Early morning, after a walk”.".into(),
            suggestions: vec![],
            proposal: None,
            source: None,
            attachments: vec![],
            now: Some(now.clone()),
        })?);
        let kickoff = save_coach_kickoff(store, |k| {
            k.step = 2;
            k.answers = answers;
        })?;
        return Ok(AnswerKickoffResult { kickoff, messages });
    }
    let ctx = load_coach_context_at(store, &now)?;
    let plan = compute_daily_plan(&ctx);
    let next_up = match &plan.next_up {
        Some(item) => format!(
            "Next up: “{}”{}.",
            item.title,
            item.time_label.as_ref().map(|t| format!(" at {t}")).unwrap_or_default()
        ),
        None => "Nothing is scheduled yet today — that’s okay.".into(),
    };
    let open_task = plan.open_tasks.first().or_else(|| plan.planned_tasks.first());
    let tomorrow = add_days(&ctx.today_key, 1);
    let open_slot = open_task.map(|t| task_block_slot(&ctx.blocks, &tomorrow, t.estimated_minutes));
    let plan_line = match (open_task, open_slot) {
        (Some(task), Some((start, _))) => format!("I can hold {tomorrow} at {} for “{}”.", format_clock_minutes(start), task.title),
        _ => "Add a task whenever you are ready and I’ll help you block it.".into(),
    };
    messages.push(append_coach_message(store, AppendCoachMessageInput {
        thread_id,
        role: CoachMessageRole::Coach,
        body: format!("Thanks. Let’s plan the rest of today. {next_up} {plan_line}"),
        suggestions: vec![],
        proposal: None,
        source: None,
        attachments: vec![],
        now: Some(now.clone()),
    })?);
    let kickoff = save_coach_kickoff(store, |k| {
        k.step = 3;
        k.answers = answers;
    })?;
    Ok(AnswerKickoffResult { kickoff, messages })
}

#[derive(Clone, Debug)]
pub struct PlanTodayKickoffInput {
    pub schedule_task_id: Option<String>,
    pub now: Option<Timestamp>,
}

#[derive(Clone, Debug)]
pub struct PlanTodayKickoffResult {
    pub kickoff: CoachKickoff,
    pub messages: Vec<CoachMessage>,
    pub block: Option<Block>,
}

pub fn plan_today_kickoff(store: &crate::store::LocalStore, input: PlanTodayKickoffInput) -> Result<PlanTodayKickoffResult> {
    let now = input.now.unwrap_or_else(Timestamp::now);
    let current = get_coach_kickoff(store)?;
    let Some(thread_id) = current.thread_id.clone().filter(|_| current.status == CoachKickoffStatus::InProgress) else {
        return Err(CoreError::validation("Start the kickoff first."));
    };
    let mut messages = Vec::new();
    let mut block = None;
    if let Some(task_id) = input.schedule_task_id {
        if let Some(task) = store.tasks.get(&task_id)? {
            let ctx = load_coach_context_at(store, &now)?;
            let tomorrow = add_days(&ctx.today_key, 1);
            let (start, duration) = task_block_slot(&ctx.blocks, &tomorrow, task.estimated_minutes);
            let created = create_block(CreateBlockInput {
                title: task.title.clone(),
                date_key: tomorrow.clone(),
                start_minutes: start,
                end_minutes: start + duration,
                block_type: Some(if task.is_habit { BlockType::Habit } else { BlockType::Task }),
                goal_id: task.goal_id.clone(),
                task_id: Some(task.id),
                ..Default::default()
            });
            store.blocks.save(&created)?;
            messages.push(append_coach_message(store, AppendCoachMessageInput {
                thread_id: thread_id.clone(),
                role: CoachMessageRole::Coach,
                body: format!("Held {tomorrow} at {} for “{}”.", format_clock_minutes(start), task.title),
                suggestions: vec![],
                proposal: None,
                source: None,
            attachments: vec![],
            now: Some(now.clone()),
            })?);
            block = Some(created);
        }
    }
    messages.push(append_coach_message(store, AppendCoachMessageInput {
        thread_id,
        role: CoachMessageRole::Coach,
        body: "Last thing: let’s put your Coach syncs on the calendar. I suggest a Daily Coach sync on weekdays at 17:30 for 15 minutes and a Weekly Coach sync on Sunday at 20:00 for 30 minutes.".into(),
        suggestions: vec![],
        proposal: None,
        source: None,
        attachments: vec![],
        now: Some(now.clone()),
    })?);
    let kickoff = save_coach_kickoff(store, |k| k.step = 4)?;
    Ok(PlanTodayKickoffResult { kickoff, messages, block })
}

#[derive(Clone, Debug)]
pub struct ScheduleKickoffLaterResult {
    pub kickoff: CoachKickoff,
    pub block: Block,
}

pub fn schedule_kickoff_later(store: &crate::store::LocalStore, now: &Timestamp) -> Result<ScheduleKickoffLaterResult> {
    let current = get_coach_kickoff(store)?;
    if let Some(block_id) = &current.kickoff_block_id {
        if let Some(existing) = store.blocks.get(&block_id.to_string())? {
            let kickoff = if current.status == CoachKickoffStatus::Completed {
                current
            } else {
                save_coach_kickoff(store, |k| k.status = CoachKickoffStatus::Later)?
            };
            return Ok(ScheduleKickoffLaterResult { kickoff, block: existing });
        }
    }
    let blocks = store.blocks.list()?;
    let today_key = to_date_key(now.to_datetime().with_timezone(&Local).date_naive());
    let tomorrow = add_days(&today_key, 1);
    let start = find_free_slot(&blocks, &tomorrow, 15.0, 9.0 * 60.0);
    let block = create_block(CreateBlockInput {
        title: KICKOFF_BLOCK_TITLE.into(),
        date_key: tomorrow,
        start_minutes: start,
        end_minutes: start + 15.0,
        block_type: Some(BlockType::Event),
        notes: Some("Coaching kickoff — a 5–10 minute conversation to set up your season and Coach syncs.".into()),
        ..Default::default()
    });
    store.blocks.save(&block)?;
    let kickoff = save_coach_kickoff(store, |k| {
        k.status = CoachKickoffStatus::Later;
        k.kickoff_block_id = Some(block.id);
    })?;
    Ok(ScheduleKickoffLaterResult { kickoff, block })
}

#[derive(Clone, Debug)]
pub struct CompleteKickoffInput {
    pub include_daily_sync: Option<bool>,
    pub include_weekly_sync: Option<bool>,
    pub now: Option<Timestamp>,
}

#[derive(Clone, Debug)]
pub struct CompleteKickoffResult {
    pub kickoff: CoachKickoff,
    pub messages: Vec<CoachMessage>,
    pub blocks: Vec<Block>,
    pub assessment: Option<CompassAssessment>,
}

fn next_weekday_date_key(from_key: &DateKey, weekday: u8) -> DateKey {
    let date = from_date_key(from_key);
    let offset = (weekday as i64 - date.weekday().num_days_from_sunday() as i64 + 7) % 7;
    add_days(from_key, offset)
}

pub fn complete_kickoff(store: &crate::store::LocalStore, input: CompleteKickoffInput) -> Result<CompleteKickoffResult> {
    let now = input.now.unwrap_or_else(Timestamp::now);
    let current = get_coach_kickoff(store)?;
    if current.status == CoachKickoffStatus::Completed {
        return Ok(CompleteKickoffResult { kickoff: current, messages: vec![], blocks: vec![], assessment: None });
    }
    let today_key = to_date_key(now.to_datetime().with_timezone(&Local).date_naive());
    let mut blocks = Vec::new();
    let include_daily = input.include_daily_sync.unwrap_or(true);
    let include_weekly = input.include_weekly_sync.unwrap_or(true);
    if include_daily {
        let daily = create_block(CreateBlockInput {
            title: KICKOFF_DAILY_SYNC_TITLE.into(),
            date_key: today_key.clone(),
            start_minutes: KICKOFF_DAILY_SYNC_START,
            end_minutes: KICKOFF_DAILY_SYNC_START + KICKOFF_DAILY_SYNC_MINUTES,
            block_type: Some(BlockType::Ritual),
            ritual: Some(Ritual::DailySync),
            recurrence: Some(ritual_recurrence(Ritual::DailySync).into()),
            excluded_from_focus_score: true,
            ..Default::default()
        });
        store.blocks.save(&daily)?;
        blocks.push(daily);
    }
    if include_weekly {
        let weekly_date = next_weekday_date_key(&today_key, 0);
        let weekly = create_block(CreateBlockInput {
            title: KICKOFF_WEEKLY_SYNC_TITLE.into(),
            date_key: weekly_date,
            start_minutes: KICKOFF_WEEKLY_SYNC_START,
            end_minutes: KICKOFF_WEEKLY_SYNC_START + KICKOFF_WEEKLY_SYNC_MINUTES,
            block_type: Some(BlockType::Ritual),
            ritual: Some(Ritual::WeeklySync),
            recurrence: Some(ritual_recurrence(Ritual::WeeklySync).into()),
            excluded_from_focus_score: true,
            ..Default::default()
        });
        store.blocks.save(&weekly)?;
        blocks.push(weekly);
    }
    if let Some(block_id) = &current.kickoff_block_id {
        if let Some(mut scheduled) = store.blocks.get(&block_id.to_string())? {
            scheduled.is_completed = true;
            store.blocks.save(&scheduled)?;
        }
    }
    for sync in ensure_coach_syncs_at(store, &now)? {
        if sync.id == "daily" {
            let mut next = sync;
            next.name = KICKOFF_DAILY_SYNC_TITLE.into();
            next.enabled = include_daily;
            next.time = KICKOFF_DAILY_SYNC_TIME.into();
            next.weekdays = vec![1, 2, 3, 4, 5];
            save_coach_sync(store, &next, &now)?;
        } else if sync.id == "weekly" {
            let mut next = sync;
            next.name = KICKOFF_WEEKLY_SYNC_TITLE.into();
            next.enabled = include_weekly;
            next.time = KICKOFF_WEEKLY_SYNC_TIME.into();
            next.weekdays = vec![0];
            save_coach_sync(store, &next, &now)?;
        }
    }
    let ctx = load_coach_context_at(store, &now)?;
    let read = compute_coach_read(&ctx);
    let mut messages = Vec::new();
    if let Some(thread_id) = &current.thread_id {
        let mut sync_parts = Vec::new();
        if include_daily {
            sync_parts.push("Daily Coach sync on weekdays at 17:30, 15 minutes");
        }
        if include_weekly {
            sync_parts.push("Weekly Coach sync on Sunday at 20:00, 30 minutes");
        }
        let sync_line = if sync_parts.is_empty() {
            "You can add Coach syncs any time in Coach settings.".to_string()
        } else {
            format!("Your Coach syncs are on the calendar: {}.", sync_parts.join(" and "))
        };
        let first_read = match read.goal_lines.first() {
            Some(line) => format!("First Coach Read: {}. “{}” {}", read.label, line.goal_name, line.text),
            None => format!("First Coach Read: {}.", read.label),
        };
        messages.push(append_coach_message(store, AppendCoachMessageInput {
            thread_id: *thread_id,
            role: CoachMessageRole::Coach,
            body: format!("You’re set up. {sync_line} {first_read}"),
            suggestions: vec!["How's my week going?".into(), "What should I do first?".into(), "Prepare for tomorrow".into()],
            proposal: None,
            source: None,
            attachments: vec![],
            now: Some(now.clone()),
        })?);
    }
    let assessment = generate_compass_assessment(store, &now).ok();
    let kickoff = save_coach_kickoff(store, |k| {
        k.status = CoachKickoffStatus::Completed;
        k.step = KICKOFF_STEPS.len() as u32 - 1;
        k.completed_at = Some(now.clone());
    })?;
    Ok(CompleteKickoffResult { kickoff, messages, blocks, assessment })
}
