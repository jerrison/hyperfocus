//! Distraction blocking: presets, lock windows, unlocks, the Shield contract
//! and website/budget status types (port of `packages/core/src/blocking.ts`).

use crate::date::{
    add_days, date_key_of_timestamp, timestamp_for, to_date_key,
};
use crate::desktop::{DesktopTheme, Point, Rect};
use crate::domain::{
    default_blocking_settings, default_calendar_settings,
    Block, BlockingLocksDuring, BlockingPreset, BlockingPresetMode, BlockingSettings,
    BlockingUnlock, BlockingUnlockKind, CalendarSettings, DateKey, FocusSession, FocusSessionStatus,
    HoldSeconds, Task, Timestamp, ToolkitSettings, TopThingDay, TopThingSettings,
};
use crate::error::Result;
use crate::ids::{BlockingPresetId, BlockingUnlockId};
use crate::recurrence::expand_blocks;
use crate::store::LocalStore;
use crate::top_thing::{get_top_thing_day, get_top_thing_settings, top_thing_lock_preset};
use chrono::{Local, TimeZone, Timelike};
use std::collections::{BTreeSet, HashSet};

pub const TIMED_UNLOCK_MS: i64 = 5 * 60_000;
pub const REASON_MAX_LENGTH: usize = 500;
pub const SHIELD_WIDTH: f64 = 420.0;
pub const SHIELD_INITIAL_HEIGHT: f64 = 340.0;
pub const SHIELD_REVEAL_FALLBACK_MS: u64 = 600;
pub const SHIELD_TOP_RATIO: f64 = 1.0 / 3.0;
pub const HOLD_DURATIONS: [HoldSeconds; 4] = [
    HoldSeconds::Ten,
    HoldSeconds::Twenty,
    HoldSeconds::Thirty,
    HoldSeconds::Sixty,
];
pub const FORCE_UNLOCK_MS: i64 = 24 * 60 * 60_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ShieldWindowKind {
    Focus,
    Block,
    Sleep,
    TopThing,
}

impl ShieldWindowKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ShieldWindowKind::Focus => "focus",
            ShieldWindowKind::Block => "block",
            ShieldWindowKind::Sleep => "sleep",
            ShieldWindowKind::TopThing => "top-thing",
        }
    }

    pub fn kind_order(self) -> u8 {
        match self {
            ShieldWindowKind::Focus => 0,
            ShieldWindowKind::Block => 1,
            ShieldWindowKind::Sleep => 2,
            ShieldWindowKind::TopThing => 3,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ShieldUnlockState {
    Idle,
    Pending,
    Offline,
    Failed,
}

impl ShieldUnlockState {
    pub fn as_str(self) -> &'static str {
        match self {
            ShieldUnlockState::Idle => "idle",
            ShieldUnlockState::Pending => "pending",
            ShieldUnlockState::Offline => "offline",
            ShieldUnlockState::Failed => "failed",
        }
    }
}

#[derive(Clone, Debug)]
pub struct DesktopSystem {
    pub platform: &'static str,
    pub exempt_app_ids: HashSet<String>,
    pub skips_admin_apps: bool,
}

impl DesktopSystem {
    pub fn owns_app(&self, app_id: &str) -> bool {
        if self.platform == "windows" {
            is_windows_app(app_id)
        } else {
            !is_windows_app(app_id)
        }
    }

    pub fn is_exempt(&self, app_id: &str) -> bool {
        self.exempt_app_ids.contains(&app_id.to_lowercase())
    }
}

pub fn is_windows_app(app_id: &str) -> bool {
    app_id.to_lowercase().ends_with(".exe")
}

pub fn mac_system() -> DesktopSystem {
    DesktopSystem {
        platform: "mac",
        exempt_app_ids: [
            "me.superfocus.clone",
            "me.superfocus.desktop",
            "me.superfocus.desktop.staging",
            "com.github.electron",
            "com.apple.finder",
            "com.apple.systempreferences",
            "com.apple.screenshot.launcher",
            "com.apple.voiceoverutility",
        ]
        .into_iter()
        .map(str::to_string)
        .collect(),
        skips_admin_apps: false,
    }
}

pub fn windows_system() -> DesktopSystem {
    DesktopSystem {
        platform: "windows",
        exempt_app_ids: ["superfocus.exe", "superfocus staging.exe", "explorer.exe"]
            .into_iter()
            .map(str::to_string)
            .collect(),
        skips_admin_apps: true,
    }
}

pub fn desktop_system(platform: &str) -> Option<DesktopSystem> {
    match platform {
        "darwin" | "macos" => Some(mac_system()),
        "win32" | "windows" => Some(windows_system()),
        _ => None,
    }
}

pub fn is_exempt_app(app_id: &str, system: &DesktopSystem) -> bool {
    system.is_exempt(app_id)
}

#[derive(Clone, Debug, PartialEq)]
pub struct LockWindow {
    pub id: String,
    pub kind: ShieldWindowKind,
    pub preset_id: BlockingPresetId,
    pub preset_name: String,
    pub mode: BlockingPresetMode,
    pub desktop_apps: Vec<String>,
    pub websites: Vec<String>,
    pub start_ms: i64,
    pub end_ms: Option<i64>,
    pub title: String,
}

#[derive(Clone, Debug)]
pub struct LockWindowInput<'a> {
    pub now_ms: i64,
    pub presets: &'a [BlockingPreset],
    pub focus_session: Option<&'a FocusSession>,
    pub blocks: &'a [Block],
    pub calendar_settings: &'a CalendarSettings,
    pub top_thing_day: Option<&'a TopThingDay>,
    pub top_thing_task: Option<&'a Task>,
    pub top_thing_settings: &'a TopThingSettings,
    pub distraction_blocking_enabled: bool,
    pub top_thing_enabled: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SleepWindow {
    pub start_ms: i64,
    pub end_ms: i64,
    pub date_key: DateKey,
}

fn local_date_key_of_ms(ms: i64) -> DateKey {
    match Local.timestamp_millis_opt(ms).single() {
        Some(local) => to_date_key(local.date_naive()),
        None => to_date_key(Local::now().date_naive()),
    }
}

pub fn sleep_window_at(now: &Timestamp, calendar_settings: &CalendarSettings) -> Option<SleepWindow> {
    let wake = calendar_settings.sleep_wake_up_minutes;
    let wind = calendar_settings.sleep_wind_down_minutes;
    if wake == wind {
        return None;
    }
    let local = now.to_datetime().with_timezone(&Local);
    let minutes = local.hour() as f64 * 60.0
        + local.minute() as f64
        + local.second() as f64 / 60.0
        + local.timestamp_subsec_millis() as f64 / 60_000.0;
    let base_key = to_date_key(local.date_naive());
    let at = |day_offset: i64, mins: u32| timestamp_for(&add_days(&base_key, day_offset), mins as f64).to_millis();
    if wind > wake {
        if minutes >= wind as f64 {
            let start_ms = at(0, wind);
            return Some(SleepWindow {
                start_ms,
                end_ms: at(1, wake),
                date_key: local_date_key_of_ms(start_ms),
            });
        }
        if minutes < wake as f64 {
            let start_ms = at(-1, wind);
            return Some(SleepWindow {
                start_ms,
                end_ms: at(0, wake),
                date_key: local_date_key_of_ms(start_ms),
            });
        }
        return None;
    }
    if minutes >= wind as f64 && minutes < wake as f64 {
        let start_ms = at(0, wind);
        return Some(SleepWindow {
            start_ms,
            end_ms: at(0, wake),
            date_key: local_date_key_of_ms(start_ms),
        });
    }
    None
}

fn sort_presets(presets: &[BlockingPreset]) -> Vec<BlockingPreset> {
    let mut sorted = presets.to_vec();
    sorted.sort_by(|a, b| {
        a.order
            .cmp(&b.order)
            .then_with(|| a.created_at.as_str().cmp(b.created_at.as_str()))
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    sorted
}

pub fn compute_lock_windows(input: &LockWindowInput<'_>) -> Vec<LockWindow> {
    if !input.distraction_blocking_enabled {
        return Vec::new();
    }
    let mut windows: Vec<LockWindow> = Vec::new();
    let now_ms = input.now_ms;
    let presets = sort_presets(input.presets);
    let apps_of = |preset: &BlockingPreset| -> Vec<String> {
        preset.desktop_apps.iter().map(|app| app.bundle_id.clone()).collect()
    };

    if let Some(session) = input.focus_session {
        if session.status == FocusSessionStatus::Active {
            let start_ms = session.started_at.to_millis();
            for preset in &presets {
                if !preset.locks_during.focus {
                    continue;
                }
                windows.push(LockWindow {
                    id: format!("focus:{}:{}", session.id, preset.id),
                    kind: ShieldWindowKind::Focus,
                    preset_id: preset.id,
                    preset_name: preset.name.clone(),
                    mode: preset.mode,
                    desktop_apps: apps_of(preset),
                    websites: preset.websites.clone(),
                    start_ms,
                    end_ms: None,
                    title: preset.name.clone(),
                });
            }
        }
    }

    let today_key = local_date_key_of_ms(now_ms);
    let occurrences = expand_blocks(input.blocks, &add_days(&today_key, -1), &today_key);
    for occurrence in occurrences {
        let block = &occurrence.block;
        if block.block_type != crate::domain::BlockType::Protected || block.is_completed || block.is_all_day {
            continue;
        }
        let start_ms = occurrence.start_time.to_millis();
        let end_ms = occurrence.end_time.to_millis();
        if !(start_ms <= now_ms && now_ms < end_ms) {
            continue;
        }
        for preset in &presets {
            if !preset.locks_during.protected_time {
                continue;
            }
            windows.push(LockWindow {
                id: format!("protected:{}:{}:{}", block.id, occurrence.date_key, preset.id),
                kind: ShieldWindowKind::Block,
                preset_id: preset.id,
                preset_name: preset.name.clone(),
                mode: preset.mode,
                desktop_apps: apps_of(preset),
                websites: preset.websites.clone(),
                start_ms,
                end_ms: Some(end_ms),
                title: if block.title.is_empty() {
                    preset.name.clone()
                } else {
                    block.title.clone()
                },
            });
        }
    }

    if let Some(sleep) = sleep_window_at(&Timestamp::from_millis(now_ms), input.calendar_settings) {
        for preset in &presets {
            if !preset.locks_during.sleep {
                continue;
            }
            windows.push(LockWindow {
                id: format!("sleep:{}:{}", sleep.date_key, preset.id),
                kind: ShieldWindowKind::Sleep,
                preset_id: preset.id,
                preset_name: preset.name.clone(),
                mode: preset.mode,
                desktop_apps: apps_of(preset),
                websites: preset.websites.clone(),
                start_ms: sleep.start_ms,
                end_ms: Some(sleep.end_ms),
                title: preset.name.clone(),
            });
        }
    }

    if input.top_thing_enabled {
        if let (Some(day), Some(task)) = (input.top_thing_day, input.top_thing_task) {
            if task.completed_at.is_none() {
                if let Some(preset) =
                    top_thing_lock_preset(Some(day), input.top_thing_settings, &presets)
                {
                    windows.push(LockWindow {
                        id: format!("top-thing:{}:{}:{}", day.date, day.created_at, preset.id),
                        kind: ShieldWindowKind::TopThing,
                        preset_id: preset.id,
                        preset_name: preset.name.clone(),
                        mode: preset.mode,
                        desktop_apps: apps_of(&preset),
                        websites: preset.websites.clone(),
                        start_ms: day.created_at.to_millis(),
                        end_ms: None,
                        title: task.title.clone(),
                    });
                }
            }
        }
    }

    windows.sort_by(|a, b| {
        a.start_ms
            .cmp(&b.start_ms)
            .then_with(|| a.kind.kind_order().cmp(&b.kind.kind_order()))
            .then_with(|| a.id.cmp(&b.id))
    });
    windows
}

pub fn is_window_unlocked(
    window_id: &str,
    unlocks: &[BlockingUnlock],
    now_ms: i64,
) -> bool {
    unlocks.iter().any(|unlock| {
        if unlock.window_id != window_id {
            return false;
        }
        match &unlock.until {
            None => true,
            Some(until) => until.to_millis() > now_ms,
        }
    })
}

pub fn active_lock_windows(
    windows: &[LockWindow],
    unlocks: &[BlockingUnlock],
    now_ms: i64,
) -> Vec<LockWindow> {
    windows
        .iter()
        .filter(|window| !is_window_unlocked(&window.id, unlocks, now_ms))
        .cloned()
        .collect()
}

pub fn can_unlock_window(window: &LockWindow) -> bool {
    window.kind != ShieldWindowKind::Focus
}

pub fn can_unlock_kind(kind: ShieldWindowKind) -> bool {
    kind != ShieldWindowKind::Focus
}

pub fn normalize_unlock_reason(reason: &str) -> String {
    reason.trim().chars().take(REASON_MAX_LENGTH).collect()
}

pub fn window_blocks_app(window: &LockWindow, app_id: &str, system: &DesktopSystem) -> bool {
    let id = app_id.to_lowercase();
    if system.is_exempt(&id) {
        return false;
    }
    let listed = |apps: &[String]| apps.iter().any(|app| app.to_lowercase() == id);
    if window.mode != BlockingPresetMode::Allow {
        return listed(&window.desktop_apps);
    }
    let allowed: Vec<String> = window
        .desktop_apps
        .iter()
        .filter(|app| system.owns_app(app))
        .cloned()
        .collect();
    if allowed.is_empty() {
        return false;
    }
    !listed(&allowed)
}

pub fn allowed_apps_for_windows(windows: &[LockWindow], system: &DesktopSystem) -> Option<Vec<String>> {
    let mut lists: Vec<Vec<String>> = Vec::new();
    for window in windows {
        if window.mode != BlockingPresetMode::Allow {
            continue;
        }
        let allowed: Vec<String> = window
            .desktop_apps
            .iter()
            .map(|app| app.to_lowercase())
            .filter(|id| system.owns_app(id) && !system.is_exempt(id))
            .collect();
        if !allowed.is_empty() {
            lists.push(allowed);
        }
    }
    let first = lists.first()?;
    let mut shared: Vec<String> = first
        .iter()
        .filter(|id| lists.iter().skip(1).all(|list| list.contains(id)))
        .cloned()
        .collect();
    shared.sort();
    shared.dedup();
    Some(shared)
}

pub fn blocked_apps_for_windows(windows: &[LockWindow], system: &DesktopSystem) -> Vec<String> {
    let mut ids = BTreeSet::new();
    for window in windows {
        for app in &window.desktop_apps {
            let id = app.to_lowercase();
            if system.owns_app(&id) && !system.is_exempt(&id) {
                ids.insert(id);
            }
        }
    }
    ids.into_iter().collect()
}

pub fn find_window_for_app(
    windows: &[LockWindow],
    app_id: &str,
    system: &DesktopSystem,
) -> Option<LockWindow> {
    let mut sorted = windows.to_vec();
    sorted.sort_by(|a, b| {
        a.start_ms
            .cmp(&b.start_ms)
            .then_with(|| a.kind.kind_order().cmp(&b.kind.kind_order()))
            .then_with(|| a.id.cmp(&b.id))
    });
    sorted
        .into_iter()
        .find(|window| window_blocks_app(window, app_id, system))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BlockingHelperArgs {
    pub apps: Vec<String>,
    pub allow: Option<Vec<String>>,
}

pub fn blocking_helper_args(
    windows: &[LockWindow],
    closed_budget_apps: &[String],
    system: &DesktopSystem,
) -> BlockingHelperArgs {
    let mut block_ids = BTreeSet::new();
    let mut add = |app: &str| {
        let id = app.to_lowercase();
        if system.owns_app(&id) && !system.is_exempt(&id) {
            block_ids.insert(id);
        }
    };
    for window in windows {
        for app in &window.desktop_apps {
            add(app);
        }
    }
    for app in closed_budget_apps {
        add(app);
    }
    BlockingHelperArgs {
        apps: block_ids.into_iter().collect(),
        allow: allowed_apps_for_windows(windows, system),
    }
}

pub fn shield_position(work_area: Rect, width: f64, height: f64) -> Point {
    Point {
        x: (work_area.x + (work_area.width - width) / 2.0).round(),
        y: (work_area.y + (work_area.height - height) * SHIELD_TOP_RATIO).round(),
    }
}

pub fn shield_minutes_left(end_ms: Option<i64>, now_ms: i64) -> Option<i64> {
    end_ms.map(|end| (((end - now_ms) as f64) / 60_000.0).ceil().max(0.0) as i64)
}

pub fn shield_time_left_copy(minutes: i64) -> String {
    if minutes < 1 {
        return "Less than a minute left".to_string();
    }
    if minutes < 90 {
        return format!("{minutes} {} left", if minutes == 1 { "minute" } else { "minutes" });
    }
    let hours = ((minutes as f64) / 60.0).round() as i64;
    format!("{hours} {} left", if hours == 1 { "hour" } else { "hours" })
}

pub fn format_unlock_until(end_ms: i64) -> String {
    match Local.timestamp_millis_opt(end_ms).single() {
        Some(local) => local.format("%-I:%M %p").to_string(),
        None => String::new(),
    }
}

pub const SHIELD_FOCUS_LOCKED_NOTE: &str = "Pause or end the session to unlock distractions.";
pub const SHIELD_HOLD_BUTTON: &str = "Hold to unlock";
pub const SHIELD_HOLD_ANNOUNCE_START: &str = "Holding to unlock";
pub const SHIELD_HOLD_ANNOUNCE_HALF: &str = "Five seconds left";
pub const SHIELD_HOLD_ANNOUNCE_CANCEL: &str = "Hold cancelled";
pub const SHIELD_REASON_LABEL: &str = "What came up?";
pub const SHIELD_REASON_PLACEHOLDER: &str = "I need to reply to an urgent message";
pub const SHIELD_REASON_CAPTION: &str =
    "Your coach reads it and remembers what tends to pull you out of protected time.";
pub const SHIELD_UNLOCK: &str = "Unlock";
pub const SHIELD_UNLOCKING: &str = "Unlocking…";
pub const SHIELD_KEEP_LOCKED: &str = "Keep locked";
pub const SHIELD_BACK: &str = "Back";
pub const SHIELD_TIMED_UNLOCK: &str = "Unlock for 5 minutes";
pub const SHIELD_LOCK_NOW: &str = "Lock now";
pub const SHIELD_KEEP_BLOCKING: &str = "Keep blocking";
pub const SHIELD_LOCKED_FOR_NOW: &str = "Locked for now";
pub const SHIELD_UNLOCK_EARLY: &str = "Unlock distractions early";
pub const SHIELD_UNLOCK_EARLY_SHORT: &str = "Unlock early";
pub const SHIELD_PAUSE_SESSION: &str = "Pause session";
pub const SHIELD_RESUME_SESSION: &str = "Resume session";
pub const SHIELD_OPEN_SUPERFOCUS: &str = "Open Superfocus";
pub const SHIELD_COULD_NOT_UNLOCK: &str = "Could not unlock";
pub const SHIELD_RETRY: &str = "Try again";
pub const SHIELD_UNLOCK_ANYWAY: &str = "Unlock anyway";
pub const SHIELD_UNLOCK_ANYWAY_MAC: &str =
    "We couldn’t save that unlock just now. Try again, or unlock on this computer only.";
pub const SHIELD_BUDGET_SUBLINE: &str = "It opens again tomorrow.";
pub const SHIELD_BUDGET_GOT_IT: &str = "Got it";
pub const SHIELD_BUDGET_MORE_MINUTES: &str = "5 more minutes";
pub const SHIELD_BUDGET_REST_OF_TODAY: &str = "Open for the rest of today";
pub const SHIELD_BUDGET_REASON_LABEL: &str = "What came up?";
pub const SHIELD_BUDGET_REASON_CAPTION: &str =
    "Your coach will see it, then it stays open for the rest of today.";
pub const SHIELD_BUDGET_REASON_PLACEHOLDER: &str = "I need it for work this afternoon";

pub fn shield_hold_hint(seconds: u32) -> String {
    format!("Press and hold for {seconds} seconds, then tell your coach why.")
}

pub fn shield_hold_hint_timed(seconds: u32) -> String {
    format!("Press and hold for {seconds} seconds.")
}

pub fn shield_hold_button_active(seconds: i64) -> String {
    format!("Keep holding ({seconds})")
}

pub fn shield_unlock_until(time: &str) -> String {
    format!("Unlock until {time}")
}

pub fn shield_allow_only_note(preset_name: Option<&str>) -> String {
    format!(
        "Only apps in {} open right now.",
        preset_name.unwrap_or("Custom")
    )
}

pub fn shield_budget_title(minutes: i64, name: &str) -> String {
    format!(
        "You’ve used your {minutes} {} on {name} today",
        if minutes == 1 { "minute" } else { "minutes" }
    )
}

pub fn shield_top_thing_title(title: &str) -> String {
    format!("{title} first")
}

pub fn shield_top_thing_subline(app_name: &str) -> String {
    format!("As agreed with your coach. {app_name} opens once it’s done.")
}

pub fn hold_duration_label(seconds: HoldSeconds) -> &'static str {
    match seconds {
        HoldSeconds::Ten => "10 seconds",
        HoldSeconds::Twenty => "20 seconds",
        HoldSeconds::Thirty => "30 seconds",
        HoldSeconds::Sixty => "1 minute",
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct ShieldLockWindowInfo {
    pub id: String,
    pub kind: ShieldWindowKind,
    pub mode: BlockingPresetMode,
    pub preset_name: String,
    pub title: String,
    pub end_ms: Option<i64>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ShieldLockData {
    pub window: ShieldLockWindowInfo,
    pub app_name: String,
    pub app_icon: Option<String>,
    pub hold_seconds: Option<HoldSeconds>,
    pub unlock_state: ShieldUnlockState,
    pub error: Option<String>,
    pub theme: DesktopTheme,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ShieldBudgetInfo {
    pub id: String,
    pub local_date: DateKey,
    pub allowed_seconds: i64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ShieldBudgetData {
    pub budget: ShieldBudgetInfo,
    pub app_name: String,
    pub app_icon: Option<String>,
    pub hold_seconds: Option<HoldSeconds>,
    pub unlock_state: ShieldUnlockState,
    pub error: Option<String>,
    pub theme: DesktopTheme,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ShieldWindowData {
    Lock(ShieldLockData),
    Budget(ShieldBudgetData),
}

impl ShieldWindowData {
    pub fn hold_seconds(&self) -> Option<HoldSeconds> {
        match self {
            ShieldWindowData::Lock(data) => data.hold_seconds,
            ShieldWindowData::Budget(data) => data.hold_seconds,
        }
    }

    pub fn unlock_state(&self) -> ShieldUnlockState {
        match self {
            ShieldWindowData::Lock(data) => data.unlock_state,
            ShieldWindowData::Budget(data) => data.unlock_state,
        }
    }

    pub fn with_offline(self) -> Self {
        match self {
            ShieldWindowData::Lock(data) => ShieldWindowData::Lock(ShieldLockData {
                unlock_state: ShieldUnlockState::Offline,
                error: None,
                ..data
            }),
            ShieldWindowData::Budget(data) => ShieldWindowData::Budget(ShieldBudgetData {
                unlock_state: ShieldUnlockState::Offline,
                error: None,
                ..data
            }),
        }
    }

    pub fn identity(&self) -> String {
        match self {
            ShieldWindowData::Lock(data) => format!("lock:{}", data.window.id),
            ShieldWindowData::Budget(data) => {
                format!("budget:{}:{}", data.budget.id, data.budget.local_date)
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ShieldCommand {
    Dismiss,
    UnlockTimed,
    Unlock { reason: String },
    UnlockLocal { timed: bool },
    PauseSession,
    ExtendBudget,
    UnlockBudgetToday { reason: String },
}

pub fn get_blocking_settings(store: &LocalStore) -> Result<BlockingSettings> {
    Ok(store
        .blocking_settings
        .get("blocking")?
        .unwrap_or_else(default_blocking_settings))
}

pub fn save_blocking_settings(store: &LocalStore, settings: &BlockingSettings) -> Result<BlockingSettings> {
    let next = BlockingSettings {
        id: "blocking".to_string(),
        hold_seconds: settings.hold_seconds,
        website_blocking: settings.website_blocking.clone(),
    };
    store.blocking_settings.save(&next)?;
    Ok(next)
}

pub fn list_blocking_presets(store: &LocalStore) -> Result<Vec<BlockingPreset>> {
    Ok(sort_presets(&store.blocking_presets.list()?))
}

pub fn next_preset_name(existing: &[BlockingPreset]) -> String {
    let names: HashSet<&str> = existing.iter().map(|preset| preset.name.as_str()).collect();
    if !names.contains("New preset") {
        return "New preset".to_string();
    }
    let mut index = 2;
    while names.contains(format!("New preset {index}").as_str()) {
        index += 1;
    }
    format!("New preset {index}")
}

pub fn next_copy_name(existing: &[BlockingPreset], name: &str) -> String {
    let names: HashSet<&str> = existing.iter().map(|preset| preset.name.as_str()).collect();
    let base = format!("{name} copy");
    if !names.contains(base.as_str()) {
        return base;
    }
    let mut index = 2;
    while names.contains(format!("{base} {index}").as_str()) {
        index += 1;
    }
    format!("{base} {index}")
}

#[derive(Clone, Debug, Default)]
pub struct CreateBlockingPresetInput {
    pub name: Option<String>,
    pub mode: Option<BlockingPresetMode>,
    pub websites: Option<Vec<String>>,
    pub desktop_apps: Option<Vec<crate::domain::DesktopAppRef>>,
    pub locks_during: Option<BlockingLocksDuring>,
}

pub fn create_blocking_preset(
    store: &LocalStore,
    input: CreateBlockingPresetInput,
    now: &Timestamp,
) -> Result<BlockingPreset> {
    let existing = list_blocking_presets(store)?;
    let name = input
        .name
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| next_preset_name(&existing));
    let preset = BlockingPreset {
        id: BlockingPresetId::new(),
        name,
        mode: input.mode.unwrap_or(BlockingPresetMode::Block),
        websites: input.websites.unwrap_or_default(),
        desktop_apps: input.desktop_apps.unwrap_or_default(),
        locks_during: input.locks_during.unwrap_or_default(),
        order: existing.len() as u32,
        created_at: now.clone(),
        updated_at: now.clone(),
    };
    store.blocking_presets.save(&preset)?;
    Ok(preset)
}

#[derive(Clone, Debug, Default)]
pub struct BlockingPresetPatch {
    pub name: Option<String>,
    pub mode: Option<BlockingPresetMode>,
    pub websites: Option<Vec<String>>,
    pub desktop_apps: Option<Vec<crate::domain::DesktopAppRef>>,
    pub locks_during: Option<BlockingLocksDuring>,
    pub order: Option<u32>,
}

pub fn update_blocking_preset(
    store: &LocalStore,
    id: BlockingPresetId,
    patch: BlockingPresetPatch,
    now: &Timestamp,
) -> Result<Option<BlockingPreset>> {
    let Some(existing) = store.blocking_presets.get(&id.to_string())? else {
        return Ok(None);
    };
    let next = BlockingPreset {
        id,
        name: patch.name.unwrap_or_else(|| existing.name.clone()),
        mode: patch.mode.unwrap_or(existing.mode),
        websites: patch.websites.unwrap_or_else(|| existing.websites.clone()),
        desktop_apps: patch.desktop_apps.unwrap_or_else(|| existing.desktop_apps.clone()),
        locks_during: patch.locks_during.unwrap_or_else(|| existing.locks_during.clone()),
        order: patch.order.unwrap_or(existing.order),
        created_at: existing.created_at.clone(),
        updated_at: now.clone(),
    };
    store.blocking_presets.save(&next)?;
    Ok(Some(next))
}

pub fn duplicate_blocking_preset(
    store: &LocalStore,
    id: BlockingPresetId,
    now: &Timestamp,
) -> Result<Option<BlockingPreset>> {
    let Some(existing) = store.blocking_presets.get(&id.to_string())? else {
        return Ok(None);
    };
    let all = list_blocking_presets(store)?;
    let copy = BlockingPreset {
        id: BlockingPresetId::new(),
        name: next_copy_name(&all, &existing.name),
        order: all.len() as u32,
        created_at: now.clone(),
        updated_at: now.clone(),
        ..existing
    };
    store.blocking_presets.save(&copy)?;
    Ok(Some(copy))
}

pub fn delete_blocking_preset(store: &LocalStore, id: BlockingPresetId) -> Result<bool> {
    let id_text = id.to_string();
    let Some(existing) = store.blocking_presets.get(&id_text)? else {
        return Ok(false);
    };
    let _ = existing;
    store.blocking_presets.delete(&id_text)?;
    let top_thing_settings = get_top_thing_settings(store)?;
    if top_thing_settings.preset_id == Some(id) {
        let next = TopThingSettings {
            preset_id: None,
            ..top_thing_settings
        };
        store.top_thing_settings.save(&next)?;
    }
    for mut day in store.top_thing_days.list()? {
        if day.preset_id == Some(id) {
            day.preset_id = None;
            store.top_thing_days.save(&day)?;
        }
    }
    Ok(true)
}

#[derive(Clone, Debug)]
pub struct AddBlockingUnlockInput {
    pub window_id: String,
    pub kind: BlockingUnlockKind,
    pub until: Option<Timestamp>,
    pub reason: Option<String>,
}

pub fn add_blocking_unlock(
    store: &LocalStore,
    input: AddBlockingUnlockInput,
    now: &Timestamp,
) -> Result<BlockingUnlock> {
    let unlock = BlockingUnlock {
        id: BlockingUnlockId::new(),
        window_id: input.window_id,
        kind: input.kind,
        until: input.until,
        reason: input.reason,
        created_at: now.clone(),
    };
    store.blocking_unlocks.save(&unlock)?;
    Ok(unlock)
}

pub fn prune_blocking_unlocks(store: &LocalStore, now: &Timestamp) -> Result<usize> {
    let now_ms = now.to_millis();
    let mut removed = 0;
    for unlock in store.blocking_unlocks.list()? {
        if let Some(until) = &unlock.until {
            if until.to_millis() <= now_ms {
                store.blocking_unlocks.delete(&unlock.id.to_string())?;
                removed += 1;
            }
        }
    }
    Ok(removed)
}

pub fn get_open_focus_session(store: &LocalStore) -> Result<Option<FocusSession>> {
    let mut open: Vec<FocusSession> = store
        .focus_sessions
        .list()?
        .into_iter()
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
    Ok(open.into_iter().next())
}

#[derive(Clone, Debug)]
pub struct BlockingState {
    pub now_ms: i64,
    pub presets: Vec<BlockingPreset>,
    pub settings: BlockingSettings,
    pub unlocks: Vec<BlockingUnlock>,
    pub windows: Vec<LockWindow>,
    pub active_windows: Vec<LockWindow>,
    pub focus_session: Option<FocusSession>,
    pub top_thing_day: Option<TopThingDay>,
    pub top_thing_task: Option<Task>,
    pub top_thing_settings: TopThingSettings,
    pub distraction_blocking_enabled: bool,
    pub top_thing_enabled: bool,
}

#[allow(clippy::too_many_arguments)]
pub fn build_blocking_state(
    now: &Timestamp,
    presets: Vec<BlockingPreset>,
    settings: BlockingSettings,
    unlocks: Vec<BlockingUnlock>,
    focus_session: Option<FocusSession>,
    blocks: &[Block],
    calendar_settings: &CalendarSettings,
    toolkit: &ToolkitSettings,
    top_thing_day: Option<TopThingDay>,
    top_thing_task: Option<Task>,
    top_thing_settings: TopThingSettings,
) -> BlockingState {
    let now_ms = now.to_millis();
    let sorted_presets = sort_presets(&presets);
    let distraction_blocking_enabled = toolkit.extensions.distraction_blocking;
    let top_thing_enabled = toolkit.extensions.top_thing;
    let windows = compute_lock_windows(&LockWindowInput {
        now_ms,
        presets: &sorted_presets,
        focus_session: focus_session.as_ref(),
        blocks,
        calendar_settings,
        top_thing_day: top_thing_day.as_ref(),
        top_thing_task: top_thing_task.as_ref(),
        top_thing_settings: &top_thing_settings,
        distraction_blocking_enabled,
        top_thing_enabled,
    });
    let active_windows = active_lock_windows(&windows, &unlocks, now_ms);
    BlockingState {
        now_ms,
        presets: sorted_presets,
        settings,
        unlocks,
        windows,
        active_windows,
        focus_session,
        top_thing_day,
        top_thing_task,
        top_thing_settings,
        distraction_blocking_enabled,
        top_thing_enabled,
    }
}

pub fn load_blocking_state(store: &LocalStore, now: &Timestamp) -> Result<BlockingState> {
    let today_key = date_key_of_timestamp(now);
    let presets = list_blocking_presets(store)?;
    let settings = get_blocking_settings(store)?;
    let unlocks = store.blocking_unlocks.list()?;
    let focus_session = get_open_focus_session(store)?;
    let blocks = store.blocks.list()?;
    let calendar_settings = store
        .settings
        .get("calendar")?
        .or_else(|| store.settings.list().ok().and_then(|mut list| list.drain(..).next()))
        .unwrap_or_else(default_calendar_settings);
    let toolkit = store
        .toolkit_settings
        .get("toolkit")?
        .unwrap_or_default();
    let top_thing_day = get_top_thing_day(store, &today_key)?;
    let top_thing_settings = get_top_thing_settings(store)?;
    let top_thing_task = match &top_thing_day {
        Some(day) => store.tasks.get(&day.task_id.to_string())?,
        None => None,
    };
    Ok(build_blocking_state(
        now,
        presets,
        settings,
        unlocks,
        focus_session,
        &blocks,
        &calendar_settings,
        &toolkit,
        top_thing_day,
        top_thing_task,
        top_thing_settings,
    ))
}

pub fn force_unlock_blocking(store: &LocalStore, now: &Timestamp) -> Result<usize> {
    let state = load_blocking_state(store, now)?;
    let mut count = 0;
    for window in &state.active_windows {
        if !can_unlock_kind(window.kind) {
            continue;
        }
        add_blocking_unlock(
            store,
            AddBlockingUnlockInput {
                window_id: window.id.clone(),
                kind: BlockingUnlockKind::Local,
                until: None,
                reason: None,
            },
            now,
        )?;
        count += 1;
    }
    Ok(count)
}

pub fn preset_summary(preset: &BlockingPreset) -> String {
    let mut parts = Vec::new();
    if !preset.websites.is_empty() {
        let count = preset.websites.len();
        parts.push(format!("{count} {}", if count == 1 { "site" } else { "sites" }));
    }
    if !preset.desktop_apps.is_empty() {
        let count = preset.desktop_apps.len();
        parts.push(format!(
            "{count} {}",
            if count == 1 { "desktop app" } else { "desktop apps" }
        ));
    }
    if parts.is_empty() {
        "Nothing in it yet".to_string()
    } else {
        parts.join(", ")
    }
}

pub fn preset_locks_during_labels(locks_during: &BlockingLocksDuring) -> Vec<&'static str> {
    let mut labels = Vec::new();
    if locks_during.focus {
        labels.push("Focus sessions");
    }
    if locks_during.sleep {
        labels.push("Sleep");
    }
    if locks_during.protected_time {
        labels.push("Protected time");
    }
    if locks_during.top_thing {
        labels.push("Top Thing");
    }
    labels
}

pub fn preset_mode_label(mode: BlockingPresetMode) -> &'static str {
    match mode {
        BlockingPresetMode::Allow => "Allowlist",
        BlockingPresetMode::Block => "Blocklist",
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InstalledAppInfo {
    pub name: String,
    pub bundle_id: String,
    pub icon: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RunningAppInfo {
    pub name: String,
    pub bundle_id: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BlockingStatusInfo {
    pub platform: String,
    pub helper_available: bool,
    pub helper_path: Option<String>,
    pub enforcing: bool,
    pub active_window_count: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WebsiteBlockerStatus {
    pub running: bool,
    pub port: Option<u16>,
    pub base_url: Option<String>,
    pub extension_dir: String,
    pub hosts_file_path: String,
    pub hosts_applied: bool,
    pub extension_generated_at: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostsApplyResult {
    pub applied: bool,
    pub websites: Vec<String>,
    pub hosts_file_path: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostsRemoveResult {
    pub applied: bool,
    pub hosts_file_path: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExtensionGenerateResult {
    pub dir: String,
    pub websites: Vec<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{
        default_calendar_settings, default_top_thing_settings, BlockSource, BlockType,
        DesktopAppRef, FocusSessionStatus, Task, TopThingDayState,
    };
    use crate::ids::{BlockId, FocusSessionId, TaskId};
    use crate::storage::MemoryStorageAdapter;
    use crate::store::create_local_store;
    use crate::top_thing::{save_top_thing_settings, set_top_thing, SetTopThingInput};

    fn ts(value: &str) -> Timestamp {
        Timestamp::new(value).unwrap()
    }

    fn now() -> Timestamp {
        ts("2026-12-27T10:00:00.000Z")
    }

    fn at(minutes: i64) -> Timestamp {
        Timestamp::from_millis(now().to_millis() + minutes * 60_000)
    }

    fn dk(value: &str) -> DateKey {
        DateKey::new(value).unwrap()
    }

    fn local_ts(date: &str, hour: u32, minute: u32) -> Timestamp {
        timestamp_for(&dk(date), (hour * 60 + minute) as f64)
    }

    fn preset(overrides: impl FnOnce(&mut BlockingPreset)) -> BlockingPreset {
        let mut preset = BlockingPreset {
            id: BlockingPresetId::new(),
            name: "Deep work".to_string(),
            mode: BlockingPresetMode::Block,
            websites: vec!["x.com".to_string()],
            desktop_apps: vec![DesktopAppRef {
                bundle_id: "com.tinyspeck.slackmacgap".to_string(),
                name: "Slack".to_string(),
                icon: None,
            }],
            locks_during: BlockingLocksDuring {
                focus: true,
                sleep: false,
                protected_time: false,
                top_thing: false,
            },
            order: 0,
            created_at: now(),
            updated_at: now(),
        };
        overrides(&mut preset);
        preset
    }

    fn task(overrides: impl FnOnce(&mut Task)) -> Task {
        let mut task = Task {
            id: TaskId::new(),
            title: "Write the report".to_string(),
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
            completion_dates: Vec::new(),
            order: 0,
            created_at: now(),
        };
        overrides(&mut task);
        task
    }

    fn block(overrides: impl FnOnce(&mut Block)) -> Block {
        let mut block = Block {
            id: BlockId::new(),
            title: "Deep work".to_string(),
            notes: String::new(),
            block_type: BlockType::Protected,
            start_time: at(-30),
            end_time: at(30),
            goal_id: None,
            task_id: None,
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
        overrides(&mut block);
        block
    }

    fn session(overrides: impl FnOnce(&mut FocusSession)) -> FocusSession {
        let mut session = FocusSession {
            id: FocusSessionId::new(),
            block_id: None,
            task_id: None,
            status: FocusSessionStatus::Active,
            started_at: at(-10),
            planned_duration_ms: None,
            pauses: Vec::new(),
            ended_at: None,
            actual_focus_duration_ms: None,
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
        };
        overrides(&mut session);
        session
    }

    fn top_thing_day(task_id: crate::ids::TaskId, overrides: impl FnOnce(&mut TopThingDay)) -> TopThingDay {
        let mut day = TopThingDay {
            id: dk("2026-12-27"),
            date: dk("2026-12-27"),
            state: TopThingDayState::Planned,
            task_id,
            preset_id: None,
            lock_off: false,
            done_note: None,
            done_at: None,
            keep_task_open: false,
            created_at: now(),
            updated_at: now(),
        };
        overrides(&mut day);
        day
    }

    #[test]
    fn maps_platforms_and_never_blocks_the_clone_or_system_apps() {
        assert_eq!(desktop_system("darwin").unwrap().platform, "mac");
        assert_eq!(desktop_system("win32").unwrap().platform, "windows");
        assert!(desktop_system("linux").is_none());
        let mac = mac_system();
        for id in [
            "me.superfocus.clone",
            "me.superfocus.desktop",
            "me.superfocus.desktop.staging",
            "com.github.electron",
            "com.apple.finder",
            "com.apple.systempreferences",
            "com.apple.screenshot.launcher",
            "com.apple.voiceoverutility",
        ] {
            assert!(is_exempt_app(id, &mac), "{id}");
        }
        assert!(!is_exempt_app("com.tinyspeck.slackmacgap", &mac));
        assert!(mac.owns_app("com.tinyspeck.slackmacgap"));
        assert!(!mac.owns_app("slack.exe"));
        let win = windows_system();
        assert!(win.owns_app("slack.exe"));
        assert!(!win.owns_app("com.tinyspeck.slackmacgap"));
        assert!(is_exempt_app("EXPLORER.EXE", &win));
    }

    #[test]
    fn blocks_listed_apps_in_block_mode_and_everything_else_in_allow_mode() {
        let mac = mac_system();
        let block_window = LockWindow {
            id: "w1".to_string(),
            kind: ShieldWindowKind::Block,
            preset_id: BlockingPresetId::new(),
            preset_name: "Deep work".to_string(),
            mode: BlockingPresetMode::Block,
            desktop_apps: vec!["com.tinyspeck.slackmacgap".to_string()],
            websites: Vec::new(),
            start_ms: 0,
            end_ms: None,
            title: "Deep work".to_string(),
        };
        assert!(window_blocks_app(&block_window, "COM.TINYSPECK.SLACKMACGAP", &mac));
        assert!(!window_blocks_app(&block_window, "com.apple.Safari", &mac));
        assert!(!window_blocks_app(&block_window, "com.apple.finder", &mac));
        let allow_window = LockWindow {
            mode: BlockingPresetMode::Allow,
            desktop_apps: vec![
                "com.tinyspeck.slackmacgap".to_string(),
                "slack.exe".to_string(),
            ],
            ..block_window.clone()
        };
        assert!(!window_blocks_app(&allow_window, "com.tinyspeck.slackmacgap", &mac));
        assert!(window_blocks_app(&allow_window, "com.apple.Safari", &mac));
        let empty_allow = LockWindow {
            desktop_apps: vec!["slack.exe".to_string()],
            ..allow_window.clone()
        };
        assert!(!window_blocks_app(&empty_allow, "com.apple.Safari", &mac));
    }

    #[test]
    fn intersects_allowlists_across_windows_and_builds_helper_args() {
        let mac = mac_system();
        let allow_one = LockWindow {
            id: "a".to_string(),
            kind: ShieldWindowKind::Block,
            preset_id: BlockingPresetId::new(),
            preset_name: "Allow".to_string(),
            mode: BlockingPresetMode::Allow,
            desktop_apps: vec![
                "com.tinyspeck.slackmacgap".to_string(),
                "com.apple.Safari".to_string(),
            ],
            websites: Vec::new(),
            start_ms: 0,
            end_ms: None,
            title: "Allow".to_string(),
        };
        let allow_two = LockWindow {
            desktop_apps: vec![
                "com.apple.Safari".to_string(),
                "com.apple.finder".to_string(),
            ],
            ..allow_one.clone()
        };
        assert_eq!(
            allowed_apps_for_windows(&[allow_one.clone(), allow_two], &mac),
            Some(vec!["com.apple.safari".to_string()])
        );
        assert_eq!(
            allowed_apps_for_windows(&[allow_one.clone()], &mac),
            Some(vec![
                "com.apple.safari".to_string(),
                "com.tinyspeck.slackmacgap".to_string()
            ])
        );
        let block_window = LockWindow {
            mode: BlockingPresetMode::Block,
            desktop_apps: vec!["com.tinyspeck.slackmacgap".to_string()],
            ..allow_one.clone()
        };
        assert!(allowed_apps_for_windows(&[block_window.clone()], &mac).is_none());
        assert_eq!(
            blocked_apps_for_windows(&[block_window.clone()], &mac),
            vec!["com.tinyspeck.slackmacgap".to_string()]
        );
        let args = blocking_helper_args(
            &[block_window],
            &["com.apple.Safari".to_string()],
            &mac,
        );
        assert_eq!(
            args,
            BlockingHelperArgs {
                apps: vec![
                    "com.apple.safari".to_string(),
                    "com.tinyspeck.slackmacgap".to_string()
                ],
                allow: None,
            }
        );
    }

    #[test]
    fn handles_sleep_windows_across_midnight_same_day_and_disabled() {
        let mut calendar = default_calendar_settings();
        calendar.sleep_wind_down_minutes = 23 * 60;
        calendar.sleep_wake_up_minutes = 7 * 60;
        let late = local_ts("2026-12-27", 23, 30);
        let window = sleep_window_at(&late, &calendar).unwrap();
        assert_eq!(window.start_ms, local_ts("2026-12-27", 23, 0).to_millis());
        assert_eq!(window.end_ms, local_ts("2026-12-28", 7, 0).to_millis());
        assert_eq!(window.date_key, dk("2026-12-27"));
        let early = local_ts("2026-12-28", 6, 30);
        let window = sleep_window_at(&early, &calendar).unwrap();
        assert_eq!(window.start_ms, local_ts("2026-12-27", 23, 0).to_millis());
        assert_eq!(window.end_ms, local_ts("2026-12-28", 7, 0).to_millis());
        assert_eq!(window.date_key, dk("2026-12-27"));
        assert!(sleep_window_at(&local_ts("2026-12-28", 10, 0), &calendar).is_none());

        let mut same_day = default_calendar_settings();
        same_day.sleep_wind_down_minutes = 60;
        same_day.sleep_wake_up_minutes = 300;
        let window = sleep_window_at(&local_ts("2026-12-27", 2, 0), &same_day).unwrap();
        assert_eq!(window.start_ms, local_ts("2026-12-27", 1, 0).to_millis());
        assert_eq!(window.end_ms, local_ts("2026-12-27", 5, 0).to_millis());
        assert!(sleep_window_at(&local_ts("2026-12-27", 10, 0), &same_day).is_none());

        let disabled = default_calendar_settings();
        let mut disabled = disabled;
        disabled.sleep_wake_up_minutes = disabled.sleep_wind_down_minutes;
        assert!(sleep_window_at(&local_ts("2026-12-27", 23, 30), &disabled).is_none());
    }

    fn base_input<'a>(
        presets: &'a [BlockingPreset],
        blocks: &'a [Block],
        calendar: &'a CalendarSettings,
        top_day: Option<&'a TopThingDay>,
        top_task: Option<&'a Task>,
        top_settings: &'a TopThingSettings,
    ) -> LockWindowInput<'a> {
        LockWindowInput {
            now_ms: now().to_millis(),
            presets,
            focus_session: None,
            blocks,
            calendar_settings: calendar,
            top_thing_day: top_day,
            top_thing_task: top_task,
            top_thing_settings: top_settings,
            distraction_blocking_enabled: true,
            top_thing_enabled: true,
        }
    }

    #[test]
    fn returns_no_windows_when_distraction_blocking_is_off() {
        let p = preset(|_| {});
        let calendar = default_calendar_settings();
        let top_settings = default_top_thing_settings();
        let presets = [p];
        let mut input = base_input(&presets, &[], &calendar, None, None, &top_settings);
        input.distraction_blocking_enabled = false;
        assert!(compute_lock_windows(&input).is_empty());
    }

    #[test]
    fn locks_during_an_active_focus_session_and_stops_when_paused() {
        let p = preset(|_| {});
        let calendar = default_calendar_settings();
        let top_settings = default_top_thing_settings();
        let active = session(|_| {});
        let presets = [p.clone()];
        let mut input = base_input(&presets, &[], &calendar, None, None, &top_settings);
        input.focus_session = Some(&active);
        let windows = compute_lock_windows(&input);
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].kind, ShieldWindowKind::Focus);
        assert_eq!(windows[0].id, format!("focus:{}:{}", active.id, p.id));
        assert_eq!(windows[0].start_ms, active.started_at.to_millis());
        assert!(windows[0].end_ms.is_none());
        assert_eq!(windows[0].desktop_apps, vec!["com.tinyspeck.slackmacgap"]);
        assert_eq!(windows[0].websites, vec!["x.com"]);

        let paused = session(|session| session.status = FocusSessionStatus::Paused);
        input.focus_session = Some(&paused);
        assert!(compute_lock_windows(&input).is_empty());
    }

    #[test]
    fn locks_during_protected_time_blocks_that_are_in_progress() {
        let p = preset(|preset| preset.locks_during.protected_time = true);
        let calendar = default_calendar_settings();
        let top_settings = default_top_thing_settings();
        let active = block(|_| {});
        let presets = [p.clone()];
        let blocks = [active.clone()];
        let input = base_input(&presets, &blocks, &calendar, None, None, &top_settings);
        let windows = compute_lock_windows(&input);
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].kind, ShieldWindowKind::Block);
        assert_eq!(
            windows[0].id,
            format!(
                "protected:{}:{}:{}",
                active.id,
                local_date_key_of_ms(active.start_time.to_millis()),
                p.id
            )
        );
        assert_eq!(windows[0].title, "Deep work");
        assert_eq!(windows[0].end_ms, Some(active.end_time.to_millis()));

        let past = block(|block| {
            block.start_time = at(-90);
            block.end_time = at(-30);
        });
        assert!(compute_lock_windows(&base_input(
            &[p.clone()],
            &[past],
            &calendar,
            None,
            None,
            &top_settings
        ))
        .is_empty());
        let completed = block(|block| block.is_completed = true);
        assert!(compute_lock_windows(&base_input(
            &[p.clone()],
            &[completed],
            &calendar,
            None,
            None,
            &top_settings
        ))
        .is_empty());
        let all_day = block(|block| block.is_all_day = true);
        assert!(compute_lock_windows(&base_input(
            &[p.clone()],
            &[all_day],
            &calendar,
            None,
            None,
            &top_settings
        ))
        .is_empty());
        let task_block = block(|block| block.block_type = BlockType::Task);
        assert!(compute_lock_windows(&base_input(
            &[p.clone()],
            &[task_block],
            &calendar,
            None,
            None,
            &top_settings
        ))
        .is_empty());
        let untitled = block(|block| block.title = String::new());
        let windows = compute_lock_windows(&base_input(
            &[p.clone()],
            &[untitled],
            &calendar,
            None,
            None,
            &top_settings
        ));
        assert_eq!(windows[0].title, "Deep work");
        let not_locking = preset(|_| {});
        assert!(compute_lock_windows(&base_input(
            &[not_locking],
            &[active],
            &calendar,
            None,
            None,
            &top_settings
        ))
        .is_empty());
    }

    #[test]
    fn locks_during_the_sleep_window() {
        let p = preset(|preset| preset.locks_during.sleep = true);
        let mut calendar = default_calendar_settings();
        calendar.sleep_wind_down_minutes = 23 * 60;
        calendar.sleep_wake_up_minutes = 7 * 60;
        let top_settings = default_top_thing_settings();
        let late = local_ts("2026-12-27", 23, 30);
        let presets = [p.clone()];
        let mut input = base_input(&presets, &[], &calendar, None, None, &top_settings);
        input.now_ms = late.to_millis();
        let windows = compute_lock_windows(&input);
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].kind, ShieldWindowKind::Sleep);
        assert_eq!(windows[0].id, format!("sleep:2026-12-27:{}", p.id));
        assert_eq!(windows[0].end_ms, Some(local_ts("2026-12-28", 7, 0).to_millis()));
        input.now_ms = local_ts("2026-12-27", 10, 0).to_millis();
        assert!(compute_lock_windows(&input).is_empty());
    }

    #[test]
    fn locks_distractions_for_the_top_thing_until_it_is_done() {
        let p = preset(|preset| {
            preset.locks_during.focus = false;
            preset.locks_during.top_thing = true;
        });
        let calendar = default_calendar_settings();
        let settings = default_top_thing_settings();
        let t = task(|_| {});
        let day = top_thing_day(t.id, |_| {});
        let windows = compute_lock_windows(&base_input(
            &[p.clone()],
            &[],
            &calendar,
            Some(&day),
            Some(&t),
            &settings,
        ));
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].kind, ShieldWindowKind::TopThing);
        assert_eq!(
            windows[0].id,
            format!("top-thing:2026-12-27:{}:{}", day.created_at, p.id)
        );
        assert_eq!(windows[0].title, "Write the report");
        assert!(windows[0].end_ms.is_none());

        let completed_task = task(|task| task.completed_at = Some(now()));
        assert!(compute_lock_windows(&base_input(
            &[p.clone()],
            &[],
            &calendar,
            Some(&day),
            Some(&completed_task),
            &settings
        ))
        .is_empty());
        let presets = [p.clone()];
        let mut input = base_input(&presets, &[], &calendar, Some(&day), Some(&t), &settings);
        input.top_thing_enabled = false;
        assert!(compute_lock_windows(&input).is_empty());
    }

    #[test]
    fn uses_the_top_thing_preset_preference_and_keep_closed_setting() {
        let fallback = preset(|preset| {
            preset.name = "Fallback".to_string();
            preset.locks_during.top_thing = true;
        });
        let explicit = preset(|preset| {
            preset.name = "Explicit".to_string();
            preset.locks_during.top_thing = false;
        });
        let calendar = default_calendar_settings();
        let t = task(|_| {});
        let day = top_thing_day(t.id, |day| day.preset_id = Some(explicit.id));
        let settings = default_top_thing_settings();
        let windows = compute_lock_windows(&base_input(
            &[fallback.clone(), explicit.clone()],
            &[],
            &calendar,
            Some(&day),
            Some(&t),
            &settings,
        ));
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].preset_name, "Explicit");

        let settings_with_preset = TopThingSettings {
            preset_id: Some(explicit.id),
            ..settings.clone()
        };
        let plain_day = top_thing_day(t.id, |_| {});
        let windows = compute_lock_windows(&base_input(
            &[fallback.clone(), explicit.clone()],
            &[],
            &calendar,
            Some(&plain_day),
            Some(&t),
            &settings_with_preset,
        ));
        assert_eq!(windows[0].preset_name, "Explicit");

        let keep_open = TopThingSettings {
            keep_closed: false,
            ..settings.clone()
        };
        assert!(compute_lock_windows(&base_input(
            &[fallback.clone(), explicit.clone()],
            &[],
            &calendar,
            Some(&plain_day),
            Some(&t),
            &keep_open
        ))
        .is_empty());
        let lock_off = top_thing_day(t.id, |day| day.lock_off = true);
        assert!(compute_lock_windows(&base_input(
            &[fallback.clone(), explicit],
            &[],
            &calendar,
            Some(&lock_off),
            Some(&t),
            &settings
        ))
        .is_empty());
        let none_marked = vec![preset(|preset| preset.locks_during.top_thing = false)];
        assert!(compute_lock_windows(&base_input(
            &none_marked,
            &[],
            &calendar,
            Some(&plain_day),
            Some(&t),
            &settings
        ))
        .is_empty());
    }

    #[test]
    fn orders_windows_by_earliest_start_with_focus_first_on_ties() {
        let focus_preset = preset(|preset| {
            preset.name = "Focus".to_string();
            preset.locks_during.focus = true;
            preset.locks_during.protected_time = true;
        });
        let calendar = default_calendar_settings();
        let top_settings = default_top_thing_settings();
        let active = session(|session| session.started_at = at(-30));
        let block = block(|_| {});
        let presets = [focus_preset];
        let blocks = [block];
        let mut input = base_input(
            &presets,
            &blocks,
            &calendar,
            None,
            None,
            &top_settings,
        );
        input.focus_session = Some(&active);
        let windows = compute_lock_windows(&input);
        assert_eq!(windows.len(), 2);
        assert_eq!(windows[0].kind, ShieldWindowKind::Focus);
        assert_eq!(windows[1].kind, ShieldWindowKind::Block);
        let mut earlier_block = windows[1].clone();
        earlier_block.start_ms -= 60_000;
        let sorted = {
            let mut all = vec![windows[0].clone(), earlier_block];
            all.sort_by(|a, b| {
                a.start_ms
                    .cmp(&b.start_ms)
                    .then_with(|| a.kind.kind_order().cmp(&b.kind.kind_order()))
                    .then_with(|| a.id.cmp(&b.id))
            });
            all
        };
        assert_eq!(sorted[0].kind, ShieldWindowKind::Block);
    }

    #[test]
    fn hides_windows_with_active_timed_or_open_unlocks_and_restores_them_after_expiry() {
        let windows = vec![LockWindow {
            id: "w1".to_string(),
            kind: ShieldWindowKind::Block,
            preset_id: BlockingPresetId::new(),
            preset_name: "Deep work".to_string(),
            mode: BlockingPresetMode::Block,
            desktop_apps: vec!["com.tinyspeck.slackmacgap".to_string()],
            websites: Vec::new(),
            start_ms: 0,
            end_ms: None,
            title: "Deep work".to_string(),
        }];
        let now_ms = now().to_millis();
        let timed = BlockingUnlock {
            id: BlockingUnlockId::new(),
            window_id: "w1".to_string(),
            kind: BlockingUnlockKind::Timed,
            until: Some(at(5)),
            reason: None,
            created_at: now(),
        };
        assert!(active_lock_windows(&windows, &[timed.clone()], now_ms).is_empty());
        assert_eq!(active_lock_windows(&windows, &[timed.clone()], at(5).to_millis()).len(), 1);
        assert_eq!(active_lock_windows(&windows, &[timed], at(6).to_millis()).len(), 1);
        let open = BlockingUnlock {
            id: BlockingUnlockId::new(),
            window_id: "w1".to_string(),
            kind: BlockingUnlockKind::Reason,
            until: None,
            reason: Some("Urgent".to_string()),
            created_at: now(),
        };
        assert!(active_lock_windows(&windows, &[open], now_ms).is_empty());
        let other = BlockingUnlock {
            id: BlockingUnlockId::new(),
            window_id: "w2".to_string(),
            kind: BlockingUnlockKind::Local,
            until: None,
            reason: None,
            created_at: now(),
        };
        assert_eq!(active_lock_windows(&windows, &[other], now_ms).len(), 1);
    }

    #[test]
    fn only_allows_unlocking_non_focus_windows_from_the_shield() {
        assert!(!can_unlock_kind(ShieldWindowKind::Focus));
        assert!(can_unlock_kind(ShieldWindowKind::Block));
        assert!(can_unlock_kind(ShieldWindowKind::Sleep));
        assert!(can_unlock_kind(ShieldWindowKind::TopThing));
    }

    #[test]
    fn finds_the_earliest_started_window_blocking_an_app() {
        let mac = mac_system();
        let later = LockWindow {
            id: "later".to_string(),
            kind: ShieldWindowKind::TopThing,
            preset_id: BlockingPresetId::new(),
            preset_name: "Deep work".to_string(),
            mode: BlockingPresetMode::Block,
            desktop_apps: vec!["com.tinyspeck.slackmacgap".to_string()],
            websites: Vec::new(),
            start_ms: 20,
            end_ms: None,
            title: "Later".to_string(),
        };
        let earlier = LockWindow {
            id: "earlier".to_string(),
            start_ms: 10,
            ..later.clone()
        };
        assert_eq!(
            find_window_for_app(&[later, earlier], "com.tinyspeck.slackmacgap", &mac)
                .unwrap()
                .id,
            "earlier"
        );
        assert!(find_window_for_app(
            &[LockWindow {
                id: "safari".to_string(),
                desktop_apps: vec!["com.apple.Safari".to_string()],
                ..LockWindow {
                    id: String::new(),
                    kind: ShieldWindowKind::Block,
                    preset_id: BlockingPresetId::new(),
                    preset_name: "Deep work".to_string(),
                    mode: BlockingPresetMode::Block,
                    desktop_apps: Vec::new(),
                    websites: Vec::new(),
                    start_ms: 0,
                    end_ms: None,
                    title: String::new(),
                }
            }],
            "com.tinyspeck.slackmacgap",
            &mac
        )
        .is_none());
    }

    #[test]
    fn centers_the_shield_horizontally_one_third_down_the_display() {
        let point = shield_position(
            Rect {
                x: 0.0,
                y: 0.0,
                width: 1440.0,
                height: 900.0,
            },
            SHIELD_WIDTH,
            SHIELD_INITIAL_HEIGHT,
        );
        assert_eq!((point.x, point.y), (510.0, 187.0));
        let point = shield_position(
            Rect {
                x: 100.0,
                y: 50.0,
                width: 1000.0,
                height: 800.0,
            },
            420.0,
            340.0,
        );
        assert_eq!((point.x, point.y), (390.0, 203.0));
    }

    #[test]
    fn formats_time_left_and_unlock_times() {
        let now_ms = now().to_millis();
        assert!(shield_minutes_left(None, now_ms).is_none());
        assert_eq!(shield_minutes_left(Some(now_ms + 30_000), now_ms), Some(1));
        assert_eq!(shield_minutes_left(Some(now_ms + 25 * 60_000), now_ms), Some(25));
        assert_eq!(shield_time_left_copy(0), "Less than a minute left");
        assert_eq!(shield_time_left_copy(1), "1 minute left");
        assert_eq!(shield_time_left_copy(25), "25 minutes left");
        assert_eq!(shield_time_left_copy(120), "2 hours left");
        let end = local_ts("2026-12-27", 17, 30).to_millis();
        assert!(format_unlock_until(end).contains("5:30"));
    }

    #[test]
    fn trims_and_caps_unlock_reasons_at_500_characters() {
        assert_eq!(normalize_unlock_reason("  Waiting on a deploy  "), "Waiting on a deploy");
        assert_eq!(normalize_unlock_reason(&"x".repeat(600)).chars().count(), 500);
        let multibyte = format!("  {}  ", "é".repeat(600));
        assert_eq!(normalize_unlock_reason(&multibyte).chars().count(), 500);
    }

    #[test]
    fn keeps_the_original_shield_copy() {
        assert_eq!(
            SHIELD_FOCUS_LOCKED_NOTE,
            "Pause or end the session to unlock distractions."
        );
        assert_eq!(
            shield_hold_hint(10),
            "Press and hold for 10 seconds, then tell your coach why."
        );
        assert_eq!(SHIELD_HOLD_BUTTON, "Hold to unlock");
        assert_eq!(SHIELD_TIMED_UNLOCK, "Unlock for 5 minutes");
        assert_eq!(
            shield_budget_title(30, "Slack"),
            "You’ve used your 30 minutes on Slack today"
        );
        assert_eq!(
            shield_budget_title(1, "Slack"),
            "You’ve used your 1 minute on Slack today"
        );
        assert_eq!(
            SHIELD_UNLOCK_ANYWAY_MAC,
            "We couldn’t save that unlock just now. Try again, or unlock on this computer only."
        );
        assert_eq!(SHIELD_BUDGET_SUBLINE, "It opens again tomorrow.");
        assert_eq!(SHIELD_BUDGET_MORE_MINUTES, "5 more minutes");
        assert_eq!(SHIELD_BUDGET_REST_OF_TODAY, "Open for the rest of today");
        assert_eq!(shield_top_thing_title("Write the report"), "Write the report first");
        assert_eq!(
            shield_top_thing_subline("Slack"),
            "As agreed with your coach. Slack opens once it’s done."
        );
        assert_eq!(
            shield_allow_only_note(Some("Deep work")),
            "Only apps in Deep work open right now."
        );
        assert_eq!(hold_duration_label(HoldSeconds::Sixty), "1 minute");
        assert_eq!(HOLD_DURATIONS.len(), 4);
    }

    #[test]
    fn creates_updates_duplicates_and_deletes_presets() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let first = create_blocking_preset(&store, CreateBlockingPresetInput::default(), &now()).unwrap();
        assert_eq!(first.name, "New preset");
        assert_eq!(first.mode, BlockingPresetMode::Block);
        assert!(!first.locks_during.focus);
        let second = create_blocking_preset(&store, CreateBlockingPresetInput::default(), &now()).unwrap();
        assert_eq!(second.name, "New preset 2");
        assert_eq!(next_preset_name(&[first.clone(), second.clone()]), "New preset 3");
        assert_eq!(next_copy_name(&[first.clone()], "New preset"), "New preset copy");

        let updated = update_blocking_preset(
            &store,
            first.id,
            BlockingPresetPatch {
                mode: Some(BlockingPresetMode::Allow),
                websites: Some(vec!["x.com".to_string()]),
                locks_during: Some(BlockingLocksDuring {
                    focus: true,
                    ..Default::default()
                }),
                ..Default::default()
            },
            &now(),
        )
        .unwrap()
        .unwrap();
        assert_eq!(updated.mode, BlockingPresetMode::Allow);
        assert_eq!(preset_summary(&updated), "1 site");
        assert_eq!(preset_locks_during_labels(&updated.locks_during), vec!["Focus sessions"]);
        assert_eq!(preset_mode_label(updated.mode), "Allowlist");

        let copy = duplicate_blocking_preset(&store, first.id, &now()).unwrap().unwrap();
        assert_eq!(copy.name, "New preset copy");
        assert_eq!(copy.websites, vec!["x.com"]);
        assert_eq!(list_blocking_presets(&store).unwrap().len(), 3);

        assert!(delete_blocking_preset(&store, first.id).unwrap());
        assert!(!delete_blocking_preset(&store, first.id).unwrap());
        assert_eq!(list_blocking_presets(&store).unwrap().len(), 2);
    }

    #[test]
    fn clears_top_thing_references_when_a_preset_is_deleted() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let p = create_blocking_preset(
            &store,
            CreateBlockingPresetInput {
                name: Some("Lock".to_string()),
                ..Default::default()
            },
            &now(),
        )
        .unwrap();
        let t = task(|_| {});
        store.tasks.save(&t).unwrap();
        store
            .top_thing_days
            .save(&top_thing_day(t.id, |day| day.preset_id = Some(p.id)))
            .unwrap();
        store
            .top_thing_settings
            .save(&TopThingSettings {
                preset_id: Some(p.id),
                ..TopThingSettings::default()
            })
            .unwrap();
        delete_blocking_preset(&store, p.id).unwrap();
        assert!(store
            .top_thing_days
            .get("2026-12-27")
            .unwrap()
            .unwrap()
            .preset_id
            .is_none());
        assert!(store
            .top_thing_settings
            .get("topThing")
            .unwrap()
            .unwrap()
            .preset_id
            .is_none());
    }

    #[test]
    fn saves_blocking_settings_and_prunes_expired_unlocks() {
        let store = create_local_store(MemoryStorageAdapter::new());
        assert!(get_blocking_settings(&store).unwrap().hold_seconds.is_none());
        let saved = save_blocking_settings(
            &store,
            &BlockingSettings {
                hold_seconds: Some(HoldSeconds::Thirty),
                ..BlockingSettings::default()
            },
        )
        .unwrap();
        assert_eq!(saved.hold_seconds, Some(HoldSeconds::Thirty));
        add_blocking_unlock(
            &store,
            AddBlockingUnlockInput {
                window_id: "w1".to_string(),
                kind: BlockingUnlockKind::Timed,
                until: Some(at(5)),
                reason: None,
            },
            &now(),
        )
        .unwrap();
        add_blocking_unlock(
            &store,
            AddBlockingUnlockInput {
                window_id: "w2".to_string(),
                kind: BlockingUnlockKind::Reason,
                until: None,
                reason: Some("Urgent".to_string()),
            },
            &now(),
        )
        .unwrap();
        assert_eq!(prune_blocking_unlocks(&store, &at(10)).unwrap(), 1);
        assert_eq!(store.blocking_unlocks.list().unwrap().len(), 1);
    }

    #[test]
    fn loads_blocking_state_and_force_unlocks_active_windows() {
        let store = create_local_store(MemoryStorageAdapter::new());
        store
            .toolkit_settings
            .save(&ToolkitSettings {
                extensions: crate::domain::ExtensionToggles {
                    distraction_blocking: true,
                    top_thing: true,
                    ..Default::default()
                },
                ..ToolkitSettings::default()
            })
            .unwrap();
        let p = create_blocking_preset(
            &store,
            CreateBlockingPresetInput {
                name: Some("Focus lock".to_string()),
                locks_during: Some(BlockingLocksDuring {
                    focus: true,
                    top_thing: true,
                    ..Default::default()
                }),
                ..Default::default()
            },
            &now(),
        )
        .unwrap();
        let t = task(|_| {});
        store.tasks.save(&t).unwrap();
        set_top_thing(
            &store,
            SetTopThingInput {
                date: date_key_of_timestamp(&now()),
                task_id: t.id,
                preset_id: None,
                lock_off: false,
                now: now(),
            },
        )
        .unwrap();
        let s = session(|_| {});
        store.focus_sessions.save(&s).unwrap();
        let state = load_blocking_state(&store, &now()).unwrap();
        let mut kinds: Vec<&str> = state.active_windows.iter().map(|w| w.kind.as_str()).collect();
        kinds.sort();
        assert_eq!(kinds, vec!["focus", "top-thing"]);
        assert_eq!(state.presets[0].id, p.id);

        assert_eq!(force_unlock_blocking(&store, &now()).unwrap(), 1);
        let after = load_blocking_state(&store, &now()).unwrap();
        assert_eq!(after.active_windows.len(), 1);
        assert_eq!(after.active_windows[0].kind, ShieldWindowKind::Focus);
        assert_eq!(after.unlocks.len(), 1);
    }

    #[test]
    fn preset_store_names_are_trimmed_and_defaulted() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let preset = create_blocking_preset(
            &store,
            CreateBlockingPresetInput {
                name: Some("  Lock  ".to_string()),
                ..Default::default()
            },
            &now(),
        )
        .unwrap();
        assert_eq!(preset.name, "Lock");
        let unnamed = create_blocking_preset(
            &store,
            CreateBlockingPresetInput {
                name: Some("   ".to_string()),
                ..Default::default()
            },
            &now(),
        )
        .unwrap();
        assert_eq!(unnamed.name, "New preset");
        let mut settings = crate::domain::default_top_thing_settings();
        settings.done_note = true;
        let saved = save_top_thing_settings(&store, &settings).unwrap();
        assert!(saved.done_note);
    }

    #[test]
    fn shield_window_data_identity_and_offline_state() {
        let lock = ShieldWindowData::Lock(ShieldLockData {
            window: ShieldLockWindowInfo {
                id: "w1".to_string(),
                kind: ShieldWindowKind::Block,
                mode: BlockingPresetMode::Block,
                preset_name: "Deep work".to_string(),
                title: "Deep work block".to_string(),
                end_ms: Some(at(25).to_millis()),
            },
            app_name: "Slack".to_string(),
            app_icon: None,
            hold_seconds: Some(HoldSeconds::Ten),
            unlock_state: ShieldUnlockState::Idle,
            error: None,
            theme: DesktopTheme::Light,
        });
        assert_eq!(lock.identity(), "lock:w1");
        assert_eq!(lock.with_offline().unlock_state(), ShieldUnlockState::Offline);
        let budget = ShieldWindowData::Budget(ShieldBudgetData {
            budget: ShieldBudgetInfo {
                id: "limit-1".to_string(),
                local_date: dk("2026-12-27"),
                allowed_seconds: 600,
            },
            app_name: "Slack".to_string(),
            app_icon: None,
            hold_seconds: None,
            unlock_state: ShieldUnlockState::Idle,
            error: None,
            theme: DesktopTheme::Dark,
        });
        assert_eq!(budget.identity(), "budget:limit-1:2026-12-27");
        assert_eq!(budget.hold_seconds(), None);
    }
}
