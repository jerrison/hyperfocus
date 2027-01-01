//! eframe application wrapper: drains native commands, runs blocking, budget,
//! shield and website blockers, syncs the tray menu and posts notifications
//! while delegating rendering to `sf-ui`.

use eframe::egui::Context;
use sf_core::{
    build_tray_menu_template, tray_title, tray_tooltip, DesktopAppRef, DesktopCommand, DesktopTheme,
    LocalStore, NoticeId, NoticeType, ReminderWindowData, TrayMenuState,
};
use sf_ui::state::{WebsiteAction, WebsiteStatus};
use sf_ui::SfApp;
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;

use crate::blocking::BlockingController;
use crate::budget::{BudgetEvent, BudgetTracker, BUDGET_TRACK_INTERVAL_MS};
use crate::helper::{HelperRunner, NativeHelperRunner};
use crate::native::{self, NativeShortcuts, Tray};
use crate::shield::ShieldWindowController;
use crate::website::WebsiteBlocker;

fn platform_name() -> &'static str {
    match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    }
}

fn default_user_data_dir() -> PathBuf {
    if let Some(override_dir) = std::env::var_os("SUPERFOCUS_USER_DATA_DIR") {
        let path = PathBuf::from(override_dir);
        if !path.as_os_str().is_empty() {
            return path;
        }
    }
    let home = std::env::home_dir()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| PathBuf::from("/"));
    match std::env::consts::OS {
        "macos" => home
            .join("Library")
            .join("Application Support")
            .join("superfocus-clone"),
        "windows" => std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .filter(|path| !path.as_os_str().is_empty())
            .unwrap_or_else(|| {
                home.join("AppData").join("Roaming")
            })
            .join("superfocus-clone"),
        _ => std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .filter(|path| !path.as_os_str().is_empty())
            .unwrap_or_else(|| home.join(".config"))
            .join("superfocus-clone"),
    }
}

fn idle_seconds() -> f64 {
    #[cfg(target_os = "macos")]
    {
        use objc2_core_graphics::{CGEventSource, CGEventSourceStateID, CGEventType};
        let value = CGEventSource::seconds_since_last_event_type(
            CGEventSourceStateID::CombinedSessionState,
            CGEventType::Null,
        );
        if value.is_finite() && value >= 0.0 {
            value
        } else {
            0.0
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        0.0
    }
}

pub struct DesktopApp {
    pub app: SfApp,
    tray: Option<Tray>,
    shortcuts: NativeShortcuts,
    last_tray_key: String,
    notified_notices: HashSet<NoticeId>,
    startup_done: bool,
    quitting: bool,
    budget: BudgetTracker,
    blocking: BlockingController,
    shield: ShieldWindowController,
    website: WebsiteBlocker,
    last_budget_tick_ms: Option<i64>,
    last_theme: Option<DesktopTheme>,
    last_extension_key: String,
}

impl DesktopApp {
    pub fn new(app: SfApp) -> Self {
        let dir = default_user_data_dir();
        Self::with_helper(app, dir, Arc::new(NativeHelperRunner::new()))
    }

    pub fn with_user_data_dir(app: SfApp, dir: PathBuf) -> Self {
        Self::with_helper(app, dir, Arc::new(NativeHelperRunner::new()))
    }

    pub fn with_helper(app: SfApp, dir: PathBuf, helper: Arc<dyn HelperRunner>) -> Self {
        let platform = platform_name();
        let budget = BudgetTracker::new();
        let blocking = BlockingController::new(platform, helper.clone());
        let shield = ShieldWindowController::new(sf_core::Rect {
            x: 0.0,
            y: 25.0,
            width: 1440.0,
            height: 875.0,
        });
        let website = WebsiteBlocker::new(
            LocalStore::new(app.ws.store.adapter()),
            &dir.to_string_lossy(),
            platform,
        );
        Self {
            app,
            tray: None,
            shortcuts: NativeShortcuts::new(),
            last_tray_key: String::new(),
            notified_notices: HashSet::new(),
            startup_done: false,
            quitting: false,
            budget,
            blocking,
            shield,
            website,
            last_budget_tick_ms: None,
            last_theme: None,
            last_extension_key: String::new(),
        }
    }

    pub fn registered_shortcuts(&self) -> Vec<(sf_core::ShortcutAction, bool)> {
        self.shortcuts.registered().to_vec()
    }

    pub fn blocking_controller(&self) -> &BlockingController {
        &self.blocking
    }

    pub fn website_blocker(&self) -> &WebsiteBlocker {
        &self.website
    }

    pub fn shield_controller(&self) -> &ShieldWindowController {
        &self.shield
    }

    fn startup(&mut self) {
        self.app.ws.prime_notification_permission(None);
        native::install_url_handler();
        for url in native::take_deep_links() {
            self.app.handle_deep_link(&url);
        }
        self.tray = Tray::new();
        let _ = self.shortcuts.register_defaults();
        self.app.ui.settings.hosts_supported = cfg!(target_os = "macos");
        self.website.start();
        self.sync_website_status();
        self.last_extension_key = self.extension_key();
        let now = self.app.ws.now();
        self.blocking.start(&mut self.app.ws, &mut self.budget, &now);
        self.sync_theme();
    }

    fn process_commands(&mut self) {
        for url in native::take_deep_links() {
            self.app.handle_deep_link(&url);
        }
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

    fn sync_theme(&mut self) {
        let theme = if self.app.ui.dark {
            DesktopTheme::Dark
        } else {
            DesktopTheme::Light
        };
        if self.last_theme != Some(theme) {
            self.last_theme = Some(theme);
            self.blocking.set_theme(theme);
        }
    }

    fn sync_website_status(&mut self) {
        let status = self.website.status();
        self.app.ui.settings.website_status = WebsiteStatus {
            extension_dir: status.extension_dir,
            hosts_file_path: status.hosts_file_path,
            hosts_applied: status.hosts_applied,
            extension_generated_at: status.extension_generated_at,
        };
    }

    fn extension_key(&self) -> String {
        format!(
            "{:?}|{:?}|{:?}",
            self.app.ws.blocking_presets,
            self.app.ws.attention_budget_settings,
            self.app.ws.toolkit_settings
        )
    }

    fn maybe_refresh_extension(&mut self) {
        let key = self.extension_key();
        if key == self.last_extension_key {
            return;
        }
        self.last_extension_key = key;
        if self.website.generate_extension().is_ok() {
            self.sync_website_status();
        }
    }

    fn handle_budget_events(&mut self, events: Vec<BudgetEvent>) {
        for event in events {
            match event {
                BudgetEvent::HeadsUp(candidate) => {
                    self.app.ws.add_notice(
                        NoticeType::System,
                        &candidate.title,
                        &candidate.message,
                        Some("/focus"),
                        None,
                    );
                }
                BudgetEvent::Reached { status, app_name } => {
                    let now = self.app.ws.now();
                    self.blocking
                        .show_budget_reached(&mut self.app.ws, &mut self.budget, status, app_name, &now);
                }
            }
        }
    }

    fn tick_blocking(&mut self, now: &sf_core::Timestamp) {
        self.sync_theme();
        let idle = idle_seconds();
        self.blocking.tick_retry(&mut self.app.ws, &mut self.budget, now);
        if self.blocking.due_for_refresh(now) {
            self.blocking.refresh(&mut self.app.ws, &mut self.budget, now);
        }
        let heads_up = self
            .blocking
            .drain_events(&mut self.app.ws, &mut self.budget, now, idle);
        self.handle_budget_events(heads_up);
        let now_ms = now.to_millis();
        if self
            .last_budget_tick_ms
            .is_none_or(|last| now_ms - last >= BUDGET_TRACK_INTERVAL_MS as i64)
        {
            self.last_budget_tick_ms = Some(now_ms);
            let outcome = self.budget.tick(&mut self.app.ws, now_ms, idle);
            self.handle_budget_events(outcome.events);
        }
        if self.blocking.take_pause_request() {
            self.app.focus_command(DesktopCommand::Pause);
            self.blocking.refresh(&mut self.app.ws, &mut self.budget, now);
        }
    }

    fn refresh_blocking(&mut self, now: &sf_core::Timestamp) {
        if self.app.ui.blocking_refresh_requested {
            self.app.ui.blocking_refresh_requested = false;
            self.blocking.refresh(&mut self.app.ws, &mut self.budget, now);
        }
    }

    fn load_settings_data(&mut self) {
        if !self.app.ui.settings.open {
            return;
        }
        self.app.ui.settings.helper_available = self.blocking.get_status().helper_available;
        if !self.app.ui.settings.installed_apps_loaded {
            self.app.ui.settings.installed_apps_loaded = true;
            let apps = self.blocking.list_installed_apps();
            self.app.ui.settings.installed_apps = apps
                .into_iter()
                .map(|app| DesktopAppRef {
                    bundle_id: app.bundle_id,
                    name: app.name,
                    icon: app.icon,
                })
                .collect();
        }
    }

    fn sync_shield(&mut self, ctx: &Context, now: &sf_core::Timestamp) {
        let now_ms = now.to_millis();
        self.shield.set_work_area(sf_ui::app::work_area(ctx));
        match self.blocking.shown().cloned() {
            Some(data) => {
                let identity = data.identity();
                let current_identity = self
                    .shield
                    .state()
                    .latest_data
                    .as_ref()
                    .map(|current| current.identity());
                if !self.shield.is_visible() || current_identity.as_deref() != Some(identity.as_str()) {
                    self.shield.show(data.clone(), now_ms);
                    self.shield.ready(now_ms);
                    self.shield
                        .resize(self.app.ui.shield.requested_height as f64, now_ms);
                } else if self.shield.state().latest_data.as_ref() != Some(&data) {
                    self.shield.push(data.clone());
                }
                self.shield.tick(now_ms);
            }
            None => {
                if self.shield.is_visible() || self.shield.state().latest_data.is_some() {
                    self.shield.hide();
                }
            }
        }
        let requested = self.app.ui.shield.requested_height as f64;
        if self.shield.is_visible() && (self.shield.state().height - requested).abs() > 0.5 {
            self.shield.resize(requested, now_ms);
        }
        let visible = self.shield.is_visible();
        self.app.ui.shield.visible = visible;
        self.app.ui.shield.height = self.shield.state().height as f32;
        let next_data = if visible {
            self.blocking.shown().cloned()
        } else {
            None
        };
        self.app.ui.shield.sync_data(next_data);
    }

    fn request_shield_for_active(&mut self, ctx: &Context, now: &sf_core::Timestamp) {
        if !self.app.ui.show_shield_requested {
            return;
        }
        self.app.ui.show_shield_requested = false;
        let shown = self
            .blocking
            .show_shield_for_active(&mut self.app.ws, &mut self.budget, now);
        if !shown {
            self.app.ui.toast("Nothing is blocked right now.");
        }
        self.sync_shield(ctx, now);
    }

    fn handle_shield_command(&mut self, ctx: &Context) {
        let Some(command) = self.app.ui.shield.pending_command.take() else {
            return;
        };
        let now = self.app.ws.now();
        self.blocking
            .handle_shield_command(&mut self.app.ws, &mut self.budget, command, &now);
        if self.blocking.take_pause_request() {
            self.app.focus_command(DesktopCommand::Pause);
            self.blocking.refresh(&mut self.app.ws, &mut self.budget, &now);
        }
        self.sync_shield(ctx, &now);
        ctx.request_repaint();
    }

    fn process_website_actions(&mut self, ctx: &Context) {
        let Some(action) = self.app.ui.settings.pending_website_action.take() else {
            return;
        };
        let message = match action {
            WebsiteAction::ApplyHosts => match self.website.apply_hosts() {
                Ok(result) => {
                    if result.applied {
                        format!(
                            "Blocked {} {} in the hosts file",
                            result.websites.len(),
                            if result.websites.len() == 1 { "site" } else { "sites" }
                        )
                    } else {
                        "Nothing to block yet".to_string()
                    }
                }
                Err(_) => "Couldn't update the hosts file.".to_string(),
            },
            WebsiteAction::RemoveHosts => match self.website.remove_hosts() {
                Ok(_) => "Removed website blocking from the hosts file".to_string(),
                Err(_) => "Couldn't update the hosts file.".to_string(),
            },
            WebsiteAction::GenerateExtension => match self.website.generate_extension() {
                Ok(_) => "Browser extension saved".to_string(),
                Err(_) => "Couldn't save the browser extension.".to_string(),
            },
        };
        let _ = self.app.ws.reload_blocking_cache();
        self.app.ui.blocking_refresh_requested = true;
        self.sync_website_status();
        self.app.ui.toast(message);
        ctx.request_repaint();
    }

    fn sync_frame(&mut self, ctx: &Context) {
        let now = self.app.ws.now();
        self.tick_blocking(&now);
        self.refresh_blocking(&now);
        self.request_shield_for_active(ctx, &now);
        self.load_settings_data();
        self.sync_shield(ctx, &now);
        self.app.show(ctx);
        let now = self.app.ws.now();
        self.refresh_blocking(&now);
        self.request_shield_for_active(ctx, &now);
        self.handle_shield_command(ctx);
        self.process_website_actions(ctx);
        self.maybe_refresh_extension();
        self.sync_shield(ctx, &now);
    }
}

impl eframe::App for DesktopApp {
    fn update(&mut self, ctx: &Context, _frame: &mut eframe::Frame) {
        native::set_repaint_context(ctx);
        if !self.startup_done {
            self.startup_done = true;
            self.startup();
        }
        self.process_commands();
        if !self.quitting && ctx.input(|input| input.viewport().close_requested()) {
            ctx.send_viewport_cmd(eframe::egui::ViewportCommand::CancelClose);
            ctx.send_viewport_cmd(eframe::egui::ViewportCommand::Visible(false));
        }
        self.sync_frame(ctx);
        self.sync_tray();
        self.sync_notifications();
        let interval = if self.app.ui.focus.snapshot.status == sf_core::DesktopStatus::Idle
            && !self.shield.is_visible()
        {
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

    // Deep links and commands share process-wide static queues, so tests that
    // drain them take this lock instead of racing each other.
    static QUEUE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    #[test]
    fn queued_deep_links_route_the_app() {
        let _guard = QUEUE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let _ = native::take_commands();
        let _ = native::take_deep_links();
        let mut desktop = DesktopApp::new(test_app());
        native::push_deep_link("superfocus://coach?report=abc");
        desktop.process_commands();
        assert_eq!(desktop.app.ui.route, Route::Coach);
        assert_eq!(desktop.app.ui.coach.report_id.as_deref(), Some("abc"));
    }

    #[test]
    fn native_commands_drive_the_app() {
        let _guard = QUEUE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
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
            NoticeType::System,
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
            theme: DesktopTheme::Dark,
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
            theme: DesktopTheme::Dark,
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

    #[test]
    fn sync_frame_shows_the_shield_for_a_blocked_app_and_hides_after_dismiss() {
        use crate::helper::{HelperProcess, HelperRunner, HelperStreamMessage};
        use serde_json::Value;
        use sf_core::{
            BlockingLocksDuring, BlockingPresetMode, CreateBlockingPresetInput, ExtensionToggles,
            ShieldCommand,
        };
        use std::sync::mpsc::Sender;

        struct QuietHelper;
        impl HelperRunner for QuietHelper {
            fn path(&self) -> Option<String> {
                Some("/fake/helper".to_string())
            }
            fn available(&self) -> bool {
                true
            }
            fn run_json(&self, _args: &[String], _timeout_ms: u64) -> Option<Value> {
                None
            }
            fn run_exit(&self, _args: &[String], _timeout_ms: u64) -> bool {
                false
            }
            fn spawn_stream(
                &self,
                _args: &[String],
                _tx: Sender<HelperStreamMessage>,
            ) -> Option<Box<dyn HelperProcess>> {
                None
            }
        }

        let dir = std::env::temp_dir().join(format!("sf-desktop-app-sync-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut desktop = DesktopApp::with_helper(test_app(), dir.clone(), Arc::new(QuietHelper));
        desktop.app.ws.save_toolkit_settings(sf_core::ToolkitSettings {
            id: "toolkit".to_string(),
            extensions: ExtensionToggles {
                distraction_blocking: true,
                top_thing: true,
                ..Default::default()
            },
            ..Default::default()
        });
        let now = desktop.app.ws.now();
        let preset = desktop
            .app
            .ws
            .create_blocking_preset(
                CreateBlockingPresetInput {
                    name: Some("Deep work".to_string()),
                    mode: Some(BlockingPresetMode::Block),
                    websites: Some(vec!["https://x.com".to_string()]),
                    desktop_apps: None,
                    locks_during: Some(BlockingLocksDuring {
                        top_thing: true,
                        ..Default::default()
                    }),
                },
                &now,
            )
            .unwrap();
        let task_id = desktop.app.ws.tasks[0].id;
        desktop
            .app
            .ws
            .set_top_thing(sf_core::SetTopThingInput {
                date: desktop.app.ws.today.clone(),
                task_id,
                preset_id: Some(Some(preset.id)),
                lock_off: false,
                now,
            })
            .unwrap();
        let ctx = Context::default();
        let frame = |desktop: &mut DesktopApp| {
            let _ = ctx.run(Default::default(), |ctx| desktop.sync_frame(ctx));
        };
        frame(&mut desktop);
        desktop.app.ui.show_shield_requested = true;
        frame(&mut desktop);
        frame(&mut desktop);
        assert!(desktop.shield_controller().is_visible(), "shield reveals for the active Top Thing lock");
        assert!(desktop.app.ui.shield.data.is_some());
        assert_eq!(desktop.app.ui.shield.stage, sf_ui::state::ShieldStage::Locked);
        desktop.app.ui.shield.send(ShieldCommand::Dismiss);
        frame(&mut desktop);
        assert!(!desktop.shield_controller().is_visible());
        assert!(desktop.app.ui.shield.data.is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
