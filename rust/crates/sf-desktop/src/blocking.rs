//! Distraction blocking controller (port of `blockingController.ts`).

use std::collections::HashMap;
use std::sync::mpsc::Receiver;
use std::sync::Arc;

use serde_json::Value;
use sf_core::{
    add_blocking_unlock, blocking_helper_args, budget, budget_limit_for_app, date_key_of_timestamp,
    desktop_system, find_window_for_app, normalize_unlock_reason, prune_blocking_unlocks, top_thing,
    AddBlockingUnlockInput, AttentionBudgetDay, AttentionBudgetLimitId, AttentionBudgetItem,
    BlockingState, BlockingStatusInfo, BlockingUnlockKind, BudgetLimitStatus, DateKey, DesktopTheme,
    InstalledAppInfo, JournalEntryKind, LockWindow, RunningAppInfo, ShieldBudgetData,
    ShieldBudgetInfo, ShieldCommand, ShieldLockData, ShieldLockWindowInfo, ShieldUnlockState,
    ShieldWindowData, ShieldWindowKind, Timestamp, Workspace, TIMED_UNLOCK_MS,
};

use crate::budget::{BudgetEvent, BudgetTracker};
use crate::helper::{stream_channel, HelperProcess, HelperRunner, HelperStreamMessage};

pub const BLOCKING_REFRESH_INTERVAL_MS: u64 = 15_000;
const RETRY_DELAY_MS: i64 = 15_000;

pub enum HandleResult {
    Applied,
    Ignored,
    Failed,
}

pub struct BlockingController {
    platform: String,
    helper: Arc<dyn HelperRunner>,
    theme: DesktopTheme,
    shield_helper: Option<Box<dyn HelperProcess>>,
    shield_key: String,
    shield_events: Option<Receiver<HelperStreamMessage>>,
    watch_helper: Option<Box<dyn HelperProcess>>,
    watch_key: String,
    watch_events: Option<Receiver<HelperStreamMessage>>,
    shown: Option<ShieldWindowData>,
    last_state: Option<BlockingState>,
    installed_apps: Option<Vec<InstalledAppInfo>>,
    icon_cache: HashMap<String, Option<String>>,
    retry_at_ms: Option<i64>,
    pause_requested: bool,
    shield_visible: bool,
    show_count: u64,
    focus_count: u64,
    hide_count: u64,
    last_refresh_ms: Option<i64>,
}

impl BlockingController {
    pub fn new(platform: &str, helper: Arc<dyn HelperRunner>) -> Self {
        Self {
            platform: platform.to_string(),
            helper,
            theme: DesktopTheme::Dark,
            shield_helper: None,
            shield_key: String::new(),
            shield_events: None,
            watch_helper: None,
            watch_key: String::new(),
            watch_events: None,
            shown: None,
            last_state: None,
            installed_apps: None,
            icon_cache: HashMap::new(),
            retry_at_ms: None,
            pause_requested: false,
            shield_visible: false,
            show_count: 0,
            focus_count: 0,
            hide_count: 0,
            last_refresh_ms: None,
        }
    }

    pub fn set_theme(&mut self, theme: DesktopTheme) {
        self.theme = theme;
    }

    pub fn shown(&self) -> Option<&ShieldWindowData> {
        self.shown.as_ref()
    }

    pub fn last_state(&self) -> Option<&BlockingState> {
        self.last_state.as_ref()
    }

    pub fn show_count(&self) -> u64 {
        self.show_count
    }

    pub fn focus_count(&self) -> u64 {
        self.focus_count
    }

    pub fn hide_count(&self) -> u64 {
        self.hide_count
    }

    pub fn take_pause_request(&mut self) -> bool {
        std::mem::take(&mut self.pause_requested)
    }

    pub fn last_refresh_ms(&self) -> Option<i64> {
        self.last_refresh_ms
    }

    pub fn start(&mut self, ws: &mut Workspace, budget: &mut BudgetTracker, now: &Timestamp) {
        self.refresh(ws, budget, now);
    }

    pub fn destroy(&mut self) {
        self.stop_shield_helper();
        self.stop_watch_helper();
        self.retry_at_ms = None;
        self.shown = None;
        self.shield_visible = false;
        self.last_refresh_ms = None;
    }

    pub fn due_for_refresh(&self, now: &Timestamp) -> bool {
        match self.last_refresh_ms {
            Some(last) => now.to_millis() - last >= BLOCKING_REFRESH_INTERVAL_MS as i64,
            None => true,
        }
    }

    pub fn tick_retry(&mut self, ws: &mut Workspace, budget: &mut BudgetTracker, now: &Timestamp) {
        if let Some(at) = self.retry_at_ms {
            if now.to_millis() >= at {
                self.retry_at_ms = None;
                self.refresh(ws, budget, now);
            }
        }
    }

    pub fn refresh(&mut self, ws: &mut Workspace, budget: &mut BudgetTracker, now: &Timestamp) {
        self.last_refresh_ms = Some(now.to_millis());
        let _ = prune_blocking_unlocks(&ws.store, now);
        let state = ws.blocking_state(now);
        self.last_state = Some(state.clone());
        let budget_enabled = ws.toolkit_settings.extensions.attention_budget;
        let date_key = date_key_of_timestamp(now);
        let snapshot = budget.snapshot(ws, &date_key);
        let closed_apps: Vec<String> = if budget_enabled {
            snapshot.closed_apps.iter().map(|app| app.bundle_id.clone()).collect()
        } else {
            Vec::new()
        };
        let args = match desktop_system(&self.platform) {
            Some(system) => blocking_helper_args(&state.active_windows, &closed_apps, &system),
            None => sf_core::BlockingHelperArgs {
                apps: Vec::new(),
                allow: None,
            },
        };
        self.sync_shield_helper(&args.apps, args.allow.as_deref());

        let active_limit_ids: Vec<AttentionBudgetLimitId> = if budget_enabled {
            snapshot
                .statuses
                .iter()
                .filter(|status| status.active_today)
                .map(|status| status.limit.id)
                .collect()
        } else {
            Vec::new()
        };
        let mut watch_apps: Vec<String> = Vec::new();
        for limit in &ws.attention_budget_settings.limits {
            if !active_limit_ids.contains(&limit.id) {
                continue;
            }
            for item in &limit.items {
                if let AttentionBudgetItem::DesktopApp { bundle_id, .. } = item {
                    if !watch_apps.iter().any(|id| id.eq_ignore_ascii_case(bundle_id)) {
                        watch_apps.push(bundle_id.clone());
                    }
                }
            }
        }
        watch_apps.sort();
        self.sync_watch_helper(&watch_apps, ws, budget, now);

        if let Some(shown) = self.shown.clone() {
            match &shown {
                ShieldWindowData::Lock(data) => {
                    if !state.active_windows.iter().any(|window| window.id == data.window.id) {
                        self.hide();
                    }
                }
                ShieldWindowData::Budget(data) => {
                    let still_reached = budget_enabled
                        && snapshot
                            .statuses
                            .iter()
                            .any(|status| status.limit.id.to_string() == data.budget.id && status.state == sf_core::BudgetLimitState::Reached);
                    if !still_reached {
                        self.hide();
                    }
                }
            }
        }
    }

    /// Drains helper events and returns budget heads-up candidates so the
    /// desktop wrapper can post notices; reached limits show the budget shield
    /// directly.
    pub fn drain_events(
        &mut self,
        ws: &mut Workspace,
        budget: &mut BudgetTracker,
        now: &Timestamp,
        idle_seconds: f64,
    ) -> Vec<BudgetEvent> {
        let mut heads_up = Vec::new();
        if let Some(rx) = self.shield_events.take() {
            let mut keep = true;
            loop {
                match rx.try_recv() {
                    Ok(HelperStreamMessage::Event(event)) => {
                        if let Some(blocked) = event
                            .get("blocked")
                            .and_then(Value::as_str)
                            .filter(|id| !id.is_empty())
                        {
                            let name = event
                                .get("name")
                                .and_then(Value::as_str)
                                .filter(|name| !name.is_empty())
                                .unwrap_or(blocked)
                                .to_string();
                            let blocked = blocked.to_string();
                            self.show_blocked(ws, budget, &blocked, &name, now);
                        }
                    }
                    Ok(HelperStreamMessage::Exited) | Err(std::sync::mpsc::TryRecvError::Disconnected) => {
                        keep = false;
                        self.shield_helper = None;
                        self.shield_key.clear();
                        self.schedule_retry(now);
                        break;
                    }
                    Err(std::sync::mpsc::TryRecvError::Empty) => break,
                }
            }
            if keep {
                // Put the receiver back for the next drain.
                self.shield_events = Some(rx);
            }
        }
        if let Some(rx) = self.watch_events.take() {
            let mut keep = true;
            loop {
                match rx.try_recv() {
                    Ok(HelperStreamMessage::Event(event)) => {
                        if let Some(front) = event.get("front") {
                            let front = front.as_str();
                            if budget.set_front(front) {
                                let outcome = budget.tick(ws, now.to_millis(), idle_seconds);
                                for budget_event in outcome.events {
                                    match budget_event {
                                        BudgetEvent::HeadsUp(candidate) => {
                                            heads_up.push(BudgetEvent::HeadsUp(candidate));
                                        }
                                        BudgetEvent::Reached { status, app_name } => {
                                            self.show_budget_reached(ws, budget, status, app_name, now);
                                        }
                                    }
                                }
                            }
                        }
                    }
                    Ok(HelperStreamMessage::Exited) | Err(std::sync::mpsc::TryRecvError::Disconnected) => {
                        keep = false;
                        self.watch_helper = None;
                        self.watch_key.clear();
                        if budget.set_front(None) {
                            let _ = budget.tick(ws, now.to_millis(), idle_seconds);
                        }
                        self.schedule_retry(now);
                        break;
                    }
                    Err(std::sync::mpsc::TryRecvError::Empty) => break,
                }
            }
            if keep {
                self.watch_events = Some(rx);
            }
        }
        heads_up
    }

    fn schedule_retry(&mut self, now: &Timestamp) {
        if self.retry_at_ms.is_none() {
            self.retry_at_ms = Some(now.to_millis() + RETRY_DELAY_MS);
        }
    }

    fn sync_shield_helper(&mut self, apps: &[String], allow: Option<&[String]>) {
        let key = format!("{apps:?}|{allow:?}");
        if self
            .shield_helper
            .as_ref()
            .is_some_and(|process| !process.stopped())
            && key == self.shield_key
        {
            return;
        }
        self.stop_shield_helper();
        self.shield_key = key;
        if apps.is_empty() && allow.is_none() {
            return;
        }
        let mut helper_args = vec![
            "shield".to_string(),
            "--apps".to_string(),
            apps.join(","),
        ];
        if let Some(allow) = allow {
            if allow.is_empty() {
                helper_args.push("--block-all".to_string());
            } else {
                helper_args.push("--allow".to_string());
                helper_args.push(allow.join(","));
            }
        }
        let (tx, rx) = stream_channel();
        match self.helper.spawn_stream(&helper_args, tx) {
            Some(process) => {
                self.shield_helper = Some(process);
                self.shield_events = Some(rx);
            }
            None => {
                self.shield_helper = None;
                self.shield_events = None;
            }
        }
    }

    fn stop_shield_helper(&mut self) {
        if let Some(mut process) = self.shield_helper.take() {
            process.stop();
        }
        self.shield_events = None;
        self.shield_key.clear();
    }

    fn sync_watch_helper(
        &mut self,
        apps: &[String],
        ws: &mut Workspace,
        budget: &mut BudgetTracker,
        now: &Timestamp,
    ) {
        let key = apps.join(",");
        if self
            .watch_helper
            .as_ref()
            .is_some_and(|process| !process.stopped())
            && key == self.watch_key
        {
            return;
        }
        self.stop_watch_helper();
        budget.set_front(None);
        self.watch_key = key;
        if apps.is_empty() {
            return;
        }
        let helper_args = vec!["watch".to_string(), "--apps".to_string(), apps.join(",")];
        let (tx, rx) = stream_channel();
        match self.helper.spawn_stream(&helper_args, tx) {
            Some(process) => {
                self.watch_helper = Some(process);
                self.watch_events = Some(rx);
            }
            None => {
                self.watch_helper = None;
                self.watch_events = None;
            }
        }
        let _ = (ws, budget, now);
    }

    fn stop_watch_helper(&mut self) {
        if let Some(mut process) = self.watch_helper.take() {
            process.stop();
        }
        self.watch_events = None;
        self.watch_key.clear();
    }

    fn lock_data(&self, window: &LockWindow, app_name: &str, app_icon: Option<String>) -> ShieldWindowData {
        ShieldWindowData::Lock(ShieldLockData {
            window: ShieldLockWindowInfo {
                id: window.id.clone(),
                kind: window.kind,
                mode: window.mode,
                preset_name: window.preset_name.clone(),
                title: window.title.clone(),
                end_ms: window.end_ms,
            },
            app_name: app_name.to_string(),
            app_icon,
            hold_seconds: self.last_state.as_ref().and_then(|state| state.settings.hold_seconds),
            unlock_state: ShieldUnlockState::Idle,
            error: None,
            theme: self.theme,
        })
    }

    fn budget_data(
        &self,
        status: &BudgetLimitStatus,
        date_key: &DateKey,
        app_name: &str,
        app_icon: Option<String>,
    ) -> ShieldWindowData {
        ShieldWindowData::Budget(ShieldBudgetData {
            budget: ShieldBudgetInfo {
                id: status.limit.id.to_string(),
                local_date: date_key.clone(),
                allowed_seconds: status.allowed_seconds,
            },
            app_name: app_name.to_string(),
            app_icon,
            hold_seconds: self.last_state.as_ref().and_then(|state| state.settings.hold_seconds),
            unlock_state: ShieldUnlockState::Idle,
            error: None,
            theme: self.theme,
        })
    }

    fn show(&mut self, data: ShieldWindowData) {
        if let Some(current) = &self.shown {
            if self.shield_visible && current.identity() == data.identity() {
                self.shown = Some(data);
                self.focus_count += 1;
                return;
            }
        }
        self.shown = Some(data);
        self.shield_visible = true;
        self.show_count += 1;
    }

    pub fn hide(&mut self) {
        self.shown = None;
        self.shield_visible = false;
        self.hide_count += 1;
    }

    pub fn show_blocked(
        &mut self,
        ws: &mut Workspace,
        budget: &mut BudgetTracker,
        bundle_id: &str,
        app_name: &str,
        now: &Timestamp,
    ) {
        let state = ws.blocking_state(now);
        self.last_state = Some(state.clone());
        if let Some(system) = desktop_system(&self.platform) {
            if let Some(window) = find_window_for_app(&state.active_windows, bundle_id, &system) {
                let icon = self.find_app_icon(bundle_id);
                let data = self.lock_data(&window, app_name, icon);
                self.show(data);
                return;
            }
        }
        if ws.toolkit_settings.extensions.attention_budget {
            let date_key = date_key_of_timestamp(now);
            let snapshot = budget.snapshot(ws, &date_key);
            if let Some(status) = budget_limit_for_app(&snapshot.statuses, bundle_id) {
                let icon = self.find_app_icon(bundle_id);
                let data = self.budget_data(&status, &snapshot.date_key, app_name, icon);
                self.show(data);
                return;
            }
        }
        if self.shown.is_some() {
            self.hide();
        }
    }

    pub fn show_budget_reached(
        &mut self,
        ws: &mut Workspace,
        budget: &mut BudgetTracker,
        status: BudgetLimitStatus,
        app_name: Option<String>,
        now: &Timestamp,
    ) {
        let state = ws.blocking_state(now);
        self.last_state = Some(state);
        let date_key = date_key_of_timestamp(now);
        let app_item = status.limit.items.iter().find_map(|item| match item {
            AttentionBudgetItem::DesktopApp {
                bundle_id,
                name,
                icon,
            } => Some((bundle_id.clone(), name.clone(), icon.clone())),
            _ => None,
        });
        let name = app_name
            .or_else(|| app_item.as_ref().map(|(_, name, _)| name.clone()))
            .unwrap_or_else(|| status.title.clone());
        let icon = app_item.and_then(|(bundle_id, _, icon)| {
            icon.or_else(|| self.find_app_icon(&bundle_id))
        });
        let data = self.budget_data(&status, &date_key, &name, icon);
        self.show(data);
        self.refresh(ws, budget, now);
    }

    pub fn show_shield_for_active(
        &mut self,
        ws: &mut Workspace,
        budget: &mut BudgetTracker,
        now: &Timestamp,
    ) -> bool {
        let state = ws.blocking_state(now);
        self.last_state = Some(state.clone());
        let window = state
            .active_windows
            .iter()
            .find(|window| window.kind != ShieldWindowKind::Focus)
            .or_else(|| state.active_windows.first())
            .cloned();
        if let Some(window) = window {
            let app_name = if window.kind == ShieldWindowKind::TopThing {
                if window.mode == sf_core::BlockingPresetMode::Block {
                    self.find_app_name(window.desktop_apps.first().map(String::as_str))
                        .unwrap_or_else(|| window.preset_name.clone())
                } else {
                    window.preset_name.clone()
                }
            } else {
                window.title.clone()
            };
            let data = self.lock_data(&window, &app_name, None);
            self.show(data);
            return true;
        }
        if ws.toolkit_settings.extensions.attention_budget {
            let date_key = date_key_of_timestamp(now);
            let snapshot = budget.snapshot(ws, &date_key);
            if let Some(closed) = snapshot.closed_apps.first() {
                if let Some(status) = snapshot
                    .statuses
                    .iter()
                    .find(|status| status.limit.id == closed.limit_id)
                {
                    let data = self.budget_data(status, &snapshot.date_key, &closed.name, closed.icon.clone());
                    self.show(data);
                    return true;
                }
            }
        }
        false
    }

    pub fn handle_shield_command(
        &mut self,
        ws: &mut Workspace,
        budget: &mut BudgetTracker,
        command: ShieldCommand,
        now: &Timestamp,
    ) {
        let Some(shown) = self.shown.clone() else {
            return;
        };
        match command {
            ShieldCommand::Dismiss => {
                self.hide();
                return;
            }
            ShieldCommand::PauseSession => {
                self.pause_requested = true;
                self.hide();
                self.refresh(ws, budget, now);
                return;
            }
            _ => {}
        }
        let result = match &shown {
            ShieldWindowData::Lock(data) => self.handle_lock_command(ws, data, command, now),
            ShieldWindowData::Budget(data) => self.handle_budget_command(ws, data, command, now),
        };
        match result {
            HandleResult::Applied => {
                self.hide();
                self.refresh(ws, budget, now);
            }
            HandleResult::Ignored => {}
            HandleResult::Failed => {
                let offline = shown.with_offline();
                self.shown = Some(offline);
            }
        }
    }

    fn handle_lock_command(
        &mut self,
        ws: &mut Workspace,
        data: &ShieldLockData,
        command: ShieldCommand,
        now: &Timestamp,
    ) -> HandleResult {
        if data.window.kind == ShieldWindowKind::Focus {
            return HandleResult::Ignored;
        }
        let now_ms = now.to_millis();
        let window_id = data.window.id.clone();
        match command {
            ShieldCommand::UnlockTimed => {
                let end = data.window.end_ms.unwrap_or(i64::MAX);
                let until_ms = end.min(now_ms + TIMED_UNLOCK_MS);
                let until = if until_ms == i64::MAX {
                    None
                } else {
                    Some(Timestamp::from_millis(until_ms))
                };
                let input = AddBlockingUnlockInput {
                    window_id,
                    kind: BlockingUnlockKind::Timed,
                    until,
                    reason: None,
                };
                if add_blocking_unlock(&ws.store, input, now).is_err() {
                    return HandleResult::Failed;
                }
                if ws.reload_blocking_cache().is_err() {
                    return HandleResult::Failed;
                }
                HandleResult::Applied
            }
            ShieldCommand::Unlock { reason } => {
                let reason = normalize_unlock_reason(&reason);
                if reason.is_empty() {
                    return HandleResult::Ignored;
                }
                let until = data.window.end_ms.map(Timestamp::from_millis);
                let input = AddBlockingUnlockInput {
                    window_id,
                    kind: BlockingUnlockKind::Reason,
                    until,
                    reason: Some(reason.clone()),
                };
                if add_blocking_unlock(&ws.store, input, now).is_err() {
                    return HandleResult::Failed;
                }
                if ws.reload_blocking_cache().is_err() {
                    return HandleResult::Failed;
                }
                let date_key = date_key_of_timestamp(now);
                let entry = top_thing::create_journal_entry(
                    &reason,
                    &date_key,
                    JournalEntryKind::UnlockReason,
                    Some(format!("Unlocked {}", data.window.title)),
                    now,
                );
                if ws.store.journal_entries.save(&entry).is_ok() {
                    ws.journal_entries.push(entry);
                }
                HandleResult::Applied
            }
            ShieldCommand::UnlockLocal { timed } => {
                let until_ms = if timed {
                    let end = data.window.end_ms.unwrap_or(i64::MAX);
                    let min = end.min(now_ms + TIMED_UNLOCK_MS);
                    if min == i64::MAX {
                        None
                    } else {
                        Some(min)
                    }
                } else {
                    data.window.end_ms
                };
                let input = AddBlockingUnlockInput {
                    window_id,
                    kind: BlockingUnlockKind::Local,
                    until: until_ms.map(Timestamp::from_millis),
                    reason: None,
                };
                if add_blocking_unlock(&ws.store, input, now).is_err() {
                    return HandleResult::Failed;
                }
                if ws.reload_blocking_cache().is_err() {
                    return HandleResult::Failed;
                }
                HandleResult::Applied
            }
            _ => HandleResult::Ignored,
        }
    }

    fn handle_budget_command(
        &mut self,
        ws: &mut Workspace,
        data: &ShieldBudgetData,
        command: ShieldCommand,
        now: &Timestamp,
    ) -> HandleResult {
        let Ok(limit_id) = data.budget.id.parse::<AttentionBudgetLimitId>() else {
            return HandleResult::Failed;
        };
        let date_key = data.budget.local_date.clone();
        let day = ws.budget_day(&date_key);
        match command {
            ShieldCommand::ExtendBudget => {
                let next = budget::extend_budget_limit(&day, limit_id, sf_core::BUDGET_EXTEND_SECONDS);
                if save_budget_day(ws, &next) { HandleResult::Applied } else { HandleResult::Failed }
            }
            ShieldCommand::UnlockBudgetToday { reason } => {
                let reason = normalize_unlock_reason(&reason);
                if reason.is_empty() {
                    return HandleResult::Ignored;
                }
                let next = budget::unlock_budget_limit_today(&day, limit_id, Some(&reason), now);
                if !save_budget_day(ws, &next) {
                    return HandleResult::Failed;
                }
                let entry = top_thing::create_journal_entry(
                    &reason,
                    &date_key_of_timestamp(now),
                    JournalEntryKind::UnlockReason,
                    Some(format!("Unlocked {}", data.app_name)),
                    now,
                );
                if ws.store.journal_entries.save(&entry).is_ok() {
                    ws.journal_entries.push(entry);
                }
                HandleResult::Applied
            }
            ShieldCommand::UnlockLocal { .. } => {
                let next = budget::unlock_budget_limit_today(&day, limit_id, None, now);
                if save_budget_day(ws, &next) { HandleResult::Applied } else { HandleResult::Failed }
            }
            _ => HandleResult::Ignored,
        }
    }

    fn find_app_name(&mut self, bundle_id: Option<&str>) -> Option<String> {
        let bundle_id = bundle_id?;
        let key = bundle_id.to_lowercase();
        self.list_installed_apps()
            .into_iter()
            .find(|app| app.bundle_id.to_lowercase() == key)
            .map(|app| app.name)
    }

    fn find_app_icon(&mut self, bundle_id: &str) -> Option<String> {
        let key = bundle_id.to_lowercase();
        if let Some(cached) = self.icon_cache.get(&key) {
            return cached.clone();
        }
        let icon = self
            .list_installed_apps()
            .into_iter()
            .find(|app| app.bundle_id.to_lowercase() == key)
            .and_then(|app| app.icon);
        self.icon_cache.insert(key, icon.clone());
        icon
    }

    pub fn list_installed_apps(&mut self) -> Vec<InstalledAppInfo> {
        if let Some(apps) = &self.installed_apps {
            return apps.clone();
        }
        let args = vec!["installed-apps".to_string()];
        let Some(value) = self.helper.run_json(&args, 15_000) else {
            return Vec::new();
        };
        let Some(items) = value.as_array() else {
            return Vec::new();
        };
        let apps: Vec<InstalledAppInfo> = items
            .iter()
            .filter_map(|item| {
                let name = item.get("name")?.as_str()?.to_string();
                let bundle_id = item.get("bundleId")?.as_str()?.to_string();
                let icon = item.get("icon").and_then(Value::as_str).map(str::to_string);
                Some(InstalledAppInfo {
                    name,
                    bundle_id,
                    icon,
                })
            })
            .collect();
        self.installed_apps = Some(apps.clone());
        apps
    }

    pub fn list_running_apps(&self) -> Vec<RunningAppInfo> {
        let args = vec!["list-apps".to_string()];
        let Some(value) = self.helper.run_json(&args, 15_000) else {
            return Vec::new();
        };
        let Some(items) = value.as_array() else {
            return Vec::new();
        };
        items
            .iter()
            .filter_map(|item| {
                Some(RunningAppInfo {
                    name: item.get("name")?.as_str()?.to_string(),
                    bundle_id: item.get("bundleId")?.as_str()?.to_string(),
                })
            })
            .collect()
    }

    pub fn get_status(&self) -> BlockingStatusInfo {
        BlockingStatusInfo {
            platform: self.platform.clone(),
            helper_available: self.helper.available(),
            helper_path: self.helper.path(),
            enforcing: self
                .shield_helper
                .as_ref()
                .is_some_and(|process| !process.stopped()),
            active_window_count: self
                .last_state
                .as_ref()
                .map(|state| state.active_windows.len())
                .unwrap_or(0),
        }
    }
}

fn save_budget_day(ws: &mut Workspace, day: &AttentionBudgetDay) -> bool {
    ws.store.attention_budget_days.save(day).is_ok() && ws.reload_blocking_cache().is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::helper::{HelperProcess, HelperRunner, HelperStreamMessage};
    use serde_json::json;
    use sf_core::block_editing::{create_block, CreateBlockInput};
    use sf_core::{
        create_local_store, create_task, BlockType, BlockingLocksDuring, Clock,
        BlockingPresetMode, CoreError, CreateBlockingPresetInput, CreateBudgetLimitInput,
        CreateTaskInput, DesktopAppRef, DesktopCommand, ExtensionToggles, MemoryStorageAdapter,
        SetTopThingInput, StorageAdapter, TestClock, ToolkitSettings, Workspace,
    };
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Mutex;

    const SLACK: &str = "com.tinyspeck.slackmacgap";

    struct FakeStream {
        args: Vec<String>,
        sender: std::sync::mpsc::Sender<HelperStreamMessage>,
        stopped: Arc<AtomicBool>,
    }

    struct FakeProcess {
        stopped: Arc<AtomicBool>,
    }

    impl HelperProcess for FakeProcess {
        fn stop(&mut self) {
            self.stopped.store(true, Ordering::SeqCst);
        }
        fn stopped(&self) -> bool {
            self.stopped.load(Ordering::SeqCst)
        }
    }

    #[derive(Default)]
    struct FakeHelper {
        streams: Mutex<Vec<FakeStream>>,
        json_calls: Mutex<Vec<Vec<String>>>,
        json_results: Mutex<HashMap<String, Value>>,
        path_value: Mutex<Option<String>>,
    }

    impl FakeHelper {
        fn new() -> Arc<Self> {
            Arc::new(Self {
                streams: Mutex::new(Vec::new()),
                json_calls: Mutex::new(Vec::new()),
                json_results: Mutex::new(HashMap::new()),
                path_value: Mutex::new(Some("/fake/sffocuswatch".to_string())),
            })
        }

        fn set_json(&self, command: &str, value: Value) {
            self.json_results.lock().unwrap().insert(command.to_string(), value);
        }

        fn set_path(&self, path: Option<&str>) {
            *self.path_value.lock().unwrap() = path.map(str::to_string);
        }

        fn last_index(&self, kind: &str) -> Option<usize> {
            let streams = self.streams.lock().unwrap();
            streams.iter().rposition(|stream| stream.args.first().map(String::as_str) == Some(kind))
        }

        fn last_args(&self, kind: &str) -> Option<Vec<String>> {
            self.last_index(kind).map(|index| self.streams.lock().unwrap()[index].args.clone())
        }

        fn last_stopped(&self, kind: &str) -> Option<bool> {
            let streams = self.streams.lock().unwrap();
            let index = streams.iter().rposition(|stream| stream.args.first().map(String::as_str) == Some(kind))?;
            Some(streams[index].stopped.load(Ordering::SeqCst))
        }

        fn emit(&self, kind: &str, event: Value) {
            let streams = self.streams.lock().unwrap();
            let stream = streams
                .iter()
                .rev()
                .find(|stream| stream.args.first().map(String::as_str) == Some(kind))
                .expect("stream spawned");
            let _ = stream.sender.send(HelperStreamMessage::Event(event));
        }

    }

    impl HelperRunner for FakeHelper {
        fn path(&self) -> Option<String> {
            self.path_value.lock().unwrap().clone()
        }

        fn run_json(&self, args: &[String], _timeout_ms: u64) -> Option<Value> {
            self.json_calls.lock().unwrap().push(args.to_vec());
            let key = args.first().cloned().unwrap_or_default();
            self.json_results.lock().unwrap().get(&key).cloned()
        }

        fn run_exit(&self, args: &[String], _timeout_ms: u64) -> bool {
            self.json_calls.lock().unwrap().push(args.to_vec());
            true
        }

        fn spawn_stream(
            &self,
            args: &[String],
            sender: std::sync::mpsc::Sender<HelperStreamMessage>,
        ) -> Option<Box<dyn HelperProcess>> {
            let stopped = Arc::new(AtomicBool::new(false));
            self.streams.lock().unwrap().push(FakeStream {
                args: args.to_vec(),
                sender,
                stopped: stopped.clone(),
            });
            Some(Box::new(FakeProcess { stopped }))
        }
    }

    struct Harness {
        ws: Workspace,
        clock: TestClock,
        helper: Arc<FakeHelper>,
        budget: BudgetTracker,
        controller: BlockingController,
    }

    impl Harness {
        fn new() -> Self {
            Self::with_store(MemoryStorageAdapter::new())
        }

        fn with_store(adapter: impl StorageAdapter + 'static) -> Self {
            let clock = TestClock::at_local_date(&DateKey::new("2026-12-27").unwrap(), 10, 0);
            let store = create_local_store(adapter);
            let mut ws = Workspace::open_at(store, Arc::new(clock.clone())).expect("workspace");
            ws.save_toolkit_settings(ToolkitSettings {
                extensions: ExtensionToggles {
                    distraction_blocking: true,
                    attention_budget: true,
                    top_thing: true,
                    ..Default::default()
                },
                ..ToolkitSettings::default()
            });
            let helper = FakeHelper::new();
            let controller = BlockingController::new("darwin", helper.clone());
            Self {
                ws,
                clock,
                helper,
                budget: BudgetTracker::new(),
                controller,
            }
        }

        fn now(&self) -> Timestamp {
            self.clock.now()
        }

        fn refresh(&mut self) {
            let now = self.now();
            self.controller.refresh(&mut self.ws, &mut self.budget, &now);
        }

        fn drain(&mut self) -> Vec<BudgetEvent> {
            let now = self.now();
            self.controller.drain_events(&mut self.ws, &mut self.budget, &now, 0.0)
        }

        fn add_focus_lock(&mut self) {
            let now = self.now();
            self.ws
                .create_blocking_preset(
                    CreateBlockingPresetInput {
                        name: Some("Deep work".to_string()),
                        websites: Some(vec!["x.com".to_string()]),
                        desktop_apps: Some(vec![DesktopAppRef {
                            bundle_id: SLACK.to_string(),
                            name: "Slack".to_string(),
                            icon: None,
                        }]),
                        locks_during: Some(BlockingLocksDuring {
                            focus: true,
                            ..Default::default()
                        }),
                        ..Default::default()
                    },
                    &now,
                )
                .expect("preset");
            let task = create_task(CreateTaskInput {
                title: "Deep work".to_string(),
                now: Some(now.clone()),
                ..Default::default()
            });
            self.ws.store.tasks.save(&task).unwrap();
            self.ws.tasks.push(task.clone());
            self.ws.execute_focus_command(
                DesktopCommand::StartTask { task_id: task.id },
                Some(now),
            );
        }

        fn add_protected_lock(&mut self, end_minutes: f64) {
            let now = self.now();
            self.ws
                .create_blocking_preset(
                    CreateBlockingPresetInput {
                        name: Some("Deep work".to_string()),
                        websites: Some(vec!["x.com".to_string()]),
                        desktop_apps: Some(vec![DesktopAppRef {
                            bundle_id: SLACK.to_string(),
                            name: "Slack".to_string(),
                            icon: None,
                        }]),
                        locks_during: Some(BlockingLocksDuring {
                            protected_time: true,
                            ..Default::default()
                        }),
                        ..Default::default()
                    },
                    &now,
                )
                .expect("preset");
            let today = self.clock.today();
            let block = create_block(CreateBlockInput {
                title: "Deep work block".to_string(),
                date_key: today,
                start_minutes: 570.0,
                end_minutes,
                block_type: Some(BlockType::Protected),
                ..Default::default()
            });
            self.ws.create_block(block);
        }

        fn emit_blocked(&mut self) {
            self.helper.emit("shield", json!({"blocked": SLACK, "name": "Slack"}));
            self.drain();
        }

        fn add_social_limit(&mut self, minutes: u32) -> sf_core::AttentionBudgetLimit {
            let now = self.now();
            self.ws
                .create_budget_limit(
                    CreateBudgetLimitInput {
                        name: Some("Social".to_string()),
                        limit_minutes: minutes,
                        items: Some(vec![AttentionBudgetItem::DesktopApp {
                            bundle_id: SLACK.to_string(),
                            name: "Slack".to_string(),
                            icon: None,
                        }]),
                        ..Default::default()
                    },
                    &now,
                )
                .expect("limit")
        }

        fn reach_budget(&mut self) {
            self.refresh();
            self.helper.emit("watch", json!({"front": SLACK}));
            self.drain();
            self.clock.advance_secs(60);
            let now = self.now();
            self.budget.tick(&mut self.ws, now.to_millis(), 0.0);
        }
    }

    #[test]
    fn spawns_the_shield_helper_for_locked_apps_and_stops_it_when_the_lock_ends() {
        let mut h = Harness::new();
        h.add_focus_lock();
        h.refresh();
        assert_eq!(
            h.helper.last_args("shield"),
            Some(vec![
                "shield".to_string(),
                "--apps".to_string(),
                SLACK.to_string()
            ])
        );
        let status = h.controller.get_status();
        assert!(status.enforcing);
        assert_eq!(status.active_window_count, 1);

        h.ws.execute_focus_command(DesktopCommand::Finish { origin: None }, Some(h.now()));
        h.refresh();
        assert_eq!(h.helper.last_stopped("shield"), Some(true));
        let status = h.controller.get_status();
        assert!(!status.enforcing);
        assert_eq!(status.active_window_count, 0);
    }

    #[test]
    fn shows_the_lock_shield_when_the_helper_reports_a_blocked_app() {
        let mut h = Harness::new();
        h.add_focus_lock();
        h.refresh();
        h.emit_blocked();
        match h.controller.shown() {
            Some(ShieldWindowData::Lock(data)) => {
                assert_eq!(data.window.kind, ShieldWindowKind::Focus);
                assert_eq!(data.app_name, "Slack");
                assert_eq!(data.hold_seconds, None);
                assert_eq!(data.unlock_state, ShieldUnlockState::Idle);
            }
            other => panic!("expected lock shield, got {other:?}"),
        }
        assert_eq!(h.controller.show_count(), 1);
    }

    #[test]
    fn does_not_re_show_the_same_shield_while_it_is_already_visible() {
        let mut h = Harness::new();
        h.add_protected_lock(630.0);
        h.refresh();
        h.emit_blocked();
        assert_eq!(h.controller.show_count(), 1);
        h.emit_blocked();
        assert_eq!(h.controller.show_count(), 1);
        assert_eq!(h.controller.focus_count(), 1);
        assert_eq!(h.controller.hide_count(), 0);
    }

    #[test]
    fn never_lets_a_timed_unlock_run_past_the_end_of_the_protected_time() {
        let mut h = Harness::new();
        h.add_protected_lock(602.0);
        h.refresh();
        h.emit_blocked();
        let now = h.now();
        h.controller
            .handle_shield_command(&mut h.ws, &mut h.budget, ShieldCommand::UnlockTimed, &now);
        let unlocks = h.ws.store.blocking_unlocks.list().unwrap();
        assert_eq!(unlocks.len(), 1);
        assert_eq!(
            unlocks[0].until.as_ref().map(|until| until.to_millis()),
            Some(now.to_millis() + 2 * 60_000)
        );
    }

    #[test]
    fn unlocks_for_five_minutes_with_a_timed_unlock() {
        let mut h = Harness::new();
        h.add_protected_lock(630.0);
        h.refresh();
        h.emit_blocked();
        let now = h.now();
        h.controller
            .handle_shield_command(&mut h.ws, &mut h.budget, ShieldCommand::UnlockTimed, &now);
        assert_eq!(h.controller.hide_count(), 1);
        let unlocks = h.ws.store.blocking_unlocks.list().unwrap();
        assert_eq!(unlocks.len(), 1);
        assert_eq!(unlocks[0].kind, BlockingUnlockKind::Timed);
        assert_eq!(
            unlocks[0].until.as_ref().map(|until| until.to_millis()),
            Some(now.to_millis() + TIMED_UNLOCK_MS)
        );
        assert_eq!(h.helper.last_stopped("shield"), Some(true));
        assert!(h.controller.shown().is_none());
    }

    #[test]
    fn saves_the_reason_in_the_journal_and_unlocks_until_the_window_ends() {
        let mut h = Harness::new();
        h.add_protected_lock(630.0);
        h.refresh();
        h.emit_blocked();
        let now = h.now();
        h.controller.handle_shield_command(
            &mut h.ws,
            &mut h.budget,
            ShieldCommand::Unlock {
                reason: "  Waiting on a deploy  ".to_string(),
            },
            &now,
        );
        let unlocks = h.ws.store.blocking_unlocks.list().unwrap();
        assert_eq!(unlocks[0].kind, BlockingUnlockKind::Reason);
        assert_eq!(unlocks[0].reason.as_deref(), Some("Waiting on a deploy"));
        assert_eq!(
            unlocks[0].until.as_ref().map(|until| until.to_millis()),
            Some(now.to_millis() + 30 * 60_000)
        );
        let entries = h.ws.store.journal_entries.list().unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].kind, JournalEntryKind::UnlockReason);
        assert_eq!(entries[0].body, "Waiting on a deploy");
        assert!(entries[0].title.as_deref().unwrap_or("").starts_with("Unlocked "));
        assert_eq!(h.ws.journal_entries.len(), 1);
    }

    #[test]
    fn ignores_an_empty_unlock_reason() {
        let mut h = Harness::new();
        h.add_protected_lock(630.0);
        h.refresh();
        h.emit_blocked();
        let now = h.now();
        h.controller.handle_shield_command(
            &mut h.ws,
            &mut h.budget,
            ShieldCommand::Unlock {
                reason: "   ".to_string(),
            },
            &now,
        );
        assert!(h.ws.store.blocking_unlocks.list().unwrap().is_empty());
        assert_eq!(h.controller.hide_count(), 0);
        assert!(h.controller.shown().is_some());
    }

    #[test]
    fn caps_unlock_reasons_at_500_characters() {
        let mut h = Harness::new();
        h.add_protected_lock(630.0);
        h.refresh();
        h.emit_blocked();
        let now = h.now();
        h.controller.handle_shield_command(
            &mut h.ws,
            &mut h.budget,
            ShieldCommand::Unlock {
                reason: format!("  {}  ", "x".repeat(600)),
            },
            &now,
        );
        let entries = h.ws.store.journal_entries.list().unwrap();
        assert_eq!(entries[0].body.chars().count(), 500);
        let unlocks = h.ws.store.blocking_unlocks.list().unwrap();
        assert_eq!(unlocks[0].reason.as_deref().unwrap().chars().count(), 500);
    }

    #[test]
    fn records_a_local_unlock_with_timed_until() {
        let mut h = Harness::new();
        h.add_protected_lock(630.0);
        h.refresh();
        h.emit_blocked();
        let now = h.now();
        h.controller.handle_shield_command(
            &mut h.ws,
            &mut h.budget,
            ShieldCommand::UnlockLocal { timed: true },
            &now,
        );
        let unlocks = h.ws.store.blocking_unlocks.list().unwrap();
        assert_eq!(unlocks[0].kind, BlockingUnlockKind::Local);
        assert_eq!(
            unlocks[0].until.as_ref().map(|until| until.to_millis()),
            Some(now.to_millis() + TIMED_UNLOCK_MS)
        );
    }

    struct FailingAdapter {
        inner: Arc<MemoryStorageAdapter>,
        fail_collection: sf_core::CollectionName,
        fail: Arc<AtomicBool>,
    }

    impl StorageAdapter for FailingAdapter {
        fn get(&self, collection: sf_core::CollectionName, id: &str) -> sf_core::Result<Option<Value>> {
            self.inner.get(collection, id)
        }
        fn put(&self, collection: sf_core::CollectionName, id: &str, value: &Value) -> sf_core::Result<()> {
            if collection == self.fail_collection && self.fail.load(Ordering::SeqCst) {
                return Err(CoreError::Io("disk full".into()));
            }
            self.inner.put(collection, id, value)
        }
        fn delete(&self, collection: sf_core::CollectionName, id: &str) -> sf_core::Result<()> {
            self.inner.delete(collection, id)
        }
        fn list(&self, collection: sf_core::CollectionName) -> sf_core::Result<Vec<Value>> {
            self.inner.list(collection)
        }
        fn clear(&self, collection: sf_core::CollectionName) -> sf_core::Result<()> {
            self.inner.clear(collection)
        }
    }

    fn failing_harness(collection: sf_core::CollectionName) -> (Harness, Arc<AtomicBool>) {
        let fail = Arc::new(AtomicBool::new(false));
        let adapter = FailingAdapter {
            inner: Arc::new(MemoryStorageAdapter::new()),
            fail_collection: collection,
            fail: fail.clone(),
        };
        (Harness::with_store(adapter), fail)
    }

    #[test]
    fn shows_the_offline_state_when_saving_the_unlock_fails() {
        let (mut h, fail) = failing_harness(sf_core::CollectionName::BlockingUnlocks);
        h.add_protected_lock(630.0);
        h.refresh();
        h.emit_blocked();
        fail.store(true, Ordering::SeqCst);
        let now = h.now();
        h.controller
            .handle_shield_command(&mut h.ws, &mut h.budget, ShieldCommand::UnlockTimed, &now);
        assert_eq!(h.controller.hide_count(), 0);
        assert_eq!(h.controller.shown().map(|data| data.unlock_state()), Some(ShieldUnlockState::Offline));
    }

    #[test]
    fn keeps_the_unlock_when_saving_the_journal_entry_fails() {
        let (mut h, fail) = failing_harness(sf_core::CollectionName::JournalEntries);
        h.add_protected_lock(630.0);
        h.refresh();
        h.emit_blocked();
        fail.store(true, Ordering::SeqCst);
        let now = h.now();
        h.controller.handle_shield_command(
            &mut h.ws,
            &mut h.budget,
            ShieldCommand::Unlock {
                reason: "Waiting on a deploy".to_string(),
            },
            &now,
        );
        let unlocks = h.ws.store.blocking_unlocks.list().unwrap();
        assert_eq!(unlocks[0].kind, BlockingUnlockKind::Reason);
        assert_eq!(h.controller.hide_count(), 1);
        assert!(h.controller.shown().is_none());
        assert_eq!(h.helper.last_stopped("shield"), Some(true));
    }

    #[test]
    fn pauses_the_focus_session_and_dismisses_without_unlocking() {
        let mut h = Harness::new();
        h.add_focus_lock();
        h.refresh();
        h.emit_blocked();
        let now = h.now();
        h.controller
            .handle_shield_command(&mut h.ws, &mut h.budget, ShieldCommand::Dismiss, &now);
        assert_eq!(h.controller.hide_count(), 1);
        assert!(h.ws.store.blocking_unlocks.list().unwrap().is_empty());

        h.emit_blocked();
        h.controller
            .handle_shield_command(&mut h.ws, &mut h.budget, ShieldCommand::PauseSession, &now);
        assert!(h.controller.take_pause_request());
        assert_eq!(h.controller.hide_count(), 2);
        assert!(h.controller.shown().is_none());
    }

    #[test]
    fn shows_the_budget_shield_for_a_closed_app_and_extends_the_budget() {
        let mut h = Harness::new();
        let limit = h.add_social_limit(1);
        h.reach_budget();
        assert_eq!(
            h.helper.last_args("watch"),
            Some(vec!["watch".to_string(), "--apps".to_string(), SLACK.to_string()])
        );
        let now = h.now();
        h.controller.show_blocked(&mut h.ws, &mut h.budget, SLACK, "Slack", &now);
        match h.controller.shown() {
            Some(ShieldWindowData::Budget(data)) => {
                assert_eq!(data.app_name, "Slack");
                assert_eq!(data.budget.id, limit.id.to_string());
                assert_eq!(data.budget.allowed_seconds, 60);
            }
            other => panic!("expected budget shield, got {other:?}"),
        }
        h.controller
            .handle_shield_command(&mut h.ws, &mut h.budget, ShieldCommand::ExtendBudget, &now);
        let day = h.ws.budget_day(&date_key_of_timestamp(&now));
        assert_eq!(
            day.extended_seconds.get(&limit.id.to_string()).map(|value| value.value()),
            Some(300.0)
        );
        assert_eq!(h.controller.hide_count(), 1);
    }

    #[test]
    fn blocks_every_app_when_allowlists_do_not_overlap() {
        let mut h = Harness::new();
        let now = h.now();
        h.ws.create_blocking_preset(
            CreateBlockingPresetInput {
                name: Some("Focus allow".to_string()),
                mode: Some(BlockingPresetMode::Allow),
                desktop_apps: Some(vec![DesktopAppRef {
                    bundle_id: "com.apple.Safari".to_string(),
                    name: "Safari".to_string(),
                    icon: None,
                }]),
                locks_during: Some(BlockingLocksDuring {
                    focus: true,
                    ..Default::default()
                }),
                ..Default::default()
            },
            &now,
        );
        h.ws.create_blocking_preset(
            CreateBlockingPresetInput {
                name: Some("Protected allow".to_string()),
                mode: Some(BlockingPresetMode::Allow),
                desktop_apps: Some(vec![DesktopAppRef {
                    bundle_id: "com.apple.Mail".to_string(),
                    name: "Mail".to_string(),
                    icon: None,
                }]),
                locks_during: Some(BlockingLocksDuring {
                    protected_time: true,
                    ..Default::default()
                }),
                ..Default::default()
            },
            &now,
        );
        let task = create_task(CreateTaskInput {
            title: "Deep work".to_string(),
            now: Some(now.clone()),
            ..Default::default()
        });
        h.ws.store.tasks.save(&task).unwrap();
        h.ws.tasks.push(task.clone());
        h.ws.execute_focus_command(
            DesktopCommand::StartTask { task_id: task.id },
            Some(now.clone()),
        );
        let block = create_block(CreateBlockInput {
            title: "Deep work block".to_string(),
            date_key: h.clock.today(),
            start_minutes: 570.0,
            end_minutes: 630.0,
            block_type: Some(BlockType::Protected),
            ..Default::default()
        });
        h.ws.create_block(block);
        h.refresh();
        assert_eq!(
            h.helper.last_args("shield"),
            Some(vec![
                "shield".to_string(),
                "--apps".to_string(),
                "com.apple.mail,com.apple.safari".to_string(),
                "--block-all".to_string()
            ])
        );
    }

    #[test]
    fn shows_an_active_lock_before_a_reached_budget_for_the_same_app() {
        let mut h = Harness::new();
        h.add_focus_lock();
        h.add_social_limit(1);
        h.reach_budget();
        let now = h.now();
        h.controller.show_blocked(&mut h.ws, &mut h.budget, SLACK, "Slack", &now);
        assert!(matches!(h.controller.shown(), Some(ShieldWindowData::Lock(_))));
    }

    #[test]
    fn unlocks_a_budget_limit_for_today_with_a_journal_reason() {
        let mut h = Harness::new();
        let limit = h.add_social_limit(1);
        h.reach_budget();
        let now = h.now();
        h.controller.show_blocked(&mut h.ws, &mut h.budget, SLACK, "Slack", &now);
        h.controller.handle_shield_command(
            &mut h.ws,
            &mut h.budget,
            ShieldCommand::UnlockBudgetToday {
                reason: "Client call".to_string(),
            },
            &now,
        );
        let day = h.ws.budget_day(&date_key_of_timestamp(&now));
        assert_eq!(
            day.unlocked_today.get(&limit.id.to_string()).and_then(|unlock| unlock.reason.as_deref()),
            Some("Client call")
        );
        let entries = h.ws.store.journal_entries.list().unwrap();
        assert_eq!(entries[0].kind, JournalEntryKind::UnlockReason);
        assert_eq!(entries[0].body, "Client call");
    }

    #[test]
    fn shows_the_shield_for_the_active_lock_or_closed_budget_app_on_demand() {
        let mut h = Harness::new();
        let now = h.now();
        assert!(!h.controller.show_shield_for_active(&mut h.ws, &mut h.budget, &now));
        h.add_focus_lock();
        assert!(h.controller.show_shield_for_active(&mut h.ws, &mut h.budget, &now));
        assert!(matches!(h.controller.shown(), Some(ShieldWindowData::Lock(_))));
    }

    #[test]
    fn re_locks_when_a_timed_unlock_expires_on_the_periodic_refresh() {
        let mut h = Harness::new();
        h.add_protected_lock(630.0);
        h.refresh();
        h.emit_blocked();
        let now = h.now();
        h.controller
            .handle_shield_command(&mut h.ws, &mut h.budget, ShieldCommand::UnlockTimed, &now);
        assert_eq!(h.helper.last_stopped("shield"), Some(true));
        assert_eq!(h.ws.store.blocking_unlocks.list().unwrap().len(), 1);

        h.clock.advance_ms(TIMED_UNLOCK_MS + 1);
        h.refresh();
        assert_eq!(h.helper.last_stopped("shield"), Some(false));
        assert_eq!(
            h.helper.last_args("shield"),
            Some(vec![
                "shield".to_string(),
                "--apps".to_string(),
                SLACK.to_string()
            ])
        );
        assert!(h.ws.store.blocking_unlocks.list().unwrap().is_empty());
    }

    #[test]
    fn refreshes_the_helper_when_a_budget_limit_is_reached_so_the_app_closes() {
        let mut h = Harness::new();
        let limit = h.add_social_limit(1);
        h.reach_budget();
        let now = h.now();
        let snapshot = h.budget.snapshot(&h.ws, &date_key_of_timestamp(&now));
        let status = snapshot
            .statuses
            .into_iter()
            .find(|status| status.limit.id == limit.id)
            .unwrap();
        h.controller
            .show_budget_reached(&mut h.ws, &mut h.budget, status, Some("Slack".to_string()), &now);
        assert_eq!(
            h.helper.last_args("shield"),
            Some(vec![
                "shield".to_string(),
                "--apps".to_string(),
                SLACK.to_string()
            ])
        );
        assert!(matches!(h.controller.shown(), Some(ShieldWindowData::Budget(_))));
    }

    #[test]
    fn clears_the_tracked_front_app_when_the_watch_helper_stops() {
        let mut h = Harness::new();
        let limit = h.add_social_limit(1);
        h.refresh();
        h.helper.emit("watch", json!({"front": SLACK}));
        h.drain();
        assert_eq!(h.budget.front(), Some(SLACK));
        assert!(h.ws.delete_budget_limit(limit.id));
        h.refresh();
        assert_eq!(h.helper.last_stopped("watch"), Some(true));
        assert_eq!(h.budget.front(), None);
    }

    #[test]
    fn shows_the_blocked_app_name_for_a_top_thing_opened_from_the_focus_page() {
        let mut h = Harness::new();
        h.helper.set_json(
            "installed-apps",
            json!([{"name": "Slack", "bundleId": SLACK, "icon": null}]),
        );
        let now = h.now();
        h.ws.create_blocking_preset(
            CreateBlockingPresetInput {
                name: Some("Deep work".to_string()),
                desktop_apps: Some(vec![DesktopAppRef {
                    bundle_id: SLACK.to_string(),
                    name: "Slack".to_string(),
                    icon: None,
                }]),
                locks_during: Some(BlockingLocksDuring {
                    top_thing: true,
                    ..Default::default()
                }),
                ..Default::default()
            },
            &now,
        )
        .unwrap();
        let task = create_task(CreateTaskInput {
            title: "Write the report".to_string(),
            now: Some(now.clone()),
            ..Default::default()
        });
        h.ws.store.tasks.save(&task).unwrap();
        h.ws.tasks.push(task.clone());
        h.ws.set_top_thing(SetTopThingInput {
            date: h.clock.today(),
            task_id: task.id,
            preset_id: None,
            lock_off: false,
            now: now.clone(),
        })
        .unwrap();
        assert!(h.controller.show_shield_for_active(&mut h.ws, &mut h.budget, &now));
        match h.controller.shown() {
            Some(ShieldWindowData::Lock(data)) => {
                assert_eq!(data.window.kind, ShieldWindowKind::TopThing);
                assert_eq!(data.app_name, "Slack");
            }
            other => panic!("expected lock shield, got {other:?}"),
        }
    }

    #[test]
    fn uses_the_preset_name_for_an_allowlist_top_thing_opened_from_the_focus_page() {
        let mut h = Harness::new();
        let now = h.now();
        h.ws.create_blocking_preset(
            CreateBlockingPresetInput {
                name: Some("Only Slack".to_string()),
                mode: Some(BlockingPresetMode::Allow),
                desktop_apps: Some(vec![DesktopAppRef {
                    bundle_id: SLACK.to_string(),
                    name: "Slack".to_string(),
                    icon: None,
                }]),
                locks_during: Some(BlockingLocksDuring {
                    top_thing: true,
                    ..Default::default()
                }),
                ..Default::default()
            },
            &now,
        )
        .unwrap();
        let task = create_task(CreateTaskInput {
            title: "Write the report".to_string(),
            now: Some(now.clone()),
            ..Default::default()
        });
        h.ws.store.tasks.save(&task).unwrap();
        h.ws.tasks.push(task.clone());
        h.ws.set_top_thing(SetTopThingInput {
            date: h.clock.today(),
            task_id: task.id,
            preset_id: None,
            lock_off: false,
            now: now.clone(),
        })
        .unwrap();
        assert!(h.controller.show_shield_for_active(&mut h.ws, &mut h.budget, &now));
        match h.controller.shown() {
            Some(ShieldWindowData::Lock(data)) => {
                assert_eq!(data.window.kind, ShieldWindowKind::TopThing);
                assert_eq!(data.app_name, "Only Slack");
            }
            other => panic!("expected lock shield, got {other:?}"),
        }
    }

    #[test]
    fn lists_installed_apps_through_the_helper_and_caches_the_result() {
        let mut h = Harness::new();
        h.helper.set_json(
            "installed-apps",
            json!([{"name": "Slack", "bundleId": SLACK, "icon": "data:image/png;base64,AA=="}]),
        );
        let first = h.controller.list_installed_apps();
        let second = h.controller.list_installed_apps();
        assert_eq!(
            first,
            vec![InstalledAppInfo {
                name: "Slack".to_string(),
                bundle_id: SLACK.to_string(),
                icon: Some("data:image/png;base64,AA==".to_string()),
            }]
        );
        assert_eq!(first, second);
        let calls = h.helper.json_calls.lock().unwrap();
        assert_eq!(
            calls.iter().filter(|args| args.first().map(String::as_str) == Some("installed-apps")).count(),
            1
        );
    }

    #[test]
    fn reports_helper_availability_in_its_status() {
        let h = Harness::new();
        h.helper.set_path(None);
        let status = h.controller.get_status();
        assert!(!status.helper_available);
        assert_eq!(status.helper_path, None);
        assert_eq!(status.platform, "darwin");
    }
}
