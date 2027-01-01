//! The eframe application shell: top bar, nav rail, routes, global shortcuts
//! and dialogs.

use eframe::egui::*;
use sf_core::{
    active_season, add_days, today_key, ChimePhase, CommandOrigin, DesktopCommand, DesktopSettings,
    DesktopStatus, DesktopTheme, FocusEvent, FocusTransition, GoalKind, MemoryStorageAdapter,
    ReminderCandidateBlock, ReminderWindowData, SpotlightMode, SummaryOwner, Timestamp, Workspace,
};
use std::collections::HashSet;

use crate::audio::{AudioBackend, AudioEngine};
use crate::calendar;
use crate::coach;
use crate::focus;
use crate::icons::{icon, I};
use crate::journal;
use crate::journal::{JournalHost, UnavailableJournalHost};
use crate::season;
use crate::state::{now_secs, Route, SeasonFlow, SettingsTab, SummaryDraft, UiState};
use crate::tasks;
use crate::theme::{apply, install_fonts, Theme, W};
use crate::widgets::*;
use crate::windows;

pub struct SfApp {
    pub ws: Workspace,
    pub ui: UiState,
    pub fonts_installed: bool,
    pub ctx: Option<Context>,
    pub live_today: bool,
    pub audio: AudioEngine,
    pub journal_host: Box<dyn JournalHost>,
    pub detached_windows: bool,
    pub coach_pending: Option<CoachPending>,
}

/// A Coach reply computed on a background thread so a slow provider never blocks the window.
pub struct CoachPending {
    pub handle: std::thread::JoinHandle<sf_core::Result<sf_core::AskCoachResult>>,
    pub thread: Option<sf_core::CoachThreadId>,
    pub epoch: u64,
}

impl SfApp {
    pub fn new(mut ws: Workspace) -> Self {
        let today = ws.today.clone();
        let mut ui = UiState::new(today);
        let mut restored_summary = false;
        if ws.open_focus_session().is_none() {
            if let Some(latest) = ws
                .latest_ended_session()
                .filter(|session| session.summary_dismissed_at.is_none())
            {
                ui.focus.summary_session = Some(latest.id);
                restored_summary = true;
                if ws.desktop_settings.summary_owner == Some(SummaryOwner::Widget) {
                    ui.focus.floating.visible = true;
                }
            }
        }
        if !restored_summary && ws.desktop_settings.summary_owner.is_some() {
            let settings = DesktopSettings {
                summary_owner: None,
                ..ws.desktop_settings.clone()
            };
            ws.save_desktop_settings(settings);
        }
        Self {
            ws,
            ui,
            fonts_installed: false,
            ctx: None,
            live_today: false,
            audio: AudioEngine::default(),
            journal_host: Box::new(UnavailableJournalHost),
            detached_windows: false,
            coach_pending: None,
        }
    }

    pub fn with_live_today(mut self) -> Self {
        self.live_today = true;
        self.ws.clock = std::sync::Arc::new(sf_core::SystemClock);
        self
    }

    pub fn with_audio(mut self, backend: Box<dyn AudioBackend>) -> Self {
        self.audio.set_backend(backend);
        self
    }

    pub fn with_detached_windows(mut self) -> Self {
        self.detached_windows = true;
        self
    }

    pub fn focus_command(&mut self, command: DesktopCommand) {
        let origin = match &command {
            DesktopCommand::Finish { origin } => *origin,
            _ => None,
        };
        let result = self.ws.execute_focus_command(command, None);
        let started = result
            .events
            .iter()
            .any(|event| matches!(event, FocusEvent::SessionStarted { .. }));
        if started {
            if let Some(previous) = self
                .ws
                .latest_ended_session()
                .filter(|session| session.summary_dismissed_at.is_none())
            {
                self.ws.dismiss_session_summary(previous.id, None);
            }
            self.ui.focus.summary_draft = None;
            self.ui.focus.summary_session = None;
            self.ui.focus.reminder.current = None;
            self.ui.focus.reminder.notice_shown = None;
            self.clear_summary_owner();
            let title = result
                .session
                .as_ref()
                .and_then(|session| {
                    session
                        .label
                        .clone()
                        .or_else(|| session.block_id.and_then(|id| self.ws.block(id).map(|block| block.title.clone())))
                        .or_else(|| session.task_id.and_then(|id| self.ws.task(id).map(|task| task.title.clone())))
                })
                .unwrap_or_else(|| "Focus".to_string());
            self.ui.toast(format!("Focus started — {title}"));
        }
        if let Some(session_id) = result.summary_session_id {
            self.ui.focus.summary_session = Some(session_id);
            let owner = if origin == Some(CommandOrigin::Widget) {
                SummaryOwner::Widget
            } else {
                SummaryOwner::Main
            };
            let settings = DesktopSettings {
                summary_owner: Some(owner),
                ..self.ws.desktop_settings.clone()
            };
            self.ws.save_desktop_settings(settings);
            if owner == SummaryOwner::Widget {
                self.ui.focus.summary_draft = None;
            } else {
                self.ui.focus.floating.visible = false;
                self.ui.focus.floating.hover_expanded = false;
            }
        }
        if result
            .events
            .iter()
            .any(|event| matches!(event, FocusEvent::SummaryDismissed { .. }))
        {
            self.ui.focus.summary_draft = None;
            self.ui.focus.summary_session = None;
            self.clear_summary_owner();
            if self.ws.open_focus_session().is_none() {
                self.ui.focus.floating.visible = false;
                self.ui.focus.floating.hover_expanded = false;
            }
        }
        if result.changed {
            self.ui.blocking_refresh_requested = true;
            if self.ui.focus.floating.mini != self.ws.focus_settings.widget_mini {
                self.ui.focus.floating.mini = self.ws.focus_settings.widget_mini;
                self.ui.focus.floating.hover_expanded = false;
            }
            let now_ms = self.ws.now().to_millis();
            let theme = if self.ui.dark {
                DesktopTheme::Dark
            } else {
                DesktopTheme::Light
            };
            self.ui.focus.snapshot = self.ws.desktop_snapshot(
                self.ui.focus.summary_session,
                theme,
                now_ms,
                self.ui.focus.floating.visible,
            );
            self.ui.focus.snapshot_at = now_ms;
            self.audio.sync_music(&self.ws.music_settings);
        }
    }

    pub fn start_focus_block(&mut self, block_id: sf_core::BlockId, occurrence_date: Option<sf_core::DateKey>) {
        self.focus_command(DesktopCommand::StartBlock {
            block_id,
            occurrence_date,
        });
    }

    pub fn start_focus_task(&mut self, task_id: sf_core::TaskId) {
        self.focus_command(DesktopCommand::StartTask { task_id });
    }

    /// Routes a `superfocus://` link the way the mobile parser does. Unknown
    /// links leave the current screen alone.
    pub fn handle_deep_link(&mut self, url: &str) {
        let intent = sf_core::mobile_intent::resolve_mobile_url(url);
        if intent == Default::default() {
            return;
        }
        let today = self.ws.now();
        match intent.tab {
            Some(sf_core::mobile_intent::MobileTab::Calendar) => self.ui.route = Route::Calendar,
            Some(sf_core::mobile_intent::MobileTab::Tasks) => self.ui.route = Route::Tasks,
            Some(sf_core::mobile_intent::MobileTab::Coach) => self.ui.route = Route::Coach,
            Some(sf_core::mobile_intent::MobileTab::Journal) => self.ui.route = Route::Journal,
            Some(sf_core::mobile_intent::MobileTab::Focus) => self.ui.route = Route::Focus,
            Some(sf_core::mobile_intent::MobileTab::Braindump) => {
                self.ui.route = Route::Journal;
                self.ui.journal.braindump_open = true;
                if let Some(text) = intent.brain_dump_text {
                    self.ui.journal.braindump_text = text;
                }
            }
            Some(sf_core::mobile_intent::MobileTab::Settings) => self.ui.settings.open = true,
            Some(sf_core::mobile_intent::MobileTab::Blocking) => self.ui.settings.open_tab(SettingsTab::Blocking),
            _ => {}
        }
        if let Some((block_id, occurrence_date)) = &intent.open_block {
            if let Ok(block_id) = block_id.parse::<sf_core::BlockId>() {
                let date = occurrence_date.clone().unwrap_or_else(|| sf_core::date_key_of_timestamp(&today));
                self.ui.current_date = date.clone();
                self.ui.select_block(block_id, date);
            }
        }
        if let Some(block_id) = &intent.start_focus_block_id {
            if let Ok(block_id) = block_id.parse::<sf_core::BlockId>() {
                self.start_focus_block(block_id, None);
            }
        }
        match intent.focus_action {
            Some(sf_core::mobile_intent::FocusAction::Pause) => self.focus_command(DesktopCommand::Pause),
            Some(sf_core::mobile_intent::FocusAction::End) => self.focus_command(DesktopCommand::Finish { origin: None }),
            None => {}
        }
        if let Some(task_id) = &intent.open_task_id {
            if let Ok(task_id) = task_id.parse::<sf_core::TaskId>() {
                self.ui.selected_task_id = Some(task_id);
            }
        }
        if let Some(habit_id) = &intent.toggle_habit_id {
            if let Ok(task_id) = habit_id.parse::<sf_core::TaskId>() {
                if let Some(task) = self.ws.task(task_id).cloned() {
                    let day = sf_core::date_key_of_timestamp(&today);
                    let completed = !sf_core::is_task_completed_on(&task, &day);
                    self.ws.toggle_task_complete(&task, completed, &day);
                }
            }
        }
        if let Some(report_id) = &intent.open_report_id {
            self.ui.coach.report_id = Some(report_id.clone());
        }
        self.show_main();
        if intent.quick_add {
            self.open_spotlight(SpotlightMode::Task);
        }
    }

    pub fn open_spotlight(&mut self, mode: SpotlightMode) {
        self.ui.focus.spotlight.open(mode);
    }

    pub fn close_spotlight(&mut self) {
        self.ui.focus.spotlight.close();
    }

    pub fn toggle_widget(&mut self) {
        let visible = !self.ui.focus.floating.visible;
        if !visible {
            self.flush_floating_notes();
        }
        self.ui.focus.floating.visible = visible;
        if visible {
            self.ui.focus.floating.mini = self.ws.focus_settings.widget_mini;
            self.ui.focus.floating.hover_expanded = false;
        }
    }

    fn clear_summary_owner(&mut self) {
        if self.ws.desktop_settings.summary_owner.is_some() {
            let settings = DesktopSettings {
                summary_owner: None,
                ..self.ws.desktop_settings.clone()
            };
            self.ws.save_desktop_settings(settings);
        }
    }

    pub fn flush_floating_notes(&mut self) {
        self.ui.focus.floating.notes_deadline_ms = None;
        if let Some((session_id, text)) = self.ui.focus.floating.notes_pending.take() {
            self.focus_command(DesktopCommand::UpdateNotes { session_id, text });
        }
    }

    pub fn show_main(&mut self) {
        self.close_spotlight();
        if let Some(ctx) = &self.ctx {
            ctx.send_viewport_cmd(ViewportCommand::Visible(true));
            ctx.send_viewport_cmd(ViewportCommand::Focus);
        }
    }

    pub fn dismiss_block_reminder(&mut self, block_id: sf_core::BlockId, start_ms: i64) {
        let key = sf_core::reminder_dismiss_key(&block_id.to_string(), start_ms);
        self.focus_command(DesktopCommand::DismissReminder { key });
        self.ui.focus.reminder.current = None;
    }

    pub fn open_notice(&mut self, notice_id: sf_core::NoticeId, route: Option<&str>) {
        self.focus_command(DesktopCommand::MarkNoticeRead { notice_id });
        self.ui.focus.reminder.current = None;
        self.ui.focus.reminder.notice_shown = None;
        if let Some(route) = route {
            match route.split('?').next().unwrap_or(route) {
                "/focus" => self.ui.route = Route::Focus,
                "/journal" => self.ui.route = Route::Journal,
                "/tasks" => self.ui.route = Route::Tasks,
                "/season" => self.ui.route = Route::Season,
                "/" | "" => self.ui.route = Route::Calendar,
                _ => {}
            }
            self.show_main();
        }
    }

    pub fn tick_focus(&mut self, now: Timestamp) {
        let now_ms = now.to_millis();
        if self
            .ui
            .focus
            .floating
            .notes_deadline_ms
            .is_some_and(|deadline| now_ms >= deadline)
        {
            self.flush_floating_notes();
        }
        let theme = if self.ui.dark {
            DesktopTheme::Dark
        } else {
            DesktopTheme::Light
        };
        let tick = self.ws.tick_focus(Some(now.clone()));
        let style = self.ws.focus_settings.chime_style;
        let break_started = tick.transition == Some(FocusTransition::BreakStarted);
        if break_started {
            self.audio.play_chime(style, ChimePhase::FocusEnd);
        }
        let key = sf_core::break_chime_key(tick.session.as_ref(), now_ms);
        if break_started {
            if key.is_some() {
                self.ui.focus.last_break_chime_key = key;
            }
        } else if !self.ui.focus.chime_initialized {
            self.ui.focus.last_break_chime_key = key;
        } else if let Some(key) = key {
            if self.ui.focus.last_break_chime_key.as_deref() != Some(key.as_str()) {
                self.ui.focus.last_break_chime_key = Some(key);
                self.audio.play_chime(style, ChimePhase::BreakEnd);
            }
        }
        self.ui.focus.chime_initialized = true;

        let snapshot = self.ws.desktop_snapshot(
            self.ui.focus.summary_session,
            theme,
            now_ms,
            self.ui.focus.floating.visible,
        );
        self.ui.focus.snapshot = snapshot.clone();
        self.ui.focus.snapshot_at = now_ms;
        self.ui.focus.reminder_now_ms = now_ms;

        if let Some(session_id) = snapshot.session_id {
            if self.ui.focus.auto_shown_session != Some(session_id) {
                self.ui.focus.auto_shown_session = Some(session_id);
                if self.ws.focus_settings.auto_show_widget {
                    self.ui.focus.floating.visible = true;
                    self.ui.focus.floating.mini = self.ws.focus_settings.widget_mini;
                    self.ui.focus.floating.hover_expanded = false;
                    self.ui.focus.floating.expanded = false;
                    self.ui.focus.floating.station_menu_open = false;
                }
            }
            if let Some(block_id) = snapshot.current_task.as_ref().and_then(|task| task.block_id) {
                let raw = block_id.to_string();
                let dismissed_today = self.ws.reminder_settings.dismissed.day == self.ws.today
                    && self
                        .ws
                        .reminder_settings
                        .dismissed
                        .keys
                        .iter()
                        .any(|item| item == &raw);
                if !dismissed_today {
                    self.ws.dismiss_reminder(&raw, Some(now.clone()));
                }
            }
        } else {
            self.ui.focus.auto_shown_session = None;
        }

        if snapshot.summary.is_none() && self.ui.focus.summary_session.is_some() {
            self.ui.focus.summary_session = None;
            self.ui.focus.summary_draft = None;
            self.clear_summary_owner();
        }
        match &snapshot.summary {
            Some(summary) => {
                if self
                    .ui
                    .focus
                    .summary_draft
                    .as_ref()
                    .is_none_or(|draft| draft.session_id != summary.session_id)
                {
                    self.ui.focus.summary_draft = Some(SummaryDraft::from_summary(summary));
                }
            }
            None => self.ui.focus.summary_draft = None,
        }

        self.evaluate_reminder(now, theme);
        self.audio.sync_music(&self.ws.music_settings);
    }

    fn evaluate_reminder(&mut self, now: Timestamp, theme: DesktopTheme) {
        let now_ms = now.to_millis();
        let today = self.ws.today.clone();
        let snapshot = self.ui.focus.snapshot.clone();
        let rolled = sf_core::rollover_dismissed(&self.ws.reminder_settings.dismissed, &today);
        let dismissed: HashSet<String> = rolled.keys.into_iter().collect();
        let candidates: Vec<ReminderCandidateBlock> = snapshot
            .remaining_blocks
            .iter()
            .map(|block| ReminderCandidateBlock {
                block_id: block.block_id.to_string(),
                start_ms: block.start_ms,
                kind: Some(block.kind.reminder_kind()),
            })
            .collect();
        let candidate = if self.ws.reminder_settings.enabled {
            sf_core::pick_reminder_candidate(
                &candidates,
                |candidate| candidate.block_id.as_str(),
                |candidate| candidate.start_ms,
                self.ws.reminder_settings.lead_seconds,
                now_ms,
                &dismissed,
            )
        } else {
            None
        };
        if let Some(candidate) = candidate {
            if let Some(block) = snapshot
                .remaining_blocks
                .iter()
                .find(|block| block.block_id.to_string() == candidate.block_id)
            {
                self.ui.focus.reminder.current = Some(ReminderWindowData::Block(sf_core::BlockReminderData {
                    block_id: block.block_id,
                    title: block.task_title.clone(),
                    color: block.goal_color.clone(),
                    goal_name: None,
                    goal_icon: None,
                    block_kind: block.kind.reminder_kind(),
                    start_ms: block.start_ms,
                    lead_seconds: self.ws.reminder_settings.lead_seconds,
                    theme,
                    session_running: snapshot.status != DesktopStatus::Idle,
                }));
                return;
            }
        }
        if let Some(ReminderWindowData::Notice(current)) = &self.ui.focus.reminder.current {
            let active_id = current.id;
            let shown_at = self
                .ui
                .focus
                .reminder
                .notice_shown
                .filter(|(id, _)| *id == active_id)
                .map(|(_, at)| at)
                .unwrap_or(now_ms);
            let read = self
                .ws
                .notices
                .iter()
                .find(|notice| notice.id == active_id)
                .is_none_or(|notice| notice.read_at.is_some());
            if read || now_ms.saturating_sub(shown_at) >= sf_core::NOTICE_LINGER_MS {
                self.ui.focus.reminder.seen_notices.insert(active_id);
                self.ui.focus.reminder.current = None;
                self.ui.focus.reminder.notice_shown = None;
            } else {
                return;
            }
        }
        let notice = self
            .ws
            .notices
            .iter()
            .filter(|notice| notice.read_at.is_none() && !self.ui.focus.reminder.seen_notices.contains(&notice.id))
            .min_by(|a, b| {
                a.created_at
                    .as_str()
                    .cmp(b.created_at.as_str())
                    .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
            })
            .cloned();
        if let Some(notice) = notice {
            let cta = sf_core::reminder_data_cta_label(notice.notice_type, notice.route.as_deref());
            self.ui.focus.reminder.notice_shown = Some((notice.id, now_ms));
            self.ui.focus.reminder.current = Some(ReminderWindowData::Notice(sf_core::NoticeReminderData {
                id: notice.id,
                notice_type: notice.notice_type,
                title: notice.title.clone(),
                body: notice.body.clone(),
                cta_label: cta,
                route: notice.route.clone(),
                theme,
            }));
        } else {
            self.ui.focus.reminder.current = None;
            self.ui.focus.reminder.notice_shown = None;
        }
    }

    pub fn refresh_today(&mut self) {
        if !self.live_today {
            return;
        }
        let today = self.ws.clock.today();
        if today != self.ws.today {
            let previous = self.ws.today.clone();
            self.ws.today = today.clone();
            if self.ui.current_date == previous {
                self.ui.current_date = today;
            }
        }
    }

    pub fn last_ctx(&self) -> &Context {
        self.ctx.as_ref().expect("show() sets the egui context")
    }

    pub fn with_memory() -> Self {
        let today = today_key();
        let store = sf_core::create_local_store(MemoryStorageAdapter::new());
        let _ = sf_core::seed_sample_data(&store, &today, &Timestamp::now());
        let ws = Workspace::open(store, today).expect("workspace opens");
        Self::new(ws)
    }

    pub fn toast(&mut self, text: impl Into<String>) {
        self.ui.toast(text);
    }

    pub fn show(&mut self, ctx: &Context) {
        self.ctx = Some(ctx.clone());
        self.refresh_today();
        if !self.fonts_installed {
            install_fonts(ctx);
            self.fonts_installed = true;
            ctx.request_repaint();
            return;
        }
        let t = Theme::new(self.ui.dark);
        apply(ctx, &t);
        let now = self.ws.now();
        self.tick_focus(now);
        crate::coach::poll_coach_pending(self, ctx);
        self.ui.hour_height = self.ws.calendar_settings.hour_height as f32;
        self.refresh_hover_from_pointer(ctx);
        self.handle_global_shortcuts(ctx);
        self.ui.hit_all_day.clear();
        self.ui.hit_all_day_blocks.clear();
        self.ui.hit_stack.clear();
        self.ui.hit_blocks.clear();
        self.ui.hit_columns.clear();
        self.ui.grid_clip = None;
        self.ui.hovered_block = None;
        self.ui.hovered_slot = None;
        self.ui.hovered_stack_task_id = None;
        if self.ui.route != Route::Tasks && self.ui.task_synced.is_some() {
            self.ui.reset_task_detail_sync();
        }
        self.render_shell(ctx, &t);
        self.render_shortcuts_help(ctx, &t);
        calendar::render_scope_dialog(self, ctx, &t);
        self.render_goal_dialogs(ctx, &t);
        season::render_season_flows(self, ctx, &t);
        focus::render_summary_modal(self, ctx, &t);
        crate::blocking::top_thing_done_dialog(self, ctx, &t);
        crate::blocking::settings_dialog(self, ctx, &t);
        crate::coach::compass_dialog(self, ctx, &t);
        crate::coach::kickoff_dialog(self, ctx, &t);
        crate::coach::report_dialog(self, ctx, &t);
        if self.detached_windows {
            self.render_detached_windows(ctx, &t);
        } else {
            windows::floating_window(self, ctx, &t);
            windows::reminder_window(self, ctx, &t);
            windows::spotlight_window(self, ctx, &t);
            crate::shield::shield_overlay(self, ctx, &t);
        }
        if let Some(error) = self.ws.take_error() {
            self.ui.toast(format!("Couldn't save that change: {error}"));
        }
        self.render_toast(ctx, &t);
        if let Some(toast) = &self.ui.toast {
            let remaining = (toast.until - now_secs()).max(0.05);
            ctx.request_repaint_after(std::time::Duration::from_secs_f64(remaining));
        }
        if (self.live_today && self.ui.focus.snapshot.status != DesktopStatus::Idle)
            || self.ui.journal.recording
        {
            ctx.request_repaint_after(std::time::Duration::from_millis(250));
        }
        self.ui.text_focus = ctx.memory(|memory| memory.focused().is_some());
    }

    fn refresh_hover_from_pointer(&mut self, ctx: &Context) {
        self.ui.hovered_block = None;
        self.ui.hovered_slot = None;
        self.ui.hovered_stack_task_id = None;
        let Some(pointer) = ctx.input(|i| i.pointer.hover_pos()) else {
            return;
        };
        if let Some((task_id, _)) = self.ui.hit_stack.iter().find(|(_, rect)| rect.contains(pointer)) {
            self.ui.hovered_stack_task_id = Some(*task_id);
        }
        if let Some((block_id, date, _)) = self
            .ui
            .hit_all_day_blocks
            .iter()
            .find(|(_, _, rect)| rect.contains(pointer))
        {
            self.ui.hovered_block = Some((*block_id, date.clone()));
        } else if self.ui.grid_clip.is_some_and(|clip| clip.contains(pointer)) {
            if let Some((block_id, date, _)) = self
                .ui
                .hit_blocks
                .iter()
                .find(|(_, _, rect)| rect.contains(pointer))
            {
                self.ui.hovered_block = Some((*block_id, date.clone()));
            }
        }
        if self.ui.grid_clip.is_some_and(|clip| clip.contains(pointer)) {
            if let Some((date, column)) = self
                .ui
                .hit_columns
                .iter()
                .find(|(_, rect)| rect.contains(pointer))
            {
                let hour_height = self.ui.hour_height.max(1.0);
                let raw = ((pointer.y - column.top()) / hour_height) * 60.0;
                let snapped = (raw / 15.0).round() * 15.0;
                self.ui.hovered_slot = Some((date.clone(), snapped.clamp(0.0, 1440.0) as f64));
            }
        }
    }

    fn render_shell(&mut self, ctx: &Context, t: &Theme) {
        if self.ui.route != Route::Journal && self.ui.journal.recording {
            self.toggle_voice_recording(self.ui.journal.recording_braindump);
        }
        if self.ui.focus.snapshot.status != DesktopStatus::Idle {
            TopBottomPanel::top("focus-bar")
                .exact_height(44.0)
                .frame(Frame::new().fill(t.bg))
                .show(ctx, |ui| {
                    focus::focus_bar(self, ui, t);
                });
        }
        TopBottomPanel::top("topbar")
            .exact_height(44.0)
            .frame(Frame::new().fill(t.bg))
            .show(ctx, |ui| {
                self.render_top_bar(ui, t);
            });
        CentralPanel::default()
            .frame(Frame::new().fill(t.bg).inner_margin(Margin::same(0)))
            .show(ctx, |ui| {
                let body_size = ui.available_size();
                ui.allocate_ui_with_layout(body_size, Layout::left_to_right(Align::Min), |ui| {
                    ui.set_min_size(body_size);
                    ui.add_space(8.0);
                    self.render_nav_rail(ui, t);
                    ui.add_space(8.0);
                    let available = ui.available_size();
                    ui.allocate_ui_with_layout(available, Layout::top_down(Align::Min), |ui| {
                        ui.set_min_size(available);
                        match self.ui.route {
                            Route::Calendar => calendar::calendar_page(self, ui, t),
                            Route::Tasks => tasks::tasks_page(self, ui, t),
                            Route::Season => season::season_page(self, ui, t),
                            Route::Toolkit => placeholder_page(ui, t, "Toolkit", "Extensions, loops and integrations land in a later Rust slice."),
                            Route::Journal => journal::journal_page(self, ui, t),
                            Route::Focus => focus::focus_page(self, ui, t),
                            Route::Coach => coach::coach_page(self, ui, t),
                        }
                    });
                });
            });
    }

    fn render_top_bar(&mut self, ui: &mut Ui, t: &Theme) {
        let rect = ui.max_rect();
        ui.allocate_ui_with_layout(rect.size(), Layout::left_to_right(Align::Center), |ui| {
            ui.add_space(8.0);
            let toggle_label = if self.ui.rail_collapsed {
                "Expand navigation"
            } else {
                "Collapse navigation"
            };
            let (btn_rect, _) = ui.allocate_exact_size(vec2(32.0, 32.0), Sense::hover());
            if icon_btn(
                ui,
                btn_rect,
                "rail-toggle",
                if self.ui.rail_collapsed { I::Expand } else { I::Sidebar },
                18.0,
                t,
                toggle_label,
            )
            .clicked()
            {
                self.ui.rail_collapsed = !self.ui.rail_collapsed;
            }
            let available = ui.available_width();
            ui.allocate_ui_with_layout(vec2(available, 44.0), Layout::left_to_right(Align::Center), |ui| {
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    ui.add_space(8.0);
                    let score = self.ws.focus_score(&self.ui.current_date);
                    let score_trigger = header_icon_button(ui, t, "focus-score", I::Bolt, "Focus score");
                    popup(ui, &score_trigger, "focus-score-pop", |ui| {
                        ui.set_width(260.0);
                        ui.horizontal(|ui| {
                            ui.label(rt("Focus score", 12.0, W::M, t.fg));
                            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                ui.label(rt(format!("{}%", score.score), 18.0, W::S, t.fg));
                            });
                        });
                        progress(ui, t, score.fraction, 240.0, 6.0);
                        let remaining = score.detail.total_blocks.saturating_sub(score.detail.completed_blocks);
                        ui.label(rt(
                            format!(
                                "{} of {} planned minutes done",
                                score.detail.completed_minutes, score.detail.total_minutes
                            ),
                            11.0,
                            W::R,
                            t.muted,
                        ));
                        ui.label(rt(
                            format!(
                                "{} {} completed · {} remaining",
                                score.detail.completed_blocks,
                                if score.detail.completed_blocks == 1 { "task" } else { "tasks" },
                                remaining
                            ),
                            11.0,
                            W::R,
                            t.muted,
                        ));
                    });
                    let mobile = header_icon_button(ui, t, "mobile", I::Mobile, "Download mobile app");
                    popup(ui, &mobile, "mobile-pop", |ui| {
                        ui.set_min_width(200.0);
                        ui.label(rt("Download mobile app", 11.0, W::M, t.muted));
                        if menu_item(ui, t, I::Mobile, "iPhone", "", false, false) {
                            self.ui.toast("The iOS companion lands in GTD-276.");
                            ui.close_menu();
                        }
                        if menu_item(ui, t, I::Mobile, "Android", "", false, false) {
                            self.ui.toast("The Android companion lands in GTD-278.");
                            ui.close_menu();
                        }
                    });
                    let help = header_icon_button(ui, t, "help", I::Help, "Help us improve");
                    popup(ui, &help, "help-pop", |ui| {
                        ui.set_min_width(220.0);
                        ui.label(rt("Help us improve", 11.0, W::M, t.muted));
                        if menu_item(ui, t, I::Spark, "Replay walkthrough", "", false, false) {
                            self.ui.toast("Walkthrough lands in a later Rust slice.");
                            ui.close_menu();
                        }
                        if menu_item(ui, t, I::Keys, "Keyboard shortcuts", "", false, false) {
                            self.ui.shortcuts_help_open = true;
                            ui.close_menu();
                        }
                        if menu_item(ui, t, I::Spark, "Request a feature", "", false, false) {
                            self.ui.toast("Thanks — feedback stays local in the clone.");
                            ui.close_menu();
                        }
                        if menu_item(ui, t, I::Flag, "Report a bug", "", false, false) {
                            self.ui.toast("Thanks — feedback stays local in the clone.");
                            ui.close_menu();
                        }
                        if menu_item(ui, t, I::Chat, "Ask a question", "", false, false) {
                            self.ui.toast("Thanks — feedback stays local in the clone.");
                            ui.close_menu();
                        }
                    });
                    let kickoff_label = "Kick off your Season";
                    if button(ui, t, None, kickoff_label, Look::Primary, vec2(0.0, 32.0), true).clicked() {
                        self.ui.route = Route::Season;
                        self.ws.ensure_season_plan();
                        self.ui.season_flow = Some(SeasonFlow::Plan);
                    }
                });
            });
        });
        let seg_rect = Rect::from_center_size(pos2(rect.center().x, rect.center().y), vec2(220.0, 32.0));
        let mut seg_ui = ui.new_child(
            UiBuilder::new()
                .max_rect(seg_rect)
                .layout(Layout::left_to_right(Align::Center)),
        );
        let options = [
            ("Day", self.ui.view == CalendarViewKind::Day),
            ("Week", self.ui.view == CalendarViewKind::Week),
            ("Month", self.ui.view == CalendarViewKind::Month),
        ];
        if let Some(index) = segmented(&mut seg_ui, t, "Calendar view", &options, 32.0) {
            self.ui.view = match index {
                0 => CalendarViewKind::Day,
                1 => CalendarViewKind::Week,
                _ => CalendarViewKind::Month,
            };
            self.ui.route = Route::Calendar;
        }
    }

    fn render_nav_rail(&mut self, ui: &mut Ui, t: &Theme) {
        let height = ui.available_height() - 8.0;
        let width = if self.ui.rail_collapsed { 56.0 } else { self.ui.rail_width };
        let frame = Frame::new()
            .fill(t.card)
            .stroke(Stroke::new(1.0, t.border))
            .corner_radius(12)
            .inner_margin(8);
        let outer = ui.allocate_ui_with_layout(vec2(width, height), Layout::top_down(Align::Min), |ui| {
            frame.show(ui, |ui| {
                ui.set_min_size(vec2(width - 16.0, height - 16.0));
                ui.set_max_width(width - 16.0);
                self.render_nav_contents(ui, t);
            });
        });
        let _ = outer;
    }

    fn render_nav_contents(&mut self, ui: &mut Ui, t: &Theme) {
        let collapsed = self.ui.rail_collapsed;
        let nav_items = [
            (Route::Season, "Season", I::Compass),
            (Route::Toolkit, "Toolkit", I::Toolbox),
            (Route::Tasks, "Tasks", I::Task),
            (Route::Journal, "Journal", I::Book),
            (Route::Focus, "Focus", I::Timer),
            (Route::Coach, "Coach", I::Spark),
        ];
        for (route, label, icon_id) in nav_items {
            let active = self.ui.route == route;
            let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), 32.0), Sense::hover());
            let r = ui.interact(rect, ui.id().with(("nav", label)), Sense::click());
            if active || r.hovered() {
                ui.painter().rect_filled(rect, 8, t.selected);
            }
            let icon_x = if collapsed { rect.center().x } else { rect.left() + 16.0 };
            icon(
                ui.painter(),
                icon_id,
                pos2(icon_x, rect.center().y),
                16.0,
                if active { t.fg } else { t.muted },
            );
            if route == Route::Season {
                ui.painter().circle_filled(
                    pos2(icon_x + 8.0, rect.center().y - 7.0),
                    3.0,
                    t.coach,
                );
            }
            if !collapsed {
                put_cut(
                    ui.painter(),
                    pos2(rect.left() + 30.0, rect.center().y),
                    label,
                    12.0,
                    if active { W::S } else { W::M },
                    if active { t.fg } else { t.fg },
                    rect.width() - 36.0,
                );
            }
            r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, label));
            if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                self.ui.route = route;
                self.ui.season_flow = None;
            }
        }
        ui.add_space(4.0);
        let rail_scroll_height = (ui.available_height() - 40.0).max(80.0);
        ScrollArea::vertical()
            .id_salt("rail-scroll")
            .auto_shrink([false, false])
            .max_height(rail_scroll_height)
            .show(ui, |ui| {
                self.render_goal_group(ui, t, GoalKind::Season, "Season goals", "New goal");
                ui.add_space(8.0);
                self.render_goal_group(ui, t, GoalKind::Support, "Support areas", "New support area");
            });
        ui.horizontal(|ui| {
            let display_name = if self.ws.app_settings.profile.display_name.trim().is_empty() {
                "Friend".to_string()
            } else {
                self.ws.app_settings.profile.display_name.trim().to_string()
            };
            ui.horizontal(|ui| {
                if !collapsed {
                    let settings_label = "Settings";
                    let (rect, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                    if icon_btn(ui, rect, "nav-settings", I::Gear, 16.0, t, settings_label).clicked() {
                        self.ui.settings.open_tab(SettingsTab::Blocking);
                    }
                }
                let user_label = format!("Menu — {display_name}");
                let (rect, _) = ui.allocate_exact_size(vec2(if collapsed { 40.0 } else { ui.available_width() }, 32.0), Sense::hover());
                let r = ui.interact(rect, ui.id().with("user-menu"), Sense::click());
                if r.hovered() {
                    ui.painter().rect_filled(rect, 16, t.hover);
                }
                let initials: String = display_name
                    .split_whitespace()
                    .take(2)
                    .filter_map(|part| part.chars().next())
                    .collect::<String>()
                    .to_uppercase();
                let avatar = Rect::from_center_size(pos2(rect.left() + 14.0, rect.center().y), vec2(28.0, 28.0));
                ui.painter().circle_filled(avatar.center(), 14.0, t.surface3);
                put(
                    ui.painter(),
                    avatar.center(),
                    Align2::CENTER_CENTER,
                    if initials.is_empty() { "F" } else { &initials },
                    11.0,
                    W::M,
                    t.fg,
                );
                if !collapsed {
                    put_cut(
                        ui.painter(),
                        pos2(rect.left() + 36.0, rect.center().y),
                        &display_name,
                        12.0,
                        W::M,
                        t.fg,
                        rect.width() - 40.0,
                    );
                }
                r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, &user_label));
                let r = r.on_hover_cursor(CursorIcon::PointingHand);
                popup(ui, &r, "user-pop", |ui| {
                    ui.set_min_width(220.0);
                    ui.label(rt(&display_name, 12.0, W::M, t.fg));
                    let email = if self.ws.app_settings.profile.email.trim().is_empty() {
                        "Local-first · no account".to_string()
                    } else {
                        self.ws.app_settings.profile.email.trim().to_string()
                    };
                    ui.label(rt(email, 11.0, W::R, t.muted));
                    ui.separator();
                    if menu_item(ui, t, I::Book, "Brain dump", "", false, false) {
                        self.ui.route = Route::Journal;
                        self.ui.journal.braindump_open = true;
                        ui.close_menu();
                    }
                    if menu_item(ui, t, I::Task, "Import tasks", "", false, false) {
                        self.ui.toast("Import tasks lands in a later Rust slice.");
                        ui.close_menu();
                    }
                    if menu_item(ui, t, I::Compass, "Replay walkthrough", "", false, false) {
                        self.ui.toast("Walkthrough lands in a later Rust slice.");
                        ui.close_menu();
                    }
                    if menu_item(ui, t, I::Keys, "Keyboard shortcuts", "", false, false) {
                        self.ui.shortcuts_help_open = true;
                        ui.close_menu();
                    }
                    ui.separator();
                    ui.label(rt("Appearance", 11.0, W::M, t.muted));
                    let theme_label = if self.ui.dark {
                        "Switch to light theme"
                    } else {
                        "Switch to dark theme"
                    };
                    if menu_item(ui, t, if self.ui.dark { I::Sun } else { I::Moon }, theme_label, "", false, false) {
                        self.ui.dark = !self.ui.dark;
                        ui.close_menu();
                    }
                    if menu_item(ui, t, I::Gear, "Settings", "", false, false) {
                        self.ui.settings.open_tab(SettingsTab::Blocking);
                        ui.close_menu();
                    }
                });
            });
        });
    }

    fn render_goal_group(&mut self, ui: &mut Ui, t: &Theme, kind: GoalKind, label: &str, add_label: &str) {
        let collapsed = self.ui.rail_collapsed;
        let group_collapsed = if kind == GoalKind::Season {
            self.ui.rail_season_collapsed
        } else {
            self.ui.rail_support_collapsed
        };
        if collapsed {
            ui.add_space(4.0);
            let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), 1.0), Sense::hover());
            ui.painter().rect_filled(rect, 0, t.border);
        } else {
            ui.horizontal(|ui| {
                let arrow = if group_collapsed { I::Right } else { I::Down };
                let (rect, _) = ui.allocate_exact_size(vec2(90.0, 22.0), Sense::hover());
                let r = ui.interact(rect, ui.id().with(("goal-group", label)), Sense::click());
                icon(ui.painter(), arrow, pos2(rect.left() + 6.0, rect.center().y), 11.0, t.muted);
                put(
                    ui.painter(),
                    pos2(rect.left() + 16.0, rect.center().y),
                    Align2::LEFT_CENTER,
                    label,
                    11.0,
                    W::M,
                    t.muted,
                );
                r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, label));
                if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                    if kind == GoalKind::Season {
                        self.ui.rail_season_collapsed = !self.ui.rail_season_collapsed;
                    } else {
                        self.ui.rail_support_collapsed = !self.ui.rail_support_collapsed;
                    }
                }
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    let (plus_rect, _) = ui.allocate_exact_size(vec2(22.0, 22.0), Sense::hover());
                    if icon_btn(ui, plus_rect, ("add-goal", label), I::Plus, 13.0, t, add_label).clicked() {
                        self.ui.adding_goal_kind = Some(kind);
                        self.ui.new_goal_name.clear();
                        self.ui.new_goal_focus = true;
                        if kind == GoalKind::Season {
                            self.ui.rail_season_collapsed = false;
                        } else {
                            self.ui.rail_support_collapsed = false;
                        }
                    }
                    if group_collapsed {
                        let count = self
                            .ws
                            .goals
                            .iter()
                            .filter(|goal| {
                                !goal.archived
                                    && (self.ui.show_completed_goals || goal.completed_at.is_none())
                                    && (kind == GoalKind::Support
                                        && (goal.kind == GoalKind::Support || goal.kind == GoalKind::Inbox)
                                        || goal.kind == kind)
                            })
                            .count();
                        ui.label(rt(count.to_string(), 11.0, W::R, t.muted));
                    }
                });
            });
        }
        let goals = self.visible_rail_goals(kind);
        if !group_collapsed || collapsed {
            for goal in goals {
                let active = self.ui.selected_goal_id == Some(goal.id);
                let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), 32.0), Sense::hover());
                let r = ui.interact(rect, ui.id().with(("rail-goal", goal.id)), Sense::click());
                if active || r.hovered() {
                    ui.painter().rect_filled(rect, 8, t.selected);
                }
                let colors = crate::theme::resolve_goal_colors(Some(&goal.color), t.dark);
                let icon_x = if collapsed { rect.center().x } else { rect.left() + 16.0 };
                icon(
                    ui.painter(),
                    crate::icons::goal_icon(&goal.icon),
                    pos2(icon_x, rect.center().y),
                    16.0,
                    colors.line_color,
                );
                if !collapsed {
                    put_cut(
                        ui.painter(),
                        pos2(rect.left() + 30.0, rect.center().y),
                        &goal.name,
                        12.0,
                        W::M,
                        t.fg,
                        rect.width() - 36.0,
                    );
                }
                r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, &goal.name));
                if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                    self.ui.selected_goal_id = if active { None } else { Some(goal.id) };
                    self.ui.route = Route::Calendar;
                }
            }
        }
        if self.ui.adding_goal_kind == Some(kind) && !collapsed {
            let resp = text_input(
                ui,
                t,
                ("new-goal", label),
                add_label,
                &mut self.ui.new_goal_name,
                add_label,
                ui.available_width(),
                30.0,
            );
            if self.ui.new_goal_focus {
                resp.request_focus();
                self.ui.new_goal_focus = false;
            }
            if resp.lost_focus() {
                if ui.input(|i| i.key_pressed(Key::Escape)) {
                    self.ui.adding_goal_kind = None;
                    self.ui.new_goal_name.clear();
                } else if !self.ui.new_goal_name.trim().is_empty() {
                    self.commit_new_goal(kind);
                } else {
                    self.ui.adding_goal_kind = None;
                    self.ui.new_goal_name.clear();
                }
            }
        }
    }

    fn visible_rail_goals(&self, kind: GoalKind) -> Vec<sf_core::Goal> {
        let mut goals: Vec<sf_core::Goal> = self
            .ws
            .goals
            .iter()
            .filter(|goal| {
                !goal.archived
                    && (self.ui.show_completed_goals || goal.completed_at.is_none())
                    && match kind {
                        GoalKind::Season => goal.kind == GoalKind::Season,
                        _ => goal.kind == GoalKind::Support || goal.kind == GoalKind::Inbox,
                    }
            })
            .cloned()
            .collect();
        goals = sf_core::sort_goals(&goals);
        goals
    }

    fn commit_new_goal(&mut self, kind: GoalKind) {
        let name = self.ui.new_goal_name.trim().to_string();
        self.ui.adding_goal_kind = None;
        self.ui.new_goal_name.clear();
        if name.is_empty() {
            return;
        }
        let count = self.ws.goals.len();
        let color = sf_core::GOAL_COLOR_CYCLE[count % sf_core::GOAL_COLOR_CYCLE.len()];
        let goal_kind = if kind == GoalKind::Season {
            GoalKind::Season
        } else {
            GoalKind::Support
        };
        self.ws.create_goal_from_draft(
            &name,
            goal_kind,
            color,
            if goal_kind == GoalKind::Season { "target" } else { "flag" },
        );
        self.ui.toast(format!(
            "Added {} “{name}”",
            if goal_kind == GoalKind::Season {
                "season goal"
            } else {
                "support area"
            }
        ));
    }

    fn handle_global_shortcuts(&mut self, ctx: &Context) {
        let modal_open = self.ui.is_modal_open() || self.ui.menu.is_some();
        let (modifiers, keys) = ctx.input(|i| {
            let keys: Vec<Key> = [
                Key::Z, Key::B, Key::C, Key::V, Key::D, Key::W, Key::M, Key::T, Key::U, Key::P, Key::F,
                Key::A, Key::J, Key::S, Key::Enter, Key::Backspace, Key::Delete, Key::Escape,
                Key::Questionmark, Key::Slash, Key::Comma, Key::ArrowLeft, Key::ArrowRight,
            ]
            .into_iter()
            .filter(|key| i.key_pressed(*key))
            .collect();
            (i.modifiers, keys)
        });
        if keys.is_empty() {
            return;
        }
        if modifiers.command && !modifiers.alt && modifiers.shift {
            let mut handled = false;
            for key in &keys {
                match key {
                    Key::A => {
                        self.open_spotlight(SpotlightMode::Task);
                        handled = true;
                    }
                    Key::J => {
                        self.open_spotlight(SpotlightMode::Journal);
                        handled = true;
                    }
                    Key::C => {
                        self.open_spotlight(SpotlightMode::Coach);
                        handled = true;
                    }
                    Key::F => {
                        self.toggle_widget();
                        handled = true;
                    }
                    Key::S => {
                        self.show_main();
                        handled = true;
                    }
                    _ => {}
                }
            }
            if handled {
                return;
            }
        }
        if modifiers.command && modifiers.ctrl && !modifiers.shift && keys.contains(&Key::C) {
            self.open_spotlight(SpotlightMode::Coach);
            return;
        }
        if self.ui.menu.is_some() && keys.contains(&Key::Escape) && !self.ui.is_modal_open() {
            self.ui.menu = None;
            return;
        }
        let typing = ctx.memory(|m| m.focused().is_some())
            || (self.ui.text_focus && keys.contains(&Key::Escape));
        if typing {
            return;
        }
        if modal_open {
            return;
        }
        let command = modifiers.command;
        if command && !modifiers.alt {
            for key in &keys {
                match key {
                    Key::Z if !modifiers.shift => {
                        if let Some(entry) = self.ws.undo() {
                            self.ui.toast(format!("Undid: {}", entry.description));
                        }
                    }
                    Key::Z if modifiers.shift => {
                        if let Some(entry) = self.ws.redo() {
                            self.ui.toast(format!("Redid: {}", entry.description));
                        }
                    }
                    Key::B => self.ui.right_panel_visible = !self.ui.right_panel_visible,
                    Key::J => self.ui.route = Route::Journal,
                    _ => {}
                }
            }
            if self.ui.route == Route::Calendar {
                calendar::handle_calendar_command_shortcuts(self, ctx, &keys, modifiers);
            }
            return;
        }
        if modifiers.command || modifiers.alt {
            return;
        }
        if self.ui.route == Route::Calendar {
            calendar::handle_calendar_shortcuts(self, ctx, &keys);
        }
        for key in keys {
            match key {
                Key::Questionmark => self.ui.shortcuts_help_open = !self.ui.shortcuts_help_open,
                Key::D => {
                    self.ui.view = CalendarViewKind::Day;
                    self.ui.route = Route::Calendar;
                }
                Key::W => {
                    self.ui.view = CalendarViewKind::Week;
                    self.ui.route = Route::Calendar;
                }
                Key::M => {
                    self.ui.view = CalendarViewKind::Month;
                    self.ui.route = Route::Calendar;
                }
                Key::T => {
                    self.ui.current_date = self.ws.today.clone();
                    self.ui.route = Route::Calendar;
                }
                Key::ArrowLeft => {
                    self.ui.current_date = shift_date(self.ui.view, &self.ui.current_date, -1);
                }
                Key::ArrowRight => {
                    self.ui.current_date = shift_date(self.ui.view, &self.ui.current_date, 1);
                }
                Key::Escape => {
                    self.ui.clear_selection();
                    self.ui.menu = None;
                }
                Key::C => self.ui.route = Route::Season,
                Key::J => self.ui.route = Route::Journal,
                Key::Slash => {
                    self.ui.route = Route::Coach;
                }
                _ => {}
            }
        }
    }

    fn render_shortcuts_help(&mut self, ctx: &Context, t: &Theme) {
        if !self.ui.shortcuts_help_open {
            return;
        }
        let mut close = false;
        let modal = Modal::new(Id::new("shortcuts-help")).frame(modal_frame(t)).show(ctx, |ui| {
            ui.set_width(480.0);
            ui.label(rt("Keyboard shortcuts", 20.0, W::S, t.fg));
            ui.label(rt("In-app shortcuts work while Superfocus is focused.", 11.0, W::R, t.muted));
            ui.add_space(6.0);
            let sections: [(&str, &[(&str, &str)]); 4] = [
                (
                    "Navigation",
                    &[
                        ("← / →", "Previous / next day or week"),
                        ("t", "Jump to today"),
                        ("d / w / m", "Day / week / month view"),
                        ("c", "Open Season"),
                        ("⌘J", "Open journal"),
                        ("/", "Open coach"),
                    ],
                ),
                (
                    "General",
                    &[
                        ("j", "New journal entry"),
                        ("?", "Show keyboard shortcuts"),
                        ("⌘B", "Toggle side panel"),
                        ("Esc", "Close / clear selection"),
                    ],
                ),
                (
                    "Focus",
                    &[
                        ("⌘⇧A", "Quick-schedule spotlight"),
                        ("⌘⇧J", "New journal note"),
                        ("⌘⇧C", "Ask coach"),
                        ("⌘⇧F", "Toggle floating timer"),
                        ("⌘⇧S", "Show main window"),
                    ],
                ),
                (
                    "Calendar",
                    &[
                        ("⌘C", "Copy block"),
                        ("⌘V", "Paste block at hovered hour"),
                        ("⌘D", "Duplicate block to next day"),
                        ("⌘Z", "Undo"),
                        ("⌘⇧Z", "Redo"),
                        ("Enter", "Mark selected block or hovered Stack task done"),
                        ("Backspace", "Unschedule block / remove hovered Stack task"),
                        ("p", "Pin hovered Stack task to calendar"),
                        ("f", "Start focus on hovered Stack task"),
                        ("u", "Unpin hovered block to Stack"),
                        ("⌥ + drag", "Duplicate block while dragging"),
                        ("⌘ + drag", "Add block as subtask while dragging"),
                    ],
                ),
            ];
            for (heading, rows) in sections {
                ui.label(rt(heading, 11.0, W::M, t.muted));
                for (keys, label) in rows {
                    ui.horizontal(|ui| {
                        ui.label(rt(*label, 12.0, W::R, t.fg));
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            ui.label(rt(*keys, 11.0, W::M, t.muted));
                        });
                    });
                }
                ui.add_space(6.0);
            }
            ui.horizontal(|ui| {
                if button(ui, t, None, "Replay walkthrough", Look::Outline, vec2(150.0, 32.0), true).clicked() {
                    self.ui.toast("Walkthrough lands in a later Rust slice.");
                }
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if button(ui, t, None, "Close", Look::Primary, vec2(80.0, 32.0), true).clicked() {
                        close = true;
                    }
                });
            });
        });
        if modal.should_close() {
            close = true;
        }
        if close {
            self.ui.shortcuts_help_open = false;
        }
    }

    fn render_detached_windows(&mut self, ctx: &Context, t: &Theme) {
        if self.ui.focus.floating.visible {
            let snapshot = self.ui.focus.snapshot.clone();
            let floating = self.ui.focus.floating.clone();
            let running = snapshot.status != DesktopStatus::Idle;
            let bubble = floating.mini
                && running
                && !floating.hover_expanded
                && !snapshot.block_ended
                && snapshot.summary.is_none();
            let width = if bubble {
                96.0
            } else {
                (sf_core::clamp_widget_width(floating.width as f64, sf_core::WIDGET_MIN_WIDTH) + 28.0) as f32
            };
            let work = work_area(ctx);
            let height: f64 = if bubble {
                96.0
            } else if snapshot.summary.is_some() {
                640.0
            } else if floating.expanded {
                520.0
            } else {
                360.0
            };
            let height = height.min((work.height - 48.0).max(120.0)) as f32;
            let desired = floating.pos.map(|pos| (pos.x as f64, pos.y as f64)).unwrap_or_else(|| {
                let point = sf_core::default_widget_position(work, width as f64);
                (point.x, point.y)
            });
            let fit = sf_core::fit_on_screen(
                sf_core::Rect {
                    x: desired.0,
                    y: desired.1,
                    width: width as f64,
                    height: height as f64,
                },
                work,
            );
            if floating.pos.is_none() || (fit.x - desired.0).abs() > 0.5 || (fit.y - desired.1).abs() > 0.5 {
                self.ui.focus.floating.pos = Some(pos2(fit.x as f32, fit.y as f32));
            }
            let viewport = ViewportBuilder::default()
                .with_title("Superfocus Timer")
                .with_inner_size([width, height])
                .with_position(pos2(fit.x as f32, fit.y as f32))
                .with_decorations(false)
                .with_always_on_top()
                .with_resizable(false)
                .with_transparent(true);
            ctx.show_viewport_immediate(
                ViewportId::from_hash_of("superfocus-floating"),
                viewport,
                |ctx, _class| {
                    let t = Theme::new(self.ui.dark);
                    apply(ctx, &t);
                    if let Some(rect) = ctx.input(|input| input.viewport().inner_rect) {
                        if (rect.width() - width).abs() > 0.5 || (rect.height() - height).abs() > 0.5 {
                            ctx.send_viewport_cmd(ViewportCommand::InnerSize(vec2(width, height)));
                        }
                    }
                    CentralPanel::default()
                        .frame(Frame::new().fill(Color32::TRANSPARENT))
                        .show(ctx, |ui| {
                            windows::floating_viewport(self, ui, &t);
                        });
                },
            );
        }
        if self.ui.focus.spotlight.open {
            let width = windows::spotlight_viewport_width(self.ui.focus.spotlight.mode);
            let height = 360.0;
            let work = work_area(ctx);
            let point = sf_core::spotlight_position(work, width as f64);
            let viewport = ViewportBuilder::default()
                .with_title("Spotlight")
                .with_inner_size([width, height])
                .with_position(pos2(point.x as f32, point.y as f32))
                .with_decorations(false)
                .with_always_on_top()
                .with_transparent(true);
            ctx.show_viewport_immediate(
                ViewportId::from_hash_of("superfocus-spotlight"),
                viewport,
                |ctx, _class| {
                    let t = Theme::new(self.ui.dark);
                    apply(ctx, &t);
                    if let Some(rect) = ctx.input(|input| input.viewport().inner_rect) {
                        if (rect.width() - width).abs() > 0.5 || (rect.height() - height).abs() > 0.5 {
                            ctx.send_viewport_cmd(ViewportCommand::InnerSize(vec2(width, height)));
                        }
                    }
                    if let Some(rect) = ctx.input(|input| input.viewport().outer_rect) {
                        if (rect.min.x - point.x as f32).abs() > 0.5 || (rect.min.y - point.y as f32).abs() > 0.5 {
                            ctx.send_viewport_cmd(ViewportCommand::OuterPosition(pos2(point.x as f32, point.y as f32)));
                        }
                    }
                    CentralPanel::default()
                        .frame(Frame::new().fill(Color32::TRANSPARENT))
                        .show(ctx, |ui| {
                            windows::spotlight_viewport(self, ui, &t);
                        });
                },
            );
        }
        if self.ui.focus.reminder.current.is_some() {
            let width = (sf_core::REMINDER_WIDTH + 24.0) as f32;
            let height = 140.0;
            let work = work_area(ctx);
            let timer_bounds = if self.ui.focus.floating.visible {
                self.ui.focus.floating.pos.map(|pos| sf_core::Rect {
                    x: pos.x as f64,
                    y: pos.y as f64,
                    width: self.ui.focus.floating.width as f64,
                    height: sf_core::COMPACT_HEIGHT,
                })
            } else {
                None
            };
            let point = sf_core::reminder_window_position(work, width as f64, height as f64, timer_bounds);
            let viewport = ViewportBuilder::default()
                .with_title("Reminder")
                .with_inner_size([width, height])
                .with_position(pos2(point.x as f32, point.y as f32))
                .with_decorations(false)
                .with_always_on_top()
                .with_transparent(true);
            ctx.show_viewport_immediate(
                ViewportId::from_hash_of("superfocus-reminder"),
                viewport,
                |ctx, _class| {
                    let t = Theme::new(self.ui.dark);
                    apply(ctx, &t);
                    if let Some(rect) = ctx.input(|input| input.viewport().outer_rect) {
                        if (rect.min.x - point.x as f32).abs() > 0.5 || (rect.min.y - point.y as f32).abs() > 0.5 {
                            ctx.send_viewport_cmd(ViewportCommand::OuterPosition(pos2(point.x as f32, point.y as f32)));
                        }
                    }
                    CentralPanel::default()
                        .frame(Frame::new().fill(Color32::TRANSPARENT))
                        .show(ctx, |ui| {
                            windows::reminder_viewport(self, ui, &t);
                        });
                },
            );
        }
        if self.ui.shield.visible && self.ui.shield.data.is_some() {
            let dark = match &self.ui.shield.data {
                Some(sf_core::ShieldWindowData::Lock(lock)) => lock.theme == DesktopTheme::Dark,
                Some(sf_core::ShieldWindowData::Budget(budget)) => budget.theme == DesktopTheme::Dark,
                None => self.ui.dark,
            };
            let width = sf_core::SHIELD_WIDTH as f32;
            let height = self.ui.shield.height.max(140.0) as f32;
            let work = work_area(ctx);
            let point = sf_core::shield_position(work, sf_core::SHIELD_WIDTH, height as f64);
            let viewport = ViewportBuilder::default()
                .with_title("Shield")
                .with_inner_size([width, height])
                .with_position(pos2(point.x as f32, point.y as f32))
                .with_decorations(false)
                .with_always_on_top()
                .with_resizable(false)
                .with_transparent(true);
            ctx.show_viewport_immediate(
                ViewportId::from_hash_of("superfocus-shield"),
                viewport,
                |ctx, _class| {
                    let t = Theme::new(dark);
                    apply(ctx, &t);
                    if let Some(rect) = ctx.input(|input| input.viewport().inner_rect) {
                        if (rect.width() - width).abs() > 0.5 || (rect.height() - height).abs() > 0.5 {
                            ctx.send_viewport_cmd(ViewportCommand::InnerSize(vec2(width, height)));
                        }
                    }
                    if let Some(rect) = ctx.input(|input| input.viewport().outer_rect) {
                        if (rect.min.x - point.x as f32).abs() > 0.5 || (rect.min.y - point.y as f32).abs() > 0.5 {
                            ctx.send_viewport_cmd(ViewportCommand::OuterPosition(pos2(point.x as f32, point.y as f32)));
                        }
                    }
                    CentralPanel::default()
                        .frame(Frame::new().fill(Color32::TRANSPARENT))
                        .show(ctx, |ui| {
                            crate::shield::shield_viewport(self, ui);
                        });
                },
            );
        }
        let _ = t;
    }

    fn render_toast(&mut self, ctx: &Context, t: &Theme) {
        let Some(toast) = self.ui.toast.clone() else {
            return;
        };
        if now_secs() > toast.until {
            self.ui.toast = None;
            return;
        }
        Area::new(Id::new("toast"))
            .anchor(Align2::CENTER_BOTTOM, vec2(0.0, -24.0))
            .order(Order::Foreground)
            .interactable(false)
            .show(ctx, |ui| {
                Frame::new()
                    .fill(t.fg)
                    .corner_radius(10)
                    .inner_margin(Margin::symmetric(14, 8))
                    .show(ui, |ui| {
                        ui.label(rt(toast.text.clone(), 12.0, W::M, t.on_primary));
                    });
            });
    }
}

pub fn work_area(ctx: &Context) -> sf_core::Rect {
    let screen = ctx.screen_rect();
    let monitor = ctx.input(|input| input.viewport().monitor_size);
    let width = monitor.map(|size| size.x).filter(|width| *width > 0.0).unwrap_or(screen.width());
    let height = monitor.map(|size| size.y).filter(|height| *height > 0.0).unwrap_or(screen.height());
    let top = 25.0_f32.min(height * 0.05);
    sf_core::Rect {
        x: 0.0,
        y: top as f64,
        width: width as f64,
        height: (height - top) as f64,
    }
}

pub fn header_icon_button(ui: &mut Ui, t: &Theme, id: &str, i: I, label: &str) -> Response {
    let (rect, _) = ui.allocate_exact_size(vec2(32.0, 32.0), Sense::hover());
    icon_btn(ui, rect, id, i, 16.0, t, label)
}

pub fn placeholder_page(ui: &mut Ui, t: &Theme, title: &str, body: &str) {
    let rect = ui.available_rect_before_wrap();
    Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(12)
        .inner_margin(16)
        .show(ui, |ui| {
            ui.set_min_size(rect.size() - vec2(32.0, 0.0));
            ui.label(rt(title, 22.0, W::S, t.fg));
            ui.label(rt(body, 12.0, W::R, t.muted));
        });
}

pub fn initials(name: &str) -> String {
    name.split_whitespace()
        .filter(|part| !part.is_empty())
        .take(2)
        .filter_map(|part| part.chars().next())
        .collect::<String>()
        .to_uppercase()
}

impl eframe::App for SfApp {
    fn update(&mut self, ctx: &Context, _frame: &mut eframe::Frame) {
        self.show(ctx);
    }
}

pub fn open_plan_for_active_or_new(app: &mut SfApp) {
    app.ui.route = Route::Season;
    app.ws.ensure_season_plan();
    app.ui.season_flow = Some(SeasonFlow::Plan);
}

pub fn active_season_clone(app: &SfApp) -> Option<sf_core::Season> {
    active_season(&app.ws.seasons)
}

pub fn ensure_plan_ui(app: &mut SfApp) {
    let plan = match app.ws.season_plans.first() {
        Some(plan) => plan.clone(),
        None => app.ws.ensure_season_plan(),
    };
    if app.ui.plan_ui.loaded_id != Some(plan.id) {
        app.ui.plan_ui = crate::state::PlanUi {
            loaded_id: Some(plan.id),
            ramble: plan.ramble_text.clone(),
            manifesto: plan.manifesto_text.clone(),
            signer: plan.signer_name.clone(),
            followups: plan.followups.clone(),
            new_goal: String::new(),
            custom_duration: plan.duration_weeks != 12 && plan.duration_weeks != 4,
            custom_weeks: if plan.duration_weeks != 12 && plan.duration_weeks != 4 {
                plan.duration_weeks.to_string()
            } else {
                String::new()
            },
            signed: None,
        };
    }
}

pub fn next_day_key(key: &sf_core::DateKey) -> sf_core::DateKey {
    add_days(key, 1)
}

pub fn selected_ids_set(ids: &HashSet<sf_core::TaskId>) -> HashSet<sf_core::TaskId> {
    ids.clone()
}
