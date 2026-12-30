//! eframe application wrapper: drains native commands, syncs the tray menu
//! and posts notifications while delegating rendering to `sf-ui`.

use eframe::egui::Context;
use sf_core::{
    build_tray_menu_template, tray_title, tray_tooltip, DesktopCommand, NoticeId,
    ReminderWindowData, TrayMenuState,
};
use sf_ui::SfApp;
use std::collections::HashSet;

use crate::native::{self, NativeShortcuts, Tray};

pub struct DesktopApp {
    pub app: SfApp,
    tray: Option<Tray>,
    shortcuts: NativeShortcuts,
    last_tray_key: String,
    notified_notices: HashSet<NoticeId>,
    startup_done: bool,
    quitting: bool,
}

impl DesktopApp {
    pub fn new(app: SfApp) -> Self {
        Self {
            app,
            tray: None,
            shortcuts: NativeShortcuts::new(),
            last_tray_key: String::new(),
            notified_notices: HashSet::new(),
            startup_done: false,
            quitting: false,
        }
    }

    pub fn registered_shortcuts(&self) -> Vec<(sf_core::ShortcutAction, bool)> {
        self.shortcuts.registered().to_vec()
    }

    fn process_commands(&mut self) {
        for command in native::take_commands() {
            match command {
                DesktopCommand::OpenSpotlight { mode } => self.app.open_spotlight(mode),
                DesktopCommand::ToggleWidget => self.app.toggle_widget(),
                DesktopCommand::ShowWidget => {
                    self.app.ui.focus.floating.visible = true;
                    self.app.ui.focus.floating.mini = self.app.ws.focus_settings.widget_mini;
                    self.app.ui.focus.floating.hover_expanded = false;
                }
                DesktopCommand::HideWidget => {
                    self.app.flush_floating_notes();
                    self.app.ui.focus.floating.visible = false;
                    self.app.ui.focus.floating.hover_expanded = false;
                }
                DesktopCommand::OpenMain => {
                    if let Some(ctx) = &self.app.ctx {
                        ctx.send_viewport_cmd(eframe::egui::ViewportCommand::Visible(true));
                    }
                    self.app.show_main();
                }
                DesktopCommand::Quit => {
                    self.app.flush_floating_notes();
                    self.quitting = true;
                    if let Some(ctx) = &self.app.ctx {
                        ctx.send_viewport_cmd(eframe::egui::ViewportCommand::Close);
                    }
                }
                other => self.app.focus_command(other),
            }
        }
    }

    fn tray_menu_state(&self) -> TrayMenuState {
        TrayMenuState {
            pomodoro: self.app.ws.focus_settings.pomodoro,
            block_reminders: self.app.ws.reminder_settings.enabled,
            auto_show_widget: self.app.ws.focus_settings.auto_show_widget,
            widget_mini: self.app.ws.focus_settings.widget_mini,
            widget_visible: self.app.ui.focus.floating.visible,
            app_name: "Superfocus".to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            is_mac: cfg!(target_os = "macos"),
        }
    }

    fn sync_tray(&mut self) {
        if self.tray.is_none() {
            return;
        }
        let snapshot = self.app.ui.focus.snapshot.clone();
        let now_ms = self.app.ui.focus.snapshot_at;
        let title = tray_title(&snapshot, now_ms, now_ms);
        let tooltip = tray_tooltip(&snapshot, now_ms, now_ms);
        let items = build_tray_menu_template(&snapshot, &self.tray_menu_state());
        let key = format!("{title}|{tooltip}|{items:?}");
        if key == self.last_tray_key {
            return;
        }
        self.last_tray_key = key;
        if let Some(tray) = self.tray.as_mut() {
            tray.apply(&title, &tooltip, &items);
        }
    }

    fn notice_to_notify(&mut self) -> Option<(String, String)> {
        if let Some(ReminderWindowData::Notice(notice)) = &self.app.ui.focus.reminder.current {
            if self.notified_notices.insert(notice.id) {
                return Some((notice.title.clone(), notice.body.clone()));
            }
        }
        None
    }

    fn sync_notifications(&mut self) {
        if let Some((title, body)) = self.notice_to_notify() {
            native::notify(&title, &body);
        }
    }
}

impl eframe::App for DesktopApp {
    fn update(&mut self, ctx: &Context, _frame: &mut eframe::Frame) {
        native::set_repaint_context(ctx);
        if !self.startup_done {
            self.startup_done = true;
            self.app.ws.prime_notification_permission(None);
            self.tray = Tray::new();
            let _ = self.shortcuts.register_defaults();
        }
        self.process_commands();
        if !self.quitting && ctx.input(|input| input.viewport().close_requested()) {
            ctx.send_viewport_cmd(eframe::egui::ViewportCommand::CancelClose);
            ctx.send_viewport_cmd(eframe::egui::ViewportCommand::Visible(false));
        }
        self.app.show(ctx);
        self.sync_tray();
        self.sync_notifications();
        let interval = if self.app.ui.focus.snapshot.status == sf_core::DesktopStatus::Idle {
            500
        } else {
            250
        };
        ctx.request_repaint_after(std::time::Duration::from_millis(interval));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sf_core::{
        create_local_store, seed_sample_data, Clock, DateKey, MemoryStorageAdapter, TestClock,
        Workspace,
    };
    use sf_ui::state::Route;

    fn test_app() -> SfApp {
        let date = DateKey::new("2026-12-29").unwrap();
        let clock = TestClock::at_local_date(&date, 10, 0);
        let store = create_local_store(MemoryStorageAdapter::new());
        seed_sample_data(&store, &clock.today(), &clock.now()).unwrap();
        let ws = Workspace::open_at(store, std::sync::Arc::new(clock.clone())).unwrap();
        SfApp::new(ws)
    }

    #[test]
    fn native_commands_drive_the_app() {
        let _ = native::take_commands();
        let mut desktop = DesktopApp::new(test_app());
        native::push_command(DesktopCommand::OpenSpotlight {
            mode: sf_core::SpotlightMode::Journal,
        });
        desktop.process_commands();
        assert!(desktop.app.ui.focus.spotlight.open);
        assert_eq!(desktop.app.ui.focus.spotlight.mode, sf_core::SpotlightMode::Journal);
        desktop.app.close_spotlight();

        let today = desktop.app.ws.today.clone();
        let block = desktop.app.ws.blocks.iter().find(|block| block.title == "lunch").cloned().unwrap();
        native::push_command(DesktopCommand::StartBlock {
            block_id: block.id,
            occurrence_date: Some(today),
        });
        desktop.process_commands();
        assert_eq!(desktop.app.ui.focus.snapshot.status, sf_core::DesktopStatus::Active);
        assert_eq!(desktop.app.ui.focus.snapshot.current_task.as_ref().map(|task| task.title.as_str()), Some("lunch"));
        let now = desktop.app.ws.now();
        desktop.app.tick_focus(now);
        assert!(desktop.app.ui.focus.floating.visible, "starting focus auto-shows the floating timer");
        native::push_command(DesktopCommand::HideWidget);
        desktop.process_commands();
        assert!(!desktop.app.ui.focus.floating.visible);
        native::push_command(DesktopCommand::ShowWidget);
        desktop.process_commands();
        assert!(desktop.app.ui.focus.floating.visible);
        native::push_command(DesktopCommand::OpenMain);
        desktop.process_commands();
        assert_eq!(desktop.app.ui.route, Route::Calendar);
    }

    #[test]
    fn quit_flushes_pending_floating_notes() {
        let _ = native::take_commands();
        let mut desktop = DesktopApp::new(test_app());
        let task_id = desktop
            .app
            .ws
            .tasks
            .iter()
            .find(|task| task.title == "Configuring GitHub Copilot and Stripe tax settings")
            .unwrap()
            .id;
        desktop.app.start_focus_task(task_id);
        let session_id = desktop.app.ui.focus.snapshot.session_id.expect("session");
        desktop.app.ui.focus.floating.notes_pending = Some((session_id, "Final note".to_string()));
        desktop.app.ui.focus.floating.notes_deadline_ms = Some(desktop.app.ws.now().to_millis() + 600);
        native::push_command(DesktopCommand::Quit);
        desktop.process_commands();
        assert_eq!(desktop.app.ws.task(task_id).unwrap().notes, "Final note");
        assert!(desktop.app.ui.focus.floating.notes_pending.is_none());
    }

    #[test]
    fn notices_notify_once_even_after_a_block_reminder_interrupts_them() {
        let mut desktop = DesktopApp::new(test_app());
        let notice = desktop.app.ws.add_notice(
            sf_core::NoticeType::System,
            "Heads up",
            "Budget almost used",
            Some("/focus"),
            None,
        );
        let notice_data = ReminderWindowData::Notice(sf_core::NoticeReminderData {
            id: notice.id,
            notice_type: notice.notice_type,
            title: notice.title.clone(),
            body: notice.body.clone(),
            cta_label: None,
            route: notice.route.clone(),
            theme: sf_core::DesktopTheme::Dark,
        });
        desktop.app.ui.focus.reminder.current = Some(notice_data.clone());
        assert_eq!(
            desktop.notice_to_notify(),
            Some(("Heads up".to_string(), "Budget almost used".to_string()))
        );
        let block = desktop.app.ws.blocks.iter().find(|block| block.title == "lunch").cloned().unwrap();
        desktop.app.ui.focus.reminder.current = Some(ReminderWindowData::Block(sf_core::BlockReminderData {
            block_id: block.id,
            title: block.title.clone(),
            color: None,
            goal_name: None,
            goal_icon: None,
            block_kind: sf_core::ReminderBlockKind::Task,
            start_ms: desktop.app.ws.now().to_millis(),
            lead_seconds: 120,
            theme: sf_core::DesktopTheme::Dark,
            session_running: false,
        }));
        assert_eq!(desktop.notice_to_notify(), None);
        desktop.app.ui.focus.reminder.current = Some(notice_data);
        assert_eq!(desktop.notice_to_notify(), None, "returning notice is not notified twice");
    }

    #[test]
    fn tray_menu_state_reflects_workspace_settings() {
        let desktop = DesktopApp::new(test_app());
        let state = desktop.tray_menu_state();
        assert_eq!(state.app_name, "Superfocus");
        assert_eq!(state.version, env!("CARGO_PKG_VERSION"));
        assert!(state.block_reminders);
        assert!(state.auto_show_widget);
        assert!(state.widget_mini);
        assert!(!state.widget_visible);
        assert_eq!(state.is_mac, cfg!(target_os = "macos"));
    }
}
