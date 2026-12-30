mod common;

use common::*;
use eframe::egui::Key;
use egui_kittest::kittest::Queryable;
use sf_core::{
    ChimePhase, ChimeStyle, DesktopCommand, DesktopStatus, FocusAssessmentRating, FocusSessionStatus,
    MusicStationId, ReminderWindowData, SpotlightMode, SummaryOwner,
};
use sf_ui::audio::{AudioBackend, MusicOutput};
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct AudioLog {
    music: Vec<MusicOutput>,
    chimes: Vec<(ChimeStyle, ChimePhase)>,
}

struct RecordingAudio(Arc<Mutex<AudioLog>>);

impl AudioBackend for RecordingAudio {
    fn set_music(&mut self, output: &MusicOutput) {
        self.0.lock().unwrap().music.push(output.clone());
    }
    fn play_chime(&mut self, style: ChimeStyle, phase: ChimePhase) {
        self.0.lock().unwrap().chimes.push((style, phase));
    }
}

fn app_with_audio() -> (sf_ui::SfApp, Arc<Mutex<AudioLog>>) {
    let log = Arc::new(Mutex::new(AudioLog::default()));
    let app = default_app().with_audio(Box::new(RecordingAudio(log.clone())));
    (app, log)
}

fn click_first_button(h: &mut egui_kittest::Harness<'_, sf_ui::SfApp>, label: &str) {
    let node = h
        .get_all_by_role_and_label(egui::accesskit::Role::Button, label)
        .next()
        .expect("button node");
    node.click();
    h.run();
}

#[test]
fn focus_page_shows_stats_history_and_settings() {
    let mut h = harness_for(default_app());
    click(&mut h, "Focus");
    assert_eq!(h.state().ui.route, sf_ui::state::Route::Focus);
    assert!(h.query_by_role_and_label(egui::accesskit::Role::Button, "Focus").is_some());
    assert!(h.query_by_label("Start focus").is_some());
    assert!(h.query_by_label("Focus history").is_some());
    assert!(h.query_by_label("Finished today").is_some());
    assert!(h.query_all_by_label("50m").count() >= 1);
    assert!(h.query_by_label("Pomodoro").is_some());
    assert!(h.query_by_label("Music").is_some());
    assert!(h.query_by_label("Focus quality").is_none());
    assert!(h
        .query_by_label("Start a focus session, keep a break rhythm, and review your focus quality.")
        .is_some());
    // Today's finished session appears in history.
    assert!(h.query_by_label_contains("Draft the season plan").is_some());
    assert!(h.query_by_label_contains("1 session").is_some());
    assert!(h.query_by_label("No finished sessions yet today.").is_none());
    // Settings toggles persist to the workspace.
    let focus_section = h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Update block times after focus");
    focus_section.click();
    h.run();
    assert!(!h.state().ws.focus_settings.update_block_times);
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Show floating timer when focus starts")
        .click();
    h.run();
    assert!(!h.state().ws.focus_settings.auto_show_widget);
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Block reminders").click();
    h.run();
    assert!(!h.state().ws.reminder_settings.enabled);
    // Pomodoro presets.
    click(&mut h, "50 / 10");
    assert!(h.state().ws.focus_settings.pomodoro.enabled);
    assert_eq!(h.state().ws.focus_settings.pomodoro.work_minutes, 50);
    assert_eq!(h.state().ws.focus_settings.pomodoro.break_minutes, 10);
    click(&mut h, "Off");
    assert!(!h.state().ws.focus_settings.pomodoro.enabled);
    // Reminder lead dropdown.
    pick_dropdown(&mut h, "Reminder lead time: 2 minutes before", "5 minutes before");
    assert_eq!(h.state().ws.reminder_settings.lead_seconds, 300);
}

#[test]
fn focus_page_music_controls_update_settings_and_audio() {
    let (app, log) = app_with_audio();
    let mut h = harness_for(app);
    click(&mut h, "Focus");
    click(&mut h, "Lo-fi beats");
    let music = h.state().ws.music_settings.clone();
    assert_eq!(music.station, Some(MusicStationId::Lofi));
    assert_eq!(music.track.as_deref(), Some("dusty"));
    assert!(music.playing);
    assert_eq!(log.lock().unwrap().music.last().unwrap().station, Some(MusicStationId::Lofi));
    assert!(log.lock().unwrap().music.last().unwrap().playing);
    // Mute.
    click(&mut h, "Mute music");
    assert!(!h.state().ws.music_settings.playing);
    assert!(!log.lock().unwrap().music.last().unwrap().playing);
    click(&mut h, "Play music");
    assert!(h.state().ws.music_settings.playing);
    // Track selection.
    pick_dropdown(&mut h, "Track: Dusty", "Jazzhop");
    assert_eq!(h.state().ws.music_settings.track.as_deref(), Some("jazzhop"));
    // Chime style.
    pick_dropdown(&mut h, "Chime style: Chime", "Bowl");
    assert_eq!(h.state().ws.focus_settings.chime_style, ChimeStyle::Bowl);
    // Turn off.
    click(&mut h, "Turn off");
    assert_eq!(h.state().ws.music_settings.station, None);
    assert!(!h.state().ws.music_settings.playing);
    assert_eq!(log.lock().unwrap().music.last().unwrap().station, None);
    // Volume command persists.
    h.state_mut().focus_command(DesktopCommand::SetMusicVolume { volume: 65 });
    h.run();
    assert_eq!(h.state().ws.music_settings.volume, 65);
    assert_eq!(log.lock().unwrap().music.last().unwrap().volume, 65);
}

#[test]
fn starts_focus_from_focus_page_pauses_resumes_and_finishes_with_summary() {
    let mut h = harness_for(default_app());
    click(&mut h, "Focus");
    click(&mut h, "Start focus on Configuring GitHub Copilot and Stripe tax settings");
    let snapshot = h.state().ui.focus.snapshot.clone();
    assert_eq!(snapshot.status, DesktopStatus::Active);
    assert_eq!(
        snapshot.current_task.as_ref().map(|task| task.title.as_str()),
        Some("Configuring GitHub Copilot and Stripe tax settings")
    );
    assert!(h.state().ui.focus.floating.visible, "floating timer auto-shows");
    assert!(h.query_by_label("Focusing").is_some());
    // Pause from the focus bar.
    click_first_button(&mut h, "Pause focus");
    assert_eq!(h.state().ui.focus.snapshot.status, DesktopStatus::Paused);
    assert!(h.query_all_by_label("Paused").count() >= 1);
    // Resume via the bar button (labelled Resume).
    click_first_button(&mut h, "Resume");
    assert_eq!(h.state().ui.focus.snapshot.status, DesktopStatus::Active);
    // Finish opens the summary modal.
    click_first_button(&mut h, "Finish focus");
    let snapshot = h.state().ui.focus.snapshot.clone();
    assert_eq!(snapshot.status, DesktopStatus::Idle);
    let summary = snapshot.summary.clone().expect("summary");
    assert_eq!(summary.label, "Configuring GitHub Copilot and Stripe tax settings");
    assert_eq!(snapshot.summary_owner, Some(SummaryOwner::Main));
    assert!(h.query_all_by_label("Focus session complete").count() >= 1);
    assert!(h.query_by_label("Focus quality").is_some());
    let summary_id = summary.session_id;

    // Mark task finished.
    click(&mut h, "Yes");
    let task = h
        .state()
        .ws
        .tasks
        .iter()
        .find(|task| task.title == "Configuring GitHub Copilot and Stripe tax settings")
        .cloned()
        .unwrap();
    assert!(task.completed_at.is_some());
    assert_eq!(h.state().ui.focus.snapshot.summary.as_ref().unwrap().task_finished, Some(true));

    // Energy + reflection.
    click(&mut h, "Energizing");
    let node = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Reflection");
    node.focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Reflection").type_text("Great flow");
    h.run();
    click_first_button(&mut h, "Submit");
    assert!(h.query_by_label("Reflection saved.").is_some());
    let ended = h.state().ws.focus_sessions.iter().find(|session| session.id == summary_id).cloned().unwrap();
    assert_eq!(ended.reflection.as_deref(), Some("Great flow"));
    assert_eq!(ended.energy_rating, Some(sf_core::EnergyRating::Energizing));

    // Assessment.
    click(&mut h, "Well assessed");
    assert!(h.query_by_label("Thanks for the feedback.").is_some());
    click(&mut h, "Poorly assessed");
    let node = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "What did we get wrong?");
    node.focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "What did we get wrong?")
        .type_text("I was reading the whole time");
    h.run();
    let submits: Vec<_> = h
        .get_all_by_role_and_label(egui::accesskit::Role::Button, "Submit")
        .collect();
    submits.last().unwrap().click();
    h.run();
    assert!(h
        .query_by_label("Thanks, we'll use this to assess your next session better.")
        .is_some());
    let ended = h.state().ws.focus_sessions.iter().find(|session| session.id == summary_id).cloned().unwrap();
    assert_eq!(ended.assessment.as_ref().map(|a| a.rating), Some(FocusAssessmentRating::Down));
    assert_eq!(
        ended.assessment.as_ref().and_then(|a| a.feedback.as_deref()),
        Some("I was reading the whole time")
    );

    // Close the summary.
    click(&mut h, "Close");
    assert!(h.query_by_label("Focus session complete").is_none());
    assert!(h.state().ui.focus.summary_draft.is_none());
    assert_eq!(h.state().ws.desktop_settings.summary_owner, None);
    // Finished session shows up in history.
    assert!(h.query_by_label_contains("sessions ·").is_some());
    assert!(h.query_by_label("No finished sessions yet today.").is_none());
}

#[test]
fn summary_can_start_the_next_block() {
    let mut h = harness_for(default_app());
    click(&mut h, "Focus");
    click(&mut h, "Start focus on lunch");
    assert_eq!(h.state().ui.focus.snapshot.status, DesktopStatus::Active);
    click_first_button(&mut h, "Finish focus");
    assert!(h.query_by_label("Focus session complete").is_some());
    // Next block from today's remaining schedule.
    let next = h
        .get_all_by_label_contains("Dinner at Aziza (4 people)")
        .next()
        .expect("next block");
    next.click();
    h.run();
    let snapshot = h.state().ui.focus.snapshot.clone();
    assert_eq!(snapshot.status, DesktopStatus::Active);
    assert_eq!(
        snapshot.current_task.as_ref().map(|task| task.title.as_str()),
        Some("Dinner at Aziza (4 people)")
    );
    assert_eq!(snapshot.summary, None);
    assert_eq!(h.state().ws.desktop_settings.summary_owner, None);
}

#[test]
fn pomodoro_break_auto_starts_and_chimes() {
    let log = Arc::new(Mutex::new(AudioLog::default()));
    let (app, clock) = fixed_app_with_clock(TODAY);
    let app = app.with_audio(Box::new(RecordingAudio(log.clone())));
    let mut h = harness_for(app);
    click(&mut h, "Focus");
    click(&mut h, "25 / 5");
    click(&mut h, "Start focus on lunch");
    let session = h.state().ws.open_focus_session().unwrap();
    assert_eq!(session.pomodoro.map(|p| p.work_minutes), Some(25));
    // Advance the test clock to the end of the work phase.
    clock.advance_secs(25 * 60);
    h.run();
    let session = h.state().ws.open_focus_session().unwrap();
    assert_eq!(session.status, FocusSessionStatus::Paused);
    assert_eq!(session.pauses.len(), 1);
    assert_eq!(session.pauses[0].reason, sf_core::FocusPauseReason::Break);
    assert_eq!(h.state().ui.focus.snapshot.status, DesktopStatus::Paused);
    assert_eq!(h.state().ui.focus.snapshot.pomodoro.map(|p| p.phase), Some(sf_core::PomodoroPhase::Break));
    assert!(log.lock().unwrap().chimes.contains(&(ChimeStyle::Chime, ChimePhase::FocusEnd)));
    assert!(h.query_all_by_label("Skip break").count() >= 1);
    // Break end chimes once when the break finishes.
    clock.advance_secs(5 * 60);
    h.run();
    assert!(log.lock().unwrap().chimes.contains(&(ChimeStyle::Chime, ChimePhase::BreakEnd)));
    let chime_count = log.lock().unwrap().chimes.len();
    h.run();
    assert_eq!(log.lock().unwrap().chimes.len(), chime_count, "break chime fires once");
    // Resume label reflects the overtime phase after the break ends.
    assert!(h.query_all_by_label("Back to focus").count() >= 1);
    click_first_button(&mut h, "Back to focus");
    assert_eq!(h.state().ui.focus.snapshot.status, DesktopStatus::Active);
}

#[test]
fn global_shortcuts_open_spotlight_modes_and_toggle_widget() {
    let mut h = harness_for(default_app());
    press_cmd_shift(&mut h, Key::A);
    assert!(h.state().ui.focus.spotlight.open);
    assert_eq!(h.state().ui.focus.spotlight.mode, SpotlightMode::Task);
    assert!(h.query_by_label("Quick schedule").is_some());
    press(&mut h, Key::Escape);
    assert!(!h.state().ui.focus.spotlight.open);

    press_cmd_shift(&mut h, Key::J);
    assert_eq!(h.state().ui.focus.spotlight.mode, SpotlightMode::Journal);
    assert!(h.query_by_label("Journal note").is_some());
    press_cmd_shift(&mut h, Key::C);
    assert_eq!(h.state().ui.focus.spotlight.mode, SpotlightMode::Coach);
    assert!(h.query_by_role_and_label(egui::accesskit::Role::TextInput, "Ask Coach").is_some());
    press_cmd_shift(&mut h, Key::S);
    assert!(!h.state().ui.focus.spotlight.open);

    press_cmd_shift(&mut h, Key::F);
    assert!(h.state().ui.focus.floating.visible);
    press_cmd_shift(&mut h, Key::F);
    assert!(!h.state().ui.focus.floating.visible);
}

#[test]
fn spotlight_adds_task_and_schedules_block() {
    let mut h = harness_for(default_app());
    press_cmd_shift(&mut h, Key::A);
    let input = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Quick schedule");
    input.focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Quick schedule")
        .type_text("Deep work tomorrow at 2pm for 90m");
    h.run();
    assert!(h.query_by_label("Add task").is_some());
    assert!(h.query_by_label("Open in Superfocus").is_some());
    press(&mut h, Key::Enter);
    assert!(!h.state().ui.focus.spotlight.open);
    let task = h
        .state()
        .ws
        .tasks
        .iter()
        .find(|task| task.title == "Deep work")
        .cloned()
        .expect("task created");
    assert_eq!(task.estimated_minutes, Some(90));
    assert_eq!(task.planned_for.as_ref().map(|d| d.as_str()), Some("2026-12-30"));
    let block = h
        .state()
        .ws
        .blocks
        .iter()
        .find(|block| block.task_id == Some(task.id))
        .cloned()
        .expect("block created");
    assert_eq!(sf_core::date_key_of_timestamp(&block.start_time).as_str(), "2026-12-30");
    assert_eq!(sf_core::date_key_of_timestamp(&block.end_time).as_str(), "2026-12-30");
    assert!(h.state().ui.toast.as_ref().is_some_and(|toast| toast.text.contains("Deep work")));

    // The new task shows up as an open task on the Focus page.
    click(&mut h, "Focus");
    assert!(h.query_by_label("Start focus on Deep work").is_some());
}

#[test]
fn spotlight_open_in_superfocus_selects_the_new_block() {
    let mut h = harness_for(default_app());
    press_cmd_shift(&mut h, Key::A);
    let input = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Quick schedule");
    input.focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Quick schedule")
        .type_text("Plan sprint today at 4pm for 45m");
    h.run();
    click(&mut h, "Open in Superfocus");
    assert!(!h.state().ui.focus.spotlight.open);
    assert_eq!(h.state().ui.route, sf_ui::state::Route::Calendar);
    assert!(h.state().ui.selected_block_id.is_some());
    let task = h.state().ws.tasks.iter().find(|task| task.title == "Plan sprint").cloned().unwrap();
    assert_eq!(task.estimated_minutes, Some(45));
}

#[test]
fn spotlight_goal_suggestions_and_journal_and_coach() {
    let mut h = harness_for(default_app());
    press_cmd_shift(&mut h, Key::A);
    let input = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Quick schedule");
    input.focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Quick schedule")
        .type_text("Review #fina");
    h.run();
    // Suggestion for Finance & Admin appears (rail + suggestion + preview).
    assert!(h.query_all_by_label("Finance & Admin").count() >= 2);
    press(&mut h, Key::Enter);
    assert_eq!(h.state().ui.focus.spotlight.input, "Review #finance-&-admin");
    assert!(h.state().ui.focus.spotlight.open);
    // Submitting the task resolves the goal.
    press(&mut h, Key::Enter);
    assert!(!h.state().ui.focus.spotlight.open);
    let task = h.state().ws.tasks.iter().find(|task| task.title == "Review").cloned().expect("task");
    let finance = h.state().ws.goals.iter().find(|goal| goal.name == "Finance & Admin").unwrap();
    assert_eq!(task.goal_id, Some(finance.id));

    // Journal mode adds a journal entry.
    press_cmd_shift(&mut h, Key::J);
    let note = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Journal note");
    note.focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Journal note")
        .type_text("Brain dump from spotlight");
    h.run();
    click(&mut h, "Add note");
    assert!(!h.state().ui.focus.spotlight.open);
    assert!(h
        .state()
        .ws
        .journal_entries
        .iter()
        .any(|entry| entry.body == "Brain dump from spotlight"));
    assert_eq!(h.state().ui.focus.spotlight.coach_handoff, None);

    // Coach mode stores a handoff prompt.
    press_cmd_shift(&mut h, Key::C);
    let coach = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Ask Coach");
    coach.focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Ask Coach")
        .type_text("How should I plan tomorrow?");
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::Button, "Ask Coach").click();
    h.run();
    assert!(!h.state().ui.focus.spotlight.open);
    assert_eq!(
        h.state().ui.focus.spotlight.coach_handoff.as_deref(),
        Some("How should I plan tomorrow?")
    );
    assert!(h
        .state()
        .ui
        .toast
        .as_ref()
        .is_some_and(|toast| toast.text.contains("How should I plan tomorrow?")));
}

#[test]
fn floating_timer_bubble_expands_with_subtasks_notes_and_station_menu() {
    let (app, clock) = fixed_app_with_clock(TODAY);
    let mut h = harness_for(app);
    click(&mut h, "Focus");
    click(&mut h, "Start focus on Configuring GitHub Copilot and Stripe tax settings");
    assert!(h.state().ui.focus.floating.visible);
    assert!(h.state().ui.focus.floating.mini);
    assert!(h.query_by_label("Expand floating timer").is_some());
    // Bubble shows the clock; expand it.
    click(&mut h, "Expand floating timer");
    assert!(h.state().ui.focus.floating.hover_expanded);
    assert!(h.query_by_label("Keep expanded").is_some());
    assert!(h.query_by_label("Minimise to bubble").is_none());
    assert!(h.query_by_label("Finish").is_some());
    // Expand the details section.
    click(&mut h, "Expand");
    assert!(h.state().ui.focus.floating.expanded);
    // Existing subtasks show up.
    assert!(h.query_by_label("Enable Copilot billing").is_some());
    assert!(h.query_by_label("Add Stripe tax rates").is_some());
    // Add a subtask.
    let input = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Add subtask");
    input.focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Add subtask")
        .type_text("Verify invoices");
    h.run();
    press(&mut h, Key::Enter);
    let task = h
        .state()
        .ws
        .tasks
        .iter()
        .find(|task| task.title == "Configuring GitHub Copilot and Stripe tax settings")
        .cloned()
        .unwrap();
    assert!(h.state().ws.subtasks.iter().any(|subtask| subtask.task_id == task.id && subtask.title == "Verify invoices"));
    // Toggle a subtask.
    let toggle = h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Toggle subtask Enable Copilot billing");
    toggle.click();
    h.run();
    assert!(h
        .state()
        .ws
        .subtasks
        .iter()
        .find(|subtask| subtask.title == "Enable Copilot billing")
        .unwrap()
        .completed_at
        .is_some());
    // Notes are debounced, then flushed after the pause.
    let notes = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Notes");
    notes.focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Notes").type_text("Check the tax table");
    h.run();
    let task = h.state().ws.task(task.id).unwrap().clone();
    assert_eq!(task.notes, "", "notes are not saved per keystroke");
    clock.advance_secs(1);
    h.run();
    let task = h.state().ws.task(task.id).unwrap().clone();
    assert_eq!(task.notes, "Check the tax table");
    // Typing again and moving focus flushes immediately.
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Notes").focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Notes").type_text(" — done");
    h.run();
    assert_eq!(h.state().ws.task(task.id).unwrap().notes, "Check the tax table");
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Add subtask").focus();
    h.run();
    assert_eq!(h.state().ws.task(task.id).unwrap().notes, "Check the tax table — done");
    // Collapse details.
    click(&mut h, "Collapse");
    assert!(!h.state().ui.focus.floating.expanded);
    // Station menu toggles from the music button context click.
    let music_button = h
        .get_all_by_role_and_label(egui::accesskit::Role::Button, "Play music")
        .last()
        .expect("music button")
        .raw_bounds()
        .expect("bounds");
    let pos = eframe::egui::pos2((music_button.x0 + music_button.x1) as f32 / 2.0, (music_button.y0 + music_button.y1) as f32 / 2.0);
    right_click_at(&mut h, pos);
    assert!(h.state().ui.focus.floating.station_menu_open);
    click_last_button(&mut h, "Ambient");
    assert_eq!(h.state().ws.music_settings.station, Some(MusicStationId::Ambient));
    assert!(!h.state().ui.focus.floating.station_menu_open);
    // Leave mini mode, then minimise back to the bubble.
    click(&mut h, "Keep expanded");
    assert!(!h.state().ui.focus.floating.mini);
    assert!(h.query_by_label("Minimise to bubble").is_some());
    click(&mut h, "Minimise to bubble");
    assert!(h.state().ui.focus.floating.mini);
    assert!(!h.state().ui.focus.floating.hover_expanded);
    assert!(h.query_by_label("Expand floating timer").is_some());
}

#[test]
fn floating_timer_finish_shows_summary_in_the_widget() {
    let mut h = harness_for(default_app());
    click(&mut h, "Focus");
    click(&mut h, "Start focus on lunch");
    click(&mut h, "Expand floating timer");
    click(&mut h, "Finish");
    let snapshot = h.state().ui.focus.snapshot.clone();
    assert_eq!(snapshot.status, DesktopStatus::Idle);
    assert_eq!(snapshot.summary_owner, Some(SummaryOwner::Widget));
    assert!(snapshot.summary.is_some());
    // Main modal is hidden because the widget owns the summary.
    assert!(h.query_by_label("Focus session complete").is_some(), "widget shows the compact summary");
    // Dismiss from the compact summary.
    let closes: Vec<_> = h
        .get_all_by_role_and_label(egui::accesskit::Role::Button, "Close")
        .collect();
    closes.first().expect("close button").click();
    h.run();
    assert!(h.state().ui.focus.snapshot.summary.is_none());
    assert!(h.state().ui.focus.summary_draft.is_none());
}

#[test]
fn reminder_window_shows_block_reminder_and_dismisses() {
    let (app, clock) = fixed_app_with_clock(TODAY);
    let mut app = app;
    let today = app.ws.today.clone();
    let block = app.ws.create_block(sf_core::block_editing::create_block(
        sf_core::block_editing::CreateBlockInput {
            title: "Review PR".to_string(),
            date_key: today.clone(),
            start_minutes: 10.0 * 60.0 + 2.0,
            end_minutes: 10.0 * 60.0 + 32.0,
            ..Default::default()
        },
    ));
    let second = app.ws.create_block(sf_core::block_editing::create_block(
        sf_core::block_editing::CreateBlockInput {
            title: "Call bank".to_string(),
            date_key: today.clone(),
            start_minutes: 10.0 * 60.0 + 4.0,
            end_minutes: 10.0 * 60.0 + 20.0,
            ..Default::default()
        },
    ));
    let mut h = harness_for(app);
    let reminder = h.state().ui.focus.reminder.current.clone().expect("reminder");
    match &reminder {
        ReminderWindowData::Block(data) => {
            assert_eq!(data.block_id, block.id);
            assert_eq!(data.title, "Review PR");
            assert_eq!(data.lead_seconds, 120);
            assert!(!data.session_running);
        }
        _ => panic!("expected block reminder"),
    }
    assert!(h.query_by_label("Review PR").is_some());
    assert!(h.query_by_label_contains("Starts in 2:00").is_some());
    assert!(h.query_by_label("Start focus").is_some());
    // Start focus from the reminder.
    click(&mut h, "Start focus");
    let snapshot = h.state().ui.focus.snapshot.clone();
    assert_eq!(snapshot.status, DesktopStatus::Active);
    assert_eq!(snapshot.current_task.as_ref().map(|task| task.title.as_str()), Some("Review PR"));
    assert!(h.state().ui.focus.reminder.current.is_none());

    // Two minutes later the next block reminder appears; the CTA is hidden while a session runs.
    clock.advance_secs(180);
    h.run();
    match h.state().ui.focus.reminder.current.clone() {
        Some(ReminderWindowData::Block(data)) => {
            assert_eq!(data.block_id, second.id);
            assert_eq!(data.title, "Call bank");
            assert!(data.session_running);
        }
        other => panic!("expected second block reminder, got {other:?}"),
    }
    assert!(h.query_by_label("Call bank").is_some());
    assert!(h.query_by_label("Start focus").is_none());

    // Finish the session and dismiss the summary; the reminder stays until dismissed.
    click_first_button(&mut h, "Finish focus");
    click(&mut h, "Close");
    h.run();
    match h.state().ui.focus.reminder.current.clone() {
        Some(ReminderWindowData::Block(data)) => assert_eq!(data.block_id, second.id),
        other => panic!("expected second block reminder, got {other:?}"),
    }
    click(&mut h, "Dismiss");
    assert!(h.state().ui.focus.reminder.current.is_none());
    assert!(h
        .state()
        .ws
        .reminder_settings
        .dismissed
        .keys
        .iter()
        .any(|key| key.starts_with(&second.id.to_string())));
    h.run();
    assert!(h.state().ui.focus.reminder.current.is_none(), "dismissed reminder stays hidden");
}

#[test]
fn reminder_window_shows_notices_and_opens_them() {
    let mut app = default_app();
    let notice = app.ws.add_notice(
        sf_core::NoticeType::CoachReminder,
        "Coach reminder",
        "Review your week",
        Some("/focus"),
        None,
    );
    let mut h = harness_for(app);
    match h.state().ui.focus.reminder.current.clone() {
        Some(ReminderWindowData::Notice(data)) => {
            assert_eq!(data.id, notice.id);
            assert_eq!(data.title, "Coach reminder");
            assert_eq!(data.cta_label.as_deref(), Some("Open"));
        }
        other => panic!("expected notice reminder, got {other:?}"),
    }
    assert!(h.query_by_label("Coach reminder").is_some());
    assert!(h.query_by_label("Review your week").is_some());
    click(&mut h, "Open");
    assert!(h.state().ui.focus.reminder.current.is_none());
    assert_eq!(h.state().ui.route, sf_ui::state::Route::Focus);
    assert!(h.state().ws.notices.iter().find(|item| item.id == notice.id).unwrap().read_at.is_some());
}

#[test]
fn spotlight_tab_cycles_modes_and_esc_closes() {
    let mut h = harness_for(default_app());
    press_cmd_shift(&mut h, Key::A);
    assert_eq!(h.state().ui.focus.spotlight.mode, SpotlightMode::Task);
    press(&mut h, Key::Tab);
    assert_eq!(h.state().ui.focus.spotlight.mode, SpotlightMode::Journal);
    press(&mut h, Key::Tab);
    assert_eq!(h.state().ui.focus.spotlight.mode, SpotlightMode::Coach);
    press(&mut h, Key::Tab);
    assert_eq!(h.state().ui.focus.spotlight.mode, SpotlightMode::Task);
    press(&mut h, Key::Escape);
    assert!(!h.state().ui.focus.spotlight.open);
}

#[test]
fn floating_timer_idle_state_starts_focus_from_the_list() {
    let mut h = harness_for(default_app());
    press_cmd_shift(&mut h, Key::F);
    assert!(h.state().ui.focus.floating.visible);
    assert!(h.query_by_label("Nothing in focus").is_some());
    // Remaining blocks and planned tasks are listed; start one.
    assert!(h.query_all_by_label_contains("Dinner at Aziza").count() >= 1);
    click_first_button(&mut h, "Dinner at Aziza (4 people)  6:15 PM");
    let snapshot = h.state().ui.focus.snapshot.clone();
    assert_eq!(snapshot.status, DesktopStatus::Active);
    assert_eq!(
        snapshot.current_task.as_ref().map(|task| task.title.as_str()),
        Some("Dinner at Aziza (4 people)")
    );
    assert!(h.state().ui.focus.floating.visible);
}

#[test]
fn calendar_block_detail_and_right_panel_show_the_running_session() {
    let mut h = harness_for(default_app());
    click(&mut h, "Day");
    click(&mut h, "lunch, 11:15 - 12:30");
    assert!(h.query_by_label("Block detail").is_some());
    click(&mut h, "Start focus");
    let snapshot = h.state().ui.focus.snapshot.clone();
    assert_eq!(snapshot.status, DesktopStatus::Active);
    assert_eq!(snapshot.current_task.as_ref().map(|task| task.title.as_str()), Some("lunch"));
    assert!(h.query_by_label("Focusing").is_some());
    assert!(h.query_by_label("Focus quality").is_some());
    assert!(h.query_by_label_contains("Today · 50m focused").is_some());
    // The focus bar exposes the session title and controls.
    assert!(h.query_by_role_and_label(egui::accesskit::Role::Button, "Open lunch").is_some());
}

#[test]
fn reminder_notice_dismiss_marks_it_read() {
    let mut app = default_app();
    let notice = app.ws.add_notice(
        sf_core::NoticeType::System,
        "Heads up",
        "Budget almost used",
        Some("/focus"),
        None,
    );
    let mut h = harness_for(app);
    assert!(h.query_by_label("Heads up").is_some());
    assert!(h.query_by_label("Budget almost used").is_some());
    click(&mut h, "Dismiss");
    assert!(h.state().ui.focus.reminder.current.is_none());
    let stored = h.state().ws.notices.iter().find(|item| item.id == notice.id).cloned().unwrap();
    assert!(stored.read_at.is_some());
}

#[test]
fn spotlight_handles_non_ascii_queries_and_leading_single_digit_time() {
    let mut h = harness_for(default_app());
    press_cmd_shift(&mut h, Key::A);
    let input = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Quick schedule");
    input.focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Quick schedule")
        .type_text("Café planning 写报告 at 2pm");
    h.run();
    assert!(h.query_by_label("Café planning 写报告").is_some());
    focus_and_replace(&mut h, "Quick schedule", "9:30 standup");
    assert!(h.query_by_label("standup").is_some());
}

struct SharedAdapter(Arc<sf_core::MemoryStorageAdapter>);

impl sf_core::StorageAdapter for SharedAdapter {
    fn get(&self, collection: sf_core::CollectionName, id: &str) -> sf_core::Result<Option<serde_json::Value>> {
        self.0.get(collection, id)
    }
    fn put(&self, collection: sf_core::CollectionName, id: &str, value: &serde_json::Value) -> sf_core::Result<()> {
        self.0.put(collection, id, value)
    }
    fn delete(&self, collection: sf_core::CollectionName, id: &str) -> sf_core::Result<()> {
        self.0.delete(collection, id)
    }
    fn list(&self, collection: sf_core::CollectionName) -> sf_core::Result<Vec<serde_json::Value>> {
        self.0.list(collection)
    }
    fn clear(&self, collection: sf_core::CollectionName) -> sf_core::Result<()> {
        self.0.clear(collection)
    }
}

#[test]
fn summary_owner_clears_and_pending_summary_restores_on_restart() {
    use sf_core::{create_local_store, seed_sample_data, Clock, DateKey, MemoryStorageAdapter, Workspace};
    use sf_ui::SfApp;
    use std::str::FromStr;
    let clock = sf_core::TestClock::at_local_date(&DateKey::from_str(TODAY).unwrap(), 18, 0);
    let shared = Arc::new(MemoryStorageAdapter::new());
    let store = create_local_store(SharedAdapter(shared.clone()));
    seed_sample_data(&store, &clock.today(), &clock.now()).expect("seed");
    let ws = Workspace::open_at(store, Arc::new(clock.clone())).expect("workspace");
    let mut app = SfApp::new(ws);
    let task_id = app
        .ws
        .tasks
        .iter()
        .find(|task| task.title == "Configuring GitHub Copilot and Stripe tax settings")
        .unwrap()
        .id;
    app.start_focus_task(task_id);
    app.focus_command(DesktopCommand::Finish { origin: None });
    let summary_id = app.ui.focus.summary_session.expect("summary session");
    assert_eq!(app.ws.desktop_settings.summary_owner, Some(SummaryOwner::Main));
    // Restart against the same store: the undismissed summary comes back.
    let store = create_local_store(SharedAdapter(shared.clone()));
    let ws = Workspace::open_at(store, Arc::new(clock.clone())).expect("workspace");
    let mut h = harness_for(SfApp::new(ws));
    assert_eq!(h.state().ui.focus.summary_session, Some(summary_id));
    assert!(h.query_by_label("Focus session complete").is_some());
    click(&mut h, "Close");
    assert_eq!(h.state().ws.desktop_settings.summary_owner, None);
    // A dismissed summary does not come back on the next restart.
    let store = create_local_store(SharedAdapter(shared));
    let ws = Workspace::open_at(store, Arc::new(clock)).expect("workspace");
    let mut h = harness_for(SfApp::new(ws));
    assert_eq!(h.state().ui.focus.summary_session, None);
    assert!(h.query_by_label("Focus session complete").is_none());
}

#[test]
fn notice_window_lingers_ten_minutes_then_shows_the_next_notice() {
    let (mut app, clock) = fixed_app_with_clock(TODAY);
    let first = app
        .ws
        .add_notice(sf_core::NoticeType::System, "First notice", "Body one", Some("/focus"), None);
    clock.advance_secs(1);
    let second = app
        .ws
        .add_notice(sf_core::NoticeType::System, "Second notice", "Body two", Some("/journal"), None);
    let mut h = harness_for(app);
    assert!(h.query_by_label("First notice").is_some());
    assert!(h.query_by_label("Second notice").is_none());
    clock.advance_secs(9 * 60);
    h.run();
    assert!(h.query_by_label("First notice").is_some(), "notice lingers for ten minutes");
    clock.advance_secs(61);
    h.run();
    assert!(h.query_by_label("First notice").is_none());
    assert!(h.query_by_label("Second notice").is_some());
    click(&mut h, "Open");
    assert_eq!(h.state().ui.route, sf_ui::state::Route::Journal);
    let stored = h.state().ws.notices.iter().find(|item| item.id == second.id).unwrap();
    assert!(stored.read_at.is_some());
    let first = h.state().ws.notices.iter().find(|item| item.id == first.id).unwrap();
    assert!(first.read_at.is_none(), "lingering out does not mark a notice read");
    assert!(h.state().ui.focus.reminder.current.is_none());
}

#[test]
fn floating_timer_setting_toggle_updates_an_open_window() {
    let mut h = harness_for(default_app());
    click(&mut h, "Focus");
    click(&mut h, "Start focus on lunch");
    assert!(h.state().ui.focus.floating.mini);
    assert!(h.query_by_label("Expand floating timer").is_some());
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Minimise floating timer to bubble")
        .click();
    h.run();
    assert!(!h.state().ui.focus.floating.mini);
    assert!(h.query_by_label("Minimise to bubble").is_some());
    assert!(h.query_by_label("Expand floating timer").is_none());
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Minimise floating timer to bubble")
        .click();
    h.run();
    assert!(h.state().ui.focus.floating.mini);
    assert!(h.query_by_label("Expand floating timer").is_some());
}

#[test]
fn dismissing_a_notice_does_not_show_the_main_window() {
    let mut app = default_app();
    app.ws.add_notice(
        sf_core::NoticeType::System,
        "Heads up",
        "Body",
        Some("/focus"),
        None,
    );
    let mut h = harness_for(app);
    press_cmd_shift(&mut h, Key::A);
    assert!(h.state().ui.focus.spotlight.open);
    click_last_button(&mut h, "Dismiss");
    assert!(h.state().ui.focus.reminder.current.is_none());
    assert!(h.state().ui.focus.spotlight.open, "dismissing a notice must not focus the main window");
    assert_eq!(h.state().ui.route, sf_ui::state::Route::Calendar);
}

#[test]
fn floating_notes_do_not_carry_between_unlinked_blocks() {
    let (app, clock) = fixed_app_with_clock(TODAY);
    let mut h = harness_for(app);
    click(&mut h, "Focus");
    click(&mut h, "Start focus on lunch");
    click(&mut h, "Expand floating timer");
    click(&mut h, "Expand");
    let notes = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Notes");
    notes.focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Notes")
        .type_text("Lunch notes");
    h.run();
    clock.advance_secs(1);
    h.run();
    let lunch = h.state().ws.blocks.iter().find(|block| block.title == "lunch").unwrap().clone();
    assert_eq!(lunch.notes, "Lunch notes");
    // Finish the lunch session and dismiss the summary.
    click_first_button(&mut h, "Finish focus");
    click(&mut h, "Close");
    // Start a second block that also has no linked task.
    click(&mut h, "Start focus on Dinner at Aziza (4 people)");
    click(&mut h, "Expand floating timer");
    click(&mut h, "Expand");
    let notes = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Notes");
    assert_eq!(notes.value().unwrap_or_default(), "", "editor starts empty for a new unlinked block");
}
