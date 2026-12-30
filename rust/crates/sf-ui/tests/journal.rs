mod common;

use common::*;
use egui_kittest::kittest::Queryable;
use sf_core::{
    create_journal_entry, CreateJournalEntryInput, JournalAttachmentKind, JournalEntryFormat,
    JournalEntryKind, JournalImportFile,
};
use sf_ui::journal::JournalHost;
use std::collections::VecDeque;
use std::rc::Rc;
use std::cell::RefCell;

#[derive(Default)]
struct FakeJournalHost {
    imports: VecDeque<JournalImportFile>,
    photos: VecDeque<JournalImportFile>,
    voice: Option<JournalImportFile>,
    exports: Vec<(String, String)>,
    played: Rc<RefCell<Vec<String>>>,
    recording: Rc<RefCell<bool>>,
}

impl JournalHost for FakeJournalHost {
    fn choose_import_files(&mut self) -> Vec<JournalImportFile> {
        self.imports.drain(..).collect()
    }

    fn choose_photo_files(&mut self) -> Vec<JournalImportFile> {
        self.photos.drain(..).collect()
    }

    fn choose_voice_file(&mut self) -> Option<JournalImportFile> {
        self.voice.clone()
    }

    fn save_journal_export(&mut self, file_name: &str, contents: &str) -> Option<String> {
        self.exports.push((file_name.to_string(), contents.to_string()));
        Some("journal.json".to_string())
    }

    fn start_voice_recording(&mut self) -> Result<(), String> {
        *self.recording.borrow_mut() = true;
        Ok(())
    }

    fn stop_voice_recording(&mut self) -> Result<Option<(JournalImportFile, u64)>, String> {
        *self.recording.borrow_mut() = false;
        Ok(self.voice.clone().map(|file| (file, 4200)))
    }

    fn play_voice_note(&mut self, attachment: &sf_core::JournalAttachment) -> Result<(), String> {
        self.played.borrow_mut().push(attachment.id.clone());
        Ok(())
    }
}

fn png() -> Vec<u8> {
    let image = image::RgbaImage::from_pixel(2, 2, image::Rgba([40, 120, 200, 255]));
    let mut cursor = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image)
        .write_to(&mut cursor, image::ImageFormat::Png)
        .unwrap();
    cursor.into_inner()
}

fn click_step(h: &mut egui_kittest::Harness<'_, sf_ui::SfApp>, label: &str) {
    h.get_by_label(label).click();
    h.step();
    h.step();
}

fn wav() -> Vec<u8> {
    let mut bytes = b"RIFF".to_vec();
    bytes.extend(36u32.to_le_bytes());
    bytes.extend(b"WAVEfmt ");
    bytes.extend(16u32.to_le_bytes());
    bytes.extend(1u16.to_le_bytes());
    bytes.extend(1u16.to_le_bytes());
    bytes.extend(48_000u32.to_le_bytes());
    bytes.extend(96_000u32.to_le_bytes());
    bytes.extend(2u16.to_le_bytes());
    bytes.extend(16u16.to_le_bytes());
    bytes.extend(b"data");
    bytes.extend(0u32.to_le_bytes());
    bytes
}

#[test]
fn gtd_283_quick_notes_persist_and_search_filters_the_list() {
    let mut h = harness_for(default_app());
    click(&mut h, "Journal");
    focus_and_replace(&mut h, "Quick note", "A small win before lunch");
    click(&mut h, "Quick note");
    assert!(h
        .state()
        .ws
        .journal_entries
        .iter()
        .any(|entry| entry.body == "A small win before lunch" && entry.kind == JournalEntryKind::Note));
    assert!(h.state().ui.journal.quick_note.is_empty());
    focus_and_replace(&mut h, "Search journal", "small win");
    assert!(h.query_by_label("A small win before lunch").is_some());
    focus_and_replace(&mut h, "Search journal", "no matching words");
    assert!(h.query_by_label("No entries match your filters.").is_some());
}

#[test]
fn gtd_330_composer_saves_markdown_photos_and_voice_notes() {
    let mut host = FakeJournalHost::default();
    host.photos.push_back(JournalImportFile { name: "desk.png".to_string(), bytes: png() });
    host.voice = Some(JournalImportFile { name: "voice-note.wav".to_string(), bytes: wav() });
    let played = host.played.clone();
    let app = default_app().with_journal_host(Box::new(host));
    let mut h = harness_for(app);
    click(&mut h, "Journal");
    focus_and_replace(&mut h, "Journal entry", "**Shipped** the journal slice");
    click(&mut h, "Add photo");
    click_step(&mut h, "Start recording");
    assert!(h.state().ui.journal.recording);
    click_step(&mut h, "Stop recording");
    assert!(!h.state().ui.journal.recording);
    assert_eq!(h.state().ui.journal.composer.attachments.len(), 2);
    click(&mut h, "Add note");
    let entry = h
        .state()
        .ws
        .journal_entries
        .iter()
        .find(|entry| entry.body == "**Shipped** the journal slice")
        .expect("saved composer entry");
    assert_eq!(entry.attachments.len(), 2);
    assert_eq!(entry.attachments[0].kind, JournalAttachmentKind::Photo);
    assert_eq!(entry.attachments[1].kind, JournalAttachmentKind::Voice);
    assert_eq!(entry.attachments[1].duration_ms, Some(4200));
    assert!(h
        .state()
        .ws
        .store
        .journal_entries
        .list()
        .unwrap()
        .iter()
        .any(|stored| stored.id == entry.id));
    let voice_id = entry.attachments[1].id.clone();
    click(&mut h, "Play voice note");
    assert_eq!(played.borrow().as_slice(), &[voice_id]);
}

#[test]
fn gtd_283_braindump_drafts_become_real_tasks() {
    let mut h = harness_for(default_app());
    click(&mut h, "Journal");
    click(&mut h, "Brain dump");
    focus_and_replace(&mut h, "Brain dump text", "Write the Rust importer for 45 min tomorrow #backtest");
    assert!(h.get_by_label("Save to Journal").is_disabled());
    click(&mut h, "Parse tasks");
    assert_eq!(h.state().ui.journal.braindump_drafts.len(), 1);
    assert_eq!(h.state().ui.journal.braindump_drafts[0].estimated_minutes, Some(45));
    click(&mut h, "Create tasks");
    let task = h
        .state()
        .ws
        .tasks
        .iter()
        .find(|task| task.title == "Write the Rust importer")
        .expect("created task");
    assert_eq!(task.estimated_minutes, Some(45));
    assert_eq!(task.deadline.as_ref().unwrap().as_str(), "2026-12-30");
    assert!(!h.state().ui.journal.braindump_open);
}

#[test]
fn gtd_330_braindump_voice_notes_save_to_journal_without_creating_tasks() {
    let mut host = FakeJournalHost::default();
    host.voice = Some(JournalImportFile { name: "voice-note.wav".to_string(), bytes: wav() });
    let app = default_app().with_journal_host(Box::new(host));
    let mut h = harness_for(app);
    click(&mut h, "Journal");
    click(&mut h, "Brain dump");
    click_step(&mut h, "Start braindump recording");
    click_step(&mut h, "Stop braindump recording");
    assert_eq!(h.state().ui.journal.braindump_attachments.len(), 1);
    click(&mut h, "Save to Journal");
    assert!(h.state().ws.journal_entries.iter().any(|entry| {
        entry.attachments.len() == 1 && entry.attachments[0].kind == JournalAttachmentKind::Voice
    }));
    assert!(h.state().ui.journal.braindump_attachments.is_empty());
}

#[test]
fn gtd_330_create_tasks_preserves_braindump_media_in_the_journal() {
    let mut host = FakeJournalHost::default();
    host.voice = Some(JournalImportFile { name: "voice-note.wav".to_string(), bytes: wav() });
    let app = default_app().with_journal_host(Box::new(host));
    let mut h = harness_for(app);
    click(&mut h, "Journal");
    click(&mut h, "Brain dump");
    focus_and_replace(&mut h, "Brain dump text", "Call Sam tomorrow");
    click_step(&mut h, "Start braindump recording");
    click_step(&mut h, "Stop braindump recording");
    click(&mut h, "Parse tasks");
    click(&mut h, "Create tasks");

    assert!(h.state().ws.tasks.iter().any(|task| task.title == "Call Sam"));
    let entry = h
        .state()
        .ws
        .journal_entries
        .iter()
        .find(|entry| entry.title.as_deref() == Some("Brain dump"))
        .expect("brain-dump media must be persisted before creating tasks");
    assert_eq!(entry.body, "Call Sam tomorrow");
    assert_eq!(entry.format, JournalEntryFormat::Plain);
    assert_eq!(entry.attachments.len(), 1);
    assert_eq!(entry.attachments[0].kind, JournalAttachmentKind::Voice);
}

#[test]
fn gtd_330_leaving_journal_stops_the_microphone() {
    let mut host = FakeJournalHost::default();
    host.voice = Some(JournalImportFile { name: "voice-note.wav".to_string(), bytes: wav() });
    let recording = host.recording.clone();
    let app = default_app().with_journal_host(Box::new(host));
    let mut h = harness_for(app);
    click(&mut h, "Journal");
    click_step(&mut h, "Start recording");
    assert!(*recording.borrow());

    click_step(&mut h, "Tasks");
    assert!(!h.state().ui.journal.recording);
    assert!(!*recording.borrow(), "the native input stream must stop with the Journal route");
}

#[test]
fn gtd_330_idle_recording_schedules_repaints_and_stops_at_two_minutes() {
    let mut host = FakeJournalHost::default();
    host.voice = Some(JournalImportFile { name: "voice-note.wav".to_string(), bytes: wav() });
    let recording = host.recording.clone();
    let app = default_app().with_journal_host(Box::new(host));
    let mut h = harness_for(app);
    click(&mut h, "Journal");
    click_step(&mut h, "Start recording");
    h.step();
    assert!(
        h.ctx.repaint_causes().iter().any(|cause| cause.file.ends_with("sf-ui/src/app.rs")),
        "an idle recording must schedule its next tick"
    );

    h.state_mut().ui.journal.recording_started -= 121.0;
    h.step();
    assert!(!h.state().ui.journal.recording);
    assert!(!*recording.borrow());
}

#[test]
fn gtd_283_braindump_respects_goal_preference_and_invalidates_stale_drafts() {
    let mut app = default_app();
    app.ws.app_settings.time.auto_assign_goals = false;
    let mut h = harness_for(app);
    click(&mut h, "Journal");
    click(&mut h, "Brain dump");
    focus_and_replace(&mut h, "Brain dump text", "Backtest PMT strategy v4");
    click(&mut h, "Parse tasks");
    assert_eq!(h.state().ui.journal.braindump_drafts.len(), 1);
    assert_eq!(h.state().ui.journal.braindump_drafts[0].goal_name.as_deref(), Some("Inbox"));
    pick_dropdown(&mut h, "Task goal: Inbox", "No goal");
    assert_eq!(h.state().ui.journal.braindump_drafts[0].goal_id, None);

    focus_and_replace(&mut h, "Brain dump text", "A different thought");
    assert!(h.state().ui.journal.braindump_drafts.is_empty());
}

#[test]
fn gtd_283_braindump_deadlines_are_editable() {
    let mut h = harness_for(default_app());
    click(&mut h, "Journal");
    click(&mut h, "Brain dump");
    focus_and_replace(&mut h, "Brain dump text", "Call Sam tomorrow");
    click(&mut h, "Parse tasks");
    focus_and_replace(&mut h, "Task deadline", "2027-01-05");
    click(&mut h, "Create tasks");
    let task = h.state().ws.tasks.iter().find(|task| task.title == "Call Sam").unwrap();
    assert_eq!(task.deadline.as_ref().unwrap().as_str(), "2027-01-05");
}

#[test]
fn gtd_283_invalid_braindump_deadlines_block_task_creation() {
    let mut h = harness_for(default_app());
    click(&mut h, "Journal");
    click(&mut h, "Brain dump");
    focus_and_replace(&mut h, "Brain dump text", "Call Sam");
    click(&mut h, "Parse tasks");
    focus_and_replace(&mut h, "Task deadline", "next Friday");
    click(&mut h, "Create tasks");
    assert!(!h.state().ws.tasks.iter().any(|task| task.title == "Call Sam"));
    assert!(h.state().ui.journal.braindump_open);
    assert_eq!(h.state().ui.journal.braindump_drafts.len(), 1);
}

#[test]
fn gtd_330_narrow_journal_scrolls_to_saved_entries() {
    let mut app = default_app();
    let mut input = CreateJournalEntryInput::new("Narrow journal entry");
    input.date = Some(app.ws.today.clone());
    let entry = create_journal_entry(input).unwrap();
    let entry_id = entry.id;
    assert!(app.ws.save_journal_entry(entry));
    let mut h = egui_kittest::Harness::builder()
        .with_size(egui::vec2(960.0, 640.0))
        .with_max_steps(64)
        .build_state(|ctx, app: &mut sf_ui::SfApp| app.show(ctx), app);
    h.run();
    click(&mut h, "Journal");
    h.state_mut().ui.journal.search = "Narrow journal entry".to_string();
    h.run();
    h.input_mut().events.push(egui::Event::PointerMoved(egui::pos2(600.0, 500.0)));
    for _ in 0..6 {
        h.input_mut().events.push(egui::Event::MouseWheel {
            unit: egui::MouseWheelUnit::Point,
            delta: egui::vec2(0.0, -200.0),
            modifiers: egui::Modifiers::NONE,
        });
        h.step();
    }
    h.run();
    assert!(h.state().ui.journal.scroll_offset > 0.0, "the narrow journal must actually scroll");
    click(&mut h, "Edit");
    assert_eq!(h.state().ui.journal.composer.editing, Some(entry_id));
}

#[test]
fn gtd_330_composer_toolbar_formats_the_current_selection() {
    let mut h = harness_for(default_app());
    click(&mut h, "Journal");
    focus_and_replace(&mut h, "Journal entry", "hello world");
    press_cmd(&mut h, egui::Key::A);
    h.get_by_label("Bold").simulate_click();
    h.run();
    assert_eq!(h.state().ui.journal.composer.body, "**hello world**");
}

#[test]
fn gtd_330_imported_entry_kind_is_shown_and_preserved_in_the_composer() {
    let mut app = default_app();
    let mut input = CreateJournalEntryInput::new("Imported body");
    input.kind = Some(JournalEntryKind::Imported);
    let entry = create_journal_entry(input).unwrap();
    assert!(app.ws.save_journal_entry(entry));
    let mut h = harness_for(app);
    click(&mut h, "Journal");
    focus_and_replace(&mut h, "Search journal", "Imported body");
    click(&mut h, "Edit");
    assert!(h.query_by_label("Entry kind: Imported").is_some());
}

#[test]
fn gtd_330_import_dialog_previews_and_imports_without_duplicates() {
    let json = serde_json::json!({
        "entries":[{"uuid":"day-one-1","creationDate":"2026-12-01T08:15:00Z","text":"Morning pages"}]
    });
    let mut host = FakeJournalHost::default();
    host.imports.push_back(JournalImportFile::text("Day One.json", serde_json::to_string(&json).unwrap()));
    let app = default_app().with_journal_host(Box::new(host));
    let mut h = harness_for(app);
    click(&mut h, "Journal");
    click(&mut h, "Import");
    click(&mut h, "Choose files");
    assert_eq!(h.state().ui.journal.import_result.as_ref().unwrap().entries.len(), 1);
    click(&mut h, "Import entries");
    assert!(h.state().ws.journal_entries.iter().any(|entry| entry.body == "Morning pages"));
    assert!(!h.state().ui.journal.import_open);
}

#[test]
fn gtd_283_entries_can_be_edited_shown_on_calendar_and_deleted() {
    let mut h = harness_for(default_app());
    click(&mut h, "Journal");
    focus_and_replace(&mut h, "Quick note", "Edit this note");
    click(&mut h, "Quick note");
    click(&mut h, "Notes");
    focus_and_replace(&mut h, "Search journal", "Edit");
    click(&mut h, "Show on calendar");
    assert!(h.state().ws.journal_entries.iter().find(|entry| entry.body == "Edit this note").unwrap().show_on_calendar);
    click(&mut h, "Edit");
    focus_and_replace(&mut h, "Journal entry", "Edited note");
    click(&mut h, "Save changes");
    assert!(h.state().ws.journal_entries.iter().any(|entry| entry.body == "Edited note"));
    click(&mut h, "Delete");
    click(&mut h, "Confirm delete");
    assert!(h.state().ws.journal_entries.iter().all(|entry| entry.body != "Edited note"));
}
