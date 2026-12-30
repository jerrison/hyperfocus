mod common;

use common::*;
use eframe::egui::accesskit::Role;
use egui_kittest::kittest::Queryable;
use egui_kittest::Harness;
use sf_core::{
    AttentionBudgetItem, BlockingLocksDuring, BlockingPresetMode, CreateBlockingPresetInput,
    CreateBudgetLimitInput, DesktopAppRef, DesktopTheme, HoldSeconds, NonNegativeNumber,
    SetTopThingInput, ShieldBudgetData, ShieldBudgetInfo, ShieldLockData, ShieldLockWindowInfo,
    ShieldUnlockState, ShieldWindowData, ShieldWindowKind, Task, TopThingSettings,
};
use sf_ui::state::ShieldStage;
use sf_ui::SfApp;

fn enable_extensions(app: &mut SfApp, blocking: bool, budget: bool, top_thing: bool) {
    let mut toolkit = app.ws.toolkit_settings.clone();
    toolkit.extensions.distraction_blocking = blocking;
    toolkit.extensions.attention_budget = budget;
    toolkit.extensions.top_thing = top_thing;
    app.ws.save_toolkit_settings(toolkit);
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
            .then_with(|| a.created_at.as_str().cmp(&b.created_at.as_str()))
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    tasks.remove(0)
}

fn click_button(h: &mut Harness<'_, SfApp>, label: &str) {
    h.get_by_role_and_label(Role::Button, label).click();
    h.run();
}

fn blocking_scenario() -> SfApp {
    let mut app = default_app();
    enable_extensions(&mut app, true, true, true);
    let now = app.ws.now();
    app.ws
        .create_blocking_preset(
            CreateBlockingPresetInput {
                name: Some("Deep work".to_string()),
                mode: Some(BlockingPresetMode::Block),
                websites: Some(vec!["x.com".to_string(), "youtube.com".to_string()]),
                desktop_apps: Some(vec![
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
                ]),
                locks_during: Some(BlockingLocksDuring {
                    focus: true,
                    protected_time: true,
                    top_thing: true,
                    ..Default::default()
                }),
            },
            &now,
        )
        .expect("preset");
    app.ws
        .create_budget_limit(
            CreateBudgetLimitInput {
                name: Some("Social".to_string()),
                limit_minutes: 30,
                items: Some(vec![
                    AttentionBudgetItem::Website {
                        url_pattern: "x.com".to_string(),
                    },
                    AttentionBudgetItem::DesktopApp {
                        bundle_id: "com.tinyspeck.slackmacgap".to_string(),
                        name: "Slack".to_string(),
                        icon: None,
                    },
                ]),
                ..Default::default()
            },
            &now,
        )
        .expect("limit");
    let task = first_open_task(&app);
    app.ws
        .set_top_thing(SetTopThingInput {
            date: app.ws.today.clone(),
            task_id: task.id,
            preset_id: None,
            lock_off: false,
            now,
        })
        .expect("top thing");
    app
}

fn shield_lock(kind: ShieldWindowKind, title: &str, app_name: &str, hold: Option<HoldSeconds>) -> ShieldWindowData {
    ShieldWindowData::Lock(ShieldLockData {
        window: ShieldLockWindowInfo {
            id: "lock-1".to_string(),
            kind,
            mode: BlockingPresetMode::Block,
            preset_name: "Deep work".to_string(),
            title: title.to_string(),
            end_ms: None,
        },
        app_name: app_name.to_string(),
        app_icon: None,
        hold_seconds: hold,
        unlock_state: ShieldUnlockState::Idle,
        error: None,
        theme: DesktopTheme::Dark,
    })
}

#[test]
fn render_blocking_gallery() {
    let mut h = harness_for(blocking_scenario());
    click(&mut h, "Focus");
    save_render(&mut h, "41-focus-top-thing-blocking");

    click_button(&mut h, "Mark done");
    save_render(&mut h, "42-top-thing-done-dialog");
    click_button(&mut h, "Not yet");

    let mut app = blocking_scenario();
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
    app.ui.settings.website_status.extension_dir =
        "/Users/maya/Library/Application Support/superfocus-clone/website-blocker-extension".to_string();
    app.ui.settings.website_status.extension_generated_at = Some("2026-12-29T18:00:00.000Z".to_string());
    let mut settings = harness_for(app);
    click(&mut settings, "Settings");
    save_render(&mut settings, "43-settings-blocking");

    click_button(&mut settings, "Attention Budget");
    let today = settings.state().ws.today.clone();
    let limit_id = settings.state().ws.attention_budget_settings.limits[0].id;
    let mut day = settings.state().ws.budget_day(&today);
    day.used_ms
        .insert(limit_id.to_string(), NonNegativeNumber::from(600_000u64));
    settings.state_mut().ws.save_attention_budget_day(&day);
    settings.run();
    save_render(&mut settings, "44-settings-budget");

    click_button(&mut settings, "Top Thing");
    save_render(&mut settings, "45-settings-top-thing");

    settings.state_mut().ui.dark = false;
    settings.run();
    save_render(&mut settings, "46-settings-top-thing-light");

    let now_ms = default_app().ws.now().to_millis();
    let mut app = default_app();
    let mut lock = shield_lock(
        ShieldWindowKind::TopThing,
        "Configuring GitHub Copilot and Stripe tax settings",
        "Slack",
        Some(HoldSeconds::Ten),
    );
    if let ShieldWindowData::Lock(data) = &mut lock {
        data.window.end_ms = Some(now_ms + 30 * 60_000);
    }
    app.ui.shield.sync_data(Some(lock.clone()));
    let mut h = harness_for(app);
    save_render(&mut h, "47-shield-lock-top-thing");

    h.state_mut().ui.shield.stage = ShieldStage::Reason;
    h.state_mut().ui.shield.reason = "I need to reply to an urgent message".to_string();
    h.run();
    save_render(&mut h, "48-shield-reason");

    let mut app = default_app();
    app.ui.shield.sync_data(Some(ShieldWindowData::Budget(ShieldBudgetData {
        budget: ShieldBudgetInfo {
            id: "limit-1".to_string(),
            local_date: sf_core::DateKey::new(TODAY).unwrap(),
            allowed_seconds: 1800,
        },
        app_name: "Slack".to_string(),
        app_icon: None,
        hold_seconds: None,
        unlock_state: ShieldUnlockState::Idle,
        error: None,
        theme: DesktopTheme::Dark,
    })));
    let mut h = harness_for(app);
    save_render(&mut h, "49-shield-budget");

    h.state_mut().ui.shield.stage = ShieldStage::Reason;
    h.state_mut().ui.shield.reason = "I need it for work this afternoon".to_string();
    h.run();
    save_render(&mut h, "50-shield-budget-reason");

    let mut app = default_app();
    let mut offline = shield_lock(
        ShieldWindowKind::Block,
        "Deep work",
        "Slack",
        Some(HoldSeconds::Ten),
    );
    if let ShieldWindowData::Lock(data) = &mut offline {
        data.unlock_state = ShieldUnlockState::Offline;
    }
    app.ui.shield.sync_data(Some(offline));
    let mut h = harness_for(app);
    save_render(&mut h, "51-shield-offline");

    let mut app = default_app();
    let mut focus = shield_lock(ShieldWindowKind::Focus, "Deep work", "Slack", None);
    if let ShieldWindowData::Lock(data) = &mut focus {
        data.theme = DesktopTheme::Light;
    }
    app.ui.dark = false;
    app.ui.shield.sync_data(Some(focus));
    let mut h = harness_for(app);
    save_render(&mut h, "52-shield-focus-light");

    let mut app = default_app();
    enable_extensions(&mut app, false, false, true);
    app.ws.save_top_thing_settings(TopThingSettings {
        done_note: false,
        ..app.ws.top_thing_settings.clone()
    });
    let task = first_open_task(&app);
    let now = app.ws.now();
    app.ws
        .set_top_thing(SetTopThingInput {
            date: app.ws.today.clone(),
            task_id: task.id,
            preset_id: None,
            lock_off: false,
            now,
        })
        .expect("top thing");
    let mut h = harness_for(app);
    click(&mut h, "Focus");
    save_render(&mut h, "53-focus-top-thing-planned");
}
