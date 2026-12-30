//! Focus timer and pomodoro math (port of `packages/core/src/focus.ts`).

use crate::date::{add_days, date_key_of_timestamp};
use crate::domain::{
    Block, DateKey, FocusPause, FocusPauseReason, FocusSession, FocusSessionStatus, Pomodoro, Task,
    Timestamp,
};
use crate::ids::{BlockId, FocusSessionId, TaskId};

pub const MS_PER_SECOND: i64 = 1_000;
pub const MS_PER_MINUTE: i64 = 60_000;

pub const POMODORO_PRESETS: [Pomodoro; 3] = [
    Pomodoro {
        work_minutes: 25,
        break_minutes: 5,
    },
    Pomodoro {
        work_minutes: 50,
        break_minutes: 10,
    },
    Pomodoro {
        work_minutes: 90,
        break_minutes: 15,
    },
];

pub fn is_pomodoro_preset(cycle: &Pomodoro) -> bool {
    POMODORO_PRESETS
        .iter()
        .any(|preset| preset.work_minutes == cycle.work_minutes && preset.break_minutes == cycle.break_minutes)
}

pub fn format_clock(ms: i64) -> String {
    let total = (ms.max(0) / MS_PER_SECOND).max(0);
    let hours = total / 3600;
    let minutes = (total % 3600) / 60;
    let seconds = total % 60;
    if hours > 0 {
        format!("{hours}:{minutes:02}:{seconds:02}")
    } else {
        format!("{minutes:02}:{seconds:02}")
    }
}

pub fn format_duration_ms(ms: i64) -> String {
    if ms <= 0 {
        return "0m".to_string();
    }
    let minutes = ms / MS_PER_MINUTE;
    let hours = minutes / 60;
    let mins = minutes % 60;
    if hours > 0 && mins > 0 {
        format!("{hours}h {mins}m")
    } else if hours > 0 {
        format!("{hours}h")
    } else {
        format!("{mins}m")
    }
}

pub fn is_session_running(status: FocusSessionStatus) -> bool {
    matches!(status, FocusSessionStatus::Active | FocusSessionStatus::Paused)
}

pub fn open_pause_index(session: &FocusSession) -> Option<usize> {
    session.pauses.iter().rposition(|pause| pause.resumed_at.is_none())
}

pub fn open_pause_of(session: &FocusSession) -> Option<&FocusPause> {
    open_pause_index(session).map(|index| &session.pauses[index])
}

pub fn total_paused_ms(session: &FocusSession, now_ms: i64) -> i64 {
    let mut total = 0;
    for pause in &session.pauses {
        let from = pause.paused_at.to_millis();
        let to = pause.resumed_at.as_ref().map_or(now_ms, Timestamp::to_millis);
        if to > from {
            total += to - from;
        }
    }
    total
}

pub fn distraction_paused_ms(session: &FocusSession, now_ms: i64) -> i64 {
    let mut total = 0;
    for pause in &session.pauses {
        if pause.reason == FocusPauseReason::Break {
            continue;
        }
        let from = pause.paused_at.to_millis();
        let to = pause.resumed_at.as_ref().map_or(now_ms, Timestamp::to_millis);
        if to > from {
            total += to - from;
        }
    }
    total
}

pub fn focused_ms_from_session(session: &FocusSession, now_ms: i64) -> i64 {
    let started_at_ms = session.started_at.to_millis();
    let elapsed = now_ms - started_at_ms;
    let mut current_pause_ms = 0;
    if session.status == FocusSessionStatus::Paused {
        if let Some(open) = open_pause_of(session) {
            current_pause_ms = (now_ms - open.paused_at.to_millis()).max(0);
        }
    }
    let resumed_paused_ms: i64 = session
        .pauses
        .iter()
        .filter_map(|pause| {
            let resumed = pause.resumed_at.as_ref()?;
            let from = pause.paused_at.to_millis();
            let to = resumed.to_millis();
            (to > from).then_some(to - from)
        })
        .sum();
    (elapsed - resumed_paused_ms - current_pause_ms + session.duration_offset_ms).max(0)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PomodoroPhase {
    Work,
    Break,
    Overtime,
}

impl PomodoroPhase {
    pub fn as_str(self) -> &'static str {
        match self {
            PomodoroPhase::Work => "work",
            PomodoroPhase::Break => "break",
            PomodoroPhase::Overtime => "overtime",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PomodoroPhaseState {
    pub phase: PomodoroPhase,
    pub phase_remaining_ms: i64,
    pub overtime_ms: i64,
    pub cycle: u32,
}

pub fn pomodoro_phase(
    start_time: &Timestamp,
    pauses: &[FocusPause],
    pomodoro: Pomodoro,
    status: FocusSessionStatus,
    now: i64,
) -> PomodoroPhaseState {
    let breaks: Vec<&FocusPause> = pauses
        .iter()
        .filter(|pause| pause.reason == FocusPauseReason::Break)
        .collect();
    let open_pause = pauses.iter().rev().find(|pause| pause.resumed_at.is_none());

    if status == FocusSessionStatus::Paused {
        if let Some(open) = open_pause.filter(|pause| pause.reason == FocusPauseReason::Break) {
            if let Some(ends_at) = &open.break_ends_at {
                let remaining_ms = ends_at.to_millis() - now;
                return PomodoroPhaseState {
                    phase: if remaining_ms > 0 {
                        PomodoroPhase::Break
                    } else {
                        PomodoroPhase::Overtime
                    },
                    phase_remaining_ms: remaining_ms.max(0),
                    overtime_ms: (-remaining_ms).max(0),
                    cycle: breaks.len() as u32,
                };
            }
        }
    }

    let last_break = breaks.last().copied();
    let work_start_ms = last_break
        .and_then(|pause| pause.resumed_at.as_ref())
        .map_or_else(|| start_time.to_millis(), Timestamp::to_millis);
    let work_end_ms = open_pause.map_or(now, |pause| pause.paused_at.to_millis());
    let mut paused_ms = 0;
    for pause in pauses {
        let Some(resumed) = &pause.resumed_at else {
            continue;
        };
        let from = pause.paused_at.to_millis().max(work_start_ms);
        let to = resumed.to_millis().min(work_end_ms);
        if to > from {
            paused_ms += to - from;
        }
    }
    let worked_ms = (work_end_ms - work_start_ms - paused_ms).max(0);
    PomodoroPhaseState {
        phase: PomodoroPhase::Work,
        phase_remaining_ms: (pomodoro.work_minutes as i64 * MS_PER_MINUTE - worked_ms).max(0),
        overtime_ms: 0,
        cycle: breaks.len() as u32 + 1,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DesktopPomodoroState {
    pub phase: PomodoroPhase,
    pub phase_remaining_ms: i64,
    pub overtime_ms: i64,
    pub cycle: u32,
    pub phase_total_ms: i64,
    pub counting: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DesktopStatus {
    Idle,
    Active,
    Paused,
}

impl DesktopStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            DesktopStatus::Idle => "idle",
            DesktopStatus::Active => "active",
            DesktopStatus::Paused => "paused",
        }
    }
}

pub fn to_desktop_status(status: Option<FocusSessionStatus>) -> DesktopStatus {
    match status {
        Some(FocusSessionStatus::Active) => DesktopStatus::Active,
        Some(FocusSessionStatus::Paused) => DesktopStatus::Paused,
        _ => DesktopStatus::Idle,
    }
}

pub fn desktop_pomodoro(
    session: &FocusSession,
    pomodoro: Pomodoro,
    status: DesktopStatus,
    now_ms: i64,
) -> DesktopPomodoroState {
    let state = pomodoro_phase(
        &session.started_at,
        &session.pauses,
        pomodoro,
        session.status,
        now_ms,
    );
    let phase_minutes = match state.phase {
        PomodoroPhase::Work => pomodoro.work_minutes,
        _ => pomodoro.break_minutes,
    };
    DesktopPomodoroState {
        phase: state.phase,
        phase_remaining_ms: state.phase_remaining_ms,
        overtime_ms: state.overtime_ms,
        cycle: state.cycle,
        phase_total_ms: phase_minutes as i64 * MS_PER_MINUTE,
        counting: status == DesktopStatus::Active || state.phase != PomodoroPhase::Work,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FocusQualityBand {
    LockedIn,
    Solid,
    InAndOut,
    Tough,
}

pub fn focus_quality_band(score: u32) -> FocusQualityBand {
    if score >= 90 {
        FocusQualityBand::LockedIn
    } else if score >= 70 {
        FocusQualityBand::Solid
    } else if score >= 50 {
        FocusQualityBand::InAndOut
    } else {
        FocusQualityBand::Tough
    }
}

pub fn focus_quality_copy(score: u32) -> &'static str {
    match focus_quality_band(score) {
        FocusQualityBand::LockedIn => "Locked in. Great session",
        FocusQualityBand::Solid => "Solid focus with a few distractions",
        FocusQualityBand::InAndOut => "In and out of focus",
        FocusQualityBand::Tough => "Tough one. The distractions won today",
    }
}

pub fn compute_focus_quality(focused_ms: i64, planned_ms: Option<u64>, paused_ms: i64) -> u32 {
    let focused = focused_ms.max(0);
    if focused <= 0 {
        return 0;
    }
    let paused = paused_ms.max(0);
    let planned = planned_ms.filter(|value| *value > 0).map_or(0, |value| value as i64);
    let numerator = if planned > 0 { focused.min(planned) } else { focused };
    let denominator = if planned > 0 { planned + paused } else { focused + paused };
    if denominator <= 0 {
        return 0;
    }
    ((100 * numerator) as f64 / denominator as f64).round().clamp(0.0, 100.0) as u32
}

pub fn session_focus_quality(session: &FocusSession, now_ms: i64) -> u32 {
    if let Some(quality) = session.focus_quality {
        return quality as u32;
    }
    let focused_ms = session
        .actual_focus_duration_ms
        .map_or_else(|| focused_ms_from_session(session, now_ms), |ms| ms as i64);
    let paused_ms = distraction_paused_ms(session, now_ms);
    compute_focus_quality(focused_ms, session.planned_duration_ms, paused_ms)
}

#[derive(Clone, Debug, Default)]
pub struct CreateFocusSessionInput {
    pub block_id: Option<BlockId>,
    pub task_id: Option<TaskId>,
    pub pomodoro: Option<Pomodoro>,
    pub planned_duration_ms: Option<u64>,
    pub occurrence_date: Option<DateKey>,
    pub now: Option<Timestamp>,
}

pub fn create_focus_session(input: CreateFocusSessionInput) -> FocusSession {
    let now = input.now.unwrap_or_else(Timestamp::now);
    let planned = input
        .planned_duration_ms
        .filter(|value| *value > 0)
        .map(|value| value as u64);
    FocusSession {
        id: FocusSessionId::new(),
        block_id: input.block_id,
        task_id: input.task_id,
        status: FocusSessionStatus::Active,
        started_at: now,
        planned_duration_ms: planned,
        pauses: Vec::new(),
        ended_at: None,
        actual_focus_duration_ms: None,
        pomodoro: input.pomodoro,
        duration_offset_ms: 0,
        focus_quality: None,
        label: None,
        assessment: None,
        energy_rating: None,
        reflection: None,
        task_finished: None,
        summary_dismissed_at: None,
        block_end_dismissed: false,
        occurrence_date: input.occurrence_date,
    }
}

pub fn pause_focus_session(session: &FocusSession, now: &Timestamp) -> FocusSession {
    if session.status != FocusSessionStatus::Active {
        return session.clone();
    }
    let pause = FocusPause {
        paused_at: now.clone(),
        resumed_at: None,
        reason: FocusPauseReason::Manual,
        break_ends_at: None,
    };
    let mut next = session.clone();
    next.status = FocusSessionStatus::Paused;
    next.pauses.push(pause);
    next
}

pub fn resume_focus_session(session: &FocusSession, now: &Timestamp) -> FocusSession {
    if session.status != FocusSessionStatus::Paused {
        return session.clone();
    }
    let Some(index) = open_pause_index(session) else {
        let mut next = session.clone();
        next.status = FocusSessionStatus::Active;
        return next;
    };
    let mut next = session.clone();
    next.status = FocusSessionStatus::Active;
    next.pauses[index].resumed_at = Some(now.clone());
    next
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FocusTransition {
    BreakStarted,
}

pub fn apply_auto_break(
    session: &FocusSession,
    now: &Timestamp,
) -> (FocusSession, Option<FocusTransition>) {
    if session.status != FocusSessionStatus::Active {
        return (session.clone(), None);
    }
    let Some(pomodoro) = session.pomodoro else {
        return (session.clone(), None);
    };
    let now_ms = now.to_millis();
    let state = pomodoro_phase(&session.started_at, &session.pauses, pomodoro, session.status, now_ms);
    if state.phase != PomodoroPhase::Work || state.phase_remaining_ms > 0 {
        return (session.clone(), None);
    }
    let breaks: Vec<&FocusPause> = session
        .pauses
        .iter()
        .filter(|pause| pause.reason == FocusPauseReason::Break)
        .collect();
    let last_break = breaks.last().copied();
    let work_start_ms = last_break
        .and_then(|pause| pause.resumed_at.as_ref())
        .map_or_else(|| session.started_at.to_millis(), Timestamp::to_millis);
    let work_end_ms = open_pause_of(session).map_or(now_ms, |pause| pause.paused_at.to_millis());
    let mut paused_in_stretch_ms = 0;
    for pause in &session.pauses {
        let Some(resumed) = &pause.resumed_at else {
            continue;
        };
        let from = pause.paused_at.to_millis().max(work_start_ms);
        let to = resumed.to_millis().min(work_end_ms);
        if to > from {
            paused_in_stretch_ms += to - from;
        }
    }
    let work_end_at_ms = now_ms.min(
        work_start_ms + paused_in_stretch_ms + pomodoro.work_minutes as i64 * MS_PER_MINUTE,
    );
    let break_ends_at = Timestamp::from_millis(work_end_at_ms + pomodoro.break_minutes as i64 * MS_PER_MINUTE);
    let pause = FocusPause {
        paused_at: Timestamp::from_millis(work_end_at_ms),
        resumed_at: None,
        reason: FocusPauseReason::Break,
        break_ends_at: Some(break_ends_at),
    };
    let mut next = session.clone();
    next.status = FocusSessionStatus::Paused;
    next.pauses.push(pause);
    (next, Some(FocusTransition::BreakStarted))
}

pub fn break_chime_key(session: Option<&FocusSession>, now_ms: i64) -> Option<String> {
    let session = session?;
    if session.status != FocusSessionStatus::Paused {
        return None;
    }
    let open = open_pause_of(session)?;
    if open.reason != FocusPauseReason::Break {
        return None;
    }
    let ends_at = open.break_ends_at.as_ref()?;
    if ends_at.to_millis() <= now_ms {
        Some(open.paused_at.as_str().to_string())
    } else {
        None
    }
}

pub fn update_block_times_for_session(
    block: &Block,
    started_at: &Timestamp,
    actual_focus_duration_ms: Option<u64>,
) -> Block {
    let duration = actual_focus_duration_ms.unwrap_or(0) as i64;
    if duration <= 0 {
        return block.clone();
    }
    let start_ms = started_at.to_millis();
    Block {
        start_time: Timestamp::from_millis(start_ms),
        end_time: Timestamp::from_millis(start_ms + duration),
        ..block.clone()
    }
}

#[derive(Clone, Debug, Default)]
pub struct FinishFocusSessionInput {
    pub now: Option<Timestamp>,
    pub label: Option<String>,
    pub block: Option<Block>,
    pub update_block_times: Option<bool>,
}

#[derive(Clone, Debug)]
pub struct FinishFocusSessionResult {
    pub session: FocusSession,
    pub block: Option<Block>,
}

pub fn finish_focus_session(session: &FocusSession, input: FinishFocusSessionInput) -> FinishFocusSessionResult {
    if session.status == FocusSessionStatus::Ended {
        return FinishFocusSessionResult {
            session: session.clone(),
            block: input.block,
        };
    }
    let now = input.now.unwrap_or_else(Timestamp::now);
    let now_ms = now.to_millis();
    let actual_focus_duration_ms = focused_ms_from_session(session, now_ms).max(0) as u64;
    let pauses: Vec<FocusPause> = session
        .pauses
        .iter()
        .map(|pause| {
            if pause.resumed_at.is_some() {
                pause.clone()
            } else {
                FocusPause {
                    resumed_at: Some(now.clone()),
                    ..pause.clone()
                }
            }
        })
        .collect();
    let mut with_pauses = session.clone();
    with_pauses.pauses = pauses;
    let paused_ms = distraction_paused_ms(&with_pauses, now_ms);
    let focus_quality = compute_focus_quality(
        actual_focus_duration_ms as i64,
        session.planned_duration_ms,
        paused_ms,
    );
    let ended = FocusSession {
        status: FocusSessionStatus::Ended,
        pauses: with_pauses.pauses,
        ended_at: Some(now),
        actual_focus_duration_ms: Some(actual_focus_duration_ms),
        focus_quality: Some(focus_quality as u8),
        label: input.label.or_else(|| session.label.clone()),
        ..session.clone()
    };
    let block = input.block.map(|block| {
        let completed = Block {
            is_completed: true,
            ..block
        };
        if input.update_block_times == Some(false) {
            completed
        } else {
            update_block_times_for_session(&completed, &ended.started_at, ended.actual_focus_duration_ms)
        }
    });
    FinishFocusSessionResult { session: ended, block }
}

pub fn session_label(block: Option<&Block>, task: Option<&Task>) -> String {
    task.map(|task| task.title.clone())
        .or_else(|| block.map(|block| block.title.clone()))
        .unwrap_or_else(|| "Focus session".to_string())
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FocusDayTotal {
    pub date_key: DateKey,
    pub focused_ms: i64,
    pub sessions: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct FocusHistorySummary {
    pub today_ms: i64,
    pub today_sessions: u32,
    pub total_ms: i64,
    pub total_sessions: u32,
    pub average_quality: Option<u32>,
    pub days: Vec<FocusDayTotal>,
}

pub fn sort_focus_sessions(sessions: &[FocusSession]) -> Vec<FocusSession> {
    let mut sorted = sessions.to_vec();
    sorted.sort_by(|a, b| {
        b.started_at
            .as_str()
            .cmp(a.started_at.as_str())
            .then_with(|| {
                b.ended_at
                    .as_ref()
                    .map_or("", |value| value.as_str())
                    .cmp(a.ended_at.as_ref().map_or("", |value| value.as_str()))
            })
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    sorted
}

pub fn focus_history(sessions: &[FocusSession], today_key: &DateKey, days: usize) -> FocusHistorySummary {
    let mut totals: std::collections::HashMap<DateKey, (i64, u32)> = std::collections::HashMap::new();
    let mut total_ms = 0i64;
    let mut quality_sum = 0u32;
    let mut quality_count = 0u32;
    let mut ended_count = 0u32;
    for session in sessions {
        if session.status != FocusSessionStatus::Ended {
            continue;
        }
        let Some(ended_at) = &session.ended_at else {
            continue;
        };
        ended_count += 1;
        let ms = session.actual_focus_duration_ms.unwrap_or(0) as i64;
        let key = date_key_of_timestamp(ended_at);
        let entry = totals.entry(key).or_insert((0, 0));
        entry.0 += ms;
        entry.1 += 1;
        total_ms += ms;
        if let Some(quality) = session.focus_quality {
            quality_sum += quality as u32;
            quality_count += 1;
        }
    }
    let mut day_list = Vec::new();
    for offset in (0..days).rev() {
        let key = add_days(today_key, -(offset as i64));
        let entry = totals.get(&key);
        day_list.push(FocusDayTotal {
            date_key: key,
            focused_ms: entry.map_or(0, |value| value.0),
            sessions: entry.map_or(0, |value| value.1),
        });
    }
    let today = totals.get(today_key);
    FocusHistorySummary {
        today_ms: today.map_or(0, |value| value.0),
        today_sessions: today.map_or(0, |value| value.1),
        total_ms,
        total_sessions: ended_count,
        average_quality: if quality_count > 0 {
            Some(((quality_sum as f64) / (quality_count as f64)).round() as u32)
        } else {
            None
        },
        days: day_list,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::BlockType;
    use crate::ids::BlockId;

    fn day() -> DateKey {
        DateKey::new("2026-12-26").unwrap()
    }

    fn t0() -> Timestamp {
        crate::date::timestamp_for(&day(), 10.0 * 60.0)
    }

    fn at(minutes: i64, seconds: i64) -> Timestamp {
        Timestamp::from_millis(t0().to_millis() + minutes * MS_PER_MINUTE + seconds * MS_PER_SECOND)
    }

    fn at_ms(minutes: i64, seconds: i64) -> i64 {
        t0().to_millis() + minutes * MS_PER_MINUTE + seconds * MS_PER_SECOND
    }

    fn session() -> FocusSession {
        create_focus_session(CreateFocusSessionInput {
            now: Some(t0()),
            ..Default::default()
        })
    }

    fn block() -> Block {
        Block {
            id: BlockId::new(),
            title: "Deep work".into(),
            notes: String::new(),
            block_type: BlockType::Task,
            start_time: t0(),
            end_time: at(60, 0),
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
            source: Default::default(),
            external_id: None,
        }
    }

    #[test]
    fn formats_clock_and_duration() {
        assert_eq!(format_clock(0), "00:00");
        assert_eq!(format_clock(59_999), "00:59");
        assert_eq!(format_clock(60_000), "01:00");
        assert_eq!(format_clock(25 * 60_000), "25:00");
        assert_eq!(format_clock(59 * 60_000 + 59_000), "59:59");
        assert_eq!(format_clock(60 * 60_000), "1:00:00");
        assert_eq!(format_clock(90 * 60_000 + 5_000), "1:30:05");
        assert_eq!(format_clock(10 * 60 * 60_000), "10:00:00");
        assert_eq!(format_clock(-5_000), "00:00");
        assert_eq!(format_duration_ms(0), "0m");
        assert_eq!(format_duration_ms(30_000), "0m");
        assert_eq!(format_duration_ms(60_000), "1m");
        assert_eq!(format_duration_ms(45 * 60_000), "45m");
        assert_eq!(format_duration_ms(60 * 60_000), "1h");
        assert_eq!(format_duration_ms(90 * 60_000), "1h 30m");
        assert_eq!(format_duration_ms(125 * 60_000), "2h 5m");
    }

    #[test]
    fn focused_ms_subtracts_pauses_and_adds_offset() {
        let active = session();
        assert_eq!(focused_ms_from_session(&active, at_ms(10, 0)), 10 * 60_000);

        let mut paused_done = session();
        paused_done.pauses.push(FocusPause {
            paused_at: at(5, 0),
            resumed_at: Some(at(8, 0)),
            reason: FocusPauseReason::Manual,
            break_ends_at: None,
        });
        assert_eq!(focused_ms_from_session(&paused_done, at_ms(10, 0)), 7 * 60_000);

        let mut paused = session();
        paused.status = FocusSessionStatus::Paused;
        paused.pauses.push(FocusPause {
            paused_at: at(5, 0),
            resumed_at: None,
            reason: FocusPauseReason::Manual,
            break_ends_at: None,
        });
        assert_eq!(focused_ms_from_session(&paused, at_ms(10, 0)), 5 * 60_000);
        assert_eq!(focused_ms_from_session(&paused, at_ms(20, 0)), 5 * 60_000);

        let mut offset = session();
        offset.duration_offset_ms = 120_000;
        assert_eq!(focused_ms_from_session(&offset, at_ms(1, 0)), 3 * 60_000);
        assert_eq!(focused_ms_from_session(&session(), at_ms(-5, 0)), 0);
    }

    #[test]
    fn pomodoro_phase_covers_work_break_overtime_and_next_cycle() {
        let pomodoro = Pomodoro {
            work_minutes: 25,
            break_minutes: 5,
        };
        let work = pomodoro_phase(&t0(), &[], pomodoro, FocusSessionStatus::Active, at_ms(10, 0));
        assert_eq!(work.phase, PomodoroPhase::Work);
        assert_eq!(work.phase_remaining_ms, 15 * 60_000);
        assert_eq!(work.cycle, 1);

        let manual = vec![FocusPause {
            paused_at: at(5, 0),
            resumed_at: Some(at(10, 0)),
            reason: FocusPauseReason::Manual,
            break_ends_at: None,
        }];
        let state = pomodoro_phase(&t0(), &manual, pomodoro, FocusSessionStatus::Active, at_ms(20, 0));
        assert_eq!(state.phase_remaining_ms, 10 * 60_000);

        let open_manual = vec![FocusPause {
            paused_at: at(10, 0),
            resumed_at: None,
            reason: FocusPauseReason::Manual,
            break_ends_at: None,
        }];
        let state = pomodoro_phase(&t0(), &open_manual, pomodoro, FocusSessionStatus::Paused, at_ms(40, 0));
        assert_eq!(state.phase, PomodoroPhase::Work);
        assert_eq!(state.phase_remaining_ms, 15 * 60_000);

        let on_break = vec![FocusPause {
            paused_at: at(25, 0),
            resumed_at: None,
            reason: FocusPauseReason::Break,
            break_ends_at: Some(at(30, 0)),
        }];
        let state = pomodoro_phase(&t0(), &on_break, pomodoro, FocusSessionStatus::Paused, at_ms(27, 0));
        assert_eq!(state.phase, PomodoroPhase::Break);
        assert_eq!(state.phase_remaining_ms, 3 * 60_000);
        let state = pomodoro_phase(&t0(), &on_break, pomodoro, FocusSessionStatus::Paused, at_ms(33, 0));
        assert_eq!(state.phase, PomodoroPhase::Overtime);
        assert_eq!(state.overtime_ms, 3 * 60_000);

        let resumed = vec![FocusPause {
            paused_at: at(25, 0),
            resumed_at: Some(at(31, 0)),
            reason: FocusPauseReason::Break,
            break_ends_at: Some(at(30, 0)),
        }];
        let state = pomodoro_phase(&t0(), &resumed, pomodoro, FocusSessionStatus::Active, at_ms(41, 0));
        assert_eq!(state.phase, PomodoroPhase::Work);
        assert_eq!(state.phase_remaining_ms, 15 * 60_000);
        assert_eq!(state.cycle, 2);
    }

    #[test]
    fn desktop_pomodoro_reports_counting_and_phase_total() {
        let pomodoro = Pomodoro {
            work_minutes: 25,
            break_minutes: 5,
        };
        let mut active = session();
        active.pomodoro = Some(pomodoro);
        let work = desktop_pomodoro(&active, pomodoro, DesktopStatus::Active, at_ms(5, 0));
        assert_eq!(work.phase_total_ms, 25 * 60_000);
        assert!(work.counting);

        let mut paused = session();
        paused.status = FocusSessionStatus::Paused;
        paused.pomodoro = Some(pomodoro);
        paused.pauses.push(FocusPause {
            paused_at: at(5, 0),
            resumed_at: None,
            reason: FocusPauseReason::Manual,
            break_ends_at: None,
        });
        assert!(!desktop_pomodoro(&paused, pomodoro, DesktopStatus::Paused, at_ms(6, 0)).counting);

        let mut on_break = session();
        on_break.status = FocusSessionStatus::Paused;
        on_break.pomodoro = Some(pomodoro);
        on_break.pauses.push(FocusPause {
            paused_at: at(25, 0),
            resumed_at: None,
            reason: FocusPauseReason::Break,
            break_ends_at: Some(at(30, 0)),
        });
        let state = desktop_pomodoro(&on_break, pomodoro, DesktopStatus::Paused, at_ms(26, 0));
        assert_eq!(state.phase, PomodoroPhase::Break);
        assert_eq!(state.phase_total_ms, 5 * 60_000);
        assert!(state.counting);
    }

    #[test]
    fn recognises_presets() {
        assert!(is_pomodoro_preset(&Pomodoro { work_minutes: 25, break_minutes: 5 }));
        assert!(is_pomodoro_preset(&Pomodoro { work_minutes: 50, break_minutes: 10 }));
        assert!(is_pomodoro_preset(&Pomodoro { work_minutes: 90, break_minutes: 15 }));
        assert!(!is_pomodoro_preset(&Pomodoro { work_minutes: 30, break_minutes: 5 }));
    }

    #[test]
    fn session_lifecycle_pause_resume_and_auto_break() {
        let created = create_focus_session(CreateFocusSessionInput {
            block_id: Some(BlockId::new()),
            pomodoro: Some(Pomodoro {
                work_minutes: 50,
                break_minutes: 10,
            }),
            planned_duration_ms: Some(60 * 60_000),
            now: Some(t0()),
            ..Default::default()
        });
        assert_eq!(created.status, FocusSessionStatus::Active);
        assert_eq!(created.started_at, t0());
        assert_eq!(created.planned_duration_ms, Some(60 * 60_000));

        let paused = pause_focus_session(&created, &at(10, 0));
        assert_eq!(paused.status, FocusSessionStatus::Paused);
        assert_eq!(paused.pauses.len(), 1);
        assert_eq!(paused.pauses[0].paused_at, at(10, 0));
        let resumed = resume_focus_session(&paused, &at(15, 0));
        assert_eq!(resumed.status, FocusSessionStatus::Active);
        assert_eq!(resumed.pauses[0].resumed_at, Some(at(15, 0)));
        assert_eq!(focused_ms_from_session(&resumed, at_ms(20, 0)), 15 * 60_000);

        assert_eq!(pause_focus_session(&paused, &at(1, 0)), paused);
        assert_eq!(resume_focus_session(&created, &at(1, 0)), created);

        let mut active = session();
        active.pomodoro = Some(Pomodoro {
            work_minutes: 25,
            break_minutes: 5,
        });
        let (_, transition) = apply_auto_break(&active, &at(24, 59));
        assert_eq!(transition, None);
        let (on_break, transition) = apply_auto_break(&active, &at(25, 0));
        assert_eq!(transition, Some(FocusTransition::BreakStarted));
        assert_eq!(on_break.status, FocusSessionStatus::Paused);
        assert_eq!(on_break.pauses[0].paused_at, at(25, 0));
        assert_eq!(on_break.pauses[0].break_ends_at, Some(at(30, 0)));
        assert_eq!(on_break.pauses[0].reason, FocusPauseReason::Break);

        let (delayed, transition) = apply_auto_break(&active, &at(40, 0));
        assert_eq!(transition, Some(FocusTransition::BreakStarted));
        assert_eq!(delayed.pauses[0].paused_at, at(25, 0));
        assert_eq!(delayed.pauses[0].break_ends_at, Some(at(30, 0)));
        let phase = pomodoro_phase(
            &delayed.started_at,
            &delayed.pauses,
            Pomodoro {
                work_minutes: 25,
                break_minutes: 5,
            },
            delayed.status,
            at_ms(40, 0),
        );
        assert_eq!(phase.phase, PomodoroPhase::Overtime);
        assert_eq!(phase.overtime_ms, 10 * 60_000);
        assert_eq!(focused_ms_from_session(&delayed, at_ms(40, 0)), 25 * 60_000);

        assert_eq!(apply_auto_break(&session(), &at(60, 0)).1, None);
        let mut paused_pomo = session();
        paused_pomo.status = FocusSessionStatus::Paused;
        paused_pomo.pomodoro = Some(Pomodoro {
            work_minutes: 25,
            break_minutes: 5,
        });
        assert_eq!(apply_auto_break(&paused_pomo, &at(60, 0)).1, None);

        let chime = break_chime_key(Some(&on_break), at_ms(29, 0));
        assert_eq!(chime, None);
        assert_eq!(break_chime_key(Some(&on_break), at_ms(30, 0)), Some(at(25, 0).as_str().to_string()));
        assert_eq!(break_chime_key(Some(&session()), at_ms(30, 0)), None);
    }

    #[test]
    fn quality_bands_copy_and_computation() {
        assert_eq!(focus_quality_band(90), FocusQualityBand::LockedIn);
        assert_eq!(focus_quality_copy(90), "Locked in. Great session");
        assert_eq!(focus_quality_copy(89), "Solid focus with a few distractions");
        assert_eq!(focus_quality_copy(70), "Solid focus with a few distractions");
        assert_eq!(focus_quality_copy(69), "In and out of focus");
        assert_eq!(focus_quality_copy(50), "In and out of focus");
        assert_eq!(focus_quality_copy(49), "Tough one. The distractions won today");
        assert_eq!(focus_quality_copy(0), "Tough one. The distractions won today");
        assert_eq!(compute_focus_quality(25 * 60_000, Some(25 * 60_000), 0), 100);
        assert_eq!(compute_focus_quality(50 * 60_000, Some(60 * 60_000), 0), 83);
        assert_eq!(compute_focus_quality(25 * 60_000, Some(25 * 60_000), 5 * 60_000), 83);
        assert_eq!(compute_focus_quality(30 * 60_000, Some(25 * 60_000), 0), 100);
        assert_eq!(compute_focus_quality(20 * 60_000, None, 5 * 60_000), 80);
        assert_eq!(compute_focus_quality(0, Some(60 * 60_000), 0), 0);

        let mut on_break = session();
        on_break.status = FocusSessionStatus::Paused;
        on_break.planned_duration_ms = Some(25 * 60_000);
        on_break.pauses.push(FocusPause {
            paused_at: at(25, 0),
            resumed_at: None,
            reason: FocusPauseReason::Break,
            break_ends_at: Some(at(30, 0)),
        });
        assert_eq!(distraction_paused_ms(&on_break, at_ms(30, 0)), 0);
        let ended = finish_focus_session(&on_break, FinishFocusSessionInput {
            now: Some(at(30, 0)),
            ..Default::default()
        });
        assert_eq!(ended.session.actual_focus_duration_ms, Some(25 * 60_000));
        assert_eq!(ended.session.focus_quality, Some(100));
        assert_eq!(session_focus_quality(&ended.session, at_ms(30, 0)), 100);

        let mut manual = session();
        manual.status = FocusSessionStatus::Paused;
        manual.planned_duration_ms = Some(25 * 60_000);
        manual.pauses.push(FocusPause {
            paused_at: at(25, 0),
            resumed_at: None,
            reason: FocusPauseReason::Manual,
            break_ends_at: None,
        });
        assert_eq!(distraction_paused_ms(&manual, at_ms(30, 0)), 5 * 60_000);
        assert_eq!(
            finish_focus_session(&manual, FinishFocusSessionInput {
                now: Some(at(30, 0)),
                ..Default::default()
            })
            .session
            .focus_quality,
            Some(83)
        );
    }

    #[test]
    fn finish_updates_session_block_and_is_idempotent() {
        let mut active = session();
        active.planned_duration_ms = Some(60 * 60_000);
        let target = block();
        let result = finish_focus_session(&active, FinishFocusSessionInput {
            now: Some(at(50, 0)),
            label: Some("Deep work".into()),
            block: Some(target.clone()),
            update_block_times: Some(true),
        });
        assert_eq!(result.session.status, FocusSessionStatus::Ended);
        assert_eq!(result.session.ended_at, Some(at(50, 0)));
        assert_eq!(result.session.actual_focus_duration_ms, Some(50 * 60_000));
        assert_eq!(result.session.focus_quality, Some(83));
        assert_eq!(result.session.label.as_deref(), Some("Deep work"));
        let updated = result.block.expect("block");
        assert!(updated.is_completed);
        assert_eq!(updated.start_time, t0());
        assert_eq!(updated.end_time, at(50, 0));

        let mut paused = session();
        paused.status = FocusSessionStatus::Paused;
        paused.pauses.push(FocusPause {
            paused_at: at(10, 0),
            resumed_at: None,
            reason: FocusPauseReason::Manual,
            break_ends_at: None,
        });
        let result = finish_focus_session(&paused, FinishFocusSessionInput {
            now: Some(at(20, 0)),
            ..Default::default()
        });
        assert_eq!(result.session.pauses[0].resumed_at, Some(at(20, 0)));
        assert_eq!(result.session.actual_focus_duration_ms, Some(10 * 60_000));

        let kept = finish_focus_session(&active, FinishFocusSessionInput {
            now: Some(at(30, 0)),
            block: Some(target.clone()),
            update_block_times: Some(false),
            ..Default::default()
        })
        .block
        .expect("block");
        assert!(kept.is_completed);
        assert_eq!(kept.start_time, target.start_time);
        assert_eq!(kept.end_time, target.end_time);

        let mut ended = session();
        ended.status = FocusSessionStatus::Ended;
        ended.ended_at = Some(at(10, 0));
        ended.actual_focus_duration_ms = Some(10 * 60_000);
        let again = finish_focus_session(&ended, FinishFocusSessionInput {
            now: Some(at(20, 0)),
            ..Default::default()
        });
        assert_eq!(again.session, ended);

        let mut moved_target = block();
        moved_target.start_time = at(180, 0);
        moved_target.end_time = at(270, 0);
        let moved = update_block_times_for_session(&moved_target, &at(185, 0), Some(50 * 60_000));
        assert_eq!(moved.start_time, at(185, 0));
        assert_eq!(moved.end_time, at(235, 0));
        assert_eq!(update_block_times_for_session(&moved_target, &t0(), Some(0)), moved_target);
    }

    #[test]
    fn focus_history_summarises_today_and_last_seven_days() {
        let make = |start: Timestamp, end: Timestamp, ms: u64, quality: Option<u8>, status: FocusSessionStatus| {
            let mut item = session();
            item.status = status;
            item.started_at = start;
            item.ended_at = Some(end);
            item.actual_focus_duration_ms = Some(ms);
            item.focus_quality = quality;
            item
        };
        let sessions = vec![
            make(at(-60, 0), at(-10, 0), 50 * 60_000, Some(80), FocusSessionStatus::Ended),
            make(at(60, 0), at(85, 0), 25 * 60_000, Some(100), FocusSessionStatus::Ended),
            make(at(-2880, 0), at(-2850, 0), 30 * 60_000, Some(60), FocusSessionStatus::Ended),
            make(at(120, 0), at(120, 0), 0, None, FocusSessionStatus::Active),
        ];
        let today = date_key_of_timestamp(&t0());
        let history = focus_history(&sessions, &today, 7);
        assert_eq!(history.today_ms, 75 * 60_000);
        assert_eq!(history.today_sessions, 2);
        assert_eq!(history.total_ms, 105 * 60_000);
        assert_eq!(history.total_sessions, 3);
        assert_eq!(history.average_quality, Some(80));
        assert_eq!(history.days.len(), 7);
        assert_eq!(history.days[6].focused_ms, 75 * 60_000);
        assert_eq!(history.days[6].sessions, 2);
        assert_eq!(history.days[4].focused_ms, 30 * 60_000);
        assert_eq!(history.days[0].focused_ms, 0);
        assert_eq!(history.days[0].date_key, add_days(&today, -6));
        assert_eq!(session_label(Some(&block()), None), "Deep work");
        assert_eq!(session_label(None, None), "Focus session");
    }
}
