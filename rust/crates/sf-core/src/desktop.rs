//! Desktop snapshot, tray, shortcuts, window geometry and reminder window data
//! (port of `packages/core/src/desktop.ts`).

use crate::date::{date_key_of_timestamp, timestamp_for};
use crate::domain::{
    Block, BlockType, ChimeStyle, DateKey, EnergyRating, FocusAssessment, FocusAssessmentRating,
    FocusSession, FocusSessionStatus, FocusSettings, Goal, MusicStationId, NoticeType, Pomodoro,
    PomodoroPreference, Ritual, Subtask, SummaryOwner, Task, Timestamp,
};
use crate::focus::{
    desktop_pomodoro, distraction_paused_ms, focus_quality_copy, focused_ms_from_session,
    format_clock, is_pomodoro_preset, is_session_running, session_focus_quality, to_desktop_status,
    total_paused_ms, DesktopPomodoroState, DesktopStatus, POMODORO_PRESETS,
};
use crate::ids::{BlockId, FocusSessionId, GoalId, NoticeId, SubtaskId, TaskId};
use crate::recurrence::{expand_block, expand_blocks};
use crate::reminders::{desktop_notice_cta_label, ReminderBlockKind};
use crate::spotlight::SpotlightMode;
use crate::tasks::is_task_completed_on;

pub const WIDGET_MIN_WIDTH: f64 = 320.0;
pub const WIDGET_MAX_WIDTH: f64 = 600.0;
pub const WIDGET_BUBBLE_SIZE: f64 = 68.0;
pub const WIDGET_CARD_INSET: f64 = 16.0;
pub const COMPACT_HEIGHT: f64 = 96.0;
pub const HOVER_POLL_MS: u64 = 120;
pub const HOVER_MARGIN: f64 = 8.0;
pub const REMINDER_WIDTH: f64 = 380.0;
pub const REMINDER_MIN_HEIGHT: f64 = 96.0;
pub const REMINDER_MARGIN: f64 = 24.0;
pub const REMINDER_TIMER_GAP: f64 = 10.0;
pub const NOTICE_LINGER_MS: i64 = 10 * 60_000;
pub const REMINDER_REVEAL_FALLBACK_MS: u64 = 600;
pub const SPOTLIGHT_WIDTH: f64 = 480.0;
pub const SPOTLIGHT_MIN_HEIGHT: f64 = 88.0;
pub const SPOTLIGHT_INITIAL_HEIGHT: f64 = 140.0;
pub const SPOTLIGHT_MAX_HEIGHT_RATIO: f64 = 0.72;
pub const SPOTLIGHT_TOP_RATIO: f64 = 0.24;
pub const SPOTLIGHT_MAX_WIDTH: f64 = 900.0;
pub const REVEAL_TIMEOUT_MS: u64 = 1_000;
pub const TRAY_MAX_TITLE_LEN: usize = 22;
pub const TRAY_TICK_MS: u64 = 1_000;
pub const WIDGET_DEFAULT_MARGIN: f64 = 24.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DesktopTheme {
    Light,
    Dark,
}

impl DesktopTheme {
    pub fn as_str(self) -> &'static str {
        match self {
            DesktopTheme::Light => "light",
            DesktopTheme::Dark => "dark",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DesktopSubtask {
    pub id: SubtaskId,
    pub title: String,
    pub done: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DesktopTaskInfo {
    pub id: Option<TaskId>,
    pub block_id: Option<BlockId>,
    pub title: String,
    pub goal_color: Option<String>,
    pub notes: String,
    pub subtasks: Vec<DesktopSubtask>,
    pub has_other_open_blocks: bool,
    pub finishable: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DesktopBlockKind {
    Task,
    Event,
    DailySync,
    WeeklySync,
}

impl DesktopBlockKind {
    pub fn as_str(self) -> &'static str {
        match self {
            DesktopBlockKind::Task => "task",
            DesktopBlockKind::Event => "event",
            DesktopBlockKind::DailySync => "dailySync",
            DesktopBlockKind::WeeklySync => "weeklySync",
        }
    }

    pub fn reminder_kind(self) -> ReminderBlockKind {
        match self {
            DesktopBlockKind::Task => ReminderBlockKind::Task,
            DesktopBlockKind::Event => ReminderBlockKind::Event,
            DesktopBlockKind::DailySync => ReminderBlockKind::DailySync,
            DesktopBlockKind::WeeklySync => ReminderBlockKind::WeeklySync,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DesktopRemainingBlock {
    pub block_id: BlockId,
    pub task_id: Option<TaskId>,
    pub task_title: String,
    pub goal_color: Option<String>,
    pub start_ms: i64,
    pub end_ms: i64,
    pub kind: DesktopBlockKind,
    pub occurrence_date: DateKey,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DesktopPlannedTask {
    pub task_id: TaskId,
    pub task_title: String,
    pub goal_color: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DesktopMusicState {
    pub is_playing: bool,
    pub station: Option<MusicStationId>,
    pub track: Option<String>,
    pub volume: u32,
}

impl Default for DesktopMusicState {
    fn default() -> Self {
        Self {
            is_playing: false,
            station: None,
            track: None,
            volume: crate::music::DEFAULT_MUSIC_VOLUME,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct DesktopSummary {
    pub session_id: FocusSessionId,
    pub label: String,
    pub focused_ms: i64,
    pub paused_ms: i64,
    pub quality: u32,
    pub quality_copy: String,
    pub task_id: Option<TaskId>,
    pub block_id: Option<BlockId>,
    pub task_title: Option<String>,
    pub finishable: bool,
    pub task_finished: Option<bool>,
    pub energy_rating: Option<EnergyRating>,
    pub reflection: Option<String>,
    pub assessment: Option<FocusAssessment>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DesktopSnapshot {
    pub status: DesktopStatus,
    pub theme: DesktopTheme,
    pub elapsed_ms: i64,
    pub paused_ms: i64,
    pub distraction_paused_ms: i64,
    pub session_started_at: Option<Timestamp>,
    pub pomodoro: Option<DesktopPomodoroState>,
    pub planned_ms: Option<u64>,
    pub schedule_start_ms: Option<i64>,
    pub schedule_end_ms: Option<i64>,
    pub started_over_time: bool,
    pub current_task: Option<DesktopTaskInfo>,
    pub remaining_blocks: Vec<DesktopRemainingBlock>,
    pub planned_tasks: Vec<DesktopPlannedTask>,
    pub music: DesktopMusicState,
    pub session_id: Option<FocusSessionId>,
    pub block_ended: bool,
    pub summary: Option<DesktopSummary>,
    pub summary_owner: Option<SummaryOwner>,
    pub widget_visible: bool,
}

#[derive(Clone)]
pub struct BuildDesktopSnapshotInput<'a> {
    pub session: Option<&'a FocusSession>,
    pub summary_session: Option<&'a FocusSession>,
    pub blocks: &'a [Block],
    pub tasks: &'a [Task],
    pub subtasks: &'a [Subtask],
    pub goals: &'a [Goal],
    pub theme: DesktopTheme,
    pub music: DesktopMusicState,
    pub now_ms: i64,
    pub widget_visible: bool,
    pub summary_owner: Option<SummaryOwner>,
}

fn block_kind(block: &Block) -> DesktopBlockKind {
    match block.ritual {
        Some(Ritual::DailySync) => DesktopBlockKind::DailySync,
        Some(Ritual::WeeklySync) => DesktopBlockKind::WeeklySync,
        None => {
            if block.block_type == BlockType::Event {
                DesktopBlockKind::Event
            } else {
                DesktopBlockKind::Task
            }
        }
    }
}

fn build_summary(
    summary_session: Option<&FocusSession>,
    blocks: &[Block],
    tasks: &[Task],
) -> Option<DesktopSummary> {
    let session = summary_session?;
    if session.status != FocusSessionStatus::Ended || session.summary_dismissed_at.is_some() {
        return None;
    }
    let block = session
        .block_id
        .and_then(|id| blocks.iter().find(|item| item.id == id));
    let mut task = session
        .task_id
        .and_then(|id| tasks.iter().find(|item| item.id == id));
    if task.is_none() {
        task = block
            .and_then(|block| block.task_id)
            .and_then(|id| tasks.iter().find(|item| item.id == id));
    }
    let ended_at_ms = session
        .ended_at
        .as_ref()
        .map_or_else(|| Timestamp::now().to_millis(), Timestamp::to_millis);
    let quality = session_focus_quality(session, ended_at_ms);
    let finishable = task.is_some_and(|task| {
        task.recurrence.is_none()
            && !task.is_habit
            && block.map_or(true, |block| block.block_type != BlockType::Event)
    });
    let label = session
        .label
        .clone()
        .or_else(|| task.map(|task| task.title.clone()))
        .or_else(|| block.map(|block| block.title.clone()))
        .unwrap_or_else(|| "Focus session".to_string());
    Some(DesktopSummary {
        session_id: session.id,
        label,
        focused_ms: session.actual_focus_duration_ms.unwrap_or(0) as i64,
        paused_ms: distraction_paused_ms(session, ended_at_ms),
        quality,
        quality_copy: focus_quality_copy(quality).to_string(),
        task_id: task.map(|task| task.id),
        block_id: block.map(|block| block.id),
        task_title: task.map(|task| task.title.clone()),
        finishable,
        task_finished: session.task_finished,
        energy_rating: session.energy_rating,
        reflection: session.reflection.clone(),
        assessment: session.assessment.clone(),
    })
}

fn to_local_date_key(ms: i64) -> DateKey {
    date_key_of_timestamp(&Timestamp::from_millis(ms))
}

pub fn build_desktop_snapshot(input: BuildDesktopSnapshotInput<'_>) -> DesktopSnapshot {
    let today_key = to_local_date_key(input.now_ms);
    let block_title = |block: &Block| -> String {
        if !block.title.is_empty() {
            return block.title.clone();
        }
        if let Some(task_id) = block.task_id {
            if let Some(task) = input.tasks.iter().find(|task| task.id == task_id) {
                return task.title.clone();
            }
        }
        if let Some(goal_id) = block.goal_id {
            if let Some(goal) = input.goals.iter().find(|goal| goal.id == goal_id) {
                return goal.name.clone();
            }
        }
        "Untitled".to_string()
    };
    let goal_color = |goal_id: Option<GoalId>| -> Option<String> {
        goal_id.and_then(|id| input.goals.iter().find(|goal| goal.id == id).map(|goal| goal.color.clone()))
    };

    let session_block_id = input.session.and_then(|session| session.block_id);
    let mut remaining_blocks: Vec<DesktopRemainingBlock> = expand_blocks(input.blocks, &today_key, &today_key)
        .into_iter()
        .filter(|occurrence| {
            occurrence.date_key == today_key
                && !occurrence.block.is_completed
                && !occurrence.block.is_all_day
                && occurrence.block.block_type != BlockType::Protected
                && Some(occurrence.block.id) != session_block_id
        })
        .map(|occurrence| DesktopRemainingBlock {
            block_id: occurrence.block.id,
            task_id: occurrence.block.task_id,
            task_title: block_title(&occurrence.block),
            goal_color: goal_color(occurrence.block.goal_id),
            start_ms: occurrence.start_time.to_millis(),
            end_ms: occurrence.end_time.to_millis(),
            kind: block_kind(&occurrence.block),
            occurrence_date: occurrence.date_key.clone(),
        })
        .collect();
    remaining_blocks.sort_by(|a, b| {
        a.start_ms
            .cmp(&b.start_ms)
            .then_with(|| a.block_id.to_string().cmp(&b.block_id.to_string()))
    });

    let active_block = session_block_id.and_then(|id| input.blocks.iter().find(|block| block.id == id));
    let active_task_id = input.session.and_then(|session| {
        active_block
            .and_then(|block| block.task_id)
            .or(session.task_id)
    });

    let mut planned_tasks: Vec<&Task> = input
        .tasks
        .iter()
        .filter(|task| {
            let open = if task.is_habit {
                !is_task_completed_on(task, &today_key)
            } else {
                task.completed_at.is_none()
            };
            open && task.planned_for.as_ref() == Some(&today_key)
                && Some(task.id) != active_task_id
                && !remaining_blocks.iter().any(|block| block.task_id == Some(task.id))
        })
        .collect();
    planned_tasks.sort_by(|a, b| {
        let order_a = a.planned_order.unwrap_or(u32::MAX);
        let order_b = b.planned_order.unwrap_or(u32::MAX);
        order_a
            .cmp(&order_b)
            .then_with(|| a.order.cmp(&b.order))
            .then_with(|| a.created_at.as_str().cmp(b.created_at.as_str()))
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    let planned_tasks: Vec<DesktopPlannedTask> = planned_tasks
        .into_iter()
        .map(|task| DesktopPlannedTask {
            task_id: task.id,
            task_title: task.title.clone(),
            goal_color: goal_color(task.goal_id),
        })
        .collect();

    let status = to_desktop_status(input.session.map(|session| session.status));
    let summary = if input.session.is_none() {
        build_summary(input.summary_session, input.blocks, input.tasks)
    } else {
        None
    };
    let summary_owner = summary.as_ref().map(|_| input.summary_owner.unwrap_or(SummaryOwner::Main));
    let widget_visible = input.widget_visible;

    let Some(session) = input.session.filter(|_| status != DesktopStatus::Idle) else {
        return DesktopSnapshot {
            status: DesktopStatus::Idle,
            theme: input.theme,
            elapsed_ms: 0,
            paused_ms: 0,
            distraction_paused_ms: 0,
            session_started_at: None,
            pomodoro: None,
            planned_ms: None,
            schedule_start_ms: None,
            schedule_end_ms: None,
            started_over_time: false,
            current_task: None,
            remaining_blocks,
            planned_tasks,
            music: input.music,
            session_id: None,
            block_ended: false,
            summary,
            summary_owner,
            widget_visible,
        };
    };

    let task = active_task_id.and_then(|id| input.tasks.iter().find(|task| task.id == id));
    let current_goal_color = goal_color(active_block.and_then(|block| block.goal_id))
        .or_else(|| goal_color(task.and_then(|task| task.goal_id)));

    let planned_ms = session.planned_duration_ms.or_else(|| {
        active_block
            .filter(|block| !block.is_all_day)
            .map(|block| {
                (block.end_time.to_millis() - block.start_time.to_millis()).max(0) as u64
            })
            .or_else(|| task.and_then(|task| task.estimated_minutes.map(|minutes| minutes as u64 * 60_000)))
    });

    let session_start_ms = session.started_at.to_millis();
    let occurrence = active_block.and_then(|block| {
        if block.recurrence.is_some() {
            if let Some(date) = &session.occurrence_date {
                expand_block(block, date, date)
                    .into_iter()
                    .find(|item| item.block.id == block.id)
            } else {
                None
            }
        } else {
            None
        }
    });
    let block_start_ms = active_block
        .filter(|block| !block.is_all_day)
        .map(|block| {
            occurrence
                .as_ref()
                .map_or(block.start_time.to_millis(), |item| item.start_time.to_millis())
        });
    let block_end_ms = active_block
        .filter(|block| !block.is_all_day)
        .map(|block| {
            occurrence
                .as_ref()
                .map_or(block.end_time.to_millis(), |item| item.end_time.to_millis())
        });
    let has_schedule = match (block_start_ms, block_end_ms) {
        (Some(start), Some(end)) => end > start,
        _ => false,
    };
    let schedule_start_ms = if has_schedule {
        Some(session_start_ms.min(block_start_ms.unwrap_or(session_start_ms)))
    } else {
        None
    };
    let schedule_end_ms = if has_schedule { block_end_ms } else { None };
    let started_over_time = has_schedule && session_start_ms >= block_end_ms.unwrap_or(i64::MAX);

    let scoped_subtasks: Vec<DesktopSubtask> = match task {
        Some(task) => {
            let mut subtasks: Vec<&Subtask> = input
                .subtasks
                .iter()
                .filter(|subtask| {
                    subtask.task_id == task.id
                        && match active_block {
                            Some(block) => {
                                subtask.block_id.is_none() || subtask.block_id == Some(block.id)
                            }
                            None => subtask.block_id.is_none(),
                        }
                })
                .collect();
            subtasks.sort_by(|a, b| {
                a.order
                    .cmp(&b.order)
                    .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
            });
            subtasks
                .into_iter()
                .map(|subtask| DesktopSubtask {
                    id: subtask.id,
                    title: subtask.title.clone(),
                    done: subtask.completed_at.is_some(),
                })
                .collect()
        }
        None => Vec::new(),
    };

    let current_task = if let Some(task) = task {
        Some(DesktopTaskInfo {
            id: Some(task.id),
            block_id: active_block.map(|block| block.id),
            title: task.title.clone(),
            goal_color: current_goal_color.clone(),
            notes: task.notes.clone(),
            subtasks: scoped_subtasks,
            has_other_open_blocks: input.blocks.iter().any(|block| {
                block.task_id == Some(task.id)
                    && Some(block.id) != active_block.map(|block| block.id)
                    && !block.is_completed
            }),
            finishable: task.recurrence.is_none()
                && !task.is_habit
                && active_block.map_or(true, |block| block.block_type != BlockType::Event),
        })
    } else {
        active_block.map(|block| DesktopTaskInfo {
            id: None,
            block_id: Some(block.id),
            title: block_title(block),
            goal_color: current_goal_color.clone(),
            notes: block.notes.clone(),
            subtasks: Vec::new(),
            has_other_open_blocks: false,
            finishable: false,
        })
    };

    let pomodoro = session
        .pomodoro
        .map(|pomodoro| desktop_pomodoro(session, pomodoro, status, input.now_ms));
    let block_ended = is_session_running(session.status)
        && schedule_end_ms.is_some_and(|end| !started_over_time && input.now_ms > end)
        && !session.block_end_dismissed;

    DesktopSnapshot {
        status,
        theme: input.theme,
        elapsed_ms: focused_ms_from_session(session, input.now_ms),
        paused_ms: total_paused_ms(session, input.now_ms),
        distraction_paused_ms: distraction_paused_ms(session, input.now_ms),
        session_started_at: Some(session.started_at.clone()),
        pomodoro,
        planned_ms,
        schedule_start_ms,
        schedule_end_ms,
        started_over_time,
        current_task,
        remaining_blocks,
        planned_tasks,
        music: input.music,
        session_id: Some(session.id),
        block_ended,
        summary,
        summary_owner,
        widget_visible,
    }
}

pub fn empty_desktop_snapshot(theme: DesktopTheme) -> DesktopSnapshot {
    DesktopSnapshot {
        status: DesktopStatus::Idle,
        theme,
        elapsed_ms: 0,
        paused_ms: 0,
        distraction_paused_ms: 0,
        session_started_at: None,
        pomodoro: None,
        planned_ms: None,
        schedule_start_ms: None,
        schedule_end_ms: None,
        started_over_time: false,
        current_task: None,
        remaining_blocks: Vec::new(),
        planned_tasks: Vec::new(),
        music: DesktopMusicState::default(),
        session_id: None,
        block_ended: false,
        summary: None,
        summary_owner: None,
        widget_visible: false,
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct BlockReminderData {
    pub block_id: BlockId,
    pub title: String,
    pub color: Option<String>,
    pub goal_name: Option<String>,
    pub goal_icon: Option<String>,
    pub block_kind: ReminderBlockKind,
    pub start_ms: i64,
    pub lead_seconds: u32,
    pub theme: DesktopTheme,
    pub session_running: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct NoticeReminderData {
    pub id: NoticeId,
    pub notice_type: NoticeType,
    pub title: String,
    pub body: String,
    pub cta_label: Option<String>,
    pub route: Option<String>,
    pub theme: DesktopTheme,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ReminderWindowData {
    Block(BlockReminderData),
    Notice(NoticeReminderData),
}

impl ReminderWindowData {
    pub fn theme(&self) -> DesktopTheme {
        match self {
            ReminderWindowData::Block(data) => data.theme,
            ReminderWindowData::Notice(data) => data.theme,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SpotlightGoalData {
    pub id: GoalId,
    pub name: String,
    pub color: String,
    pub archived: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SpotlightDayBlock {
    pub id: BlockId,
    pub title: String,
    pub start_time: Timestamp,
    pub end_time: Timestamp,
    pub goal_color: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NavigatePayload {
    pub route: String,
    pub handoff_prompt: Option<String>,
    pub payload_type: Option<String>,
}

pub fn displayed_elapsed_ms(snapshot: &DesktopSnapshot, now_ms: i64, received_at: i64) -> i64 {
    match snapshot.status {
        DesktopStatus::Idle => 0,
        DesktopStatus::Paused => snapshot.elapsed_ms,
        DesktopStatus::Active => snapshot.elapsed_ms + (now_ms - received_at).max(0),
    }
}

pub fn tray_clock(snapshot: &DesktopSnapshot, now_ms: i64, received_at: i64) -> String {
    let Some(pomodoro) = snapshot.pomodoro else {
        return format_clock(displayed_elapsed_ms(snapshot, now_ms, received_at));
    };
    let tick_ms = if pomodoro.counting {
        (now_ms - received_at).max(0)
    } else {
        0
    };
    match pomodoro.phase {
        crate::focus::PomodoroPhase::Overtime => format!("+{}", format_clock(pomodoro.overtime_ms + tick_ms)),
        _ => format_clock((pomodoro.phase_remaining_ms - tick_ms).max(0)),
    }
}

pub fn truncate_tray_title(text: &str, max_length: usize) -> String {
    if text.chars().count() > max_length {
        let mut truncated: String = text.chars().take(max_length.saturating_sub(1)).collect();
        truncated.push('…');
        truncated
    } else {
        text.to_string()
    }
}

pub fn tray_title(snapshot: &DesktopSnapshot, now_ms: i64, received_at: i64) -> String {
    if snapshot.status == DesktopStatus::Idle {
        return String::new();
    }
    let clock = tray_clock(snapshot, now_ms, received_at);
    let label = match snapshot.current_task.as_ref().map(|task| task.title.as_str()) {
        Some(title) if !title.is_empty() => format!("{clock} · {}", truncate_tray_title(title, TRAY_MAX_TITLE_LEN)),
        _ => clock,
    };
    format!(" {label}")
}

pub fn tray_tooltip(snapshot: &DesktopSnapshot, now_ms: i64, received_at: i64) -> String {
    if snapshot.status == DesktopStatus::Idle {
        return "Superfocus".to_string();
    }
    let title = snapshot
        .current_task
        .as_ref()
        .map_or("Focusing", |task| task.title.as_str());
    format!("{title} · {}", tray_clock(snapshot, now_ms, received_at))
}

pub fn resume_label(snapshot: &DesktopSnapshot) -> &'static str {
    match snapshot.pomodoro.map(|pomodoro| pomodoro.phase) {
        Some(crate::focus::PomodoroPhase::Break) => "Skip break",
        Some(crate::focus::PomodoroPhase::Overtime) => "Back to focus",
        _ => "Resume",
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct FocusClock {
    pub elapsed_ms: i64,
    pub phase_remaining_ms: i64,
    pub overtime_ms: i64,
    pub clock: String,
    pub progress: f64,
    pub is_break: bool,
    pub is_overtime: bool,
}

pub fn focus_clock(snapshot: &DesktopSnapshot, now_ms: i64, received_at: i64) -> FocusClock {
    let elapsed_ms = displayed_elapsed_ms(snapshot, now_ms, received_at);
    let Some(pomodoro) = snapshot.pomodoro else {
        let progress = snapshot
            .planned_ms
            .filter(|planned| *planned > 0)
            .map_or(0.0, |planned| (elapsed_ms as f64 / planned as f64).min(1.0));
        return FocusClock {
            elapsed_ms,
            phase_remaining_ms: 0,
            overtime_ms: 0,
            clock: format_clock(elapsed_ms),
            progress,
            is_break: false,
            is_overtime: false,
        };
    };
    let tick_ms = if pomodoro.counting {
        (now_ms - received_at).max(0)
    } else {
        0
    };
    let phase_remaining_ms = (pomodoro.phase_remaining_ms - tick_ms).max(0);
    let overtime_ms = pomodoro.overtime_ms
        + if pomodoro.phase == crate::focus::PomodoroPhase::Overtime {
            tick_ms
        } else {
            0
        };
    let is_break = pomodoro.phase == crate::focus::PomodoroPhase::Break;
    let is_overtime = pomodoro.phase == crate::focus::PomodoroPhase::Overtime;
    let progress = if is_overtime {
        1.0
    } else {
        (1.0 - phase_remaining_ms as f64 / pomodoro.phase_total_ms.max(1) as f64).clamp(0.0, 1.0)
    };
    FocusClock {
        elapsed_ms,
        phase_remaining_ms,
        overtime_ms,
        clock: if is_overtime {
            format!("+{}", format_clock(overtime_ms))
        } else {
            format_clock(phase_remaining_ms)
        },
        progress,
        is_break,
        is_overtime,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ShortcutAction {
    NewTask,
    NewJournalEntry,
    AskCoach,
    ToggleWidget,
    ShowMain,
}

pub const SHORTCUT_ACTIONS: [ShortcutAction; 5] = [
    ShortcutAction::NewTask,
    ShortcutAction::NewJournalEntry,
    ShortcutAction::AskCoach,
    ShortcutAction::ToggleWidget,
    ShortcutAction::ShowMain,
];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ShortcutMap {
    pub new_task: String,
    pub new_journal_entry: String,
    pub ask_coach: String,
    pub toggle_widget: String,
    pub show_main: String,
}

impl ShortcutMap {
    pub fn accelerator(&self, action: ShortcutAction) -> &str {
        match action {
            ShortcutAction::NewTask => &self.new_task,
            ShortcutAction::NewJournalEntry => &self.new_journal_entry,
            ShortcutAction::AskCoach => &self.ask_coach,
            ShortcutAction::ToggleWidget => &self.toggle_widget,
            ShortcutAction::ShowMain => &self.show_main,
        }
    }
}

pub fn default_shortcuts(is_mac: bool) -> ShortcutMap {
    ShortcutMap {
        new_task: "CommandOrControl+Shift+A".to_string(),
        new_journal_entry: "CommandOrControl+Shift+J".to_string(),
        ask_coach: if is_mac {
            "CommandOrControl+Control+C".to_string()
        } else {
            "Alt+Shift+C".to_string()
        },
        toggle_widget: "CommandOrControl+Shift+F".to_string(),
        show_main: "CommandOrControl+Shift+S".to_string(),
    }
}

pub fn shortcut_label(action: ShortcutAction) -> &'static str {
    match action {
        ShortcutAction::NewTask => "Quick-schedule spotlight",
        ShortcutAction::NewJournalEntry => "New-journal-entry",
        ShortcutAction::AskCoach => "Ask-coach",
        ShortcutAction::ToggleWidget => "Floating-timer toggle",
        ShortcutAction::ShowMain => "Show-main-window",
    }
}

pub trait ShortcutRegistrar {
    fn register(&mut self, accelerator: &str, action: ShortcutAction) -> bool;
}

pub fn register_shortcuts<R: ShortcutRegistrar>(
    registrar: &mut R,
    shortcuts: &ShortcutMap,
) -> Vec<(ShortcutAction, bool)> {
    SHORTCUT_ACTIONS
        .iter()
        .map(|action| (*action, registrar.register(shortcuts.accelerator(*action), *action)))
        .collect()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CommandOrigin {
    Main,
    Widget,
    Tray,
}

#[derive(Clone, Debug, PartialEq)]
pub enum DesktopCommand {
    StartBlock {
        block_id: BlockId,
        occurrence_date: Option<DateKey>,
    },
    StartTask {
        task_id: TaskId,
    },
    Pause,
    Resume,
    Finish {
        origin: Option<CommandOrigin>,
    },
    SetPomodoro {
        pref: PomodoroPreference,
    },
    ToggleBlockReminders,
    ToggleAutoShow,
    ToggleWidgetMini,
    SetUpdateBlockTimes {
        value: bool,
    },
    SetChimeStyle {
        style: ChimeStyle,
    },
    SetTaskFinished {
        session_id: FocusSessionId,
        finished: bool,
    },
    SubmitAssessment {
        session_id: FocusSessionId,
        rating: FocusAssessmentRating,
        feedback: Option<String>,
    },
    SubmitReflection {
        session_id: FocusSessionId,
        energy_rating: Option<EnergyRating>,
        reflection: Option<String>,
    },
    UpdateNotes {
        session_id: FocusSessionId,
        text: String,
    },
    ToggleSubtask {
        subtask_id: SubtaskId,
    },
    AddSubtask {
        task_id: TaskId,
        title: String,
    },
    UpdateSubtask {
        subtask_id: SubtaskId,
        title: String,
    },
    DeleteSubtask {
        subtask_id: SubtaskId,
    },
    ReorderSubtasks {
        task_id: TaskId,
        ids: Vec<SubtaskId>,
    },
    SelectStation {
        station: Option<MusicStationId>,
        track: Option<String>,
    },
    SelectTrack {
        track: Option<String>,
    },
    ToggleMusic,
    SetMusicVolume {
        volume: u32,
    },
    DismissBlockEnd {
        session_id: FocusSessionId,
    },
    DismissSummary {
        session_id: FocusSessionId,
    },
    DismissReminder {
        key: String,
    },
    MarkNoticeRead {
        notice_id: NoticeId,
    },
    SetReminderLead {
        lead_seconds: u32,
    },
    OpenSpotlight {
        mode: SpotlightMode,
    },
    ToggleWidget,
    ShowWidget,
    HideWidget,
    OpenMain,
    Quit,
}

#[derive(Clone, Debug, PartialEq)]
pub enum TrayMenuItem {
    Separator,
    Label {
        label: String,
    },
    Item {
        id: String,
        label: String,
        accelerator: Option<String>,
        command: Option<DesktopCommand>,
        enabled: bool,
    },
    Checkbox {
        id: String,
        label: String,
        checked: bool,
        accelerator: Option<String>,
        command: Option<DesktopCommand>,
    },
    Radio {
        id: String,
        label: String,
        checked: bool,
        command: Option<DesktopCommand>,
    },
    Submenu {
        id: String,
        label: String,
        items: Vec<TrayMenuItem>,
    },
}

impl TrayMenuItem {
    pub fn id(&self) -> Option<&str> {
        match self {
            TrayMenuItem::Item { id, .. }
            | TrayMenuItem::Checkbox { id, .. }
            | TrayMenuItem::Radio { id, .. }
            | TrayMenuItem::Submenu { id, .. } => Some(id),
            _ => None,
        }
    }

    pub fn label(&self) -> &str {
        match self {
            TrayMenuItem::Separator => "",
            TrayMenuItem::Label { label }
            | TrayMenuItem::Item { label, .. }
            | TrayMenuItem::Checkbox { label, .. }
            | TrayMenuItem::Radio { label, .. }
            | TrayMenuItem::Submenu { label, .. } => label,
        }
    }
}

pub fn find_tray_menu_item<'a>(items: &'a [TrayMenuItem], id: &str) -> Option<&'a TrayMenuItem> {
    for item in items {
        if item.id() == Some(id) {
            return Some(item);
        }
        if let TrayMenuItem::Submenu { items, .. } = item {
            if let Some(found) = find_tray_menu_item(items, id) {
                return Some(found);
            }
        }
    }
    None
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrayMenuState {
    pub pomodoro: PomodoroPreference,
    pub block_reminders: bool,
    pub auto_show_widget: bool,
    pub widget_mini: bool,
    pub widget_visible: bool,
    pub app_name: String,
    pub version: String,
    pub is_mac: bool,
}

fn item(id: &str, label: impl Into<String>, command: DesktopCommand) -> TrayMenuItem {
    TrayMenuItem::Item {
        id: id.to_string(),
        label: label.into(),
        accelerator: None,
        command: Some(command),
        enabled: true,
    }
}

pub fn build_tray_menu_template(snapshot: &DesktopSnapshot, state: &TrayMenuState) -> Vec<TrayMenuItem> {
    let shortcuts = default_shortcuts(state.is_mac);
    let mut items: Vec<TrayMenuItem> = Vec::new();
    let idle = snapshot.status == DesktopStatus::Idle;

    if !idle {
        if let Some(task) = &snapshot.current_task {
            items.push(TrayMenuItem::Label {
                label: task.title.clone(),
            });
        }
        if snapshot.status == DesktopStatus::Active {
            items.push(item("pause", "Pause", DesktopCommand::Pause));
        } else {
            items.push(item("resume", resume_label(snapshot), DesktopCommand::Resume));
        }
        items.push(item(
            "finish",
            "Finish",
            DesktopCommand::Finish {
                origin: Some(CommandOrigin::Tray),
            },
        ));
        items.push(TrayMenuItem::Separator);
    }

    if idle && (!snapshot.remaining_blocks.is_empty() || !snapshot.planned_tasks.is_empty()) {
        let mut focus_items: Vec<TrayMenuItem> = snapshot
            .remaining_blocks
            .iter()
            .map(|block| {
                item(
                    &format!("block:{}", block.block_id),
                    truncate_tray_title(&block.task_title, TRAY_MAX_TITLE_LEN),
                    DesktopCommand::StartBlock {
                        block_id: block.block_id,
                        occurrence_date: Some(block.occurrence_date.clone()),
                    },
                )
            })
            .collect();
        focus_items.extend(snapshot.planned_tasks.iter().map(|task| {
            item(
                &format!("task:{}", task.task_id),
                truncate_tray_title(&task.task_title, TRAY_MAX_TITLE_LEN),
                DesktopCommand::StartTask { task_id: task.task_id },
            )
        }));
        items.push(TrayMenuItem::Submenu {
            id: "focus-on".to_string(),
            label: "Focus on…".to_string(),
            items: focus_items,
        });
        items.push(TrayMenuItem::Separator);
    }

    items.push(TrayMenuItem::Item {
        id: "add-task".to_string(),
        label: "Add task".to_string(),
        accelerator: Some(shortcuts.new_task.clone()),
        command: Some(DesktopCommand::OpenSpotlight {
            mode: SpotlightMode::Task,
        }),
        enabled: true,
    });
    items.push(TrayMenuItem::Separator);
    items.push(TrayMenuItem::Checkbox {
        id: "block-reminders".to_string(),
        label: "Block reminders".to_string(),
        checked: state.block_reminders,
        accelerator: None,
        command: Some(DesktopCommand::ToggleBlockReminders),
    });

    let pref = state.pomodoro;
    let mut pomodoro_items: Vec<TrayMenuItem> = vec![TrayMenuItem::Radio {
        id: "pomodoro-off".to_string(),
        label: "Off".to_string(),
        checked: !pref.enabled,
        command: Some(DesktopCommand::SetPomodoro {
            pref: PomodoroPreference {
                enabled: false,
                work_minutes: pref.work_minutes,
                break_minutes: pref.break_minutes,
            },
        }),
    }];
    for preset in POMODORO_PRESETS {
        pomodoro_items.push(TrayMenuItem::Radio {
            id: format!("pomodoro-{}-{}", preset.work_minutes, preset.break_minutes),
            label: format!("{} / {}", preset.work_minutes, preset.break_minutes),
            checked: pref.enabled
                && pref.work_minutes == preset.work_minutes
                && pref.break_minutes == preset.break_minutes,
            command: Some(DesktopCommand::SetPomodoro {
                pref: PomodoroPreference {
                    enabled: true,
                    work_minutes: preset.work_minutes,
                    break_minutes: preset.break_minutes,
                },
            }),
        });
    }
    let pomodoro = Pomodoro {
        work_minutes: pref.work_minutes,
        break_minutes: pref.break_minutes,
    };
    if pref.enabled && !is_pomodoro_preset(&pomodoro) {
        pomodoro_items.push(TrayMenuItem::Radio {
            id: format!("pomodoro-custom-{}-{}", pref.work_minutes, pref.break_minutes),
            label: format!("{} / {}", pref.work_minutes, pref.break_minutes),
            checked: true,
            command: Some(DesktopCommand::SetPomodoro { pref }),
        });
    }
    items.push(TrayMenuItem::Submenu {
        id: "pomodoro".to_string(),
        label: "Pomodoro".to_string(),
        items: pomodoro_items,
    });

    items.push(TrayMenuItem::Checkbox {
        id: "auto-show".to_string(),
        label: "Show floating timer when focus starts".to_string(),
        checked: state.auto_show_widget,
        accelerator: None,
        command: Some(DesktopCommand::ToggleAutoShow),
    });
    items.push(TrayMenuItem::Checkbox {
        id: "widget-mini".to_string(),
        label: "Minimise floating timer to bubble".to_string(),
        checked: state.widget_mini,
        accelerator: None,
        command: Some(DesktopCommand::ToggleWidgetMini),
    });
    items.push(TrayMenuItem::Item {
        id: "toggle-widget".to_string(),
        label: format!(
            "{} floating timer for this session",
            if state.widget_visible { "Hide" } else { "Show" }
        ),
        accelerator: Some(shortcuts.toggle_widget.clone()),
        command: Some(if state.widget_visible {
            DesktopCommand::HideWidget
        } else {
            DesktopCommand::ShowWidget
        }),
        enabled: true,
    });
    items.push(TrayMenuItem::Separator);
    items.push(TrayMenuItem::Item {
        id: "open-main".to_string(),
        label: "Open Superfocus".to_string(),
        accelerator: Some(shortcuts.show_main.clone()),
        command: Some(DesktopCommand::OpenMain),
        enabled: true,
    });
    items.push(TrayMenuItem::Separator);
    items.push(TrayMenuItem::Label {
        label: format!("{} v{}", state.app_name, state.version),
    });
    items.push(TrayMenuItem::Separator);
    items.push(item("quit", "Quit Superfocus", DesktopCommand::Quit));
    items
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

pub fn clamp_widget_width(width: f64, min_width: f64) -> f64 {
    let clamped_min = min_width.round().clamp(WIDGET_MIN_WIDTH, WIDGET_MAX_WIDTH);
    width.round().clamp(clamped_min, WIDGET_MAX_WIDTH)
}

pub fn default_widget_position(work_area: Rect, width: f64) -> Point {
    Point {
        x: work_area.x + work_area.width - width - WIDGET_DEFAULT_MARGIN,
        y: work_area.y + WIDGET_DEFAULT_MARGIN,
    }
}

pub struct FitOnScreen {
    pub x: f64,
    pub y: f64,
    pub room_below: f64,
}

pub fn fit_on_screen(bounds: Rect, work_area: Rect) -> FitOnScreen {
    let x = bounds
        .x
        .max(work_area.x)
        .min(work_area.x + work_area.width - bounds.width)
        .round();
    let y = bounds
        .y
        .max(work_area.y)
        .min(work_area.y + work_area.height - bounds.height)
        .round();
    FitOnScreen {
        x,
        y,
        room_below: (work_area.y + work_area.height - (y + bounds.height)).max(0.0),
    }
}

pub fn is_point_in_hover_zone(point: Point, bounds: Rect, last_hover_inside: bool) -> bool {
    let zone = if last_hover_inside {
        bounds
    } else {
        Rect {
            x: bounds.x + WIDGET_CARD_INSET,
            y: bounds.y + WIDGET_CARD_INSET,
            width: WIDGET_BUBBLE_SIZE,
            height: WIDGET_BUBBLE_SIZE,
        }
    };
    point.x >= zone.x - HOVER_MARGIN
        && point.x <= zone.x + zone.width + HOVER_MARGIN
        && point.y >= zone.y - HOVER_MARGIN
        && point.y <= zone.y + zone.height + HOVER_MARGIN
}

pub fn rects_intersect(a: Rect, b: Rect) -> bool {
    a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

pub fn reminder_window_position(work_area: Rect, width: f64, height: f64, timer_bounds: Option<Rect>) -> Point {
    let x = work_area.x + work_area.width - width - REMINDER_MARGIN;
    let mut y = work_area.y + REMINDER_MARGIN;
    let candidate = Rect {
        x,
        y,
        width,
        height,
    };
    if let Some(timer) = timer_bounds {
        if rects_intersect(candidate, timer) {
            y = timer.y + timer.height + REMINDER_TIMER_GAP;
            let max_y = work_area.y + work_area.height - height;
            if y > max_y {
                y = max_y.max(work_area.y);
            }
        }
    }
    Point {
        x: x.round(),
        y: y.round(),
    }
}

pub fn spotlight_position(work_area: Rect, width: f64) -> Point {
    Point {
        x: (work_area.x + (work_area.width - width) / 2.0).round(),
        y: (work_area.y + work_area.height * SPOTLIGHT_TOP_RATIO).round(),
    }
}

pub fn spotlight_max_height(work_area: Rect) -> f64 {
    (work_area.height * SPOTLIGHT_MAX_HEIGHT_RATIO).round()
}

pub fn clamp_spotlight_height(height: f64, max_height: f64) -> f64 {
    max_height.min(height.round().max(SPOTLIGHT_MIN_HEIGHT))
}

pub fn clamp_spotlight_width(width: f64, mode: Option<SpotlightMode>) -> f64 {
    if mode != Some(SpotlightMode::Coach) {
        return SPOTLIGHT_WIDTH;
    }
    SPOTLIGHT_MAX_WIDTH.min(width.round().max(SPOTLIGHT_WIDTH))
}

pub fn clamp_reminder_size(width: f64, height: f64) -> (f64, f64) {
    (
        REMINDER_WIDTH.min(width.round()),
        height.round().max(REMINDER_MIN_HEIGHT),
    )
}

pub fn music_state(settings: &crate::domain::MusicSettings) -> DesktopMusicState {
    DesktopMusicState {
        is_playing: settings.playing,
        station: settings.station,
        track: settings.track.clone(),
        volume: settings.volume,
    }
}

pub fn reminder_data_cta_label(notice_type: NoticeType, route: Option<&str>) -> Option<String> {
    desktop_notice_cta_label(notice_type, route).map(str::to_string)
}

pub fn focus_settings_defaults() -> FocusSettings {
    FocusSettings::default()
}

pub fn build_spotlight_goals(goals: &[Goal]) -> Vec<SpotlightGoalData> {
    goals
        .iter()
        .map(|goal| SpotlightGoalData {
            id: goal.id,
            name: goal.name.clone(),
            color: goal.color.clone(),
            archived: goal.archived,
        })
        .collect()
}

pub fn build_spotlight_day_blocks(
    blocks: &[Block],
    goals: &[Goal],
    today_key: &DateKey,
) -> Vec<SpotlightDayBlock> {
    let goal_color = |goal_id: Option<GoalId>| -> Option<String> {
        goal_id.and_then(|id| goals.iter().find(|goal| goal.id == id).map(|goal| goal.color.clone()))
    };
    let archived: Vec<GoalId> = goals.iter().filter(|goal| goal.archived).map(|goal| goal.id).collect();
    expand_blocks(blocks, today_key, today_key)
        .into_iter()
        .filter(|occurrence| {
            !occurrence.block.is_completed
                && !occurrence.block.is_all_day
                && occurrence.block.block_type != BlockType::Protected
                && !occurrence
                    .block
                    .goal_id
                    .is_some_and(|goal_id| archived.contains(&goal_id))
        })
        .map(|occurrence| SpotlightDayBlock {
            id: occurrence.block.id,
            title: occurrence.block.title,
            start_time: occurrence.start_time,
            end_time: occurrence.end_time,
            goal_color: goal_color(occurrence.block.goal_id),
        })
        .collect()
}

pub fn day_start_ms(date_key: &DateKey) -> i64 {
    timestamp_for(date_key, 0.0).to_millis()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{BlockSource, FocusPause, FocusPauseReason};
    use crate::focus::{create_focus_session, CreateFocusSessionInput};

    fn day() -> DateKey {
        DateKey::new("2026-12-26").unwrap()
    }

    fn at(minutes: f64) -> Timestamp {
        timestamp_for(&day(), minutes)
    }

    fn at_ms(minutes: f64) -> i64 {
        at(minutes).to_millis()
    }

    fn block(id: BlockId, title: &str, start: f64, end: f64, kind: BlockType) -> Block {
        Block {
            id,
            title: title.to_string(),
            notes: String::new(),
            block_type: kind,
            start_time: at(start),
            end_time: at(end),
            goal_id: None,
            task_id: None,
            is_completed: false,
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

    fn task(title: &str, planned_for: Option<DateKey>, estimate: Option<u32>) -> Task {
        crate::tasks::create_task(crate::tasks::CreateTaskInput {
            title: title.to_string(),
            planned_for,
            estimated_minutes: estimate,
            now: Some(at(0.0)),
            ..Default::default()
        })
    }

    fn base_input<'a>(
        blocks: &'a [Block],
        tasks: &'a [Task],
        subtasks: &'a [Subtask],
        goals: &'a [Goal],
    ) -> BuildDesktopSnapshotInput<'a> {
        BuildDesktopSnapshotInput {
            session: None,
            summary_session: None,
            blocks,
            tasks,
            subtasks,
            goals,
            theme: DesktopTheme::Dark,
            music: DesktopMusicState::default(),
            now_ms: at_ms(600.0),
            widget_visible: false,
            summary_owner: None,
        }
    }

    #[test]
    fn idle_snapshot_lists_remaining_blocks_and_planned_tasks() {
        let goal = Goal {
            id: GoalId::new(),
            name: "Health".into(),
            kind: crate::domain::GoalKind::Season,
            color: "green".into(),
            icon: "flag".into(),
            archived: false,
            completed_at: None,
            order: 0,
            created_at: at(0.0),
        };
        let mut b1 = block(BlockId::new(), "Later block", 700.0, 760.0, BlockType::Task);
        b1.goal_id = Some(goal.id);
        let b2 = block(BlockId::new(), "Done block", 480.0, 540.0, BlockType::Task);
        let mut b2 = b2;
        b2.is_completed = true;
        let protected = block(BlockId::new(), "Sleep", 0.0, 360.0, BlockType::Protected);
        let all_day = {
            let mut value = block(BlockId::new(), "Holiday", 0.0, 1440.0, BlockType::Event);
            value.is_all_day = true;
            value
        };
        let blocks = vec![b1, b2, protected, all_day];
        let mut done_task = task("Done task", Some(day()), None);
        done_task.completed_at = Some(at(0.0));
        let tasks = vec![
            task("Planned", Some(day()), Some(30)),
            done_task,
            task("Other day", Some(DateKey::new("2026-12-27").unwrap()), None),
        ];
        let goals = vec![goal];
        let snapshot = build_desktop_snapshot(base_input(&blocks, &tasks, &[], &goals));
        assert_eq!(snapshot.status, DesktopStatus::Idle);
        assert_eq!(snapshot.remaining_blocks.len(), 1);
        assert_eq!(snapshot.remaining_blocks[0].task_title, "Later block");
        assert_eq!(snapshot.remaining_blocks[0].goal_color.as_deref(), Some("green"));
        assert_eq!(snapshot.planned_tasks.len(), 1);
        assert_eq!(snapshot.planned_tasks[0].task_title, "Planned");
        assert!(snapshot.summary.is_none());
        assert_eq!(tray_title(&snapshot, at_ms(600.0), at_ms(600.0)), "");
        assert_eq!(tray_tooltip(&snapshot, at_ms(600.0), at_ms(600.0)), "Superfocus");
    }

    #[test]
    fn habit_stays_planned_when_completed_yesterday() {
        let mut habit = task("Run", Some(day()), None);
        habit.is_habit = true;
        habit.completion_dates = vec![DateKey::new("2026-12-25").unwrap()];
        habit.completed_at = Some(timestamp_for(&DateKey::new("2026-12-25").unwrap(), 600.0));
        let tasks = vec![habit];
        let snapshot = build_desktop_snapshot(base_input(&[], &tasks, &[], &[]));
        assert_eq!(snapshot.planned_tasks.len(), 1);
    }

    #[test]
    fn active_snapshot_describes_task_subtasks_schedule_and_pomodoro() {
        let goal = Goal {
            id: GoalId::new(),
            name: "Health".into(),
            kind: crate::domain::GoalKind::Season,
            color: "green".into(),
            icon: "flag".into(),
            archived: false,
            completed_at: None,
            order: 0,
            created_at: at(0.0),
        };
        let mut active_task = task("Deep work", None, Some(45));
        active_task.goal_id = Some(goal.id);
        active_task.notes = "Notes".into();
        let mut active_block = block(BlockId::new(), "Deep work block", 540.0, 660.0, BlockType::Task);
        active_block.task_id = Some(active_task.id);
        let other_block = block(BlockId::new(), "Other open block", 720.0, 780.0, BlockType::Task);
        let mut other_block = other_block;
        other_block.task_id = Some(active_task.id);
        let subtasks = vec![
            Subtask {
                id: SubtaskId::new(),
                task_id: active_task.id,
                title: "Sub A".into(),
                completed_at: None,
                block_id: None,
                order: 0,
            },
            Subtask {
                id: SubtaskId::new(),
                task_id: active_task.id,
                title: "Sub B".into(),
                completed_at: Some(at(0.0)),
                block_id: Some(active_block.id),
                order: 1,
            },
            Subtask {
                id: SubtaskId::new(),
                task_id: active_task.id,
                title: "Other block subtask".into(),
                completed_at: None,
                block_id: Some(BlockId::new()),
                order: 2,
            },
        ];
        let blocks = vec![active_block.clone(), other_block];
        let tasks = vec![active_task.clone()];
        let goals = vec![goal];
        let mut session = create_focus_session(CreateFocusSessionInput {
            block_id: Some(active_block.id),
            task_id: Some(active_task.id),
            pomodoro: Some(Pomodoro {
                work_minutes: 25,
                break_minutes: 5,
            }),
            planned_duration_ms: None,
            now: Some(at(540.0)),
            ..Default::default()
        });
        session.status = FocusSessionStatus::Active;
        let mut input = base_input(&blocks, &tasks, &subtasks, &goals);
        input.session = Some(&session);
        input.now_ms = at_ms(545.0);
        let snapshot = build_desktop_snapshot(input);
        assert_eq!(snapshot.status, DesktopStatus::Active);
        assert_eq!(snapshot.elapsed_ms, 5 * 60_000);
        assert_eq!(snapshot.planned_ms, Some(120 * 60_000));
        assert_eq!(snapshot.schedule_start_ms, Some(at_ms(540.0)));
        assert_eq!(snapshot.schedule_end_ms, Some(at_ms(660.0)));
        assert!(!snapshot.started_over_time);
        let info = snapshot.current_task.as_ref().expect("current task");
        assert_eq!(info.id, Some(active_task.id));
        assert_eq!(info.title, "Deep work");
        assert_eq!(info.goal_color.as_deref(), Some("green"));
        assert_eq!(info.subtasks.len(), 2);
        assert!(info.has_other_open_blocks);
        assert!(info.finishable);
        let pomodoro = snapshot.pomodoro.expect("pomodoro");
        assert_eq!(pomodoro.phase, crate::focus::PomodoroPhase::Work);
        assert_eq!(pomodoro.phase_remaining_ms, 20 * 60_000);
        assert!(pomodoro.counting);
        assert_eq!(snapshot.remaining_blocks.len(), 1);
        assert_eq!(tray_title(&snapshot, at_ms(545.0), at_ms(545.0)), " 20:00 · Deep work");
        assert_eq!(tray_tooltip(&snapshot, at_ms(545.0), at_ms(545.0)), "Deep work · 20:00");
    }

    #[test]
    fn block_ended_flags_after_end_unless_over_time_or_dismissed() {
        let active_block = block(BlockId::new(), "Deep work", 540.0, 600.0, BlockType::Task);
        let blocks = vec![active_block.clone()];
        let session = create_focus_session(CreateFocusSessionInput {
            block_id: Some(active_block.id),
            now: Some(at(540.0)),
            ..Default::default()
        });
        let mut input = base_input(&blocks, &[], &[], &[]);
        input.session = Some(&session);
        input.now_ms = at_ms(601.0);
        assert!(build_desktop_snapshot(input.clone()).block_ended);

        let mut dismissed = session.clone();
        dismissed.block_end_dismissed = true;
        let mut input = base_input(&blocks, &[], &[], &[]);
        input.session = Some(&dismissed);
        input.now_ms = at_ms(601.0);
        assert!(!build_desktop_snapshot(input).block_ended);

        let late = create_focus_session(CreateFocusSessionInput {
            block_id: Some(active_block.id),
            now: Some(at(610.0)),
            ..Default::default()
        });
        let mut input = base_input(&blocks, &[], &[], &[]);
        input.session = Some(&late);
        input.now_ms = at_ms(620.0);
        let snapshot = build_desktop_snapshot(input);
        assert!(snapshot.started_over_time);
        assert!(!snapshot.block_ended);
    }

    #[test]
    fn paused_session_freezes_elapsed_and_shows_resume_labels() {
        let mut session = create_focus_session(CreateFocusSessionInput {
            now: Some(at(600.0)),
            pomodoro: Some(Pomodoro {
                work_minutes: 25,
                break_minutes: 5,
            }),
            ..Default::default()
        });
        session.status = FocusSessionStatus::Paused;
        session.pauses.push(FocusPause {
            paused_at: at(605.0),
            resumed_at: None,
            reason: FocusPauseReason::Manual,
            break_ends_at: None,
        });
        let mut input = base_input(&[], &[], &[], &[]);
        input.session = Some(&session);
        input.now_ms = at_ms(610.0);
        let snapshot = build_desktop_snapshot(input);
        assert_eq!(snapshot.status, DesktopStatus::Paused);
        assert_eq!(snapshot.elapsed_ms, 5 * 60_000);
        assert_eq!(snapshot.paused_ms, 5 * 60_000);
        assert_eq!(snapshot.distraction_paused_ms, 5 * 60_000);
        assert_eq!(displayed_elapsed_ms(&snapshot, at_ms(620.0), at_ms(610.0)), 5 * 60_000);
        assert_eq!(resume_label(&snapshot), "Resume");
        let clock = focus_clock(&snapshot, at_ms(620.0), at_ms(610.0));
        assert_eq!(clock.clock, "20:00");
        assert_eq!(clock.elapsed_ms, 5 * 60_000);
        assert!(!clock.is_break);
    }

    #[test]
    fn break_and_overtime_clock_labels() {
        let mut on_break = create_focus_session(CreateFocusSessionInput {
            now: Some(at(600.0)),
            pomodoro: Some(Pomodoro {
                work_minutes: 25,
                break_minutes: 5,
            }),
            ..Default::default()
        });
        on_break.status = FocusSessionStatus::Paused;
        on_break.pauses.push(FocusPause {
            paused_at: at(625.0),
            resumed_at: None,
            reason: FocusPauseReason::Break,
            break_ends_at: Some(at(630.0)),
        });
        let mut input = base_input(&[], &[], &[], &[]);
        input.session = Some(&on_break);
        input.now_ms = at_ms(627.0);
        let snapshot = build_desktop_snapshot(input);
        assert_eq!(resume_label(&snapshot), "Skip break");
        let clock = focus_clock(&snapshot, at_ms(627.0), at_ms(627.0));
        assert!(clock.is_break);
        assert_eq!(clock.clock, "03:00");
        assert_eq!(tray_clock(&snapshot, at_ms(628.0), at_ms(627.0)), "02:00");

        let mut overtime = on_break.clone();
        overtime.pauses[0].break_ends_at = Some(at(625.0));
        let mut input = base_input(&[], &[], &[], &[]);
        input.session = Some(&overtime);
        input.now_ms = at_ms(628.0);
        let snapshot = build_desktop_snapshot(input);
        assert_eq!(resume_label(&snapshot), "Back to focus");
        assert_eq!(tray_clock(&snapshot, at_ms(628.0), at_ms(628.0)), "+03:00");
        let clock = focus_clock(&snapshot, at_ms(628.0), at_ms(628.0));
        assert!(clock.is_overtime);
        assert_eq!(clock.clock, "+03:00");
        assert_eq!(clock.progress, 1.0);
    }

    #[test]
    fn builds_summary_for_ended_undismissed_session() {
        let mut active_task = task("Deep work", None, Some(30));
        active_task.notes = "Notes".into();
        let active_block = block(BlockId::new(), "Deep work", 540.0, 600.0, BlockType::Task);
        let blocks = vec![active_block.clone()];
        let tasks = vec![active_task.clone()];
        let mut ended = create_focus_session(CreateFocusSessionInput {
            block_id: Some(active_block.id),
            task_id: Some(active_task.id),
            planned_duration_ms: Some(60 * 60_000),
            now: Some(at(540.0)),
            ..Default::default()
        });
        ended.status = FocusSessionStatus::Ended;
        ended.ended_at = Some(at(600.0));
        ended.actual_focus_duration_ms = Some(50 * 60_000);
        ended.focus_quality = Some(83);
        let mut input = base_input(&blocks, &tasks, &[], &[]);
        input.summary_session = Some(&ended);
        let snapshot = build_desktop_snapshot(input);
        let summary = snapshot.summary.expect("summary");
        assert_eq!(summary.session_id, ended.id);
        assert_eq!(summary.label, "Deep work");
        assert_eq!(summary.focused_ms, 50 * 60_000);
        assert_eq!(summary.quality, 83);
        assert_eq!(summary.quality_copy, "Solid focus with a few distractions");
        assert_eq!(summary.task_title.as_deref(), Some("Deep work"));
        assert!(summary.finishable);
        assert_eq!(snapshot.summary_owner, Some(SummaryOwner::Main));

        let mut dismissed = ended.clone();
        dismissed.summary_dismissed_at = Some(at(601.0));
        let mut input = base_input(&blocks, &tasks, &[], &[]);
        input.summary_session = Some(&dismissed);
        assert!(build_desktop_snapshot(input).summary.is_none());
    }

    #[test]
    fn tray_title_caps_task_names_and_ticks_elapsed() {
        assert_eq!(truncate_tray_title("A very long task title that keeps going", 22), "A very long task titl…");
        let session = create_focus_session(CreateFocusSessionInput {
            now: Some(at(600.0)),
            ..Default::default()
        });
        let mut input = base_input(&[], &[], &[], &[]);
        input.session = Some(&session);
        input.now_ms = at_ms(600.0);
        let snapshot = build_desktop_snapshot(input);
        assert_eq!(tray_clock(&snapshot, at_ms(600.0), at_ms(600.0)), "00:00");
        assert_eq!(tray_clock(&snapshot, at_ms(601.0), at_ms(600.0)), "01:00");
        assert_eq!(displayed_elapsed_ms(&snapshot, at_ms(600.0) + 5_000, at_ms(600.0)), 5_000);
    }

    #[test]
    fn tray_menu_offers_focus_on_add_task_reminders_pomodoro_and_quit() {
        let mut block_item = block(BlockId::new(), "Deep work", 700.0, 760.0, BlockType::Task);
        block_item.title = "Deep work".into();
        let blocks = vec![block_item];
        let tasks = vec![task("Planned", Some(day()), None)];
        let snapshot = build_desktop_snapshot(base_input(&blocks, &tasks, &[], &[]));
        let state = TrayMenuState {
            pomodoro: PomodoroPreference {
                enabled: true,
                work_minutes: 50,
                break_minutes: 10,
            },
            block_reminders: true,
            auto_show_widget: true,
            widget_mini: true,
            widget_visible: false,
            app_name: "Superfocus".into(),
            version: "1.11.2".into(),
            is_mac: true,
        };
        let menu = build_tray_menu_template(&snapshot, &state);
        let ids: Vec<String> = menu.iter().filter_map(|item| item.id().map(str::to_string)).collect();
        assert!(ids.contains(&"focus-on".to_string()));
        assert!(ids.contains(&"add-task".to_string()));
        assert!(ids.contains(&"block-reminders".to_string()));
        assert!(ids.contains(&"pomodoro".to_string()));
        assert!(ids.contains(&"auto-show".to_string()));
        assert!(ids.contains(&"widget-mini".to_string()));
        assert!(ids.contains(&"toggle-widget".to_string()));
        assert!(ids.contains(&"open-main".to_string()));
        assert!(ids.contains(&"quit".to_string()));
        let add = find_tray_menu_item(&menu, "add-task").unwrap();
        match add {
            TrayMenuItem::Item { accelerator, command, .. } => {
                assert_eq!(accelerator.as_deref(), Some("CommandOrControl+Shift+A"));
                assert_eq!(command, &Some(DesktopCommand::OpenSpotlight { mode: SpotlightMode::Task }));
            }
            _ => panic!("expected item"),
        }
        let focus_on = find_tray_menu_item(&menu, "focus-on").unwrap();
        match focus_on {
            TrayMenuItem::Submenu { items, .. } => assert_eq!(items.len(), 2),
            _ => panic!("expected submenu"),
        }
        let pomodoro = find_tray_menu_item(&menu, "pomodoro-50-10").unwrap();
        assert!(matches!(pomodoro, TrayMenuItem::Radio { checked: true, .. }));
        assert!(matches!(
            find_tray_menu_item(&menu, "widget-mini").unwrap(),
            TrayMenuItem::Checkbox { checked: true, .. }
        ));
        assert_eq!(
            find_tray_menu_item(&menu, "toggle-widget").unwrap().label(),
            "Show floating timer for this session"
        );
    }

    #[test]
    fn tray_menu_shows_pause_finish_and_skip_break_while_running() {
        let session = create_focus_session(CreateFocusSessionInput {
            now: Some(at(600.0)),
            pomodoro: Some(Pomodoro {
                work_minutes: 25,
                break_minutes: 5,
            }),
            ..Default::default()
        });
        let mut input = base_input(&[], &[], &[], &[]);
        input.session = Some(&session);
        input.now_ms = at_ms(600.0);
        let snapshot = build_desktop_snapshot(input);
        let state = TrayMenuState {
            pomodoro: PomodoroPreference {
                enabled: true,
                work_minutes: 25,
                break_minutes: 5,
            },
            block_reminders: true,
            auto_show_widget: true,
            widget_mini: true,
            widget_visible: true,
            app_name: "Superfocus".into(),
            version: "1.11.2".into(),
            is_mac: true,
        };
        let menu = build_tray_menu_template(&snapshot, &state);
        let ids: Vec<String> = menu.iter().filter_map(|item| item.id().map(str::to_string)).collect();
        assert!(ids.contains(&"pause".to_string()));
        assert!(ids.contains(&"finish".to_string()));
        assert!(!ids.contains(&"focus-on".to_string()));
        assert_eq!(
            find_tray_menu_item(&menu, "toggle-widget").unwrap().label(),
            "Hide floating timer for this session"
        );
        assert!(matches!(
            find_tray_menu_item(&menu, "pomodoro-25-5").unwrap(),
            TrayMenuItem::Radio { checked: true, .. }
        ));
        // Custom preset.
        let mut custom_state = state.clone();
        custom_state.pomodoro = PomodoroPreference {
            enabled: true,
            work_minutes: 30,
            break_minutes: 7,
        };
        let menu = build_tray_menu_template(&snapshot, &custom_state);
        assert!(matches!(
            find_tray_menu_item(&menu, "pomodoro-custom-30-7").unwrap(),
            TrayMenuItem::Radio { checked: true, .. }
        ));
    }

    #[test]
    fn geometry_helpers_match_the_original() {
        assert_eq!(clamp_widget_width(100.0, 320.0), 320.0);
        assert_eq!(clamp_widget_width(900.0, 320.0), 600.0);
        assert_eq!(clamp_widget_width(420.4, 320.0), 420.0);
        let work = Rect {
            x: 0.0,
            y: 0.0,
            width: 1440.0,
            height: 900.0,
        };
        let default_pos = default_widget_position(work, 320.0);
        assert_eq!(default_pos, Point { x: 1096.0, y: 24.0 });
        let fit = fit_on_screen(
            Rect {
                x: -50.0,
                y: 850.0,
                width: 320.0,
                height: 100.0,
            },
            work,
        );
        assert_eq!((fit.x, fit.y), (0.0, 800.0));
        assert_eq!(fit.room_below, 0.0);
        let bounds = Rect {
            x: 1096.0,
            y: 24.0,
            width: 320.0,
            height: 96.0,
        };
        assert!(is_point_in_hover_zone(Point { x: 1110.0, y: 42.0 }, bounds, false));
        assert!(!is_point_in_hover_zone(Point { x: 1100.0, y: 30.0 }, bounds, false));
        assert!(!is_point_in_hover_zone(Point { x: 1200.0, y: 100.0 }, bounds, false));
        assert!(is_point_in_hover_zone(Point { x: 1200.0, y: 100.0 }, bounds, true));
        let timer = Rect {
            x: 1096.0,
            y: 24.0,
            width: 320.0,
            height: 200.0,
        };
        let reminder = reminder_window_position(work, 380.0, 96.0, Some(timer));
        assert_eq!(reminder, Point { x: 1036.0, y: 234.0 });
        let no_overlap = reminder_window_position(work, 380.0, 96.0, None);
        assert_eq!(no_overlap, Point { x: 1036.0, y: 24.0 });
        assert_eq!(spotlight_position(work, 480.0), Point { x: 480.0, y: 216.0 });
        assert_eq!(spotlight_max_height(work), 648.0);
        assert_eq!(clamp_spotlight_height(20.0, 648.0), 88.0);
        assert_eq!(clamp_spotlight_height(900.0, 648.0), 648.0);
        assert_eq!(clamp_spotlight_width(600.0, Some(SpotlightMode::Task)), 480.0);
        assert_eq!(clamp_spotlight_width(720.0, Some(SpotlightMode::Coach)), 720.0);
        assert_eq!(clamp_spotlight_width(200.0, Some(SpotlightMode::Coach)), 480.0);
        assert_eq!(clamp_reminder_size(500.0, 40.0), (380.0, 96.0));
    }

    #[test]
    fn shortcuts_match_platform_defaults_and_report_failures() {
        let mac = default_shortcuts(true);
        assert_eq!(mac.new_task, "CommandOrControl+Shift+A");
        assert_eq!(mac.new_journal_entry, "CommandOrControl+Shift+J");
        assert_eq!(mac.ask_coach, "CommandOrControl+Control+C");
        assert_eq!(mac.toggle_widget, "CommandOrControl+Shift+F");
        assert_eq!(mac.show_main, "CommandOrControl+Shift+S");
        let other = default_shortcuts(false);
        assert_eq!(other.ask_coach, "Alt+Shift+C");
        assert_eq!(shortcut_label(ShortcutAction::NewTask), "Quick-schedule spotlight");
        assert_eq!(shortcut_label(ShortcutAction::AskCoach), "Ask-coach");

        struct FakeRegistrar {
            seen: Vec<(String, ShortcutAction)>,
            fail_on: Option<String>,
        }
        impl ShortcutRegistrar for FakeRegistrar {
            fn register(&mut self, accelerator: &str, action: ShortcutAction) -> bool {
                self.seen.push((accelerator.to_string(), action));
                self.fail_on.as_deref() != Some(accelerator)
            }
        }
        let mut registrar = FakeRegistrar {
            seen: Vec::new(),
            fail_on: Some("CommandOrControl+Shift+F".to_string()),
        };
        let results = register_shortcuts(&mut registrar, &mac);
        assert_eq!(registrar.seen.len(), 5);
        let failed: Vec<_> = results.iter().filter(|(_, ok)| !ok).map(|(action, _)| *action).collect();
        assert_eq!(failed, vec![ShortcutAction::ToggleWidget]);
        assert!(results.iter().any(|(action, ok)| *action == ShortcutAction::NewTask && *ok));
    }

    #[test]
    fn spotlight_day_blocks_skip_completed_protected_and_archived() {
        let goal = Goal {
            id: GoalId::new(),
            name: "Archived".into(),
            kind: crate::domain::GoalKind::Season,
            color: "gray".into(),
            icon: "flag".into(),
            archived: true,
            completed_at: None,
            order: 0,
            created_at: at(0.0),
        };
        let mut archived_block = block(BlockId::new(), "Archived block", 600.0, 660.0, BlockType::Task);
        archived_block.goal_id = Some(goal.id);
        let open = block(BlockId::new(), "Open block", 600.0, 660.0, BlockType::Task);
        let protected = block(BlockId::new(), "Protected", 600.0, 660.0, BlockType::Protected);
        let blocks = vec![archived_block, open.clone(), protected];
        let goals = vec![goal];
        let day_blocks = build_spotlight_day_blocks(&blocks, &goals, &day());
        assert_eq!(day_blocks.len(), 1);
        assert_eq!(day_blocks[0].id, open.id);
        assert_eq!(build_spotlight_goals(&goals).len(), 1);
    }
}
