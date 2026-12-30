mod common;

use common::*;
use eframe::egui::Key;
use egui_kittest::kittest::Queryable;
use sf_core::GoalKind;
use sf_ui::state::Route;

#[test]
fn navigation_rail_routes_and_inline_goal_add() {
    let mut h = harness_for(default_app());
    assert_eq!(h.state().ui.route, Route::Calendar);
    click(&mut h, "Toolkit");
    assert_eq!(h.state().ui.route, Route::Toolkit);
    assert!(h.query_by_label_contains("Extensions, loops and integrations").is_some());
    click(&mut h, "Journal");
    assert_eq!(h.state().ui.route, Route::Journal);
    assert!(h.query_by_label("New journal entry").is_some());
    click(&mut h, "Tasks");
    assert_eq!(h.state().ui.route, Route::Tasks);
    assert!(h.query_by_label("Show completed").is_some());
    click(&mut h, "Season");
    assert_eq!(h.state().ui.route, Route::Season);
    assert!(h.query_by_label("Day 2 of 90").is_some());
    click(&mut h, "Day");
    assert_eq!(h.state().ui.route, Route::Calendar);

    // Collapse / expand navigation.
    click(&mut h, "Collapse navigation");
    assert!(h.state().ui.rail_collapsed);
    assert!(h.query_by_label("Expand navigation").is_some());
    click(&mut h, "Expand navigation");
    assert!(!h.state().ui.rail_collapsed);

    // Group collapse.
    click(&mut h, "Season goals");
    assert!(h.state().ui.rail_season_collapsed);
    assert!(h.query_by_label("Get parents' OK for a limited PMT trial").is_none());
    click(&mut h, "Season goals");
    assert!(!h.state().ui.rail_season_collapsed);
    assert!(h.query_by_label("Get parents' OK for a limited PMT trial").is_some());
    click(&mut h, "Support areas");
    assert!(h.state().ui.rail_support_collapsed);
    assert!(h.query_by_label("Health & Habits").is_none());
    click(&mut h, "Support areas");
    assert!(h.query_by_label("Health & Habits").is_some());

    // Rail goal toggles the calendar goal filter.
    let health = h.state().ws.goals.iter().find(|g| g.name == "Health & Habits").cloned().unwrap();
    click(&mut h, "Health & Habits");
    assert_eq!(h.state().ui.selected_goal_id, Some(health.id));
    assert_eq!(h.state().ui.route, Route::Calendar);
    assert!(h.query_by_label("Clear filter").is_some());
    click(&mut h, "Health & Habits");
    assert!(h.state().ui.selected_goal_id.is_none());

    // Inline add goal via Enter.
    click(&mut h, "New goal");
    let input = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "New goal");
    input.focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "New goal").type_text("Inline season goal");
    h.run();
    press(&mut h, Key::Enter);
    let created = h.state().ws.goals.iter().find(|g| g.name == "Inline season goal").cloned().expect("inline goal");
    assert_eq!(created.kind, GoalKind::Season);
    assert!(h.state().ui.adding_goal_kind.is_none());
    assert!(h.state().ui.toast.as_ref().is_some_and(|toast| toast.text.contains("Inline season goal")));

    // Inline add support area cancelled via Escape.
    let goals_before = h.state().ws.goals.len();
    click(&mut h, "New support area");
    let input = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "New support area");
    input.focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "New support area").type_text("Should not exist");
    h.run();
    press(&mut h, Key::Escape);
    assert!(h.state().ui.adding_goal_kind.is_none());
    assert_eq!(h.state().ws.goals.len(), goals_before);

    // Settings icon button opens the settings dialog on the Blocking tab.
    click(&mut h, "Settings");
    assert!(h.state().ui.settings.open);
    assert_eq!(h.state().ui.settings.tab, sf_ui::state::SettingsTab::Blocking);
    assert!(h.query_by_label("Distraction Blocking").is_some());
}

#[test]
fn user_menu_theme_toggle_and_placeholders() {
    let mut h = harness_for(default_app());
    assert!(h.state().ui.dark);
    click(&mut h, "Menu — Friend");
    assert!(h.query_by_label("Brain dump").is_some());
    assert!(h.query_by_label("Import tasks").is_some());
    assert!(h.query_by_label("Switch to light theme").is_some());
    click(&mut h, "Switch to light theme");
    assert!(!h.state().ui.dark);
    click(&mut h, "Menu — Friend");
    assert!(h.query_by_label("Switch to dark theme").is_some());
    click(&mut h, "Switch to dark theme");
    assert!(h.state().ui.dark);

    click(&mut h, "Menu — Friend");
    click(&mut h, "Brain dump");
    assert_eq!(h.state().ui.route, Route::Journal);
    assert!(h.state().ui.journal.braindump_open);
    assert!(h.query_by_label("Brain dump text").is_some());

    click(&mut h, "Menu — Friend");
    click(&mut h, "Import tasks");
    assert!(h.state().ui.toast.as_ref().is_some_and(|toast| toast.text.contains("Import tasks")));

    click(&mut h, "Menu — Friend");
    click(&mut h, "Replay walkthrough");
    assert!(h.state().ui.toast.as_ref().is_some_and(|toast| toast.text.contains("Walkthrough")));

    click(&mut h, "Menu — Friend");
    click_last_button(&mut h, "Settings");
    assert!(h.state().ui.settings.open);
    assert_eq!(h.state().ui.settings.tab, sf_ui::state::SettingsTab::Blocking);
    click(&mut h, "Close settings");
    assert!(!h.state().ui.settings.open);

    click(&mut h, "Menu — Friend");
    click(&mut h, "Keyboard shortcuts");
    assert!(h.state().ui.shortcuts_help_open);
    assert!(h.query_by_label("Keyboard shortcuts").is_some());
    assert!(h.query_by_label("Navigation").is_some());
    assert!(h.query_by_label("Calendar").is_some());
    click(&mut h, "Replay walkthrough");
    assert!(h.state().ui.toast.as_ref().is_some_and(|toast| toast.text.contains("Walkthrough")));
    click(&mut h, "Close");
    assert!(!h.state().ui.shortcuts_help_open);
}

#[test]
fn top_bar_popovers() {
    let mut h = harness_for(default_app());
    // Focus score popover.
    click(&mut h, "Focus score");
    assert!(h.query_by_label("33%").is_some());
    assert!(h.query_by_label_contains("1 task completed").is_some());
    assert!(h.query_by_label_contains("remaining").is_some());
    click(&mut h, "Focus score");
    assert!(h.query_by_label("33%").is_none());

    // Mobile popover.
    click(&mut h, "Download mobile app");
    assert!(h.query_by_label("iPhone").is_some());
    click(&mut h, "iPhone");
    assert!(h.state().ui.toast.as_ref().is_some_and(|toast| toast.text.contains("GTD-276")));
    click(&mut h, "Download mobile app");
    click(&mut h, "Android");
    assert!(h.state().ui.toast.as_ref().is_some_and(|toast| toast.text.contains("GTD-278")));

    // Help popover.
    click(&mut h, "Help us improve");
    for label in ["Replay walkthrough", "Keyboard shortcuts", "Request a feature", "Report a bug", "Ask a question"] {
        assert!(h.query_by_label(label).is_some(), "missing help item {label}");
    }
    click(&mut h, "Request a feature");
    assert!(h.state().ui.toast.as_ref().is_some_and(|toast| toast.text.contains("feedback stays local")));
    click(&mut h, "Help us improve");
    click(&mut h, "Report a bug");
    assert!(h.state().ui.toast.as_ref().is_some_and(|toast| toast.text.contains("feedback stays local")));
    click(&mut h, "Help us improve");
    click(&mut h, "Ask a question");
    assert!(h.state().ui.toast.as_ref().is_some_and(|toast| toast.text.contains("feedback stays local")));
    click(&mut h, "Help us improve");
    click(&mut h, "Keyboard shortcuts");
    assert!(h.state().ui.shortcuts_help_open);
    click(&mut h, "Close");
    assert!(!h.state().ui.shortcuts_help_open);

    // Top bar Kick off opens the Season plan flow.
    click(&mut h, "Kick off your Season");
    assert_eq!(h.state().ui.route, Route::Season);
    assert_eq!(h.state().ui.season_flow, Some(sf_ui::state::SeasonFlow::Plan));
    click(&mut h, "Exit season planning");
    assert_eq!(h.state().ui.season_flow, None);

    // Coach bar on the calendar shows a toast.
    click(&mut h, "Day");
    click(&mut h, "Chat with Coach /");
    assert!(h.state().ui.toast.as_ref().is_some_and(|toast| toast.text.contains("Chat with Coach")));
}

#[test]
fn toast_dismisses_and_esc_clears() {
    let mut h = harness_for(default_app());
    click(&mut h, "Day");
    click(&mut h, "Chat with Coach /");
    assert!(h.state().ui.toast.is_some());
    assert!(h.query_by_label("Chat with Coach lands in a later Rust slice.").is_some());
    press(&mut h, Key::Escape);
    assert!(h.state().ui.toast.is_some());
    // Toast auto-dismisses after its time passes.
    let toast = h.state().ui.toast.clone().unwrap();
    h.state_mut().ui.toast.as_mut().unwrap().until = toast.until - 1000.0;
    h.run();
    assert!(h.state().ui.toast.is_none());
}

#[test]
fn live_today_refreshes_the_workspace_date_at_midnight() {
    let mut app = fixed_app("1999-01-01");
    assert_eq!(app.ws.today.as_str(), "1999-01-01");
    app = app.with_live_today();
    let h = harness_for(app);
    let real_today = sf_core::today_key();
    assert_eq!(h.state().ws.today, real_today);
    assert_eq!(h.state().ui.current_date, real_today);
}
