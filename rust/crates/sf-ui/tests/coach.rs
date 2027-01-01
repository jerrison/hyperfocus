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

#[test]
fn later_on_welcome_then_continue_opens_the_first_question() {
    let mut h = harness_for(default_app());
    click(&mut h, "Coach");
    click(&mut h, "Start kickoff");
    click(&mut h, "Later");
    assert_eq!(sf_core::get_coach_kickoff(&h.state().ws.store).unwrap().status, sf_core::CoachKickoffStatus::Later);
    click_last_button(&mut h, "Continue kickoff");
    assert!(h.query_by_label("Finish setup").is_none(), "a kickoff never started must not offer Finish setup");
    click_first(&mut h, "Start");
    focus_and_replace(&mut h, "Answer", "Ship the calendar");
    click_first(&mut h, "Answer");
    let kickoff = sf_core::get_coach_kickoff(&h.state().ws.store).unwrap();
    assert_eq!(kickoff.step, 2);
}

#[test]
fn later_during_a_question_resumes_where_it_left_off() {
    let mut h = harness_for(default_app());
    click(&mut h, "Coach");
    click(&mut h, "Start kickoff");
    click(&mut h, "Start");
    click(&mut h, "Later");
    click_last_button(&mut h, "Continue kickoff");
    click_first(&mut h, "Start");
    focus_and_replace(&mut h, "Answer", "Ship the calendar");
    click_first(&mut h, "Answer");
    let kickoff = sf_core::get_coach_kickoff(&h.state().ws.store).unwrap();
    assert_eq!(kickoff.status, sf_core::CoachKickoffStatus::InProgress);
    assert_eq!(kickoff.step, 2);
}

#[test]
fn memory_drafts_stay_with_their_question() {
    let mut h = harness_for(default_app());
    h.state_mut().ui.settings.open_tab(SettingsTab::Coach);
    h.run();
    focus_and_replace(&mut h, "When do you focus best?", "Early morning");
    let drain = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "What drains your energy?");
    assert_eq!(drain.value(), Some(String::new()));
    focus_and_replace(&mut h, "What drains your energy?", "Meetings");
    h.get_all_by_role_and_label(egui::accesskit::Role::Button, "Save answer").nth(1).expect("energy drain save").click();
    h.run();
    let memory = sf_core::list_coach_memory(&h.state().ws.store).unwrap();
    assert!(memory.iter().any(|e| e.question_key.as_deref() == Some("energyDrain") && e.text == "Meetings"));
    assert!(memory.iter().all(|e| !(e.question_key.as_deref() == Some("focusTime") && e.text == "Meetings")));
}

#[test]
fn report_dialogs_block_shortcuts() {
    let mut h = harness_for(default_app());
    h.state_mut().ui.coach.report_open = true;
    assert!(h.state().ui.is_modal_open());
    h.state_mut().ui.coach.report_open = false;
    h.state_mut().ui.coach.report_id = Some("abc".into());
    assert!(h.state().ui.is_modal_open());
}

#[test]
fn braindump_link_opens_the_braindump_editor() {
    let mut app = default_app();
    app.handle_deep_link("superfocus://braindump?text=Call%20Mom");
    assert_eq!(app.ui.route, Route::Journal);
}

#[test]
fn quick_add_link_opens_quick_capture() {
    let mut app = default_app();
    app.handle_deep_link("superfocus://quick-add");
    assert!(app.ui.focus.spotlight.open);
    assert_eq!(app.ui.focus.spotlight.mode, sf_core::SpotlightMode::Task);
}

#[test]
fn habit_link_toggles_only_today() {
    let today = "2026-03-10";
    let mut app = fixed_app(today);
    let yesterday = "2026-03-09";
    let mut habit = sf_core::create_task(sf_core::CreateTaskInput { title: "Stretch".into(), is_habit: true, ..Default::default() });
    habit.completed_at = Some(sf_core::Timestamp::new(format!("{yesterday}T20:00:00.000Z")).unwrap());
    app.ws.save_task(habit.clone(), "seed");
    app.handle_deep_link(&format!("superfocus://habit/{}", habit.id));
    let after = app.ws.task(habit.id).unwrap().clone();
    assert!(after.completion_dates.contains(&sf_core::DateKey::new(today).unwrap()), "today must be checked");
}

#[test]
fn coach_send_does_not_block_the_ui_on_a_slow_provider() {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut buffer = [0u8; 8192];
        let _ = stream.read(&mut buffer).unwrap();
        std::thread::sleep(std::time::Duration::from_secs(3));
        let body = r#"{"choices":[{"message":{"content":"From the model"}}]}"#;
        let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    });
    let mut app = default_app();
    let mut settings = app.ws.app_settings.clone();
    settings.coach.provider = sf_core::CoachProviderSettings {
        mode: sf_core::CoachProviderMode::OpenAiCompatible,
        base_url: format!("http://127.0.0.1:{port}/v1/"),
        model: "coach-model".into(),
        api_key: String::new(),
    };
    app.ws.save_app_settings(settings);
    let mut h = harness_for(app);
    click(&mut h, "Coach");
    let started = std::time::Instant::now();
    h.get_by_role_and_label(egui::accesskit::Role::Button, "How's my week going?").click();
    h.step();
    assert!(started.elapsed() < std::time::Duration::from_millis(1500), "the UI must not wait for the provider");
    server.join().unwrap();
    for _ in 0..200 {
        h.step();
        if h.state().coach_pending.is_none() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    assert!(h.state().coach_pending.is_none(), "the background reply must be collected");
    assert!(h.query_by_label_contains("From the model").is_some());
}

#[test]
fn late_provider_reply_does_not_switch_conversations() {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut buffer = [0u8; 8192];
        let _ = stream.read(&mut buffer).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(600));
        let body = r#"{"choices":[{"message":{"content":"From the model"}}]}"#;
        let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    });
    let mut app = default_app();
    let mut settings = app.ws.app_settings.clone();
    settings.coach.provider = sf_core::CoachProviderSettings {
        mode: sf_core::CoachProviderMode::OpenAiCompatible,
        base_url: format!("http://127.0.0.1:{port}/v1/"),
        model: "coach-model".into(),
        api_key: String::new(),
    };
    app.ws.save_app_settings(settings);
    let mut h = harness_for(app);
    click(&mut h, "Coach");
    h.get_by_role_and_label(egui::accesskit::Role::Button, "How's my week going?").click();
    h.step();
    assert!(h.state().coach_pending.is_some(), "the send must be running in the background");
    h.get_by_role_and_label(egui::accesskit::Role::Button, "New conversation").click();
    h.step();
    assert!(h.state().ui.coach.selected_thread.is_none());
    server.join().unwrap();
    for _ in 0..200 {
        h.step();
        if h.state().coach_pending.is_none() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    assert!(h.state().coach_pending.is_none(), "the background reply must be collected");
    assert!(h.state().ui.coach.selected_thread.is_none(), "a late reply must not pull the user back to its conversation");
}
