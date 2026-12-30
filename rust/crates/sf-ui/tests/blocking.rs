mod common;

use common::*;
use eframe::egui::accesskit::Role;
use egui_kittest::kittest::Queryable;
use egui_kittest::Harness;
use sf_core::{
    AttentionBudgetItem, BlockingLocksDuring, BlockingPresetMode, CompleteTopThingInput,
    CreateBlockingPresetInput, CreateBudgetLimitInput, DesktopAppRef, NonNegativeNumber,
    SetTopThingInput, Task, TopThingDayState, TopThingSettings, SHIELD_BUDGET_REASON_CAPTION,
};
use sf_ui::state::{SettingsTab, WebsiteAction};
use sf_ui::SfApp;

fn enable_extensions(app: &mut SfApp, blocking: bool, budget: bool, top_thing: bool) {
    let mut toolkit = app.ws.toolkit_settings.clone();
    toolkit.extensions.distraction_blocking = blocking;
    toolkit.extensions.attention_budget = budget;
    toolkit.extensions.top_thing = top_thing;
    app.ws.save_toolkit_settings(toolkit);
}

fn add_preset(app: &mut SfApp, name: &str, locks: BlockingLocksDuring) -> sf_core::BlockingPresetId {
    let now = app.ws.now();
    app.ws
        .create_blocking_preset(
            CreateBlockingPresetInput {
                name: Some(name.to_string()),
                mode: Some(BlockingPresetMode::Block),
                websites: Some(vec!["x.com".to_string()]),
                desktop_apps: None,
                locks_during: Some(locks),
            },
            &now,
        )
        .expect("preset created")
        .id
}

fn first_open_task(app: &SfApp) -> Task {
    let mut tasks: Vec<Task> = app
        .ws
        .tasks
        .iter()
        .filter(|task| task.completed_at.is_none() && !task.is_habit)
        .cloned()
        .collect();
    tasks.sort_by(|a, b| {
        a.order
            .cmp(&b.order)
            .then_with(|| a.created_at.as_str().cmp(b.created_at.as_str()))
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    tasks.remove(0)
}

fn click_checkbox(h: &mut Harness<'_, SfApp>, label: &str) {
    h.get_by_role_and_label(Role::CheckBox, label).click();
    h.run();
}

fn click_button(h: &mut Harness<'_, SfApp>, label: &str) {
    h.get_by_role_and_label(Role::Button, label).click();
    h.run();
}

fn set_top_thing(app: &mut SfApp, task_id: sf_core::TaskId, lock_off: bool) {
    let now = app.ws.now();
    let today = app.ws.today.clone();
    app.ws
        .set_top_thing(SetTopThingInput {
            date: today,
            task_id,
            preset_id: None,
            lock_off,
            now,
        })
        .expect("top thing set");
}

#[test]
fn top_thing_card_sets_a_task_and_marks_it_done_with_a_note() {
    let mut app = default_app();
    enable_extensions(&mut app, false, false, true);
    let task = first_open_task(&app);
    let task_id = task.id;
    let task_title = task.title.clone();
    let mut h = harness_for(app);
    click(&mut h, "Focus");
    assert!(h.query_by_label("Top Thing").is_some());
    assert!(h.query_by_label("No top thing yet").is_some());
    assert!(h.query_by_label("Pick one task to be your one thing for today.").is_some());
    assert!(h
        .get_by_role_and_label(Role::Button, "Set as top thing")
        .is_disabled());
    assert!(h.query_by_role_and_label(Role::CheckBox, "Lock distractions until it's done").is_some());

    pick_dropdown(&mut h, "Top Thing task: Choose a task…", &task_title);
    click_button(&mut h, "Set as top thing");
    let today = h.state().ws.today.clone();
    let day = h.state().ws.top_thing_day(&today).expect("top thing set");
    assert_eq!(day.task_id, task_id);
    assert!(!day.lock_off);
    assert_eq!(day.state, TopThingDayState::Planned);
    assert_eq!(h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()), Some("Top Thing set"));
    assert!(h.query_by_label("Lock distractions until it’s done").is_some());

    click_button(&mut h, "Mark done");
    assert!(h.state().ui.top_thing_done.open);
    assert!(h.query_by_label("Your coach will see it. It's saved in your Journal too.").is_some());
    let done_buttons: Vec<_> = h.get_all_by_role_and_label(Role::Button, "Mark done").collect();
    assert!(done_buttons.last().expect("dialog mark done").is_disabled());
    click_last_button(&mut h, "Mark done");
    assert_eq!(
        h.state().ws.top_thing_day(&today).unwrap().state,
        TopThingDayState::Planned,
        "an empty note cannot mark the top thing done"
    );
    assert!(h.state().ui.top_thing_done.open);

    focus_and_replace(&mut h, "What did you get done?", "Shipped the report");
    h.run();
    let done_buttons: Vec<_> = h.get_all_by_role_and_label(Role::Button, "Mark done").collect();
    assert!(!done_buttons.last().expect("dialog mark done").is_disabled());
    click_last_button(&mut h, "Mark done");
    let day = h.state().ws.top_thing_day(&today).expect("top thing day");
    assert_eq!(day.state, TopThingDayState::Done);
    assert_eq!(day.done_note.as_deref(), Some("Shipped the report"));
    assert!(h.state().ws.task(task_id).unwrap().completed_at.is_some());
    assert!(h
        .state()
        .ws
        .journal_entries
        .iter()
        .any(|entry| entry.body == "Shipped the report" && entry.title.as_deref() == Some(&format!("Top Thing: {task_title}"))));
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Saved to your Journal too")
    );
    assert!(!h.state().ui.top_thing_done.open);
    assert!(h.query_by_label("Done for today").is_some());
    assert!(h.query_by_label("Shipped the report").is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Mark done").is_none());
}

#[test]
fn top_thing_card_removes_and_keeps_the_task_open_when_requested() {
    let mut app = default_app();
    enable_extensions(&mut app, false, false, true);
    let task = first_open_task(&app);
    let task_id = task.id;
    set_top_thing(&mut app, task_id, false);
    let mut h = harness_for(app);
    click(&mut h, "Focus");
    click_button(&mut h, "Remove as top thing");
    assert!(h.state().ws.top_thing_day(&h.state().ws.today.clone()).is_none());
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Removed as top thing")
    );
    assert!(h.query_by_label("No top thing yet").is_some());

    let today = h.state().ws.today.clone();
    set_top_thing(h.state_mut(), task_id, false);
    h.run();
    click_button(&mut h, "Mark done");
    focus_and_replace(&mut h, "What did you get done?", "Made progress");
    h.run();
    click_button(&mut h, "Done for today, keep task open");
    let day = h.state().ws.top_thing_day(&today).expect("top thing day");
    assert_eq!(day.state, TopThingDayState::Done);
    assert!(day.keep_task_open);
    assert!(h.state().ws.task(task_id).unwrap().completed_at.is_none());
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Saved to your Journal too")
    );
}

#[test]
fn top_thing_done_dialog_skips_the_note_when_not_asked_and_can_close() {
    let mut app = default_app();
    enable_extensions(&mut app, false, false, true);
    let task = first_open_task(&app);
    let task_id = task.id;
    app.ws.save_top_thing_settings(TopThingSettings {
        done_note: false,
        ..app.ws.top_thing_settings.clone()
    });
    set_top_thing(&mut app, task_id, false);
    let mut h = harness_for(app);
    click(&mut h, "Focus");
    click_button(&mut h, "Mark done");
    let done_buttons: Vec<_> = h.get_all_by_role_and_label(Role::Button, "Mark done").collect();
    assert!(!done_buttons.last().expect("dialog mark done").is_disabled());
    click_button(&mut h, "Not yet");
    assert!(!h.state().ui.top_thing_done.open);
    assert_eq!(
        h.state().ws.top_thing_day(&h.state().ws.today.clone()).unwrap().state,
        TopThingDayState::Planned
    );
    click_button(&mut h, "Mark done");
    click_last_button(&mut h, "Mark done");
    let today = h.state().ws.today.clone();
    let day = h.state().ws.top_thing_day(&today).expect("day");
    assert_eq!(day.state, TopThingDayState::Done);
    assert!(day.done_note.is_none());
    assert!(h.state().ws.task(task_id).unwrap().completed_at.is_some());
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Top Thing done")
    );
}

#[test]
fn blocking_card_lists_locks_and_budget_and_opens_settings() {
    let mut app = default_app();
    enable_extensions(&mut app, true, true, false);
    add_preset(
        &mut app,
        "Deep work",
        BlockingLocksDuring {
            focus: true,
            ..Default::default()
        },
    );
    let now = app.ws.now();
    app.ws
        .create_budget_limit(
            CreateBudgetLimitInput {
                name: Some("Social".to_string()),
                limit_minutes: 30,
                items: Some(vec![AttentionBudgetItem::Website {
                    url_pattern: "x.com".to_string(),
                }]),
                ..Default::default()
            },
            &now,
        )
        .expect("limit");
    let task_id = first_open_task(&app).id;
    app.start_focus_task(task_id);
    let mut h = harness_for(app);
    click(&mut h, "Focus");
    assert!(h.query_by_label("Distraction blocking").is_some());
    assert!(h.query_by_label("Locks right now").is_some());
    assert!(h.query_by_label_contains("Focus session").is_some());
    assert!(h.query_by_label("Attention budget today").is_some());
    assert!(h.query_by_label("Social").is_some());
    assert!(h.query_by_label("0 min of 30 min · Open").is_some());
    assert!(!h
        .get_by_role_and_label(Role::Button, "Unlock distractions early")
        .is_disabled());

    click_button(&mut h, "Manage blocking");
    assert!(h.state().ui.settings.open);
    assert_eq!(h.state().ui.settings.tab, SettingsTab::Blocking);
    assert!(h.query_by_label("Distraction Blocking").is_some());
    click_button(&mut h, "Close settings");
    assert!(!h.state().ui.settings.open);

    click_button(&mut h, "Manage budget");
    assert_eq!(h.state().ui.settings.tab, SettingsTab::Budget);
    assert!(h.query_all_by_label("Attention Budget").count() >= 1);
    click_button(&mut h, "Close settings");

    assert!(!h.state().ui.show_shield_requested);
    click_button(&mut h, "Unlock distractions early");
    assert!(h.state().ui.show_shield_requested);
}

#[test]
fn blocking_card_hides_when_disabled_and_disables_early_unlock_without_locks() {
    let mut app = default_app();
    enable_extensions(&mut app, false, false, false);
    let mut h = harness_for(app);
    click(&mut h, "Focus");
    assert!(h.query_by_label("Distraction blocking").is_none());
    assert!(h.query_by_label("Top Thing").is_none());

    let mut app = default_app();
    enable_extensions(&mut app, true, true, false);
    let mut h = harness_for(app);
    click(&mut h, "Focus");
    assert!(h.query_by_label("Distraction blocking").is_some());
    assert!(h.query_by_label("Nothing is blocked right now.").is_some());
    assert!(h.query_by_label("No budget limits today.").is_some());
    assert!(h
        .get_by_role_and_label(Role::Button, "Unlock distractions early")
        .is_disabled());
    h.get_by_role_and_label(Role::Button, "Unlock distractions early").click();
    h.run();
    assert!(!h.state().ui.show_shield_requested);
}

#[test]
fn blocking_settings_tab_manages_hold_presets_websites_and_apps() {
    let mut app = default_app();
    enable_extensions(&mut app, true, false, false);
    let mut h = harness_for(app);
    click(&mut h, "Settings");
    assert_eq!(h.state().ui.settings.tab, SettingsTab::Blocking);
    assert!(h.query_by_label("Close chosen apps and websites during focus, sleep, protected time and Top Thing.").is_some());

    click_checkbox(&mut h, "Turn on Distraction Blocking");
    assert!(!h.state().ws.toolkit_settings.extensions.distraction_blocking);
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Distraction Blocking turned off")
    );
    click_checkbox(&mut h, "Turn on Distraction Blocking");
    assert!(h.state().ws.toolkit_settings.extensions.distraction_blocking);
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Distraction Blocking turned on")
    );

    assert!(h.state().ws.blocking_settings.hold_seconds.is_none());
    click_checkbox(&mut h, "Hold to unlock");
    assert_eq!(
        h.state().ws.blocking_settings.hold_seconds,
        Some(sf_core::HoldSeconds::Ten)
    );
    assert!(h.query_by_label("Hold for").is_some());
    click_button(&mut h, "20 seconds");
    assert_eq!(
        h.state().ws.blocking_settings.hold_seconds,
        Some(sf_core::HoldSeconds::Twenty)
    );
    click_checkbox(&mut h, "Hold to unlock");
    assert!(h.state().ws.blocking_settings.hold_seconds.is_none());
    assert!(h.query_by_label("Hold for").is_none());

    assert!(h.query_by_label("No presets yet. Add the apps and sites you want to block.").is_some());
    assert!(h
        .query_by_label("App blocking needs the macOS helper, which is not available on this computer. Presets can still block websites through the browser extension.")
        .is_none());
    h.state_mut().ui.settings.helper_available = false;
    h.run();
    assert!(h
        .query_by_label("App blocking needs the macOS helper, which is not available on this computer. Presets can still block websites through the browser extension.")
        .is_some());
    h.state_mut().ui.settings.helper_available = true;
    h.run();
    click_button(&mut h, "Add preset");
    assert_eq!(h.state().ws.blocking_presets.len(), 1);
    assert_eq!(h.state().ws.blocking_presets[0].name, "New preset");
    assert!(h.query_by_label("Preset editor").is_some());
    focus_and_replace(&mut h, "Preset name", "Deep work");
    assert_eq!(h.state().ws.blocking_presets[0].name, "Deep work");
    assert!(h.query_by_label_contains("Blocklist · Nothing in it yet · Not scheduled yet").is_some());

    click_button(&mut h, "Allowlist");
    assert_eq!(h.state().ws.blocking_presets[0].mode, BlockingPresetMode::Allow);
    click_checkbox(&mut h, "Focus sessions");
    assert!(h.state().ws.blocking_presets[0].locks_during.focus);
    click_checkbox(&mut h, "Top Thing");
    assert!(h.state().ws.blocking_presets[0].locks_during.top_thing);
    assert!(h.query_by_label_contains("Allowlist · Nothing in it yet · Focus sessions, Top Thing").is_some());
    click_checkbox(&mut h, "Focus sessions");
    assert!(!h.state().ws.blocking_presets[0].locks_during.focus);
    assert!(h.query_by_label_contains("Allowlist · Nothing in it yet · Top Thing").is_some());

    focus_and_replace(&mut h, "Add website", "x.com");
    click_button(&mut h, "Add website");
    assert_eq!(h.state().ws.blocking_presets[0].websites, vec!["x.com".to_string()]);
    assert!(h.query_by_label_contains("Allowlist · 1 site · Top Thing").is_some());
    click_button(&mut h, "Remove x.com");
    assert!(h.state().ws.blocking_presets[0].websites.is_empty());
    assert!(h.query_by_label("No websites yet.").is_some());
    click_button(&mut h, "Add website");
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Enter a website like x.com")
    );

    assert!(h.query_by_label("No desktop apps yet.").is_some());
    click_button(&mut h, "Add desktop app");
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Pick an app or enter its name and bundle id")
    );
    focus_and_replace(&mut h, "App name", "Slack");
    focus_and_replace(&mut h, "Bundle id", "com.tinyspeck.slackmacgap");
    click_button(&mut h, "Add desktop app");
    assert_eq!(
        h.state().ws.blocking_presets[0].desktop_apps,
        vec![DesktopAppRef {
            bundle_id: "com.tinyspeck.slackmacgap".to_string(),
            name: "Slack".to_string(),
            icon: None,
        }]
    );
    assert!(h.query_by_label("Slack (com.tinyspeck.slackmacgap)").is_some());
    click_button(&mut h, "Remove Slack");
    assert!(h.state().ws.blocking_presets[0].desktop_apps.is_empty());

    click_button(&mut h, "Duplicate Deep work");
    assert_eq!(h.state().ws.blocking_presets.len(), 2);
    assert!(h.state().ws.blocking_presets.iter().any(|preset| preset.name == "Deep work copy"));
    assert!(h.query_by_label("Deep work copy").is_some());
    click_button(&mut h, "Delete Deep work copy");
    assert_eq!(h.state().ws.blocking_presets.len(), 1);
    assert_eq!(h.state().ws.blocking_presets[0].name, "Deep work");
}

#[test]
fn blocking_settings_tab_installed_apps_website_status_and_actions() {
    let mut app = default_app();
    enable_extensions(&mut app, true, false, false);
    add_preset(&mut app, "Deep work", BlockingLocksDuring::default());
    app.ui.settings.installed_apps = vec![
        DesktopAppRef {
            bundle_id: "com.tinyspeck.slackmacgap".to_string(),
            name: "Slack".to_string(),
            icon: None,
        },
        DesktopAppRef {
            bundle_id: "com.apple.Safari".to_string(),
            name: "Safari".to_string(),
            icon: None,
        },
    ];
    app.ui.settings.website_status.hosts_applied = true;
    app.ui.settings.website_status.hosts_file_path = "/etc/hosts".to_string();
    app.ui.settings.website_status.extension_dir = "/tmp/superfocus-ext".to_string();
    app.ui.settings.website_status.extension_generated_at =
        Some("2026-12-29T10:00:00.000Z".to_string());
    let mut h = harness_for(app);
    click(&mut h, "Settings");
    assert!(h.query_by_label("Websites are blocked in /etc/hosts until you remove them.").is_some());
    assert!(h.query_by_label_contains("Extension folder: /tmp/superfocus-ext · saved ").is_some());
    assert!(h
        .query_by_label("Apps running as administrator may stay open during a lock. Website blocking is best effort: the hosts file blocks listed sites until you remove it, and the browser extension follows your current locks and budget.")
        .is_some());
    assert!(h.query_by_label("Hosts file blocking is available on macOS. On this computer, use the browser extension.").is_none());

    pick_dropdown(&mut h, "Installed app: Choose an app…", "Slack");
    click_button(&mut h, "Add desktop app");
    assert_eq!(h.state().ws.blocking_presets[0].desktop_apps[0].name, "Slack");
    assert!(h.query_by_label("Slack (com.tinyspeck.slackmacgap)").is_some());
    click_button(&mut h, "Remove Slack");
    assert!(h.state().ws.blocking_presets[0].desktop_apps.is_empty());

    click_button(&mut h, "Block websites in hosts file");
    assert_eq!(h.state().ui.settings.pending_website_action, Some(WebsiteAction::ApplyHosts));
    click_button(&mut h, "Remove from hosts file");
    assert_eq!(h.state().ui.settings.pending_website_action, Some(WebsiteAction::RemoveHosts));
    click_button(&mut h, "Save browser extension");
    assert_eq!(h.state().ui.settings.pending_website_action, Some(WebsiteAction::GenerateExtension));

    h.state_mut().ui.settings.hosts_supported = false;
    h.run();
    assert!(h.query_by_label("Hosts file blocking is available on macOS. On this computer, use the browser extension.").is_some());
    assert!(h
        .get_by_role_and_label(Role::Button, "Block websites in hosts file")
        .is_disabled());
    assert!(h
        .get_by_role_and_label(Role::Button, "Remove from hosts file")
        .is_disabled());
    h.state_mut().ui.settings.pending_website_action = None;
    h.get_by_role_and_label(Role::Button, "Block websites in hosts file").click();
    h.run();
    assert!(h.state().ui.settings.pending_website_action.is_none());
}

#[test]
fn blocking_settings_tab_force_unlocks_locks_and_explains_focus_sessions() {
    let mut app = default_app();
    enable_extensions(&mut app, true, false, true);
    add_preset(
        &mut app,
        "Deep work",
        BlockingLocksDuring {
            top_thing: true,
            ..Default::default()
        },
    );
    let task_id = first_open_task(&app).id;
    set_top_thing(&mut app, task_id, false);
    let mut h = harness_for(app);
    click(&mut h, "Settings");
    assert!(h
        .query_by_label("Stuck behind a block? Unblock every app now. Your next locked times block as usual.")
        .is_some());
    assert!(h
        .query_by_label("This unblocks every app on this computer now and sets your next locked times up again. Focus sessions stay locked; pause the session to unlock them.")
        .is_some());
    assert!(!h
        .get_by_role_and_label(Role::Button, "Unlock everything now")
        .is_disabled());
    click_button(&mut h, "Unlock everything now");
    let now = h.state().ws.now();
    assert!(h.state().ws.blocking_state(&now).active_windows.is_empty());
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Unblocked every app now")
    );
    assert!(h.query_by_label("Nothing is blocked right now.").is_some());
    assert!(h
        .get_by_role_and_label(Role::Button, "Unlock everything now")
        .is_disabled());

    let mut app = default_app();
    enable_extensions(&mut app, true, false, false);
    add_preset(
        &mut app,
        "Focus lock",
        BlockingLocksDuring {
            focus: true,
            ..Default::default()
        },
    );
    let task_id = first_open_task(&app).id;
    app.start_focus_task(task_id);
    let mut h = harness_for(app);
    click(&mut h, "Settings");
    assert!(h
        .query_by_label("A focus session is locking distractions. Pause the session to unlock them.")
        .is_some());
    assert!(h
        .get_by_role_and_label(Role::Button, "Unlock everything now")
        .is_disabled());
}

#[test]
fn budget_settings_tab_manages_limits_today_and_force_unlock() {
    let mut app = default_app();
    enable_extensions(&mut app, false, true, false);
    let mut h = harness_for(app);
    click(&mut h, "Settings");
    click_button(&mut h, "Attention Budget");
    assert_eq!(h.state().ui.settings.tab, SettingsTab::Budget);
    assert!(h.query_by_label("A daily allowance of minutes for distracting apps and websites.").is_some());

    click_checkbox(&mut h, "Turn on Attention Budget");
    assert!(!h.state().ws.toolkit_settings.extensions.attention_budget);
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Attention Budget turned off")
    );
    click_checkbox(&mut h, "Turn on Attention Budget");
    assert!(h.state().ws.toolkit_settings.extensions.attention_budget);
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Attention Budget turned on")
    );

    assert!(h
        .query_by_label("No limits yet. Add the apps and sites you want a daily allowance for.")
        .is_some());
    click_button(&mut h, "Add limit");
    assert_eq!(h.state().ws.attention_budget_settings.limits.len(), 1);
    assert_eq!(h.state().ws.attention_budget_settings.limits[0].limit_minutes, 30);
    assert!(h.query_by_label("Limit editor").is_some());
    assert!(h.query_by_label_contains("30 min · Every day").is_some());

    focus_and_replace(&mut h, "Limit name", "Social");
    assert_eq!(h.state().ws.attention_budget_settings.limits[0].name, "Social");
    assert!(h.query_all_by_label("Social").count() >= 1);
    focus_and_replace(&mut h, "Minutes per day", "45");
    assert_eq!(h.state().ws.attention_budget_settings.limits[0].limit_minutes, 45);
    assert!(h.query_by_label_contains("45 min · Every day").is_some());

    click_button(&mut h, "Sunday");
    assert!(!h.state().ws.attention_budget_settings.limits[0].weekdays.contains(&0));
    assert!(h.query_by_label_contains("Mon, Tue, Wed, Thu, Fri, Sat").is_some());
    click_button(&mut h, "Sunday");
    assert!(h.state().ws.attention_budget_settings.limits[0].weekdays.contains(&0));

    focus_and_replace(&mut h, "Add website", "x.com");
    click_button(&mut h, "Add website");
    assert!(h
        .state()
        .ws
        .attention_budget_settings
        .limits[0]
        .items
        .iter()
        .any(|item| matches!(item, AttentionBudgetItem::Website { url_pattern } if url_pattern == "x.com")));
    assert!(h.query_by_label("x.com").is_some());
    click_button(&mut h, "Remove x.com");
    assert!(h.state().ws.attention_budget_settings.limits[0].items.is_empty());
    click_button(&mut h, "Add website");
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Enter a website like x.com")
    );

    click_button(&mut h, "Add desktop app");
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Pick an app or enter its name and bundle id")
    );
    focus_and_replace(&mut h, "App name", "Slack");
    focus_and_replace(&mut h, "Bundle id", "com.tinyspeck.slackmacgap");
    click_button(&mut h, "Add desktop app");
    assert!(h
        .state()
        .ws
        .attention_budget_settings
        .limits[0]
        .items
        .iter()
        .any(|item| matches!(item, AttentionBudgetItem::DesktopApp { name, .. } if name == "Slack")));
    click_button(&mut h, "Remove Slack");
    assert!(h.state().ws.attention_budget_settings.limits[0].items.is_empty());

    click_checkbox(&mut h, "Enable Social");
    assert!(!h.state().ws.attention_budget_settings.limits[0].enabled);
    click_checkbox(&mut h, "Enable Social");
    assert!(h.state().ws.attention_budget_settings.limits[0].enabled);

    click_button(&mut h, "Delete Social");
    assert!(h.state().ws.attention_budget_settings.limits.is_empty());
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Limit deleted")
    );
    assert!(h.query_by_label("No limits yet.").is_some());

    let now = h.state().ws.now();
    let today = h.state().ws.today.clone();
    let limit = h
        .state_mut()
        .ws
        .create_budget_limit(
            CreateBudgetLimitInput {
                name: Some("Social".to_string()),
                limit_minutes: 30,
                items: Some(vec![AttentionBudgetItem::Website {
                    url_pattern: "x.com".to_string(),
                }]),
                ..Default::default()
            },
            &now,
        )
        .expect("limit");
    let mut day = h.state().ws.budget_day(&today);
    day.used_ms
        .insert(limit.id.to_string(), NonNegativeNumber::from(600_000u64));
    assert!(h.state_mut().ws.save_attention_budget_day(&day));
    h.run();
    assert!(h.query_by_label("10 min of 30 min used · Open").is_some());
    assert!(h.query_by_label("20 min left").is_some());
    assert!(h
        .get_by_role_and_label(Role::Button, "Reopen apps and sites today")
        .is_disabled());

    let mut day = h.state().ws.budget_day(&today);
    day.used_ms
        .insert(limit.id.to_string(), NonNegativeNumber::from(1_800_000u64));
    assert!(h.state_mut().ws.save_attention_budget_day(&day));
    h.run();
    assert!(h.query_by_label("30 min of 30 min used · Closed for today").is_some());
    assert!(h.query_by_label("Stuck behind a closed budget? Reopen your apps and sites for today.").is_some());
    assert!(!h
        .get_by_role_and_label(Role::Button, "Reopen apps and sites today")
        .is_disabled());
    click_button(&mut h, "Reopen apps and sites today");
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Your closed apps and sites open again for the rest of today.")
    );
    assert!(h.query_by_label("30 min of 30 min used · Open for the rest of today").is_some());
    assert!(h.query_by_label("Nothing is closed right now.").is_some());
}

#[test]
fn top_thing_settings_tab_manages_settings_history_and_force_unlock() {
    let mut app = default_app();
    enable_extensions(&mut app, true, false, true);
    let preset_id = add_preset(
        &mut app,
        "Deep work",
        BlockingLocksDuring {
            top_thing: true,
            ..Default::default()
        },
    );
    let task = first_open_task(&app);
    let task_id = task.id;
    let task_title = task.title.clone();
    set_top_thing(&mut app, task_id, false);
    let mut h = harness_for(app);
    click(&mut h, "Settings");
    click_button(&mut h, "Top Thing");
    assert_eq!(h.state().ui.settings.tab, SettingsTab::TopThing);
    assert!(h.query_by_label("Promise your coach one task a day and lock distractions until it is done.").is_some());
    assert!(h.query_all_by_label(&task_title).count() >= 1);
    assert!(h.query_by_label("Planned · locking").is_some());
    assert!(h.query_by_label("Last 7 days · set on 1, done on 0").is_some());
    assert!(h.query_all_by_label("Planned").count() >= 1);
    assert!(h.query_all_by_label("—").count() >= 6);

    click_checkbox(&mut h, "Ask what you got done");
    assert!(!h.state().ws.top_thing_settings.done_note);
    click_checkbox(&mut h, "Ask what you got done");
    assert!(h.state().ws.top_thing_settings.done_note);
    click_checkbox(&mut h, "Lock distractions until it's done");
    assert!(!h.state().ws.top_thing_settings.keep_closed);
    assert!(h.query_by_label("Planned · not locking").is_some());
    click_checkbox(&mut h, "Lock distractions until it's done");
    assert!(h.state().ws.top_thing_settings.keep_closed);

    pick_dropdown(
        &mut h,
        "Top Thing preset: First preset that locks during Top Thing",
        "Deep work",
    );
    assert_eq!(h.state().ws.top_thing_settings.preset_id, Some(preset_id));
    assert!(h
        .query_by_role_and_label(Role::ComboBox, "Top Thing preset: Deep work")
        .is_some());

    assert!(h.query_by_label("Stuck behind today's lock? Open your apps and sites now.").is_some());
    click_button(&mut h, "Remove as top thing");
    assert!(h.state().ws.top_thing_day(&h.state().ws.today.clone()).is_none());
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Today’s top thing is cleared")
    );
    assert!(h.query_by_label("No top thing yet. Pick one on the Focus page.").is_some());
    assert!(h
        .get_by_role_and_label(Role::Button, "Clear today's top thing")
        .is_disabled());

    let today = h.state().ws.today.clone();
    set_top_thing(h.state_mut(), task_id, false);
    h.run();
    assert!(h.query_by_label("Stuck behind today's lock? Open your apps and sites now.").is_some());
    click_button(&mut h, "Clear today's top thing");
    assert!(h.state().ws.top_thing_day(&today).is_none());
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Today’s top thing is cleared and your apps and sites open now.")
    );

    set_top_thing(h.state_mut(), task_id, false);
    let now = h.state().ws.now();
    let result = h
        .state_mut()
        .ws
        .complete_top_thing(CompleteTopThingInput {
            date: today.clone(),
            done_note: Some("Shipped it".to_string()),
            keep_task_open: true,
            now,
        })
        .expect("completed");
    assert!(result.journal_entry.is_some());
    h.run();
    assert!(h.query_all_by_label("Done").count() >= 2);
    assert!(h.query_by_label("Shipped it").is_some());
    assert!(h.query_by_label("Last 7 days · set on 1, done on 1").is_some());
    assert!(h.query_by_label("Nothing is locked right now.").is_some());
}

#[test]
fn shield_budget_reason_caption_constant_matches_ui() {
    assert_eq!(
        SHIELD_BUDGET_REASON_CAPTION,
        "Your coach will see it, then it stays open for the rest of today."
    );
}
