//! Focus store operations on `Workspace` (port of `focusStore.ts` and `commands.ts`).

use crate::date::{date_key_of_timestamp, timestamp_for};
use crate::desktop::{
    build_desktop_snapshot, music_state, BuildDesktopSnapshotInput, DesktopCommand, DesktopMusicState,
    DesktopSnapshot, DesktopTheme,
};
use crate::domain::{
    Block, BlockSource, BlockType, ChimeStyle, DateKey, DesktopSettings, EnergyRating, FocusAssessment,
    FocusAssessmentRating, FocusSession, FocusSessionStatus, FocusSettings, JournalEntry,
    JournalEntryFormat, JournalEntryKind, JournalEntrySource, MusicSettings, MusicStationId, Notice,
    NoticeType, Pomodoro, PomodoroPreference, ReminderSettings, Subtask, Task, Timestamp,
};
use crate::error::{CoreError, Result};
use crate::focus::{
    apply_auto_break, create_focus_session, finish_focus_session, pause_focus_session,
    resume_focus_session, session_label, CreateFocusSessionInput, FinishFocusSessionInput,
    FinishFocusSessionResult, FocusTransition,
};
use crate::ids::{
    BlockId, FocusSessionId, JournalEntryId, NoticeId, SubtaskId, TaskId,
};
use crate::recurrence::split_block_occurrence;
use crate::reminders::{budget_heads_up_key, rollover_dismissed};
use crate::spotlight::ParsedQuickTask;
use crate::tasks::{can_complete_task, create_task, next_order, CreateTaskInput};
use crate::workspace::{remove_by_id, upsert, Workspace};
use std::collections::HashSet;

#[derive(Clone, Debug, Default)]
pub struct StartFocusInput {
    pub block_id: Option<BlockId>,
    pub task_id: Option<TaskId>,
    pub occurrence_date: Option<DateKey>,
    pub now: Option<Timestamp>,
    pub pomodoro: PomodoroChoice,
}

#[derive(Clone, Debug, Default)]
pub enum PomodoroChoice {
    #[default]
    Default,
    Off,
    Preset(Pomodoro),
}

#[derive(Clone, Debug)]
pub struct FocusTickResult {
    pub session: Option<FocusSession>,
    pub transition: Option<FocusTransition>,
}

pub type FinishFocusResult = FinishFocusSessionResult;

#[derive(Clone, Debug, PartialEq)]
pub enum FocusEvent {
    SessionStarted { session_id: FocusSessionId },
    SessionEnded { session_id: FocusSessionId },
    SummaryDismissed { session_id: FocusSessionId },
    Chime { style: ChimeStyle, phase: crate::music::ChimePhase },
}

#[derive(Clone, Debug, Default)]
pub struct FocusCommandResult {
    pub changed: bool,
    pub events: Vec<FocusEvent>,
    pub session: Option<FocusSession>,
    pub summary_session_id: Option<FocusSessionId>,
}

impl Workspace {
    fn save_focus_session(&mut self, session: FocusSession) -> bool {
        match self.store.focus_sessions.save(&session) {
            Ok(()) => {
                upsert(&mut self.focus_sessions, session);
                true
            }
            Err(error) => {
                self.set_error(error);
                false
            }
        }
    }

    fn save_block_commit(&mut self, block: Block, description: &str) -> Block {
        let before = self.snapshot();
        upsert(&mut self.blocks, block.clone());
        self.commit(before, description);
        block
    }

    pub fn save_focus_settings(&mut self, patch: FocusSettings) -> FocusSettings {
        let next = FocusSettings {
            id: "focus".to_string(),
            ..patch
        };
        let previous = self.focus_settings.clone();
        self.focus_settings = next.clone();
        if let Err(error) = self.store.focus_settings.save(&next) {
            self.focus_settings = previous;
            self.set_error(error);
        }
        self.focus_settings.clone()
    }

    pub fn save_reminder_settings(&mut self, patch: ReminderSettings) -> ReminderSettings {
        let next = ReminderSettings {
            id: "reminders".to_string(),
            ..patch
        };
        let previous = self.reminder_settings.clone();
        self.reminder_settings = next.clone();
        if let Err(error) = self.store.reminder_settings.save(&next) {
            self.reminder_settings = previous;
            self.set_error(error);
        }
        self.reminder_settings.clone()
    }

    pub fn save_music_settings(&mut self, patch: MusicSettings) -> MusicSettings {
        let next = MusicSettings {
            id: "music".to_string(),
            ..patch
        };
        let previous = self.music_settings.clone();
        self.music_settings = next.clone();
        if let Err(error) = self.store.music_settings.save(&next) {
            self.music_settings = previous;
            self.set_error(error);
        }
        self.music_settings.clone()
    }

    pub fn save_desktop_settings(&mut self, patch: DesktopSettings) -> DesktopSettings {
        let next = DesktopSettings {
            id: "desktop".to_string(),
            ..patch
        };
        let previous = self.desktop_settings.clone();
        self.desktop_settings = next.clone();
        if let Err(error) = self.store.desktop_settings.save(&next) {
            self.desktop_settings = previous;
            self.set_error(error);
        }
        self.desktop_settings.clone()
    }

    pub fn open_focus_session(&self) -> Option<FocusSession> {
        let mut open: Vec<&FocusSession> = self
            .focus_sessions
            .iter()
            .filter(|session| {
                session.status == FocusSessionStatus::Active || session.status == FocusSessionStatus::Paused
            })
            .collect();
        open.sort_by(|a, b| {
            b.started_at
                .as_str()
                .cmp(a.started_at.as_str())
                .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
        });
        open.first().map(|session| (*session).clone())
    }

    pub fn latest_ended_session(&self) -> Option<FocusSession> {
        let mut ended: Vec<&FocusSession> = self
            .focus_sessions
            .iter()
            .filter(|session| session.status == FocusSessionStatus::Ended)
            .collect();
        ended.sort_by(|a, b| {
            b.ended_at
                .as_ref()
                .map_or("", |value| value.as_str())
                .cmp(a.ended_at.as_ref().map_or("", |value| value.as_str()))
                .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
        });
        ended.first().map(|session| (*session).clone())
    }

    pub fn start_focus(&mut self, input: StartFocusInput) -> Result<FocusSession> {
        let now = input.now.unwrap_or_else(|| self.now());
        let mut block: Option<Block> = None;
        let mut task: Option<Task> = None;
        if let Some(block_id) = input.block_id {
            let found = self
                .block(block_id)
                .cloned()
                .ok_or_else(|| CoreError::validation(format!("Unknown block: {block_id}")))?;
            if found.is_all_day || found.block_type == BlockType::Protected {
                return Err(CoreError::validation("Block cannot be focused"));
            }
            if let Some(task_id) = found.task_id {
                task = self.task(task_id).cloned();
            }
            block = Some(found);
        }
        if let Some(task_id) = input.task_id {
            let found = self
                .task(task_id)
                .cloned()
                .ok_or_else(|| CoreError::validation(format!("Unknown task: {task_id}")))?;
            task = Some(found);
        }
        if input.block_id.is_none() && input.task_id.is_none() {
            return Err(CoreError::validation(
                "A block or task is required to start focus",
            ));
        }

        if self.open_focus_session().is_some() {
            let _ = self.finish_focus(Some(now.clone()));
        }
        let settings = self.focus_settings.clone();
        let pomodoro = match input.pomodoro {
            PomodoroChoice::Preset(preset) => Some(preset),
            PomodoroChoice::Off => None,
            PomodoroChoice::Default => {
                if settings.pomodoro.enabled {
                    Some(Pomodoro {
                        work_minutes: settings.pomodoro.work_minutes,
                        break_minutes: settings.pomodoro.break_minutes,
                    })
                } else {
                    None
                }
            }
        };

        let mut planned_duration_ms: Option<u64> = None;
        if let Some(block) = block.as_ref().filter(|block| !block.is_all_day) {
            let ms = block.end_time.to_millis() - block.start_time.to_millis();
            if ms > 0 {
                planned_duration_ms = Some(ms as u64);
            }
        }
        if planned_duration_ms.is_none() {
            if let Some(minutes) = task.as_ref().and_then(|task| task.estimated_minutes) {
                if minutes > 0 {
                    planned_duration_ms = Some(minutes as u64 * 60_000);
                }
            }
        }

        let session = create_focus_session(CreateFocusSessionInput {
            block_id: input.block_id,
            task_id: input.task_id.or_else(|| block.as_ref().and_then(|block| block.task_id)),
            pomodoro,
            planned_duration_ms,
            occurrence_date: input.occurrence_date,
            now: Some(now),
        });
        if !self.save_focus_session(session.clone()) {
            return Err(CoreError::validation("Could not save focus session"));
        }
        Ok(session)
    }

    pub fn pause_focus(&mut self, now: Option<Timestamp>) -> Option<FocusSession> {
        let session = self.open_focus_session()?;
        if session.status != FocusSessionStatus::Active {
            return Some(session);
        }
        let now = now.unwrap_or_else(|| self.now());
        let next = pause_focus_session(&session, &now);
        self.save_focus_session(next.clone());
        Some(next)
    }

    pub fn resume_focus(&mut self, now: Option<Timestamp>) -> Option<FocusSession> {
        let session = self.open_focus_session()?;
        if session.status != FocusSessionStatus::Paused {
            return Some(session);
        }
        let now = now.unwrap_or_else(|| self.now());
        let next = resume_focus_session(&session, &now);
        self.save_focus_session(next.clone());
        Some(next)
    }

    pub fn tick_focus(&mut self, now: Option<Timestamp>) -> FocusTickResult {
        let Some(session) = self.open_focus_session() else {
            return FocusTickResult {
                session: None,
                transition: None,
            };
        };
        let now = now.unwrap_or_else(|| self.now());
        let (next, transition) = apply_auto_break(&session, &now);
        if transition.is_some() {
            self.save_focus_session(next.clone());
        }
        FocusTickResult {
            session: Some(next),
            transition,
        }
    }

    pub fn finish_focus(&mut self, now: Option<Timestamp>) -> Option<FinishFocusResult> {
        let session = self.open_focus_session()?;
        let now = now.unwrap_or_else(|| self.now());
        let stored_block = session.block_id.and_then(|id| self.block(id).cloned());
        let task = session
            .task_id
            .and_then(|id| self.task(id).cloned())
            .or_else(|| {
                stored_block
                    .as_ref()
                    .and_then(|block| block.task_id)
                    .and_then(|id| self.task(id).cloned())
            });
        let mut block = stored_block.clone();
        let mut series: Option<Block> = None;
        if let Some(stored) = &stored_block {
            if stored.recurrence.is_some() {
                let occurrence_date = session
                    .occurrence_date
                    .clone()
                    .unwrap_or_else(|| date_key_of_timestamp(&session.started_at));
                if let Some(split) = split_block_occurrence(stored, &occurrence_date) {
                    series = Some(split.series);
                    block = Some(split.single);
                } else {
                    block = self
                        .blocks
                        .iter()
                        .find(|item| {
                            item.id != stored.id
                                && item.recurrence.is_none()
                                && date_key_of_timestamp(&item.start_time) == occurrence_date
                                && item.title == stored.title
                                && item.task_id == stored.task_id
                        })
                        .cloned();
                }
            }
        }
        let update_block_times = self.focus_settings.update_block_times;
        let label = session_label(block.as_ref(), task.as_ref());
        let result = finish_focus_session(
            &session,
            FinishFocusSessionInput {
                now: Some(now),
                label: Some(label),
                block,
                update_block_times: Some(update_block_times),
            },
        );
        let ended_with_block = if stored_block.as_ref().is_some_and(|block| block.recurrence.is_some()) {
            FocusSession {
                block_id: result.block.as_ref().map(|block| block.id),
                ..result.session.clone()
            }
        } else {
            result.session.clone()
        };
        if !self.save_focus_session(ended_with_block.clone()) {
            return None;
        }
        if let Some(series) = series {
            self.save_block_commit(series, "Finished focus");
        }
        if let Some(updated) = &result.block {
            self.save_block_commit(updated.clone(), "Finished focus");
        }
        Some(FinishFocusResult {
            session: ended_with_block,
            block: result.block,
        })
    }

    pub fn set_focus_pomodoro(&mut self, pref: PomodoroPreference) -> FocusSettings {
        let settings = self.save_focus_settings(FocusSettings {
            pomodoro: pref,
            ..self.focus_settings.clone()
        });
        if let Some(session) = self.open_focus_session() {
            let pomodoro = if pref.enabled {
                Some(Pomodoro {
                    work_minutes: pref.work_minutes,
                    break_minutes: pref.break_minutes,
                })
            } else {
                None
            };
            self.save_focus_session(FocusSession { pomodoro, ..session });
        }
        settings
    }

    pub fn set_update_block_times(&mut self, value: bool) -> FocusSettings {
        self.save_focus_settings(FocusSettings {
            update_block_times: value,
            ..self.focus_settings.clone()
        })
    }

    pub fn set_auto_show_widget(&mut self, value: bool) -> FocusSettings {
        self.save_focus_settings(FocusSettings {
            auto_show_widget: value,
            ..self.focus_settings.clone()
        })
    }

    pub fn set_widget_mini(&mut self, value: bool) -> FocusSettings {
        self.save_focus_settings(FocusSettings {
            widget_mini: value,
            ..self.focus_settings.clone()
        })
    }

    pub fn set_chime_style(&mut self, style: ChimeStyle) -> FocusSettings {
        self.save_focus_settings(FocusSettings {
            chime_style: style,
            ..self.focus_settings.clone()
        })
    }

    pub fn set_task_finished(
        &mut self,
        session_id: FocusSessionId,
        finished: bool,
        now: Option<Timestamp>,
    ) -> Option<FocusSession> {
        let now = now.unwrap_or_else(|| self.now());
        let session = self
            .focus_sessions
            .iter()
            .find(|session| session.id == session_id)
            .cloned()?;
        let updated = FocusSession {
            task_finished: Some(finished),
            ..session.clone()
        };
        self.save_focus_session(updated.clone());
        let block = session.block_id.and_then(|id| self.block(id).cloned());
        let task_id = session.task_id.or_else(|| block.and_then(|block| block.task_id));
        if let Some(task_id) = task_id {
            if let Some(task) = self.task(task_id).cloned() {
                if can_complete_task(&task) && !task.is_habit {
                    let next = Task {
                        completed_at: if finished { Some(now) } else { None },
                        ..task
                    };
                    let _ = self.save_task(next, if finished { "Completed task" } else { "Reopened task" });
                }
            }
        }
        Some(updated)
    }

    pub fn submit_session_assessment(
        &mut self,
        session_id: FocusSessionId,
        rating: FocusAssessmentRating,
        feedback: Option<String>,
    ) -> Option<FocusSession> {
        let session = self
            .focus_sessions
            .iter()
            .find(|session| session.id == session_id)
            .cloned()?;
        let updated = FocusSession {
            assessment: Some(FocusAssessment { rating, feedback }),
            ..session
        };
        self.save_focus_session(updated.clone());
        Some(updated)
    }

    pub fn submit_session_reflection(
        &mut self,
        session_id: FocusSessionId,
        energy_rating: Option<EnergyRating>,
        reflection: Option<String>,
    ) -> Option<FocusSession> {
        let session = self
            .focus_sessions
            .iter()
            .find(|session| session.id == session_id)
            .cloned()?;
        let updated = FocusSession {
            energy_rating,
            reflection: reflection.clone(),
            ..session.clone()
        };
        self.save_focus_session(updated.clone());
        if let Some(block_id) = session.block_id {
            if let Some(block) = self.block(block_id).cloned() {
                let next = Block {
                    energy_rating,
                    reflection,
                    ..block
                };
                self.save_block_commit(next, "Saved session reflection");
            }
        }
        Some(updated)
    }

    pub fn dismiss_session_summary(
        &mut self,
        session_id: FocusSessionId,
        now: Option<Timestamp>,
    ) -> Option<FocusSession> {
        let now = now.unwrap_or_else(|| self.now());
        let session = self
            .focus_sessions
            .iter()
            .find(|session| session.id == session_id)
            .cloned()?;
        let updated = FocusSession {
            summary_dismissed_at: Some(now),
            ..session
        };
        self.save_focus_session(updated.clone());
        Some(updated)
    }

    pub fn dismiss_block_end(&mut self, session_id: FocusSessionId) -> Option<FocusSession> {
        let session = self
            .focus_sessions
            .iter()
            .find(|session| session.id == session_id)
            .cloned()?;
        let updated = FocusSession {
            block_end_dismissed: true,
            ..session
        };
        self.save_focus_session(updated.clone());
        Some(updated)
    }

    pub fn update_session_notes(&mut self, session_id: FocusSessionId, text: String) -> bool {
        let Some(session) = self
            .focus_sessions
            .iter()
            .find(|session| session.id == session_id)
            .cloned()
        else {
            return false;
        };
        let block = session.block_id.and_then(|id| self.block(id).cloned());
        let task_id = session.task_id.or_else(|| block.as_ref().and_then(|block| block.task_id));
        if let Some(task_id) = task_id {
            if let Some(task) = self.task(task_id).cloned() {
                let _ = self.save_task(
                    Task {
                        notes: text,
                        ..task
                    },
                    "Updated notes",
                );
                return true;
            }
        }
        if let Some(block) = block {
            let _ = self.save_block_commit(
                Block {
                    notes: text,
                    ..block
                },
                "Updated notes",
            );
            return true;
        }
        false
    }

    pub fn toggle_subtask(&mut self, subtask_id: SubtaskId, now: Option<Timestamp>) -> Option<Subtask> {
        let now = now.unwrap_or_else(|| self.now());
        let subtask = self.subtasks.iter().find(|item| item.id == subtask_id).cloned()?;
        let updated = Subtask {
            completed_at: if subtask.completed_at.is_some() {
                None
            } else {
                Some(now)
            },
            ..subtask
        };
        let _ = self.save_subtask(updated.clone(), "Toggled subtask");
        Some(updated)
    }

    pub fn update_subtask_title(&mut self, subtask_id: SubtaskId, title: &str) -> Option<Subtask> {
        let subtask = self.subtasks.iter().find(|item| item.id == subtask_id).cloned()?;
        let trimmed = title.trim();
        if trimmed.is_empty() {
            return Some(subtask);
        }
        let updated = Subtask {
            title: trimmed.to_string(),
            ..subtask
        };
        let _ = self.save_subtask(updated.clone(), "Renamed subtask");
        Some(updated)
    }

    pub fn reorder_subtasks(&mut self, task_id: TaskId, ids: &[SubtaskId]) {
        let mut subtasks: Vec<Subtask> = self
            .subtasks
            .iter()
            .filter(|subtask| subtask.task_id == task_id)
            .cloned()
            .collect();
        let position = |id: SubtaskId| -> usize {
            ids.iter().position(|item| *item == id).unwrap_or(usize::MAX)
        };
        subtasks.sort_by(|a, b| {
            position(a.id)
                .cmp(&position(b.id))
                .then_with(|| a.order.cmp(&b.order))
        });
        let mut changed = false;
        for (index, subtask) in subtasks.into_iter().enumerate() {
            if subtask.order != index as u32 {
                changed = true;
                let _ = self.save_subtask(
                    Subtask {
                        order: index as u32,
                        ..subtask
                    },
                    "Reordered subtasks",
                );
            }
        }
        let _ = changed;
    }

    pub fn set_music_station(&mut self, station: Option<MusicStationId>, track: Option<String>) -> MusicSettings {
        if station.is_none() {
            return self.save_music_settings(MusicSettings {
                station: None,
                track: None,
                playing: false,
                ..self.music_settings.clone()
            });
        }
        self.save_music_settings(MusicSettings {
            station,
            track,
            playing: true,
            ..self.music_settings.clone()
        })
    }

    pub fn set_music_track(&mut self, track: Option<String>) -> MusicSettings {
        self.save_music_settings(MusicSettings {
            track,
            ..self.music_settings.clone()
        })
    }

    pub fn toggle_music(&mut self) -> MusicSettings {
        let current = self.music_settings.clone();
        if current.station.is_none() {
            return current;
        }
        self.save_music_settings(MusicSettings {
            playing: !current.playing,
            ..current
        })
    }

    pub fn set_music_volume(&mut self, volume: u32) -> MusicSettings {
        self.save_music_settings(MusicSettings {
            volume: volume.min(100),
            ..self.music_settings.clone()
        })
    }

    pub fn set_block_reminders_enabled(&mut self, enabled: bool) -> ReminderSettings {
        self.save_reminder_settings(ReminderSettings {
            enabled,
            ..self.reminder_settings.clone()
        })
    }

    pub fn set_reminder_lead(&mut self, lead_seconds: u32) -> ReminderSettings {
        self.save_reminder_settings(ReminderSettings {
            lead_seconds: lead_seconds.min(3600),
            ..self.reminder_settings.clone()
        })
    }

    pub fn dismiss_reminder(&mut self, key: &str, now: Option<Timestamp>) -> ReminderSettings {
        let now = now.unwrap_or_else(|| self.now());
        let day = date_key_of_timestamp(&now);
        let current = self.reminder_settings.clone();
        let keys = if current.dismissed.day == day {
            current.dismissed.keys.clone()
        } else {
            Vec::new()
        };
        if keys.iter().any(|existing| existing == key) {
            return current;
        }
        let mut next_keys = keys;
        next_keys.push(key.to_string());
        self.save_reminder_settings(ReminderSettings {
            dismissed: crate::domain::DismissedKeys {
                day,
                keys: next_keys,
            },
            ..current
        })
    }

    pub fn add_notice(
        &mut self,
        notice_type: NoticeType,
        title: &str,
        body: &str,
        route: Option<&str>,
        now: Option<Timestamp>,
    ) -> Notice {
        let now = now.unwrap_or_else(|| self.now());
        let notice = Notice {
            id: NoticeId::new(),
            notice_type,
            title: title.to_string(),
            body: body.to_string(),
            route: route.map(str::to_string),
            report_id: None,
            created_at: now,
            read_at: None,
        };
        if let Err(error) = self.store.notices.save(&notice) {
            self.set_error(error);
        } else {
            upsert(&mut self.notices, notice.clone());
        }
        notice
    }

    pub fn mark_notice_read(&mut self, notice_id: NoticeId, now: Option<Timestamp>) -> Option<Notice> {
        let now = now.unwrap_or_else(|| self.now());
        let notice = self.notices.iter().find(|item| item.id == notice_id).cloned()?;
        let updated = Notice {
            read_at: Some(notice.read_at.clone().unwrap_or(now)),
            ..notice
        };
        if let Err(error) = self.store.notices.save(&updated) {
            self.set_error(error);
        } else {
            upsert(&mut self.notices, updated.clone());
        }
        Some(updated)
    }

    pub fn mark_notification_permission_primed(&mut self) -> DesktopSettings {
        self.save_desktop_settings(DesktopSettings {
            notification_permission_primed: true,
            ..self.desktop_settings.clone()
        })
    }

    pub fn prime_notification_permission(&mut self, now: Option<Timestamp>) -> Option<Notice> {
        if self.desktop_settings.notification_permission_primed {
            return None;
        }
        self.mark_notification_permission_primed();
        Some(self.add_notice(
            NoticeType::System,
            "Reminders are on",
            "Superfocus will nudge you before blocks start. Change this any time in Focus settings.",
            Some("/focus"),
            now,
        ))
    }

    pub fn record_budget_heads_up(&mut self, key: &str, now: Option<Timestamp>) -> DesktopSettings {
        let now = now.unwrap_or_else(|| self.now());
        let day = date_key_of_timestamp(&now);
        let current = self.desktop_settings.clone();
        let keys = if current.budget_heads_up.day == day {
            current.budget_heads_up.keys.clone()
        } else {
            Vec::new()
        };
        if keys.iter().any(|existing| existing == key) {
            return current;
        }
        let mut next_keys = keys;
        next_keys.push(key.to_string());
        self.save_desktop_settings(DesktopSettings {
            budget_heads_up: crate::domain::DismissedKeys {
                day,
                keys: next_keys,
            },
            ..current
        })
    }

    pub fn notify_budget_usage(
        &mut self,
        title: &str,
        limit_minutes: f64,
        used_minutes: f64,
        now: Option<Timestamp>,
    ) -> Option<String> {
        if title.trim().is_empty() || !limit_minutes.is_finite() || !used_minutes.is_finite() {
            return None;
        }
        let now = now.unwrap_or_else(|| self.now());
        let today = date_key_of_timestamp(&now);
        let current = rollover_dismissed(&self.desktop_settings.budget_heads_up, &today);
        let warned: HashSet<String> = current.keys.iter().cloned().collect();
        let result = crate::reminders::budget_heads_up(title, limit_minutes, used_minutes, &warned)?;
        let mut keys = current.keys.clone();
        keys.push(result.key.clone());
        self.save_desktop_settings(DesktopSettings {
            budget_heads_up: crate::domain::DismissedKeys { day: today, keys },
            ..self.desktop_settings.clone()
        });
        let notice = self.add_notice(NoticeType::Budget, "Heads up", &result.message, Some("/focus"), Some(now));
        let _ = notice;
        Some(result.message)
    }

    pub fn migrate_summaries(&mut self, now: Option<Timestamp>) {
        if self.desktop_settings.summary_migration_done {
            return;
        }
        let now = now.unwrap_or_else(|| self.now());
        let sessions: Vec<FocusSession> = self.focus_sessions.clone();
        for session in sessions {
            if session.status == FocusSessionStatus::Ended && session.summary_dismissed_at.is_none() {
                let stamp = session.ended_at.clone().unwrap_or_else(|| now.clone());
                self.save_focus_session(FocusSession {
                    summary_dismissed_at: Some(stamp),
                    ..session
                });
            }
        }
        self.save_desktop_settings(DesktopSettings {
            summary_migration_done: true,
            ..self.desktop_settings.clone()
        });
    }

    pub fn desktop_snapshot(
        &self,
        summary_session_id: Option<FocusSessionId>,
        theme: DesktopTheme,
        now_ms: i64,
        widget_visible: bool,
    ) -> DesktopSnapshot {
        let session = self.open_focus_session();
        let summary_session = summary_session_id.and_then(|id| {
            self.focus_sessions
                .iter()
                .find(|session| session.id == id)
                .filter(|session| session.summary_dismissed_at.is_none())
        });
        build_desktop_snapshot(BuildDesktopSnapshotInput {
            session: session.as_ref(),
            summary_session,
            blocks: &self.blocks,
            tasks: &self.tasks,
            subtasks: &self.subtasks,
            goals: &self.goals,
            theme,
            music: music_state(&self.music_settings),
            now_ms,
            widget_visible,
            summary_owner: self.desktop_settings.summary_owner,
        })
    }

    pub fn desktop_snapshot_at(&self, theme: DesktopTheme, now_ms: i64, widget_visible: bool) -> DesktopSnapshot {
        let summary_session_id = self
            .latest_ended_session()
            .filter(|session| session.summary_dismissed_at.is_none())
            .map(|session| session.id);
        self.desktop_snapshot(
            if self.open_focus_session().is_none() { summary_session_id } else { None },
            theme,
            now_ms,
            widget_visible,
        )
    }

    pub fn create_spotlight_task(
        &mut self,
        parsed: &ParsedQuickTask,
        now: Timestamp,
    ) -> (Task, Option<Block>) {
        let date_key = parsed.start_time.as_ref().map(date_key_of_timestamp);
        let today_key = date_key_of_timestamp(&now);
        let planned_for = if parsed.is_all_day {
            if parsed.date_kind == Some(crate::spotlight::QuickTaskDateKind::Deadline) {
                None
            } else {
                date_key.clone()
            }
        } else {
            date_key.clone().or(Some(today_key))
        };
        let deadline = if parsed.is_all_day && parsed.date_kind == Some(crate::spotlight::QuickTaskDateKind::Deadline) {
            date_key
        } else {
            None
        };
        let order = next_order(
            self.tasks
                .iter()
                .filter(|task| task.goal_id == parsed.goal_id)
                .map(|task| task.order),
        );
        let planned_order = if planned_for.is_some() {
            Some(next_order(
                self.tasks
                    .iter()
                    .filter(|task| task.planned_for.is_some())
                    .map(|task| task.planned_order.unwrap_or(0)),
            ))
        } else {
            None
        };
        let task = create_task(CreateTaskInput {
            title: parsed.title.clone(),
            goal_id: parsed.goal_id,
            estimated_minutes: parsed.duration_minutes,
            deadline,
            planned_for,
            planned_order,
            order: Some(order),
            now: Some(now),
            ..Default::default()
        });
        let before = self.snapshot();
        self.tasks.push(task.clone());
        self.commit(before, "Added task from Spotlight");
        let mut created_block: Option<Block> = None;
        if let (Some(start), Some(end)) = (parsed.start_time.clone(), parsed.end_time.clone()) {
            if !parsed.is_all_day {
                let block = Block {
                    id: BlockId::new(),
                    title: parsed.title.clone(),
                    notes: String::new(),
                    block_type: BlockType::Task,
                    start_time: start,
                    end_time: end,
                    goal_id: parsed.goal_id,
                    task_id: Some(task.id),
                    is_completed: false,
                    is_all_day: false,
                    ritual: None,
                    recurrence: None,
                    recurrence_exceptions: Vec::new(),
                    excluded_from_focus_score: false,
                    energy_rating: None,
                    reflection: None,
                    source: BlockSource::Local,
                    external_id: None,
                };
                let before = self.snapshot();
                self.blocks.push(block.clone());
                self.commit(before, "Scheduled task from Spotlight");
                created_block = Some(block);
            }
        }
        (task, created_block)
    }

    pub fn add_spotlight_journal_entry(&mut self, body: &str, now: Timestamp) -> JournalEntry {
        let entry = JournalEntry {
            id: JournalEntryId::new(),
            body: body.to_string(),
            date: date_key_of_timestamp(&now),
            kind: JournalEntryKind::Note,
            created_at: now,
            updated_at: None,
            title: None,
            format: JournalEntryFormat::Plain,
            show_on_calendar: false,
            tags: Vec::new(),
            attachments: Vec::new(),
            source: JournalEntrySource::Local,
            external_id: None,
        };
        if let Err(error) = self.store.journal_entries.save(&entry) {
            self.set_error(error);
        } else {
            upsert(&mut self.journal_entries, entry.clone());
        }
        entry
    }

    pub fn execute_focus_command(
        &mut self,
        command: DesktopCommand,
        now: Option<Timestamp>,
    ) -> FocusCommandResult {
        let now = now.unwrap_or_else(|| self.now());
        match command {
            DesktopCommand::StartBlock {
                block_id,
                occurrence_date,
            } => match self.start_focus(StartFocusInput {
                block_id: Some(block_id),
                occurrence_date,
                now: Some(now),
                ..Default::default()
            }) {
                Ok(session) => FocusCommandResult {
                    changed: true,
                    events: vec![FocusEvent::SessionStarted {
                        session_id: session.id,
                    }],
                    session: Some(session),
                    summary_session_id: None,
                },
                Err(_) => FocusCommandResult::default(),
            },
            DesktopCommand::StartTask { task_id } => match self.start_focus(StartFocusInput {
                task_id: Some(task_id),
                now: Some(now),
                ..Default::default()
            }) {
                Ok(session) => FocusCommandResult {
                    changed: true,
                    events: vec![FocusEvent::SessionStarted {
                        session_id: session.id,
                    }],
                    session: Some(session),
                    summary_session_id: None,
                },
                Err(_) => FocusCommandResult::default(),
            },
            DesktopCommand::Pause => {
                let session = self.pause_focus(Some(now));
                FocusCommandResult {
                    changed: session.is_some(),
                    events: Vec::new(),
                    session,
                    summary_session_id: None,
                }
            }
            DesktopCommand::Resume => {
                let session = self.resume_focus(Some(now));
                FocusCommandResult {
                    changed: session.is_some(),
                    events: Vec::new(),
                    session,
                    summary_session_id: None,
                }
            }
            DesktopCommand::Finish { .. } => match self.finish_focus(Some(now)) {
                Some(result) => FocusCommandResult {
                    changed: true,
                    events: vec![FocusEvent::SessionEnded {
                        session_id: result.session.id,
                    }],
                    summary_session_id: Some(result.session.id),
                    session: Some(result.session),
                },
                None => FocusCommandResult::default(),
            },
            DesktopCommand::SetPomodoro { pref } => {
                self.set_focus_pomodoro(pref);
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::ToggleBlockReminders => {
                let enabled = !self.reminder_settings.enabled;
                self.set_block_reminders_enabled(enabled);
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::ToggleAutoShow => {
                let value = !self.focus_settings.auto_show_widget;
                self.set_auto_show_widget(value);
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::ToggleWidgetMini => {
                let value = !self.focus_settings.widget_mini;
                self.set_widget_mini(value);
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::SetUpdateBlockTimes { value } => {
                self.set_update_block_times(value);
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::SetChimeStyle { style } => {
                self.set_chime_style(style);
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::SetTaskFinished { session_id, finished } => {
                self.set_task_finished(session_id, finished, Some(now));
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::SubmitAssessment {
                session_id,
                rating,
                feedback,
            } => {
                self.submit_session_assessment(session_id, rating, feedback);
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::SubmitReflection {
                session_id,
                energy_rating,
                reflection,
            } => {
                self.submit_session_reflection(session_id, energy_rating, reflection);
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::UpdateNotes { session_id, text } => {
                self.update_session_notes(session_id, text);
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::ToggleSubtask { subtask_id } => {
                self.toggle_subtask(subtask_id, Some(now));
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::AddSubtask { task_id, title } => {
                let trimmed = title.trim();
                let existing: Vec<Subtask> = self
                    .subtasks
                    .iter()
                    .filter(|subtask| subtask.task_id == task_id)
                    .cloned()
                    .collect();
                let order = existing.iter().map(|subtask| subtask.order).max().map_or(0, |max| max + 1);
                let subtask = Subtask {
                    id: SubtaskId::new(),
                    task_id,
                    title: if trimmed.is_empty() { "Subtask".to_string() } else { trimmed.to_string() },
                    completed_at: None,
                    block_id: None,
                    order,
                };
                let _ = self.save_subtask(subtask, "Added subtask");
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::UpdateSubtask { subtask_id, title } => {
                self.update_subtask_title(subtask_id, &title);
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::DeleteSubtask { subtask_id } => {
                let before = self.snapshot();
                remove_by_id(&mut self.subtasks, &subtask_id.to_string());
                self.commit(before, "Deleted subtask");
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::ReorderSubtasks { task_id, ids } => {
                self.reorder_subtasks(task_id, &ids);
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::SelectStation { station, track } => {
                self.set_music_station(station, track);
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::SelectTrack { track } => {
                self.set_music_track(track);
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::ToggleMusic => {
                self.toggle_music();
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::SetMusicVolume { volume } => {
                self.set_music_volume(volume);
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::DismissBlockEnd { session_id } => {
                self.dismiss_block_end(session_id);
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::DismissSummary { session_id } => {
                self.dismiss_session_summary(session_id, Some(now));
                FocusCommandResult {
                    changed: true,
                    events: vec![FocusEvent::SummaryDismissed { session_id }],
                    ..Default::default()
                }
            }
            DesktopCommand::DismissReminder { key } => {
                self.dismiss_reminder(&key, Some(now));
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::MarkNoticeRead { notice_id } => {
                self.mark_notice_read(notice_id, Some(now));
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            DesktopCommand::SetReminderLead { lead_seconds } => {
                self.set_reminder_lead(lead_seconds);
                FocusCommandResult {
                    changed: true,
                    ..Default::default()
                }
            }
            _ => FocusCommandResult::default(),
        }
    }
}

pub fn session_date_key(session: &FocusSession) -> DateKey {
    date_key_of_timestamp(session.ended_at.as_ref().unwrap_or(&session.started_at))
}

pub fn budget_key(title: &str) -> String {
    budget_heads_up_key(title)
}

pub fn music_desktop_state(settings: &MusicSettings) -> DesktopMusicState {
    music_state(settings)
}

pub fn today_from_ms(ms: i64) -> DateKey {
    date_key_of_timestamp(&Timestamp::from_millis(ms))
}

pub fn timestamp_at(date: &DateKey, minutes: f64) -> Timestamp {
    timestamp_for(date, minutes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clock::{Clock, TestClock};
    use crate::domain::{BlockType, FocusSessionStatus, NoticeType};
    use crate::spotlight::{parse_quick_task, ParseQuickTaskOptions, QuickTaskGoal};
    use crate::storage::MemoryStorageAdapter;
    use crate::store::create_local_store;
    use std::sync::Arc;

    fn workspace() -> (Workspace, TestClock) {
        let clock = TestClock::at_local_date(&DateKey::new("2026-12-26").unwrap(), 10, 0);
        let store = create_local_store(MemoryStorageAdapter::new());
        let ws = Workspace::open_at(store, Arc::new(clock.clone())).unwrap();
        (ws, clock)
    }

    struct SessionFailAdapter {
        inner: Arc<MemoryStorageAdapter>,
        fail: Arc<std::sync::atomic::AtomicBool>,
    }

    impl crate::storage::StorageAdapter for SessionFailAdapter {
        fn get(&self, collection: crate::storage::CollectionName, id: &str) -> Result<Option<serde_json::Value>> {
            self.inner.get(collection, id)
        }

        fn put(&self, collection: crate::storage::CollectionName, id: &str, value: &serde_json::Value) -> Result<()> {
            if collection == crate::storage::CollectionName::FocusSessions
                && self.fail.load(std::sync::atomic::Ordering::SeqCst)
            {
                return Err(CoreError::Io("disk full".into()));
            }
            self.inner.put(collection, id, value)
        }

        fn delete(&self, collection: crate::storage::CollectionName, id: &str) -> Result<()> {
            self.inner.delete(collection, id)
        }

        fn list(&self, collection: crate::storage::CollectionName) -> Result<Vec<serde_json::Value>> {
            self.inner.list(collection)
        }

        fn clear(&self, collection: crate::storage::CollectionName) -> Result<()> {
            self.inner.clear(collection)
        }
    }

    #[test]
    fn finish_keeps_the_session_running_when_the_session_save_fails() {
        let clock = TestClock::at_local_date(&DateKey::new("2026-12-26").unwrap(), 10, 0);
        let fail = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let store = create_local_store(SessionFailAdapter {
            inner: Arc::new(MemoryStorageAdapter::new()),
            fail: fail.clone(),
        });
        let mut ws = Workspace::open_at(store, Arc::new(clock.clone())).unwrap();
        let task = task_for(&mut ws, "Deep work", Some(30));
        ws.execute_focus_command(DesktopCommand::StartTask { task_id: task.id }, None);
        let session_id = ws.open_focus_session().unwrap().id;
        clock.advance_secs(600);
        fail.store(true, std::sync::atomic::Ordering::SeqCst);
        let result = ws.execute_focus_command(DesktopCommand::Finish { origin: None }, None);
        fail.store(false, std::sync::atomic::Ordering::SeqCst);
        assert!(!result.changed);
        assert!(result.summary_session_id.is_none());
        assert_eq!(ws.open_focus_session().map(|session| session.id), Some(session_id));
        assert!(ws.task(task.id).unwrap().completed_at.is_none());
        assert!(ws.take_error().is_some());
    }

    fn block_at(ws: &mut Workspace, title: &str, start: f64, end: f64) -> Block {
        let today = ws.today.clone();
        let block = crate::block_editing::create_block(crate::block_editing::CreateBlockInput {
            title: title.to_string(),
            date_key: today,
            start_minutes: start,
            end_minutes: end,
            ..Default::default()
        });
        ws.create_block(block)
    }

    fn task_for(ws: &mut Workspace, title: &str, estimate: Option<u32>) -> Task {
        let task = create_task(CreateTaskInput {
            title: title.to_string(),
            estimated_minutes: estimate,
            now: Some(ws.now()),
            ..Default::default()
        });
        ws.save_task(task, "Created task")
    }

    #[test]
    fn starts_focus_from_block_and_finishes_updating_block_times_and_task() {
        let (mut ws, clock) = workspace();
        let task = task_for(&mut ws, "Deep work", Some(30));
        let block = block_at(&mut ws, "Deep work", 600.0, 660.0);
        let block = Block {
            task_id: Some(task.id),
            ..block
        };
        ws.save_block_commit(block.clone(), "Linked task");
        let session = ws
            .start_focus(StartFocusInput {
                block_id: Some(block.id),
                ..Default::default()
            })
            .expect("starts");
        assert_eq!(session.block_id, Some(block.id));
        assert_eq!(session.task_id, Some(task.id));
        assert_eq!(session.planned_duration_ms, Some(60 * 60_000));
        assert_eq!(session.started_at, ws.now());

        clock.advance_secs(30 * 60);
        let paused = ws.pause_focus(None).expect("paused");
        assert_eq!(paused.status, FocusSessionStatus::Paused);
        clock.advance_secs(10 * 60);
        let resumed = ws.resume_focus(None).expect("resumed");
        assert_eq!(resumed.status, FocusSessionStatus::Active);
        clock.advance_secs(20 * 60);

        let finished = ws.finish_focus(None).expect("finished");
        assert_eq!(finished.session.status, FocusSessionStatus::Ended);
        assert_eq!(finished.session.actual_focus_duration_ms, Some(50 * 60_000));
        assert_eq!(finished.session.focus_quality, Some(71));
        assert_eq!(finished.session.label.as_deref(), Some("Deep work"));
        let updated = finished.block.expect("block");
        assert!(updated.is_completed);
        assert_eq!(updated.end_time, Timestamp::from_millis(updated.start_time.to_millis() + 50 * 60_000));
        assert!(ws.open_focus_session().is_none());
        assert_eq!(ws.latest_ended_session().unwrap().id, finished.session.id);

        // A second start finishes any open session first.
        let block2 = block_at(&mut ws, "Second", 720.0, 780.0);
        let s1 = ws
            .start_focus(StartFocusInput {
                block_id: Some(block2.id),
                pomodoro: PomodoroChoice::Preset(Pomodoro {
                    work_minutes: 25,
                    break_minutes: 5,
                }),
                ..Default::default()
            })
            .unwrap();
        clock.advance_secs(60);
        let block3 = block_at(&mut ws, "Third", 840.0, 900.0);
        let s2 = ws
            .start_focus(StartFocusInput {
                block_id: Some(block3.id),
                pomodoro: PomodoroChoice::Off,
                ..Default::default()
            })
            .unwrap();
        assert_ne!(s1.id, s2.id);
        assert_eq!(ws.latest_ended_session().unwrap().id, s1.id);
        assert!(ws.open_focus_session().is_some());
    }

    #[test]
    fn start_focus_validates_inputs_and_uses_settings_pomodoro() {
        let (mut ws, _clock) = workspace();
        assert!(ws
            .start_focus(StartFocusInput {
                ..Default::default()
            })
            .is_err());
        let missing = BlockId::new();
        assert!(ws
            .start_focus(StartFocusInput {
                block_id: Some(missing),
                ..Default::default()
            })
            .is_err());
        let protected = block_at(&mut ws, "Sleep", 0.0, 360.0);
        let mut protected = protected;
        protected.block_type = BlockType::Protected;
        ws.save_block_commit(protected.clone(), "Protected");
        assert!(ws
            .start_focus(StartFocusInput {
                block_id: Some(protected.id),
                ..Default::default()
            })
            .is_err());

        let task = task_for(&mut ws, "Planned task", Some(45));
        ws.set_focus_pomodoro(PomodoroPreference {
            enabled: true,
            work_minutes: 50,
            break_minutes: 10,
        });
        let session = ws
            .start_focus(StartFocusInput {
                task_id: Some(task.id),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(
            session.pomodoro,
            Some(Pomodoro {
                work_minutes: 50,
                break_minutes: 10
            })
        );
        assert_eq!(session.planned_duration_ms, Some(45 * 60_000));

        // Changing the pomodoro preference updates the open session.
        ws.set_focus_pomodoro(PomodoroPreference {
            enabled: false,
            work_minutes: 50,
            break_minutes: 10,
        });
        assert_eq!(ws.open_focus_session().unwrap().pomodoro, None);
    }

    #[test]
    fn tick_focus_auto_starts_break_and_chime_keys() {
        let (mut ws, clock) = workspace();
        let task = task_for(&mut ws, "Deep work", None);
        let _session = ws
            .start_focus(StartFocusInput {
                task_id: Some(task.id),
                pomodoro: PomodoroChoice::Preset(Pomodoro {
                    work_minutes: 25,
                    break_minutes: 5,
                }),
                ..Default::default()
            })
            .unwrap();
        clock.advance_secs(24 * 60 + 59);
        let tick = ws.tick_focus(None);
        assert_eq!(tick.transition, None);
        clock.advance_secs(1);
        let tick = ws.tick_focus(None);
        assert_eq!(tick.transition, Some(FocusTransition::BreakStarted));
        let on_break = tick.session.unwrap();
        assert_eq!(on_break.id, _session.id);
        assert_eq!(on_break.status, FocusSessionStatus::Paused);
        assert_eq!(on_break.pauses.len(), 1);
        let break_ends = on_break.pauses[0].break_ends_at.clone().unwrap();
        assert_eq!(break_ends.to_millis() - on_break.pauses[0].paused_at.to_millis(), 5 * 60_000);
        assert!(crate::focus::break_chime_key(Some(&on_break), clock.now().to_millis()).is_none());
        clock.advance_secs(5 * 60);
        let key = crate::focus::break_chime_key(Some(&on_break), clock.now().to_millis());
        assert_eq!(key, Some(on_break.pauses[0].paused_at.as_str().to_string()));
    }

    #[test]
    fn summary_feedback_flow_updates_session_task_and_block() {
        let (mut ws, clock) = workspace();
        let task = task_for(&mut ws, "Deep work", Some(30));
        let block = block_at(&mut ws, "Deep work", 600.0, 660.0);
        let block = Block {
            task_id: Some(task.id),
            ..block
        };
        ws.save_block_commit(block.clone(), "Linked task");
        ws.start_focus(StartFocusInput {
            block_id: Some(block.id),
            ..Default::default()
        })
        .unwrap();
        clock.advance_secs(10 * 60);
        let finished = ws.finish_focus(None).unwrap();
        let id = finished.session.id;

        let updated = ws.set_task_finished(id, true, None).unwrap();
        assert_eq!(updated.task_finished, Some(true));
        assert!(ws.task(task.id).unwrap().completed_at.is_some());
        ws.set_task_finished(id, false, None);
        assert!(ws.task(task.id).unwrap().completed_at.is_none());

        let rated = ws
            .submit_session_assessment(id, FocusAssessmentRating::Down, Some("Too short".into()))
            .unwrap();
        assert_eq!(
            rated.assessment,
            Some(FocusAssessment {
                rating: FocusAssessmentRating::Down,
                feedback: Some("Too short".into())
            })
        );
        let reflected = ws
            .submit_session_reflection(id, Some(EnergyRating::Energizing), Some("Good".into()))
            .unwrap();
        assert_eq!(reflected.energy_rating, Some(EnergyRating::Energizing));
        let stored_block = ws.block(block.id).unwrap();
        assert_eq!(stored_block.energy_rating, Some(EnergyRating::Energizing));
        assert_eq!(stored_block.reflection.as_deref(), Some("Good"));

        let dismissed = ws.dismiss_session_summary(id, None).unwrap();
        assert!(dismissed.summary_dismissed_at.is_some());

        ws.update_session_notes(id, "Session notes".into());
        assert_eq!(ws.task(task.id).unwrap().notes, "Session notes");
    }

    #[test]
    fn subtasks_notes_music_reminders_notices_and_budget() {
        let (mut ws, _clock) = workspace();
        let task = task_for(&mut ws, "Task", None);
        let result = ws.execute_focus_command(
            DesktopCommand::AddSubtask {
                task_id: task.id,
                title: "  First subtask  ".into(),
            },
            None,
        );
        assert!(result.changed);
        let subtask = ws.subtasks.iter().find(|item| item.task_id == task.id).cloned().unwrap();
        assert_eq!(subtask.title, "First subtask");
        ws.execute_focus_command(DesktopCommand::ToggleSubtask { subtask_id: subtask.id }, None);
        assert!(ws.subtasks.iter().find(|item| item.id == subtask.id).unwrap().completed_at.is_some());
        ws.execute_focus_command(
            DesktopCommand::UpdateSubtask {
                subtask_id: subtask.id,
                title: "Renamed".into(),
            },
            None,
        );
        assert_eq!(ws.subtasks.iter().find(|item| item.id == subtask.id).unwrap().title, "Renamed");
        ws.execute_focus_command(DesktopCommand::DeleteSubtask { subtask_id: subtask.id }, None);
        assert!(ws.subtasks.iter().all(|item| item.id != subtask.id));

        // Music settings.
        ws.execute_focus_command(
            DesktopCommand::SelectStation {
                station: Some(MusicStationId::Lofi),
                track: Some("dusty".into()),
            },
            None,
        );
        assert_eq!(ws.music_settings.station, Some(MusicStationId::Lofi));
        assert!(ws.music_settings.playing);
        ws.execute_focus_command(DesktopCommand::ToggleMusic, None);
        assert!(!ws.music_settings.playing);
        ws.execute_focus_command(DesktopCommand::SetMusicVolume { volume: 250 }, None);
        assert_eq!(ws.music_settings.volume, 100);
        ws.execute_focus_command(DesktopCommand::SelectTrack { track: Some("midnight".into()) }, None);
        assert_eq!(ws.music_settings.track.as_deref(), Some("midnight"));
        ws.execute_focus_command(DesktopCommand::SelectStation { station: None, track: None }, None);
        assert_eq!(ws.music_settings.station, None);
        assert!(!ws.music_settings.playing);

        // Reminders.
        ws.execute_focus_command(DesktopCommand::ToggleBlockReminders, None);
        assert!(!ws.reminder_settings.enabled);
        ws.execute_focus_command(DesktopCommand::SetReminderLead { lead_seconds: 5000 }, None);
        assert_eq!(ws.reminder_settings.lead_seconds, 3600);
        ws.execute_focus_command(DesktopCommand::DismissReminder { key: "b:1".into() }, None);
        assert!(ws.reminder_settings.dismissed.keys.contains(&"b:1".to_string()));

        // Notices and budget heads-up.
        let notice = ws.add_notice(NoticeType::CoachReminder, "Coach", "Check in", Some("/coach"), None);
        assert_eq!(ws.notices.len(), 1);
        ws.execute_focus_command(DesktopCommand::MarkNoticeRead { notice_id: notice.id }, None);
        assert!(ws.notices[0].read_at.is_some());
        let message = ws.notify_budget_usage("Reddit", 30.0, 26.0, None).expect("heads-up");
        assert_eq!(message, "4 minutes left on Reddit today");
        assert_eq!(ws.notices.len(), 2);
        assert_eq!(ws.notices[1].notice_type, NoticeType::Budget);
        assert!(ws.notify_budget_usage("Reddit", 30.0, 26.0, None).is_none());
        assert!(ws.notify_budget_usage("  ", 30.0, 26.0, None).is_none());
    }

    #[test]
    fn priming_notifications_adds_one_system_notice() {
        let (mut ws, _clock) = workspace();
        let notice = ws.prime_notification_permission(None).expect("notice");
        assert_eq!(notice.title, "Reminders are on");
        assert_eq!(notice.notice_type, NoticeType::System);
        assert_eq!(notice.route.as_deref(), Some("/focus"));
        assert!(ws.desktop_settings.notification_permission_primed);
        assert_eq!(ws.notices.len(), 1);
        assert!(ws.prime_notification_permission(None).is_none());
        assert_eq!(ws.notices.len(), 1);
    }

    #[test]
    fn spotlight_creates_tasks_blocks_and_journal_entries() {
        let (mut ws, clock) = workspace();
        let now = clock.now();
        let parsed = parse_quick_task(
            "Deep work tomorrow at 2pm for 90m #inbox",
            ParseQuickTaskOptions {
                now: Some(now.clone()),
                goals: vec![QuickTaskGoal {
                    id: crate::ids::GoalId::from_uuid(uuid::Uuid::from_u128(7)),
                    name: "Inbox".into(),
                }],
                default_duration_minutes: None,
            },
        );
        let (task, block) = ws.create_spotlight_task(&parsed, now.clone());
        assert_eq!(task.title, "Deep work");
        assert_eq!(task.estimated_minutes, Some(90));
        assert_eq!(task.goal_id, Some(crate::ids::GoalId::from_uuid(uuid::Uuid::from_u128(7))));
        assert_eq!(task.planned_for.as_ref().map(|d| d.as_str()), Some("2026-12-27"));
        let block = block.expect("block");
        assert_eq!(block.task_id, Some(task.id));
        assert_eq!(block.title, "Deep work");
        assert_eq!(
            crate::date::date_key_of_timestamp(&block.start_time).as_str(),
            "2026-12-27"
        );

        let deadline = parse_quick_task(
            "Submit taxes due by friday",
            ParseQuickTaskOptions {
                now: Some(now.clone()),
                goals: vec![],
                default_duration_minutes: None,
            },
        );
        let (task, block) = ws.create_spotlight_task(&deadline, now.clone());
        assert!(block.is_none());
        assert_eq!(task.deadline.as_ref().map(|d| d.as_str()), Some("2027-01-01"));
        assert!(task.planned_for.is_none());

        let entry = ws.add_spotlight_journal_entry("What's on your mind?", now);
        assert_eq!(entry.body, "What's on your mind?");
        assert_eq!(entry.date.as_str(), "2026-12-26");
        assert_eq!(entry.kind, JournalEntryKind::Note);
        assert_eq!(ws.journal_entries.len(), 1);
    }

    #[test]
    fn desktop_snapshot_and_commands_cover_focus_flow() {
        let (mut ws, clock) = workspace();
        let task = task_for(&mut ws, "Deep work", Some(30));
        let block = block_at(&mut ws, "Deep work", 600.0, 660.0);
        let block = Block {
            task_id: Some(task.id),
            ..block
        };
        ws.save_block_commit(block.clone(), "Linked task");
        let started = ws.execute_focus_command(
            DesktopCommand::StartBlock {
                block_id: block.id,
                occurrence_date: Some(ws.today.clone()),
            },
            None,
        );
        assert!(started.changed);
        assert!(matches!(started.events[0], FocusEvent::SessionStarted { .. }));
        let snapshot = ws.desktop_snapshot_at(DesktopTheme::Dark, clock.now().to_millis(), true);
        assert_eq!(snapshot.status, crate::focus::DesktopStatus::Active);
        assert_eq!(snapshot.current_task.as_ref().unwrap().title, "Deep work");
        assert_eq!(snapshot.session_id, started.session.as_ref().map(|s| s.id));

        let paused = ws.execute_focus_command(DesktopCommand::Pause, None);
        assert!(paused.changed);
        assert_eq!(ws.open_focus_session().unwrap().status, FocusSessionStatus::Paused);
        ws.execute_focus_command(DesktopCommand::Resume, None);
        assert_eq!(ws.open_focus_session().unwrap().status, FocusSessionStatus::Active);

        clock.advance_secs(600);
        let finished = ws.execute_focus_command(DesktopCommand::Finish { origin: None }, None);
        assert!(finished.changed);
        assert_eq!(finished.summary_session_id, Some(started.session.unwrap().id));
        let snapshot = ws.desktop_snapshot_at(DesktopTheme::Dark, clock.now().to_millis(), true);
        assert_eq!(snapshot.status, crate::focus::DesktopStatus::Idle);
        let summary = snapshot.summary.expect("summary");
        let summary_id = summary.session_id;
        assert_eq!(summary.label, "Deep work");
        assert_eq!(summary.focused_ms, 10 * 60_000);
        assert_eq!(summary.quality, 17);
        ws.execute_focus_command(
            DesktopCommand::DismissSummary {
                session_id: summary.session_id,
            },
            None,
        );
        let snapshot = ws.desktop_snapshot_at(DesktopTheme::Dark, clock.now().to_millis(), true);
        assert!(snapshot.summary.is_none());
        let stored = ws.focus_sessions.iter().find(|session| session.id == summary_id).unwrap();
        assert!(stored.summary_dismissed_at.is_some());
    }
}
