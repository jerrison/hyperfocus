//! Journal page, rich-text composer, quick notes, brain dump and import/export.

use crate::app::SfApp;
use crate::icons::I;
use crate::state::now_secs;
use crate::theme::{Theme, W};
use crate::widgets::*;
use base64::Engine;
use eframe::egui::text::LayoutJob;
use eframe::egui::*;
use sf_core::*;
use serde_json::Value;
use std::io::Cursor;

pub trait JournalHost {
    fn choose_import_files(&mut self) -> Vec<JournalImportFile> {
        Vec::new()
    }

    fn choose_photo_files(&mut self) -> Vec<JournalImportFile> {
        Vec::new()
    }

    fn choose_voice_file(&mut self) -> Option<JournalImportFile> {
        None
    }

    fn save_journal_export(&mut self, _file_name: &str, _contents: &str) -> Option<String> {
        None
    }

    fn start_voice_recording(&mut self) -> std::result::Result<(), String> {
        Err("Voice recording is not available in this build.".to_string())
    }

    fn stop_voice_recording(
        &mut self,
    ) -> std::result::Result<Option<(JournalImportFile, u64)>, String> {
        Ok(None)
    }

    fn play_voice_note(&mut self, _attachment: &JournalAttachment) -> std::result::Result<(), String> {
        Err("Voice playback is not available in this build.".to_string())
    }
}

pub struct UnavailableJournalHost;
impl JournalHost for UnavailableJournalHost {}

fn mime_for_file(name: &str, kind: JournalAttachmentKind) -> Option<String> {
    let extension = name.rsplit('.').next()?.to_lowercase();
    let mime = match (kind, extension.as_str()) {
        (JournalAttachmentKind::Photo, "jpg" | "jpeg") => "image/jpeg",
        (JournalAttachmentKind::Photo, "png") => "image/png",
        (JournalAttachmentKind::Photo, "webp") => "image/webp",
        (JournalAttachmentKind::Photo, "gif") => "image/gif",
        (JournalAttachmentKind::Voice, "wav") => "audio/wav",
        (JournalAttachmentKind::Voice, "mp3") => "audio/mpeg",
        (JournalAttachmentKind::Voice, "m4a") => "audio/mp4",
        (JournalAttachmentKind::Voice, "webm") => "audio/webm",
        (JournalAttachmentKind::Voice, "ogg") => "audio/ogg",
        _ => return None,
    };
    Some(mime.to_string())
}

fn encode_image(image: image::DynamicImage, max_dimension: u32, quality: u8) -> Option<(Vec<u8>, String)> {
    let resized = image.resize(
        max_dimension,
        max_dimension,
        image::imageops::FilterType::Triangle,
    );
    let mut bytes = Cursor::new(Vec::new());
    let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, quality);
    resized.write_with_encoder(encoder).ok()?;
    Some((bytes.into_inner(), "image/jpeg".to_string()))
}

pub fn photo_attachment_from_bytes(
    name: &str,
    bytes: &[u8],
    now: Timestamp,
) -> std::result::Result<JournalAttachment, String> {
    const MAX_PHOTO_BYTES: usize = 8 * 1024 * 1024;
    const MAX_DATA_URL_LENGTH: usize = 1_500_000;
    if bytes.len() > MAX_PHOTO_BYTES {
        return Err("That image is too large.".to_string());
    }
    let mut mime = mime_for_file(name, JournalAttachmentKind::Photo)
        .ok_or_else(|| "Choose a JPEG, PNG, WebP or GIF image.".to_string())?;
    let mut owned = bytes.to_vec();
    if bytes.len() > 500_000 {
        let image = image::load_from_memory(bytes).map_err(|_| "Could not read that image.".to_string())?;
        let (encoded, encoded_mime) = encode_image(image, 1280, 82)
            .ok_or_else(|| "Could not process that image.".to_string())?;
        owned = encoded;
        mime = encoded_mime;
    }
    let mut data_url = format!("data:{mime};base64,{}", bytes_to_base64(&owned));
    if data_url.len() > MAX_DATA_URL_LENGTH {
        let image = image::load_from_memory(bytes).map_err(|_| "Could not read that image.".to_string())?;
        let (encoded, encoded_mime) = encode_image(image, 800, 82)
            .ok_or_else(|| "Could not process that image.".to_string())?;
        owned = encoded;
        mime = encoded_mime;
        data_url = format!("data:{mime};base64,{}", bytes_to_base64(&owned));
    }
    if data_url.len() > MAX_DATA_URL_LENGTH {
        return Err("That image is too large to save.".to_string());
    }
    Ok(JournalAttachment {
        id: uuid::Uuid::new_v4().to_string(),
        kind: JournalAttachmentKind::Photo,
        data_url,
        name: if name.is_empty() { "photo.jpg".to_string() } else { name.to_string() },
        mime_type: mime,
        duration_ms: None,
        transcript: None,
        created_at: now,
    })
}

pub fn voice_attachment_from_bytes(
    name: &str,
    bytes: &[u8],
    duration_ms: u64,
    now: Timestamp,
) -> std::result::Result<JournalAttachment, String> {
    let mime = mime_for_file(name, JournalAttachmentKind::Voice)
        .ok_or_else(|| "Choose a WAV, MP3, M4A, WebM or OGG recording.".to_string())?;
    let data_url = format!("data:{mime};base64,{}", bytes_to_base64(bytes));
    if data_url.len() > 1_500_000 {
        return Err("That recording is too large to save as a voice note.".to_string());
    }
    Ok(JournalAttachment {
        id: uuid::Uuid::new_v4().to_string(),
        kind: JournalAttachmentKind::Voice,
        data_url,
        name: if name.is_empty() { "voice-note.wav".to_string() } else { name.to_string() },
        mime_type: mime,
        duration_ms: Some(duration_ms),
        transcript: None,
        created_at: now,
    })
}

impl SfApp {
    pub fn with_journal_host(mut self, host: Box<dyn JournalHost>) -> Self {
        self.journal_host = host;
        self
    }

    pub fn add_journal_photo(&mut self, name: &str, bytes: &[u8]) -> bool {
        match photo_attachment_from_bytes(name, bytes, self.ws.now()) {
            Ok(attachment) => {
                self.ui.journal.composer.attachments.push(attachment);
                true
            }
            Err(error) => {
                self.ui.toast(error);
                false
            }
        }
    }

    pub fn add_journal_voice_note(&mut self, name: &str, bytes: &[u8], duration_ms: u64) -> bool {
        self.add_voice_note(name, bytes, duration_ms, false)
    }

    fn add_voice_note(&mut self, name: &str, bytes: &[u8], duration_ms: u64, braindump: bool) -> bool {
        match voice_attachment_from_bytes(name, bytes, duration_ms, self.ws.now()) {
            Ok(attachment) => {
                if braindump {
                    self.ui.journal.braindump_attachments.push(attachment);
                } else {
                    self.ui.journal.composer.attachments.push(attachment);
                }
                true
            }
            Err(error) => {
                self.ui.toast(error);
                false
            }
        }
    }

    pub fn add_braindump_photo(&mut self, name: &str, bytes: &[u8]) -> bool {
        match photo_attachment_from_bytes(name, bytes, self.ws.now()) {
            Ok(attachment) => {
                self.ui.journal.braindump_attachments.push(attachment);
                true
            }
            Err(error) => {
                self.ui.toast(error);
                false
            }
        }
    }

    pub fn choose_journal_import_files(&mut self) {
        let files = self.journal_host.choose_import_files();
        if files.is_empty() {
            return;
        }
        match parse_journal_import_files(&files, self.ui.journal.import_source) {
            Ok(result) => {
                self.ui.journal.import_result = Some(result);
                self.ui.journal.import_error = None;
            }
            Err(error) => {
                self.ui.journal.import_result = None;
                self.ui.journal.import_error = Some(error.to_string());
            }
        }
    }

    pub fn import_journal_preview(&mut self) {
        let Some(result) = self.ui.journal.import_result.clone() else { return; };
        match self.ws.import_journal(&result) {
            Some(imported) => {
                self.ui.toast(format!(
                    "Imported {} {} · {} skipped",
                    imported.imported,
                    if imported.imported == 1 { "entry" } else { "entries" },
                    imported.skipped
                ));
                self.ui.journal.import_open = false;
                self.ui.journal.import_result = None;
                self.ui.journal.import_error = None;
            }
            None => {
                let error = self.ws.take_error().unwrap_or_else(|| "Couldn't import that file.".to_string());
                self.ui.journal.import_error = Some(error);
            }
        }
    }

    pub fn export_journal(&mut self) {
        match export_journal_json(&self.ws.journal_entries, self.ws.now()) {
            Ok(json) => {
                let name = format!("superfocus-journal-{}.json", self.ws.today.as_str());
                if let Some(path) = self.journal_host.save_journal_export(&name, &json) {
                    self.ui.toast(format!("Exported {} entries to {path}", self.ws.journal_entries.len()));
                }
            }
            Err(error) => self.ui.toast(format!("Couldn't export the journal: {error}")),
        }
    }

    pub fn toggle_voice_recording(&mut self, braindump: bool) {
        if self.ui.journal.recording {
            let target = self.ui.journal.recording_braindump;
            match self.journal_host.stop_voice_recording() {
                Ok(Some((file, duration))) => {
                    self.ui.journal.recording = false;
                    self.add_voice_note(&file.name, &file.bytes, duration, target);
                }
                Ok(None) => {
                    self.ui.journal.recording = false;
                }
                Err(error) => {
                    self.ui.journal.recording = false;
                    self.ui.toast(error);
                }
            }
        } else {
            match self.journal_host.start_voice_recording() {
                Ok(()) => {
                    self.ui.journal.recording = true;
                    self.ui.journal.recording_braindump = braindump;
                    self.ui.journal.recording_started = now_secs();
                }
                Err(error) => self.ui.toast(error),
            }
        }
    }

    pub fn play_voice_note(&mut self, attachments: &[JournalAttachment], id: &str) {
        let Some(attachment) = attachments.iter().find(|attachment| attachment.id == id) else { return; };
        if let Err(error) = self.journal_host.play_voice_note(attachment) {
            self.ui.toast(error);
        }
    }

    pub fn save_journal_composer(&mut self) {
        if self.ui.journal.recording {
            return;
        }
        let composer = self.ui.journal.composer.clone();
        let body = composer.body.trim().to_string();
        if body.is_empty() && composer.attachments.is_empty() {
            return;
        }
        let Ok(date) = DateKey::new(composer.date.clone()) else {
            self.ui.toast("Pick a date for this entry.");
            return;
        };
        let tags = composer
            .tags
            .split(',')
            .map(str::trim)
            .filter(|tag| !tag.is_empty())
            .map(str::to_string)
            .collect::<Vec<_>>();
        let title = if composer.title.trim().is_empty() {
            None
        } else {
            Some(composer.title.trim().to_string())
        };
        let saved = if let Some(id) = composer.editing {
            let Some(existing) = self.ws.journal_entries.iter().find(|entry| entry.id == id).cloned() else {
                return;
            };
            update_journal_entry(
                &existing,
                JournalEntryPatch {
                    body: Some(body),
                    date: Some(date),
                    kind: Some(composer.kind),
                    title: Some(title),
                    format: Some(JournalEntryFormat::Markdown),
                    show_on_calendar: Some(composer.show_on_calendar),
                    tags: Some(tags),
                    attachments: Some(composer.attachments.clone()),
                },
                self.ws.now(),
            )
        } else {
            create_journal_entry(CreateJournalEntryInput {
                body,
                date: Some(date),
                kind: Some(composer.kind),
                title,
                format: Some(JournalEntryFormat::Markdown),
                show_on_calendar: Some(composer.show_on_calendar),
                tags: Some(tags),
                attachments: Some(composer.attachments.clone()),
                ..CreateJournalEntryInput::new("")
            })
        };
        match saved {
            Ok(entry) => {
                if self.ws.save_journal_entry(entry) {
                    self.ui.toast(if composer.editing.is_some() { "Entry updated" } else { "Added to your journal" });
                    self.ui.journal.composer.reset(self.ws.today.clone());
                    self.ui.journal.composer_selection = None;
                } else {
                    let error = self.ws.take_error().unwrap_or_else(|| "Couldn't save that entry.".to_string());
                    self.ui.toast(error);
                }
            }
            Err(error) => self.ui.toast(error.to_string()),
        }
    }

    pub fn add_quick_note(&mut self) {
        let body = self.ui.journal.quick_note.trim().to_string();
        if body.is_empty() {
            return;
        }
        let entry = create_journal_entry(CreateJournalEntryInput {
            body,
            date: Some(self.ws.today.clone()),
            kind: Some(JournalEntryKind::Note),
            format: Some(JournalEntryFormat::Plain),
            ..CreateJournalEntryInput::new("")
        });
        match entry {
            Ok(entry) => {
                if self.ws.save_journal_entry(entry) {
                    self.ui.journal.quick_note.clear();
                    self.ui.toast("Quick note added");
                } else {
                    let error = self.ws.take_error().unwrap_or_else(|| "Couldn't save that note.".to_string());
                    self.ui.toast(error);
                }
            }
            Err(error) => self.ui.toast(error.to_string()),
        }
    }

    pub fn edit_journal_entry(&mut self, id: JournalEntryId) {
        let Some(entry) = self.ws.journal_entries.iter().find(|entry| entry.id == id).cloned() else { return; };
        self.ui.journal.composer_selection = None;
        self.ui.journal.composer = crate::state::JournalComposerUi {
            editing: Some(id),
            title: entry.title.unwrap_or_default(),
            body: entry.body,
            date: entry.date.as_str().to_string(),
            kind: entry.kind,
            show_on_calendar: entry.show_on_calendar,
            tags: entry.tags.join(", "),
            attachments: entry.attachments,
            preview: false,
        };
    }

    pub fn parse_braindump(&mut self) {
        let result = parse_braindump(
            &self.ui.journal.braindump_text,
            ParseBraindumpInput {
                goals: &self.ws.goals,
                today_key: self.ws.today.clone(),
                auto_assign_goals: self.ws.app_settings.time.auto_assign_goals,
            },
        );
        let no_drafts = result.drafts.is_empty();
        self.ui.journal.braindump_deadlines.clear();
        self.ui.journal.braindump_drafts = result.drafts;
        if no_drafts {
            self.ui.toast(if result.had_content {
                "No tasks found. Add one thought per line."
            } else {
                "Write or paste a few thoughts first."
            });
        }
    }

    fn persist_braindump_entry(&mut self) -> bool {
        let text = self.ui.journal.braindump_text.trim().to_string();
        if text.is_empty() && self.ui.journal.braindump_attachments.is_empty() {
            return false;
        }
        let body = if text.is_empty() { "Brain dump".to_string() } else { text };
        let attachments = self.ui.journal.braindump_attachments.clone();
        let saved = if let Some(id) = self.ui.journal.braindump_saved_entry {
            let Some(existing) = self.ws.journal_entries.iter().find(|entry| entry.id == id).cloned() else {
                self.ui.toast("Couldn't find the saved brain dump.");
                return false;
            };
            update_journal_entry(
                &existing,
                JournalEntryPatch {
                    body: Some(body),
                    date: Some(self.ws.today.clone()),
                    kind: Some(JournalEntryKind::Note),
                    title: Some(Some("Brain dump".to_string())),
                    format: Some(JournalEntryFormat::Plain),
                    attachments: Some(attachments),
                    ..JournalEntryPatch::default()
                },
                self.ws.now(),
            )
        } else {
            create_journal_entry(CreateJournalEntryInput {
                body,
                date: Some(self.ws.today.clone()),
                kind: Some(JournalEntryKind::Note),
                title: Some("Brain dump".to_string()),
                format: Some(JournalEntryFormat::Plain),
                attachments: Some(attachments),
                ..CreateJournalEntryInput::new("")
            })
        };
        match saved {
            Ok(entry) => {
                if self.ws.save_journal_entry(entry.clone()) {
                    self.ui.journal.braindump_saved_entry = Some(entry.id);
                    true
                } else {
                    let error = self.ws.take_error().unwrap_or_else(|| "Couldn't save that brain dump.".to_string());
                    self.ui.toast(error);
                    false
                }
            }
            Err(error) => {
                self.ui.toast(error.to_string());
                false
            }
        }
    }

    fn reset_braindump(&mut self) {
        self.ui.journal.braindump_text.clear();
        self.ui.journal.braindump_attachments.clear();
        self.ui.journal.braindump_drafts.clear();
        self.ui.journal.braindump_deadlines.clear();
        self.ui.journal.braindump_saved_entry = None;
    }

    pub fn create_braindump_tasks(&mut self) {
        let invalid_deadline = self.ui.journal.braindump_drafts.iter().any(|draft| {
            self.ui.journal.braindump_deadlines.get(&draft.key).is_some_and(|deadline| {
                !deadline.trim().is_empty() && sf_core::DateKey::new(deadline.trim()).is_err()
            })
        });
        if invalid_deadline {
            self.ui.toast("Use YYYY-MM-DD for every task deadline.");
            return;
        }
        if (!self.ui.journal.braindump_attachments.is_empty()
            || self.ui.journal.braindump_saved_entry.is_some())
            && !self.persist_braindump_entry()
        {
            return;
        }
        let drafts = self.ui.journal.braindump_drafts.clone();
        if let Some(created) = self.ws.apply_braindump(&drafts) {
            self.ui.toast(format!("Created {} tasks", created.len()));
            self.ui.journal.braindump_open = false;
            self.reset_braindump();
        }
    }

    pub fn save_braindump_to_journal(&mut self) {
        if self.persist_braindump_entry() {
            self.ui.toast("Saved to Journal");
            self.reset_braindump();
        }
    }
}

fn source_label(source: JournalImportSource) -> &'static str {
    match source {
        JournalImportSource::DayOne => "Day One",
        JournalImportSource::AppleJournal => "Apple Journal",
        JournalImportSource::Notion => "Notion",
        JournalImportSource::Obsidian => "Obsidian",
        JournalImportSource::Daylio => "Daylio",
        JournalImportSource::Evernote => "Evernote",
        JournalImportSource::GoogleKeep => "Google Keep",
        JournalImportSource::Bear => "Bear",
        JournalImportSource::AppleNotes => "Apple Notes",
        JournalImportSource::Markdown => "Markdown",
        JournalImportSource::Superfocus => "Superfocus JSON",
        JournalImportSource::Csv => "CSV",
    }
}

fn entry_source_label(source: JournalEntrySource) -> &'static str {
    match source {
        JournalEntrySource::Local => "Local",
        JournalEntrySource::DayOne => "Day One",
        JournalEntrySource::AppleJournal => "Apple Journal",
        JournalEntrySource::Notion => "Notion",
        JournalEntrySource::Obsidian => "Obsidian",
        JournalEntrySource::Evernote => "Evernote",
        JournalEntrySource::GoogleKeep => "Google Keep",
        JournalEntrySource::Daylio => "Daylio",
        JournalEntrySource::Bear => "Bear",
        JournalEntrySource::AppleNotes => "Apple Notes",
        JournalEntrySource::Markdown => "Markdown",
        JournalEntrySource::Json => "JSON",
        JournalEntrySource::Html => "HTML",
        JournalEntrySource::Csv => "CSV",
    }
}

fn kind_label(kind: JournalEntryKind) -> &'static str {
    match kind {
        JournalEntryKind::Note => "Note",
        JournalEntryKind::Reflection => "Reflection",
        JournalEntryKind::UnlockReason => "Unlock reason",
        JournalEntryKind::Imported => "Imported",
    }
}

fn inline_layout(text: &str, t: &Theme, size: f32) -> LayoutJob {
    let mut job = LayoutJob::default();
    let mut rest = text;
    while !rest.is_empty() {
        let markers = ["**", "__", "~~", "*", "`"];
        let next = markers
            .iter()
            .filter_map(|marker| rest.find(marker).map(|index| (index, *marker)))
            .min_by_key(|(index, _)| *index);
        let Some((index, marker)) = next else {
            job.append(rest, 0.0, TextFormat::simple(font(size, W::R), t.fg));
            break;
        };
        if index > 0 {
            job.append(&rest[..index], 0.0, TextFormat::simple(font(size, W::R), t.fg));
        }
        let after = &rest[index + marker.len()..];
        let Some(end) = after.find(marker) else {
            job.append(marker, 0.0, TextFormat::simple(font(size, W::R), t.fg));
            rest = after;
            continue;
        };
        let content = &after[..end];
        let mut format = TextFormat::simple(font(size, W::R), t.fg);
        match marker {
            "**" => format.font_id = font(size, W::S),
            "__" => format.underline = Stroke::new(1.0, t.fg),
            "~~" => format.strikethrough = Stroke::new(1.0, t.fg),
            "*" => format.italics = true,
            "`" => {
                format.font_id = FontId::monospace(size - 1.0);
                format.background = t.surface2;
            }
            _ => {}
        }
        job.append(content, 0.0, format);
        rest = &after[end + marker.len()..];
    }
    job
}

fn render_markdown(ui: &mut Ui, body: &str, t: &Theme) {
    for line in body.replace("\r\n", "\n").lines() {
        if let Some(heading) = line.strip_prefix("# ") {
            ui.label(rt(heading, 20.0, W::S, t.fg));
        } else if let Some(heading) = line.strip_prefix("## ") {
            ui.label(rt(heading, 17.0, W::S, t.fg));
        } else if let Some(heading) = line.strip_prefix("### ") {
            ui.label(rt(heading, 15.0, W::S, t.fg));
        } else if let Some(item) = line.strip_prefix("- [ ] ") {
            ui.label(inline_layout(&format!("☐ {item}"), t, 13.0));
        } else if let Some(item) = line.strip_prefix("- [x] ").or_else(|| line.strip_prefix("- [X] ")) {
            ui.label(inline_layout(&format!("☑ {item}"), t, 13.0));
        } else if let Some(item) = line.strip_prefix("- ").or_else(|| line.strip_prefix("* ")) {
            ui.label(inline_layout(&format!("• {item}"), t, 13.0));
        } else if let Some(quote) = line.strip_prefix("> ") {
            ui.label(inline_layout(quote, t, 13.0));
        } else if !line.trim().is_empty() {
            ui.label(inline_layout(line, t, 13.0));
        } else {
            ui.add_space(5.0);
        }
    }
}

fn show_photo(ui: &mut Ui, attachment: &JournalAttachment, max_size: f32) {
    let Some(encoded) = attachment.data_url.split_once(",").map(|(_, data)| data) else { return; };
    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(encoded) else { return; };
    let Ok(image) = image::load_from_memory(&bytes) else { return; };
    let rgba = image.to_rgba8();
    let size = [rgba.width() as usize, rgba.height() as usize];
    let color = ColorImage::from_rgba_unmultiplied(size, rgba.as_raw());
    let texture = ui.ctx().load_texture(
        format!("journal-photo-{}", attachment.id),
        color,
        TextureOptions::LINEAR,
    );
    let scale = (max_size / texture.size()[0].max(texture.size()[1]) as f32).min(1.0);
    ui.add(Image::new(&texture).fit_to_exact_size(vec2(
        texture.size()[0] as f32 * scale,
        texture.size()[1] as f32 * scale,
    )));
}

fn attachments_view(ui: &mut Ui, t: &Theme, attachments: &[JournalAttachment], editing: bool) -> Option<String> {
    let mut remove = None;
    let mut play = None;
    for attachment in attachments {
        match attachment.kind {
            JournalAttachmentKind::Photo => {
                ui.horizontal(|ui| {
                    show_photo(ui, attachment, if editing { 80.0 } else { 180.0 });
                    ui.vertical(|ui| {
                        ui.label(rt(&attachment.name, 11.0, W::R, t.muted));
                        if editing && button(ui, t, Some(I::Close), "Remove photo", Look::Ghost, vec2(0.0, 26.0), true).clicked() {
                            remove = Some(attachment.id.clone());
                        }
                    });
                });
            }
            JournalAttachmentKind::Voice => {
                ui.horizontal(|ui| {
                    ui.label(rt("Voice note", 12.0, W::M, t.fg));
                    if let Some(duration) = attachment.duration_ms {
                        ui.label(rt(format!("{}:{:02}", duration / 60_000, (duration / 1000) % 60), 11.0, W::R, t.muted));
                    }
                    if let Some(transcript) = &attachment.transcript {
                        ui.label(rt(transcript, 11.0, W::R, t.muted));
                    }
                    if button(ui, t, Some(I::Play), "Play voice note", Look::Ghost, vec2(0.0, 26.0), true).clicked() {
                        play = Some(attachment.id.clone());
                    }
                    if editing && button(ui, t, Some(I::Close), "Remove voice note", Look::Ghost, vec2(0.0, 26.0), true).clicked() {
                        remove = Some(attachment.id.clone());
                    }
                });
            }
        }
    }
    if editing {
        // The caller removes the selected id after this read-only view returns.
        if let Some(id) = remove {
            ui.ctx().data_mut(|data| data.insert_temp(Id::new("journal-remove-attachment"), id));
        }
    }
    play
}

fn byte_index_for_character(text: &str, character: usize) -> usize {
    text.char_indices().nth(character).map(|(index, _)| index).unwrap_or(text.len())
}

fn apply_markdown_format(
    body: &mut String,
    selection: Option<(usize, usize)>,
    before: &str,
    after: &str,
    whole_lines: bool,
) {
    let character_count = body.chars().count();
    let (start, end) = selection.unwrap_or((character_count, character_count));
    let start_byte = byte_index_for_character(body, start.min(character_count));
    let end_byte = byte_index_for_character(body, end.min(character_count));
    if !whole_lines {
        body.insert_str(end_byte, after);
        body.insert_str(start_byte, before);
        return;
    }
    let first_line = body[..start_byte].rfind('\n').map(|index| index + 1).unwrap_or(0);
    let mut starts = vec![first_line];
    starts.extend(body.char_indices().filter_map(|(index, character)| {
        (character == '\n' && index >= start_byte && index + 1 < end_byte).then_some(index + 1)
    }));
    for start in starts.into_iter().rev() {
        body.insert_str(start, before);
    }
}

fn composer(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    card_frame(t).show(ui, |ui| {
        ui.horizontal(|ui| {
            ui.label(rt(
                if app.ui.journal.composer.editing.is_some() { "Edit entry" } else { "New journal entry" },
                15.0,
                W::S,
                t.fg,
            ));
            if app.ui.journal.composer.editing.is_some()
                && button(ui, t, None, "Cancel edit", Look::Ghost, vec2(0.0, 26.0), true).clicked()
            {
                app.ui.journal.composer.reset(app.ws.today.clone());
                app.ui.journal.composer_selection = None;
            }
        });
        ui.add_space(8.0);
        let width = ui.available_width();
        if !app.ui.journal.composer.title.is_empty() || app.ui.journal.composer.editing.is_some() {
            text_input(ui, t, "journal-title", "Entry title", &mut app.ui.journal.composer.title, "Title (optional)", width, 32.0);
            ui.add_space(6.0);
        }
        let mut format_action = None;
        ui.horizontal_wrapped(|ui| {
            for (label, before, after, whole_lines) in [
                ("Bold", "**", "**", false),
                ("Italic", "*", "*", false),
                ("Underline", "__", "__", false),
                ("Heading", "# ", "", true),
                ("Bullet list", "- ", "", true),
                ("Numbered list", "1. ", "", true),
                ("Task list", "- [ ] ", "", true),
            ] {
                if button(ui, t, None, label, Look::Ghost, vec2(0.0, 26.0), true).clicked() {
                    format_action = Some((before, after, whole_lines));
                }
            }
            if button(
                ui,
                t,
                None,
                if app.ui.journal.composer.preview { "Write" } else { "Preview" },
                Look::Ghost,
                vec2(0.0, 26.0),
                true,
            )
            .clicked()
            {
                app.ui.journal.composer.preview = !app.ui.journal.composer.preview;
            }
        });
        ui.add_space(6.0);
        let mut cursor_range = None;
        let mut text_response = None;
        if app.ui.journal.composer.preview {
            let body = app.ui.journal.composer.body.clone();
            render_markdown(ui, &body, t);
        } else {
            let output = text_area_output(
                ui,
                t,
                "journal-entry",
                "Journal entry",
                &mut app.ui.journal.composer.body,
                "What happened, what you decided, how it felt.",
                width,
                112.0,
            );
            if output.response.changed() {
                app.ui.text_focus = true;
            }
            cursor_range = output.cursor_range;
            if let Some(range) = cursor_range {
                app.ui.journal.composer_selection = Some((
                    range.primary.ccursor.index.min(range.secondary.ccursor.index),
                    range.primary.ccursor.index.max(range.secondary.ccursor.index),
                ));
            }
            text_response = Some(output.response);
        }
        if let Some((before, after, whole_lines)) = format_action {
            let selection = cursor_range
                .map(|range| {
                    (
                        range.primary.ccursor.index.min(range.secondary.ccursor.index),
                        range.primary.ccursor.index.max(range.secondary.ccursor.index),
                    )
                })
                .or(app.ui.journal.composer_selection);
            apply_markdown_format(&mut app.ui.journal.composer.body, selection, before, after, whole_lines);
            app.ui.journal.composer_selection = None;
            if let Some(response) = text_response {
                response.request_focus();
            }
        }
        let attachments = app.ui.journal.composer.attachments.clone();
        if let Some(id) = attachments_view(ui, t, &attachments, true) {
            app.play_voice_note(&attachments, &id);
        }
        if let Some(id) = ui.ctx().data_mut(|data| data.remove_temp::<String>(Id::new("journal-remove-attachment"))) {
            app.ui.journal.composer.attachments.retain(|attachment| attachment.id != id);
        }
        ui.add_space(8.0);
        ui.horizontal_wrapped(|ui| {
            if button(ui, t, Some(I::Plus), "Add photo", Look::Outline, vec2(0.0, 30.0), true).clicked() {
                let files = app.journal_host.choose_photo_files();
                for file in files {
                    app.add_journal_photo(&file.name, &file.bytes);
                }
            }
            let recording = app.ui.journal.recording;
            let elapsed = if recording {
                ((now_secs() - app.ui.journal.recording_started) * 1000.0) as u64
            } else {
                0
            };
            let record_label = if recording {
                format!("Stop {}:{:02}", elapsed / 60_000, (elapsed / 1000) % 60)
            } else {
                "Record".to_string()
            };
            if button_labeled(
                ui,
                t,
                Some(if recording { I::Pause } else { I::Music }),
                &record_label,
                if recording { "Stop recording" } else { "Start recording" },
                if recording { Look::Danger } else { Look::Outline },
                vec2(0.0, 30.0),
                true,
            )
            .clicked()
            {
                app.toggle_voice_recording(false);
            }
            if button(ui, t, Some(I::Music), "Add voice file", Look::Outline, vec2(0.0, 30.0), true).clicked() {
                if let Some(file) = app.journal_host.choose_voice_file() {
                    app.add_journal_voice_note(&file.name, &file.bytes, 0);
                }
            }
        });
        if recording_elapsed_exceeded(app) {
            app.toggle_voice_recording(false);
        }
        ui.add_space(8.0);
        ui.horizontal_wrapped(|ui| {
            ui.label(rt("Date", 11.0, W::R, t.muted));
            text_input(ui, t, "journal-date", "Entry date", &mut app.ui.journal.composer.date, "YYYY-MM-DD", 110.0, 30.0);
            ui.label(rt("Kind", 11.0, W::R, t.muted));
            let options = vec![
                ("note".to_string(), "Note".to_string()),
                ("reflection".to_string(), "Reflection".to_string()),
                ("unlockReason".to_string(), "Unlock reason".to_string()),
                ("imported".to_string(), "Imported".to_string()),
            ];
            let current = match app.ui.journal.composer.kind {
                JournalEntryKind::Note => "note",
                JournalEntryKind::Reflection => "reflection",
                JournalEntryKind::UnlockReason => "unlockReason",
                JournalEntryKind::Imported => "imported",
            };
            if let Some(kind) = dropdown(ui, t, "journal-kind", "Entry kind", current, &options, 130.0) {
                app.ui.journal.composer.kind = match kind.as_str() {
                    "reflection" => JournalEntryKind::Reflection,
                    "unlockReason" => JournalEntryKind::UnlockReason,
                    "imported" => JournalEntryKind::Imported,
                    _ => JournalEntryKind::Note,
                };
            }
            let mut show = app.ui.journal.composer.show_on_calendar;
            if ui.checkbox(&mut show, "Show entry on calendar").changed() {
                app.ui.journal.composer.show_on_calendar = show;
            }
        });
        ui.add_space(6.0);
        text_input(ui, t, "journal-tags", "Entry tags", &mut app.ui.journal.composer.tags, "Tags, separated by commas", width, 30.0);
        ui.add_space(8.0);
        let enabled = (!app.ui.journal.composer.body.trim().is_empty()
            || !app.ui.journal.composer.attachments.is_empty())
            && !app.ui.journal.recording;
        if button(
            ui,
            t,
            Some(I::Check),
            if app.ui.journal.composer.editing.is_some() { "Save changes" } else { "Add note" },
            Look::Primary,
            vec2(0.0, 32.0),
            enabled,
        )
        .clicked()
        {
            app.save_journal_composer();
        }
    });
}

fn recording_elapsed_exceeded(app: &SfApp) -> bool {
    app.ui.journal.recording && now_secs() - app.ui.journal.recording_started >= 120.0
}

fn braindump(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    if !app.ui.journal.braindump_open {
        return;
    }
    card_frame(t).show(ui, |ui| {
        ui.horizontal(|ui| {
            ui.label(rt("Brain dump", 15.0, W::S, t.fg));
            if button(ui, t, Some(I::Close), "Close brain dump", Look::Ghost, vec2(0.0, 26.0), true).clicked() {
                if app.ui.journal.recording && app.ui.journal.recording_braindump {
                    app.toggle_voice_recording(true);
                }
                app.ui.journal.braindump_open = false;
            }
        });
        ui.label(rt("One thought per line. Add a duration, deadline or #goal when useful.", 11.0, W::R, t.muted));
        ui.add_space(6.0);
        let width = ui.available_width();
        let response = text_area(
            ui,
            t,
            "braindump-text",
            "Brain dump text",
            &mut app.ui.journal.braindump_text,
            "Call the dentist tomorrow for 30 min #health",
            width,
            100.0,
        );
        if response.changed() {
            app.ui.journal.braindump_drafts.clear();
            app.ui.journal.braindump_deadlines.clear();
        }
        ui.add_space(6.0);
        let attachments = app.ui.journal.braindump_attachments.clone();
        if let Some(id) = attachments_view(ui, t, &attachments, true) {
            app.play_voice_note(&attachments, &id);
        }
        if let Some(id) = ui.ctx().data_mut(|data| data.remove_temp::<String>(Id::new("journal-remove-attachment"))) {
            app.ui.journal.braindump_attachments.retain(|attachment| attachment.id != id);
        }
        ui.horizontal_wrapped(|ui| {
            if button(ui, t, Some(I::Plus), "Add braindump photo", Look::Outline, vec2(0.0, 30.0), true).clicked() {
                for file in app.journal_host.choose_photo_files() {
                    app.add_braindump_photo(&file.name, &file.bytes);
                }
            }
            if let Some(file) = if button(ui, t, Some(I::Music), "Add braindump voice file", Look::Outline, vec2(0.0, 30.0), true).clicked() {
                app.journal_host.choose_voice_file()
            } else {
                None
            } {
                app.add_voice_note(&file.name, &file.bytes, 0, true);
            }
            let recording = app.ui.journal.recording && app.ui.journal.recording_braindump;
            if button_labeled(
                ui,
                t,
                Some(if recording { I::Pause } else { I::Music }),
                if recording { "Stop braindump recording" } else { "Start braindump recording" },
                if recording { "Stop braindump recording" } else { "Start braindump recording" },
                if recording { Look::Danger } else { Look::Outline },
                vec2(0.0, 30.0),
                !app.ui.journal.recording || recording,
            )
            .clicked()
            {
                app.toggle_voice_recording(true);
            }
        });
        ui.label(rt("Photos and voice notes are stored locally with the journal entry.", 11.0, W::R, t.muted));
        ui.add_space(6.0);
        ui.horizontal(|ui| {
            if button(ui, t, Some(I::Spark), "Parse tasks", Look::Outline, vec2(0.0, 30.0), true).clicked() {
                app.parse_braindump();
            }
            let can_save = !app.ui.journal.braindump_attachments.is_empty() && !app.ui.journal.recording;
            if button(ui, t, Some(I::Book), "Save to Journal", Look::Ghost, vec2(0.0, 30.0), can_save).clicked() {
                app.save_braindump_to_journal();
            }
        });
        let mut remove = None;
        let goals = app.ws.goals.clone();
        for (index, draft) in app.ui.journal.braindump_drafts.iter_mut().enumerate() {
            ui.push_id(("braindump-draft", index), |ui| {
                ui.add_space(6.0);
                ui.horizontal_wrapped(|ui| {
                    text_input(ui, t, "title", "Task title", &mut draft.title, "Task", 280.0, 30.0);
                    let mut options = vec![(String::new(), "No goal".to_string())];
                    options.extend(
                        goals
                            .iter()
                            .filter(|goal| !goal.archived)
                            .map(|goal| (goal.id.to_string(), goal.name.clone())),
                    );
                    let current = draft.goal_id.map(|id| id.to_string()).unwrap_or_default();
                    if let Some(goal) = dropdown(ui, t, "goal", "Task goal", &current, &options, 180.0) {
                        draft.goal_id = goal.parse().ok();
                        draft.goal_name = goals.iter().find(|item| Some(item.id) == draft.goal_id).map(|goal| goal.name.clone());
                    }
                    let mut estimate = draft.estimated_minutes.unwrap_or(0);
                    if ui.add(DragValue::new(&mut estimate).suffix(" min")).changed() {
                        draft.estimated_minutes = if estimate == 0 { None } else { Some(estimate) };
                    }
                    if button(ui, t, Some(I::Close), "Remove draft", Look::Ghost, vec2(0.0, 26.0), true).clicked() {
                        remove = Some(index);
                    }
                });
                let deadline = app
                    .ui
                    .journal
                    .braindump_deadlines
                    .entry(draft.key.clone())
                    .or_insert_with(|| draft.deadline.as_ref().map(|date| date.as_str().to_string()).unwrap_or_default());
                ui.horizontal(|ui| {
                    ui.label(rt("Due", 11.0, W::R, t.muted));
                    text_input(ui, t, "deadline", "Task deadline", deadline, "YYYY-MM-DD", 130.0, 28.0);
                });
                draft.deadline = if deadline.trim().is_empty() {
                    None
                } else {
                    DateKey::new(deadline.trim()).ok()
                };
            });
        }
        if let Some(index) = remove {
            app.ui.journal.braindump_drafts.remove(index);
        }
        if !app.ui.journal.braindump_drafts.is_empty()
            && button(ui, t, Some(I::Task), "Create tasks", Look::Primary, vec2(0.0, 32.0), true).clicked()
        {
            app.create_braindump_tasks();
        }
    });
}

fn import_dialog(app: &mut SfApp, ctx: &Context, t: &Theme) {
    if !app.ui.journal.import_open {
        return;
    }
    let mut close = false;
    Modal::new(Id::new("journal-import"))
        .backdrop_color(t.scrim)
        .frame(modal_frame(t))
        .show(ctx, |ui| {
            ui.set_width(560.0);
            ui.horizontal(|ui| {
                ui.label(rt("Import journal entries", 20.0, W::S, t.fg));
                if button(ui, t, Some(I::Close), "Close import", Look::Ghost, vec2(0.0, 28.0), true).clicked() {
                    close = true;
                }
            });
            ui.label(rt("Choose an export or archive. Entries already in your journal are skipped.", 12.0, W::R, t.muted));
            ui.add_space(10.0);
            let mut options = vec![("auto".to_string(), "Detect automatically".to_string())];
            options.extend(JOURNAL_IMPORT_SOURCES.iter().map(|source| {
                (serde_json::to_value(source).unwrap().as_str().unwrap().to_string(), source_label(*source).to_string())
            }));
            let current = app
                .ui
                .journal
                .import_source
                .map(|source| serde_json::to_value(source).unwrap().as_str().unwrap().to_string())
                .unwrap_or_else(|| "auto".to_string());
            if let Some(source) = dropdown(ui, t, "journal-import-source", "Import source", &current, &options, 240.0) {
                app.ui.journal.import_source = if source == "auto" {
                    None
                } else {
                    serde_json::from_value(Value::String(source)).ok()
                };
                app.ui.journal.import_result = None;
            }
            ui.add_space(8.0);
            if button(ui, t, Some(I::Import), "Choose files", Look::Outline, vec2(0.0, 32.0), true).clicked() {
                app.choose_journal_import_files();
            }
            if let Some(error) = &app.ui.journal.import_error {
                ui.label(rt(error, 12.0, W::R, t.destructive_text));
            }
            if let Some(result) = app.ui.journal.import_result.clone() {
                let preview = preview_journal_import(&app.ws.journal_entries, &result);
                ui.add_space(10.0);
                ui.label(rt(format!("{} new entries", preview.new_entries.len()), 16.0, W::S, t.fg));
                ui.label(rt(
                    format!(
                        "{} known · {} photos · {} undated · {} too long",
                        preview.known, preview.photos, preview.undated, preview.too_long
                    ),
                    11.0,
                    W::R,
                    t.muted,
                ));
                if let (Some(first), Some(last)) = (&preview.first, &preview.last) {
                    ui.label(rt(if first == last { first.to_string() } else { format!("{first} – {last}") }, 11.0, W::R, t.muted));
                }
                if preview.day_only {
                    ui.label(rt("Apple Journal supplies dates without times.", 11.0, W::R, t.muted));
                }
                ui.add_space(8.0);
                if button(ui, t, Some(I::Import), "Import entries", Look::Primary, vec2(0.0, 32.0), !preview.new_entries.is_empty()).clicked() {
                    app.import_journal_preview();
                }
            }
        });
    if close {
        app.ui.journal.import_open = false;
        app.ui.journal.import_source = None;
        app.ui.journal.import_result = None;
        app.ui.journal.import_error = None;
    }
}

pub fn journal_page(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let summary = journal_summary(&app.ws.journal_entries, &app.ws.today);
    let scroll = ScrollArea::vertical().auto_shrink([false, false]).show(ui, |ui| {
        ui.horizontal_wrapped(|ui| {
            ui.vertical(|ui| {
                ui.label(rt("Journal", 26.0, W::S, t.fg));
                ui.label(rt(
                    format!("{} entries · {} this month · {} on calendar", summary.total, summary.this_month, summary.on_calendar),
                    12.0,
                    W::R,
                    t.muted,
                ));
            });
            if button(ui, t, Some(I::Spark), "Brain dump", Look::Outline, vec2(0.0, 32.0), true).clicked() {
                if app.ui.journal.braindump_open && app.ui.journal.recording && app.ui.journal.recording_braindump {
                    app.toggle_voice_recording(true);
                }
                app.ui.journal.braindump_open = !app.ui.journal.braindump_open;
            }
            if button(ui, t, Some(I::Import), "Import", Look::Outline, vec2(0.0, 32.0), true).clicked() {
                app.ui.journal.import_open = true;
            }
            if button(ui, t, Some(I::Download), "Export", Look::Outline, vec2(0.0, 32.0), true).clicked() {
                app.export_journal();
            }
        });
        ui.add_space(12.0);
        ui.horizontal(|ui| {
            let width = (ui.available_width() - 112.0).max(160.0);
            let response = text_input(
                ui,
                t,
                "quick-note",
                "Quick note",
                &mut app.ui.journal.quick_note,
                "Add a quick note for today…",
                width,
                34.0,
            );
            let enter = response.lost_focus() && ui.input(|input| input.key_pressed(Key::Enter));
            if button(ui, t, Some(I::Plus), "Quick note", Look::Primary, vec2(104.0, 34.0), !app.ui.journal.quick_note.trim().is_empty()).clicked() || enter {
                app.add_quick_note();
            }
        });
        ui.add_space(12.0);
        braindump(app, ui, t);
        ui.add_space(12.0);
        composer(app, ui, t);
        ui.add_space(12.0);
        ui.horizontal_wrapped(|ui| {
            for (kind, label) in [
                (None, "All"),
                (Some(JournalEntryKind::Note), "Notes"),
                (Some(JournalEntryKind::Reflection), "Reflections"),
                (Some(JournalEntryKind::UnlockReason), "Unlock reasons"),
                (Some(JournalEntryKind::Imported), "Imported"),
            ] {
                if pill(ui, t, label, app.ui.journal.kind_filter == kind, 28.0).clicked() {
                    app.ui.journal.kind_filter = kind;
                }
            }
            let months = journal_months(&app.ws.journal_entries);
            let mut options = vec![(String::new(), "All months".to_string())];
            options.extend(months.iter().map(|month| (month.clone(), month.clone())));
            if let Some(month) = dropdown(ui, t, "journal-month", "Filter by month", &app.ui.journal.month_filter, &options, 130.0) {
                app.ui.journal.month_filter = month;
            }
            let width = ui.available_width().max(160.0);
            text_input(ui, t, "journal-search", "Search journal", &mut app.ui.journal.search, "Search entries…", width, 30.0);
        });
        ui.add_space(12.0);
        let filtered = filter_journal_entries(
            &app.ws.journal_entries,
            &JournalFilter {
                kind: app.ui.journal.kind_filter,
                month: if app.ui.journal.month_filter.is_empty() { None } else { Some(app.ui.journal.month_filter.clone()) },
                search: Some(app.ui.journal.search.clone()),
            },
        );
        if filtered.is_empty() {
            ui.label(rt(
                if app.ui.journal.kind_filter.is_some() || !app.ui.journal.month_filter.is_empty() || !app.ui.journal.search.trim().is_empty() {
                    "No entries match your filters."
                } else {
                    "No entries yet. Add a quick note or write your first entry above."
                },
                13.0,
                W::R,
                t.muted,
            ));
        }
        for entry in filtered {
            card_frame(t).show(ui, |ui| {
                ui.horizontal_wrapped(|ui| {
                    ui.label(rt(format_long_date(&entry.date), 11.0, W::M, t.muted));
                    ui.label(rt(kind_label(entry.kind), 11.0, W::M, t.muted));
                    if entry.source != JournalEntrySource::Local {
                        ui.label(rt(format!("Imported from {}", entry_source_label(entry.source)), 11.0, W::R, t.muted));
                    }
                    if entry.show_on_calendar {
                        ui.label(rt("On calendar", 11.0, W::R, t.muted));
                    }
                    if button(
                        ui,
                        t,
                        Some(I::Cal),
                        if entry.show_on_calendar { "Remove from calendar" } else { "Show on calendar" },
                        Look::Ghost,
                        vec2(0.0, 26.0),
                        true,
                    )
                    .clicked()
                    {
                        if let Ok(updated) = update_journal_entry(
                            &entry,
                            JournalEntryPatch {
                                show_on_calendar: Some(!entry.show_on_calendar),
                                ..JournalEntryPatch::default()
                            },
                            app.ws.now(),
                        ) {
                            app.ws.save_journal_entry(updated);
                        }
                    }
                    if button(ui, t, Some(I::Edit), "Edit", Look::Ghost, vec2(0.0, 26.0), true).clicked() {
                        app.edit_journal_entry(entry.id);
                    }
                    if app.ui.journal.pending_delete == Some(entry.id) {
                        if button(ui, t, Some(I::Trash), "Confirm delete", Look::Danger, vec2(0.0, 26.0), true).clicked() {
                            app.ws.delete_journal_entry(entry.id);
                            app.ui.journal.pending_delete = None;
                            if app.ui.journal.composer.editing == Some(entry.id) {
                                app.ui.journal.composer.reset(app.ws.today.clone());
                                app.ui.journal.composer_selection = None;
                            }
                        }
                        if button(ui, t, None, "Cancel", Look::Ghost, vec2(0.0, 26.0), true).clicked() {
                            app.ui.journal.pending_delete = None;
                        }
                    } else if button(ui, t, Some(I::Trash), "Delete", Look::Ghost, vec2(0.0, 26.0), true).clicked() {
                        app.ui.journal.pending_delete = Some(entry.id);
                    }
                });
                if let Some(title) = &entry.title {
                    ui.label(rt(title, 15.0, W::S, t.fg));
                }
                if entry.format == JournalEntryFormat::Markdown {
                    render_markdown(ui, &entry.body, t);
                } else {
                    ui.label(rt(&entry.body, 13.0, W::R, t.fg));
                }
                if let Some(id) = attachments_view(ui, t, &entry.attachments, false) {
                    app.play_voice_note(&entry.attachments, &id);
                }
                if !entry.tags.is_empty() {
                    ui.label(rt(entry.tags.iter().map(|tag| format!("#{tag}")).collect::<Vec<_>>().join("  "), 11.0, W::R, t.muted));
                }
            });
            ui.add_space(8.0);
        }
    });
    app.ui.journal.scroll_offset = scroll.state.offset.y;
    import_dialog(app, ui.ctx(), t);
}

#[cfg(test)]
mod tests {
    use super::apply_markdown_format;

    #[test]
    fn gtd_330_composer_formatting_wraps_the_selected_text() {
        let mut body = "hello world".to_string();
        apply_markdown_format(&mut body, Some((6, 11)), "**", "**", false);
        assert_eq!(body, "hello **world**");
    }

    #[test]
    fn gtd_330_composer_list_formatting_covers_every_selected_line() {
        let mut body = "first\nsecond".to_string();
        apply_markdown_format(&mut body, Some((0, 12)), "- ", "", true);
        assert_eq!(body, "- first\n- second");
    }
}
