mod common;

use common::*;
use egui_kittest::kittest::Queryable;
use sf_ui::state::{Route, SettingsTab};

fn click_first(h: &mut egui_kittest::Harness<'_, sf_ui::SfApp>, label: &str) {
    let node = h
        .get_all_by_role_and_label(egui::accesskit::Role::Button, label)
        .next()
        .expect("button node");
    node.click();
    h.run();
}

#[test]
fn coach_screen_chats_and_records_a_thread() {
    let mut h = harness_for(default_app());
    click(&mut h, "Coach");
    assert_eq!(h.state().ui.route, Route::Coach);
    assert!(h.query_by_label("New conversation").is_some());
    click(&mut h, "How's my week going?");
    assert!(h.state().ui.coach.selected_thread.is_some());
    assert!(h.query_by_label_contains("Local coach").is_some());
}

#[test]
fn coach_kickoff_runs_to_completion() {
    let mut h = harness_for(default_app());
    click(&mut h, "Coach");
    click(&mut h, "Start kickoff");
    assert!(h.state().ui.coach.kickoff_open);
    click(&mut h, "Start");
    focus_and_replace(&mut h, "Answer", "Ship the calendar");
    click(&mut h, "Answer");
    focus_and_replace(&mut h, "Answer", "Early morning");
    click(&mut h, "Answer");
    click(&mut h, "Continue");
    click(&mut h, "Finish setup");
    assert!(!h.state().ui.coach.kickoff_open);
    let kickoff = sf_core::get_coach_kickoff(&h.state().ws.store).unwrap();
    assert_eq!(kickoff.status, sf_core::CoachKickoffStatus::Completed);
}

#[test]
fn coach_report_paste_and_action_item() {
    let mut h = harness_for(default_app());
    click(&mut h, "Coach");
    click(&mut h, "New report");
    focus_and_replace(&mut h, "Report title", "Weekly check-in");
    focus_and_replace(&mut h, "Report text", "We shipped the importer. Action: write tests for the parser. Next step: review the diff.");
    click(&mut h, "Analyze");
    assert!(h.state().ui.coach.report_id.is_some());
    assert!(h.get_all_by_label("Weekly check-in").next().is_some());
    if h.get_all_by_role_and_label(egui::accesskit::Role::Button, "Add as task").next().is_some() {
        click_first(&mut h, "Add as task");
        assert!(h.query_by_label_contains("to your tasks").is_some());
    }
}

#[test]
fn compass_dialog_runs_assessment_and_applies_recommendation() {
    let mut h = harness_for(default_app());
    click(&mut h, "Coach");
    click(&mut h, "Open Compass");
    assert!(h.state().ui.coach.compass_open);
    assert!(h.query_by_label("Energy insights").is_some());
    click(&mut h, "Run assessment");
    let latest = sf_core::latest_compass_assessment(&h.state().ws.store).unwrap();
    assert!(latest.is_some());
    if h.get_all_by_role_and_label(egui::accesskit::Role::Button, "Apply").next().is_some() {
        click_first(&mut h, "Apply");
    }
    if h.get_all_by_role_and_label(egui::accesskit::Role::Button, "Dismiss").next().is_some() {
        click_first(&mut h, "Dismiss");
    }
}

#[test]
fn coach_settings_tab_edits_memory_and_provider() {
    let mut h = harness_for(default_app());
    h.state_mut().ui.settings.open_tab(SettingsTab::Coach);
    h.run();
    assert_eq!(h.state().ui.settings.tab, SettingsTab::Coach);
    assert!(h.query_by_label("AI provider").is_some());
    focus_and_replace(&mut h, "New memory", "I write in the morning");
    click(&mut h, "Add");
    let memory = sf_core::list_coach_memory(&h.state().ws.store).unwrap();
    assert!(memory.iter().any(|entry| entry.text == "I write in the morning"));
    click(&mut h, "OpenAI-compatible");
    assert_eq!(h.state().ws.app_settings.coach.provider.mode, sf_core::CoachProviderMode::OpenAiCompatible);
}

#[test]
fn deep_link_routes_to_coach_report_and_braindump() {
    let mut app = default_app();
    app.handle_deep_link("superfocus://report/abc");
    assert_eq!(app.ui.route, Route::Coach);
    assert_eq!(app.ui.coach.report_id.as_deref(), Some("abc"));
    app.handle_deep_link("superfocus://braindump?text=Call%20Mom");
    assert!(app.ui.journal.braindump_open);
    assert_eq!(app.ui.journal.braindump_text, "Call Mom");
    app.handle_deep_link("https://example.com");
    assert!(app.ui.journal.braindump_open);
}
