mod common;

use common::*;
use eframe::egui::accesskit::Role;
use egui_kittest::kittest::Queryable;
use egui_kittest::Harness;
use sf_core::{
    BlockingPresetMode, DesktopTheme, HoldSeconds, ShieldBudgetData, ShieldBudgetInfo,
    ShieldCommand, ShieldLockData, ShieldLockWindowInfo, ShieldUnlockState, ShieldWindowData,
    ShieldWindowKind, SHIELD_BUDGET_REASON_CAPTION, SHIELD_COULD_NOT_UNLOCK,
    SHIELD_FOCUS_LOCKED_NOTE, SHIELD_REASON_CAPTION, SHIELD_UNLOCK_ANYWAY_MAC,
};
use sf_ui::state::{ShieldStage, WebsiteStatus};
use sf_ui::SfApp;

fn lock_data(
    kind: ShieldWindowKind,
    mode: BlockingPresetMode,
    preset_name: &str,
    title: &str,
    app_name: &str,
    hold_seconds: Option<HoldSeconds>,
    end_ms: Option<i64>,
) -> ShieldLockData {
    ShieldLockData {
        window: ShieldLockWindowInfo {
            id: "lock-1".to_string(),
            kind,
            mode,
            preset_name: preset_name.to_string(),
            title: title.to_string(),
            end_ms,
        },
        app_name: app_name.to_string(),
        app_icon: None,
        hold_seconds,
        unlock_state: ShieldUnlockState::Idle,
        error: None,
        theme: DesktopTheme::Dark,
    }
}

fn budget_data(hold_seconds: Option<HoldSeconds>, allowed_seconds: i64) -> ShieldBudgetData {
    ShieldBudgetData {
        budget: ShieldBudgetInfo {
            id: "limit-1".to_string(),
            local_date: sf_core::DateKey::new(TODAY).unwrap(),
            allowed_seconds,
        },
        app_name: "Slack".to_string(),
        app_icon: None,
        hold_seconds,
        unlock_state: ShieldUnlockState::Idle,
        error: None,
        theme: DesktopTheme::Dark,
    }
}

fn click_button(h: &mut Harness<'_, SfApp>, label: &str) {
    h.get_by_role_and_label(Role::Button, label).click();
    h.run();
}

fn take_command(h: &mut Harness<'_, SfApp>) -> Option<ShieldCommand> {
    h.state_mut().ui.shield.pending_command.take()
}

#[test]
fn lock_shield_shows_top_thing_copy_hold_and_reason_unlock() {
    let mut app = default_app();
    let now_ms = app.ws.now().to_millis();
    let data = ShieldWindowData::Lock(lock_data(
        ShieldWindowKind::TopThing,
        BlockingPresetMode::Block,
        "Deep work",
        "Write the report",
        "Slack",
        Some(HoldSeconds::Ten),
        Some(now_ms + 30 * 60_000),
    ));
    app.ui.shield.sync_data(Some(data));
    let mut h = harness_for(app);
    assert!(h.query_by_label("Write the report first").is_some());
    assert!(h
        .query_by_label("As agreed with your coach. Slack opens once it’s done.")
        .is_some());
    assert!(h.query_by_label_contains("Unlock until ").is_some());
    assert!(h.query_by_label("Slack").is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Hold to unlock").is_some());
    assert!(h
        .query_by_label("Press and hold for 10 seconds, then tell your coach why.")
        .is_some());
    assert!(h.state().ui.shield.requested_height >= 140.0);

    click_button(&mut h, "Keep locked");
    assert_eq!(take_command(&mut h), Some(ShieldCommand::Dismiss));

    h.state_mut().ui.shield.start_hold(0.0);
    assert!(h.state_mut().ui.shield.tick_hold(10_000.0));
    assert_eq!(h.state().ui.shield.stage, ShieldStage::Reason);
    h.run();
    assert!(h.query_by_role_and_label(Role::TextInput, "What came up?").is_some());
    assert!(h.query_all_by_label("What came up?").count() >= 2);
    assert!(h.query_by_label(SHIELD_REASON_CAPTION).is_some());
    assert!(h
        .get_by_role_and_label(Role::Button, "Unlock")
        .is_disabled());
    assert!(h.query_by_role_and_label(Role::Button, "Unlock for 5 minutes").is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Back").is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Keep locked").is_some());

    focus_and_replace(&mut h, "What came up?", "Urgent reply");
    h.run();
    assert!(!h
        .get_by_role_and_label(Role::Button, "Unlock")
        .is_disabled());
    click_button(&mut h, "Unlock");
    assert_eq!(
        take_command(&mut h),
        Some(ShieldCommand::Unlock {
            reason: "Urgent reply".to_string()
        })
    );
    assert_eq!(
        h.state().ui.shield.last_command,
        Some(ShieldCommand::Unlock {
            reason: "Urgent reply".to_string()
        })
    );

    click_button(&mut h, "Unlock for 5 minutes");
    assert_eq!(take_command(&mut h), Some(ShieldCommand::UnlockTimed));

    click_button(&mut h, "Back");
    assert_eq!(h.state().ui.shield.stage, ShieldStage::Locked);
    assert!(h.query_by_role_and_label(Role::Button, "Hold to unlock").is_some());
    click_button(&mut h, "Keep locked");
    assert_eq!(take_command(&mut h), Some(ShieldCommand::Dismiss));
}

#[test]
fn lock_shield_focus_allowlist_and_plain_block_views() {
    let mut app = default_app();
    app.ui.shield.sync_data(Some(ShieldWindowData::Lock(lock_data(
        ShieldWindowKind::Focus,
        BlockingPresetMode::Block,
        "Deep work",
        "Deep work",
        "Slack",
        Some(HoldSeconds::Ten),
        None,
    ))));
    let mut h = harness_for(app);
    assert!(h.query_all_by_label("Deep work").count() >= 1);
    assert!(h.query_by_label(SHIELD_FOCUS_LOCKED_NOTE).is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Pause session").is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Hold to unlock").is_none());
    assert!(h.query_by_label_contains("Unlock until ").is_none());
    click_button(&mut h, "Pause session");
    assert_eq!(take_command(&mut h), Some(ShieldCommand::PauseSession));
    click_button(&mut h, "Keep locked");
    assert_eq!(take_command(&mut h), Some(ShieldCommand::Dismiss));

    let mut app = default_app();
    app.ui.shield.sync_data(Some(ShieldWindowData::Lock(lock_data(
        ShieldWindowKind::Block,
        BlockingPresetMode::Allow,
        "Deep work",
        "Protected time",
        "Slack",
        Some(HoldSeconds::Twenty),
        None,
    ))));
    let h = harness_for(app);
    assert!(h.query_all_by_label("Protected time").count() >= 1);
    assert!(h.query_by_label("Only apps in Deep work open right now.").is_some());
    assert!(h
        .query_by_label("Press and hold for 20 seconds, then tell your coach why.")
        .is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Hold to unlock").is_some());

    let mut app = default_app();
    let now_ms = app.ws.now().to_millis();
    app.ui.shield.sync_data(Some(ShieldWindowData::Lock(lock_data(
        ShieldWindowKind::Block,
        BlockingPresetMode::Block,
        "Deep work",
        "Protected time",
        "Slack",
        None,
        Some(now_ms + 45 * 60_000),
    ))));
    let h = harness_for(app);
    assert!(h.query_all_by_label("Protected time").count() >= 1);
    assert!(h.query_by_label_contains("45 minutes left").is_some());
    assert!(h.query_by_label_contains("Unlock until ").is_some());
    assert!(h.query_by_role_and_label(Role::TextInput, "What came up?").is_some());
    assert!(h.query_all_by_label("What came up?").count() >= 2);
    assert!(h.query_by_role_and_label(Role::Button, "Back").is_none());
    assert!(h.query_by_role_and_label(Role::Button, "Unlock for 5 minutes").is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Keep locked").is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Hold to unlock").is_none());
}

#[test]
fn shield_offline_view_retries_and_unlocks_locally() {
    let mut app = default_app();
    let mut data = ShieldWindowData::Lock(lock_data(
        ShieldWindowKind::Block,
        BlockingPresetMode::Block,
        "Deep work",
        "Protected time",
        "Slack",
        Some(HoldSeconds::Ten),
        None,
    ));
    if let ShieldWindowData::Lock(lock) = &mut data {
        lock.unlock_state = ShieldUnlockState::Offline;
    }
    app.ui.shield.sync_data(Some(data));
    app.ui.shield.last_command = Some(ShieldCommand::Unlock {
        reason: "Urgent".to_string(),
    });
    let mut h = harness_for(app);
    assert_eq!(h.state().ui.shield.stage, ShieldStage::Offline);
    assert!(h.query_by_label(SHIELD_COULD_NOT_UNLOCK).is_some());
    assert!(h.query_by_label(SHIELD_UNLOCK_ANYWAY_MAC).is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Try again").is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Unlock anyway").is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Keep blocking").is_some());

    click_button(&mut h, "Try again");
    assert_eq!(
        take_command(&mut h),
        Some(ShieldCommand::Unlock {
            reason: "Urgent".to_string()
        })
    );
    click_button(&mut h, "Unlock anyway");
    assert_eq!(take_command(&mut h), Some(ShieldCommand::UnlockLocal { timed: false }));
    click_button(&mut h, "Keep blocking");
    assert_eq!(take_command(&mut h), Some(ShieldCommand::Dismiss));

    let mut app = default_app();
    let mut data = ShieldWindowData::Lock(lock_data(
        ShieldWindowKind::Block,
        BlockingPresetMode::Block,
        "Deep work",
        "Protected time",
        "Slack",
        Some(HoldSeconds::Ten),
        None,
    ));
    if let ShieldWindowData::Lock(lock) = &mut data {
        lock.unlock_state = ShieldUnlockState::Failed;
    }
    app.ui.shield.sync_data(Some(data));
    let h = harness_for(app);
    assert_eq!(h.state().ui.shield.stage, ShieldStage::Offline);
}

#[test]
fn budget_shield_shows_allowance_and_unlocks_for_today_with_a_reason() {
    let mut app = default_app();
    app.ui
        .shield
        .sync_data(Some(ShieldWindowData::Budget(budget_data(None, 1800))));
    let mut h = harness_for(app);
    assert!(h.query_by_label("You’ve used your 30 minutes on Slack today").is_some());
    assert!(h.query_by_label("It opens again tomorrow.").is_some());
    assert!(h.query_by_role_and_label(Role::Button, "5 more minutes").is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Open for the rest of today").is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Got it").is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Hold to unlock").is_none());

    click_button(&mut h, "5 more minutes");
    assert_eq!(take_command(&mut h), Some(ShieldCommand::ExtendBudget));
    click_button(&mut h, "Got it");
    assert_eq!(take_command(&mut h), Some(ShieldCommand::Dismiss));

    click_button(&mut h, "Open for the rest of today");
    assert_eq!(h.state().ui.shield.stage, ShieldStage::Reason);
    h.run();
    assert!(h.query_by_role_and_label(Role::TextInput, "What came up?").is_some());
    assert!(h.query_all_by_label("What came up?").count() >= 2);
    assert!(h.query_by_label(SHIELD_BUDGET_REASON_CAPTION).is_some());
    assert!(h
        .get_by_role_and_label(Role::Button, "Open for the rest of today")
        .is_disabled());
    assert!(h.query_by_role_and_label(Role::Button, "Back").is_none());
    assert!(h.query_by_role_and_label(Role::Button, "Keep blocking").is_some());
    focus_and_replace(&mut h, "What came up?", "Work");
    h.run();
    click_button(&mut h, "Open for the rest of today");
    assert_eq!(
        take_command(&mut h),
        Some(ShieldCommand::UnlockBudgetToday {
            reason: "Work".to_string()
        })
    );
    click_button(&mut h, "Keep blocking");
    assert_eq!(take_command(&mut h), Some(ShieldCommand::Dismiss));
}

#[test]
fn budget_shield_with_hold_requires_the_hold_and_offers_back_from_reason() {
    let mut app = default_app();
    app.ui
        .shield
        .sync_data(Some(ShieldWindowData::Budget(budget_data(Some(HoldSeconds::Ten), 600))));
    let mut h = harness_for(app);
    assert!(h.query_by_label("You’ve used your 10 minutes on Slack today").is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Hold to unlock").is_some());
    assert!(h.query_by_label("Press and hold for 10 seconds.").is_some());
    assert!(h
        .query_by_role_and_label(Role::Button, "Open for the rest of today")
        .is_none());
    h.state_mut().ui.shield.stage = ShieldStage::Reason;
    h.run();
    assert!(h.query_by_role_and_label(Role::Button, "Back").is_some());
    assert!(h.query_by_role_and_label(Role::Button, "Keep blocking").is_some());
    click_button(&mut h, "Back");
    assert_eq!(h.state().ui.shield.stage, ShieldStage::Locked);
    h.run();
    assert!(h.query_by_role_and_label(Role::Button, "Hold to unlock").is_some());
}

#[test]
fn shield_uses_its_own_theme_and_renders_on_the_light_theme() {
    let mut app = default_app();
    app.ui.dark = false;
    let mut data = ShieldWindowData::Lock(lock_data(
        ShieldWindowKind::Block,
        BlockingPresetMode::Block,
        "Deep work",
        "Protected time",
        "Slack",
        Some(HoldSeconds::Ten),
        None,
    ));
    if let ShieldWindowData::Lock(lock) = &mut data {
        lock.theme = DesktopTheme::Light;
    }
    app.ui.shield.sync_data(Some(data));
    let h = harness_for(app);
    assert!(h.query_all_by_label("Protected time").count() >= 1);
    assert!(h.query_by_role_and_label(Role::Button, "Hold to unlock").is_some());
    assert!(h.state().ui.shield.requested_height >= 140.0);
    let _ = WebsiteStatus::default();
}
