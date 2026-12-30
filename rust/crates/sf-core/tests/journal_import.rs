//! GTD-407 compatibility coverage for the TypeScript journal importers.

use sf_core::*;
use std::io::Write;

const PNG_BYTES: &[u8] = &[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3];
const JPEG_BYTES: &[u8] = &[0xff, 0xd8, 0xff, 0xe0, 4, 5, 6];

fn file(name: &str, contents: &str) -> JournalImportFile {
    JournalImportFile::text(name, contents)
}

fn zip(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut cursor = std::io::Cursor::new(Vec::new());
    {
        let mut writer = zip::ZipWriter::new(&mut cursor);
        for (name, bytes) in files {
            writer
                .start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            writer.write_all(bytes).unwrap();
        }
        writer.finish().unwrap();
    }
    cursor.into_inner()
}

fn parse_zip(name: &str, bytes: Vec<u8>, source: JournalImportSource) -> JournalImportResult {
    parse_journal_import_files(&[JournalImportFile { name: name.to_string(), bytes }], Some(source)).unwrap()
}

#[test]
fn day_one_reads_entries_photos_tags_and_skips_empty_notes() {
    let md5 = "0123456789abcdef0123456789abcdef";
    let json = serde_json::json!({
        "entries": [
            {"uuid":"day-one-1","creationDate":"2026-12-01T08:15:00Z","text":"Morning pages with \\*escaped\\* marks","tags":["morning","calm day"],"photos":[{"md5":md5,"type":"jpeg"},{"md5":"ffffffffffffffffffffffffffffffff","type":"png"}]},
            {"uuid":"day-one-2","creationDate":"2026-12-02T08:15:00Z","isAllDay":true,"timeZone":"America/Los_Angeles","text":"All day note"},
            {"uuid":"day-one-3","creationDate":"2026-12-03T08:15:00Z","text":""}
        ]
    });
    let archive = zip(&[
        ("Day One.json", serde_json::to_string(&json).unwrap().as_bytes()),
        (&format!("photos/{md5}.jpeg"), JPEG_BYTES),
    ]);
    let result = parse_zip("Day One.zip", archive, JournalImportSource::DayOne);
    assert_eq!(result.format, "day_one");
    assert_eq!(result.entries.len(), 2);
    assert_eq!(result.skipped, 1);
    assert_eq!(result.photos, 1);
    let first = &result.entries[0];
    assert_eq!(first.external_id.as_deref(), Some("day-one-1"));
    assert_eq!(first.date.as_str(), "2026-12-01");
    assert_eq!(first.source, JournalEntrySource::DayOne);
    assert_eq!(first.format, JournalEntryFormat::Markdown);
    assert_eq!(first.body, "Morning pages with *escaped* marks\n\n#morning #calm-day");
    assert_eq!(first.attachments[0].name, format!("{md5}.jpeg"));
    assert_eq!(first.attachments[0].mime_type, "image/jpeg");
    assert_eq!(
        first.attachments[0].data_url,
        format!("data:image/jpeg;base64,{}", bytes_to_base64(JPEG_BYTES))
    );
}

#[test]
fn apple_journal_reads_html_photos_and_day_only_previews() {
    let html = r#"<html><body>
      <div class="title">Morning pages</div>
      <div class="bodyText"><p>Wrote three pages.</p><p>Felt clear.</p></div>
      <div class="gridItem assetType_photo"><img src="photos/desk.png"></div>
      <div class="gridItem assetType_video"><img src="photos/clip.png"></div>
      <div class="gridItem assetType_livePhoto"><img src="photos/walk.png"></div>
    </body></html>"#;
    let archive = zip(&[
        ("index.html", b"<html><body>Index</body></html>"),
        ("2026-12-04.html", html.as_bytes()),
        ("photos/desk.png", PNG_BYTES),
        ("photos/walk.png", PNG_BYTES),
        ("photos/clip.png", PNG_BYTES),
        ("undated.html", b"<div class=\"bodyText\">No date</div>"),
    ]);
    let result = parse_zip("Apple Journal.zip", archive, JournalImportSource::AppleJournal);
    assert_eq!(result.entries.len(), 1);
    assert_eq!(result.undated, 1);
    assert_eq!(result.photos, 2);
    assert_eq!(result.entries[0].title.as_deref(), Some("Morning pages"));
    assert_eq!(result.entries[0].body, "Wrote three pages.\n\nFelt clear.");
    assert_eq!(
        result.entries[0]
            .attachments
            .iter()
            .map(|attachment| attachment.name.as_str())
            .collect::<Vec<_>>(),
        vec!["desk.png", "walk.png"]
    );
    let preview = preview_journal_import(&[], &result);
    assert!(preview.day_only);
    assert_eq!(preview.first.unwrap().as_str(), "2026-12-04");
}

#[test]
fn obsidian_reads_frontmatter_markdown_and_relative_or_wiki_images() {
    let markdown = r#"---
date: 2026-12-05
tags: [daily]
---
# Morning pages

**Bold** reflection with [a link](https://example.com) ![](attachments/desk.png) and ![[walk.png]]

2 photos
"#;
    let archive = zip(&[
        ("Vault/Daily/2026-12-05.md", markdown.as_bytes()),
        ("Vault/attachments/desk.png", PNG_BYTES),
        ("Vault/other/walk.png", PNG_BYTES),
        ("Vault/notes/2026-12-06.md", b"# Evening reflection\n\nQuiet dinner at home."),
    ]);
    let result = parse_zip("Vault.zip", archive, JournalImportSource::Obsidian);
    assert_eq!(result.entries.len(), 2);
    assert_eq!(result.photos, 2);
    let morning = result.entries.iter().find(|entry| entry.date.as_str() == "2026-12-05").unwrap();
    assert_eq!(morning.title.as_deref(), Some("Morning pages"));
    assert_eq!(morning.body, "**Bold** reflection with [a link](https://example.com) and");
    let mut names = morning.attachments.iter().map(|attachment| attachment.name.clone()).collect::<Vec<_>>();
    names.sort();
    assert_eq!(names, vec!["desk.png", "walk.png"]);
}

#[test]
fn notion_uses_page_ids_and_cleans_markdown_photo_links() {
    let markdown = "# Morning pages\n\nWalked by the river. ![river](Journal%202026-12-07%2011111111111111111111111111111111/photo.png)";
    let archive = zip(&[
        ("Export/Journal 2026-12-07 11111111111111111111111111111111.md", markdown.as_bytes()),
        ("Export/Journal 2026-12-07 11111111111111111111111111111111/photo.png", PNG_BYTES),
    ]);
    let result = parse_zip("Notion.zip", archive, JournalImportSource::Notion);
    assert_eq!(result.entries.len(), 1);
    assert_eq!(result.entries[0].source, JournalEntrySource::Notion);
    assert_eq!(result.entries[0].date.as_str(), "2026-12-07");
    assert_eq!(result.entries[0].body, "Walked by the river.");
    assert_eq!(result.entries[0].attachments.len(), 1);
}

#[test]
fn markdown_splits_dated_headings_times_and_preserves_preambles() {
    let markdown = "# My Journal\n\nIntro before dates.\n\n# 2026-12-08\n\nMorning pages.\n\n## Afternoon check-in (14:30)\n\nCoffee with Sam.\n\n# December 9, 2026 — Launch day\n\nShipped the update.";
    let result = parse_journal_import_files(&[file("journal.md", markdown)], Some(JournalImportSource::Markdown)).unwrap();
    assert_eq!(result.entries.len(), 3);
    assert_eq!(
        result.entries.iter().map(|entry| entry.date.as_str()).collect::<Vec<_>>(),
        vec!["2026-12-08", "2026-12-08", "2026-12-09"]
    );
    assert!(result.entries[0].body.contains("Intro before dates."));
    assert!(result.entries[0].body.contains("Morning pages."));
    assert_eq!(result.entries[1].title.as_deref(), Some("Afternoon check-in"));
    assert_eq!(result.entries[2].title.as_deref(), Some("Launch day"));
}

#[test]
fn apple_notes_skips_undated_notes_and_bear_reads_backup_metadata() {
    let notes = parse_journal_import_files(
        &[
            file("Morning pages.md", "# December 10, 2026\n\nNotes exported from Apple Notes."),
            file("Ideas.md", "# Ideas\n\nNo date anywhere."),
        ],
        Some(JournalImportSource::AppleNotes),
    )
    .unwrap();
    assert_eq!(notes.entries.len(), 1);
    assert_eq!(notes.undated, 1);
    assert_eq!(notes.entries[0].source, JournalEntrySource::AppleNotes);
    assert_eq!(notes.entries[0].title, None);

    let info = serde_json::json!({"net.shinyfrog.bear":{"uniqueIdentifier":"bear-1","creationDate":"2026-12-11T09:00:00Z","trashed":false}});
    let archive = zip(&[
        ("notes/note-1/info.json", serde_json::to_string(&info).unwrap().as_bytes()),
        ("notes/note-1/text.md", b"# Ski trip\n\nSnowed all day. ![](photo.png)"),
        ("notes/note-1/photo.png", PNG_BYTES),
    ]);
    let bear = parse_zip("backup.bear2bk", archive, JournalImportSource::Bear);
    assert_eq!(bear.entries.len(), 1);
    assert_eq!(bear.entries[0].external_id.as_deref(), Some("bear-1"));
    assert_eq!(bear.entries[0].body, "# Ski trip\n\nSnowed all day.");
    assert_eq!(bear.entries[0].attachments.len(), 1);
}

#[test]
fn daylio_and_generic_csv_read_quoted_multiline_notes() {
    let daylio = "full_date,time,weekday,mood,activities,note_title,note\n2026-12-03,08:30,Thursday,good,Work|Exercise,Calm morning,\"Had a calm day, with a comma\"\n";
    let result = parse_journal_import_files(&[file("daylio.csv", daylio)], Some(JournalImportSource::Daylio)).unwrap();
    assert_eq!(result.entries.len(), 1);
    assert_eq!(result.entries[0].body, "Calm morning\n\nHad a calm day, with a comma\nMood: good\nActivities: Work, Exercise");

    let csv = "date,title,notes\n2026-12-15,Winter note,\"First line\nSecond line\"\n";
    let result = parse_journal_import_files(&[file("journal.csv", csv)], Some(JournalImportSource::Csv)).unwrap();
    assert_eq!(result.entries[0].title.as_deref(), Some("Winter note"));
    assert_eq!(result.entries[0].body, "First line\nSecond line");
}

#[test]
fn evernote_reads_enex_tags_and_image_only_notes() {
    let enex = format!(
        "<?xml version=\"1.0\"?><en-export><note><title>Whiteboard</title><content><![CDATA[<en-note></en-note>]]></content><created>20261202T080000Z</created><tag>journal</tag><resource><mime>image/png</mime><file-name>board.png</file-name><data>{}</data></resource></note></en-export>",
        bytes_to_base64(PNG_BYTES)
    );
    let result = parse_journal_import("evernote.enex", &enex).unwrap();
    assert_eq!(result.entries.len(), 1);
    assert_eq!(result.entries[0].title.as_deref(), Some("Whiteboard"));
    assert_eq!(result.entries[0].body, "#journal");
    assert_eq!(result.entries[0].attachments[0].name, "board.png");
}

#[test]
fn google_keep_reads_checklists_labels_and_attachments() {
    let note = serde_json::json!({
        "title":"Groceries","textContent":"For the week","createdTimestampUsec":1798761600000000i64,
        "listContent":[{"text":"Milk","isChecked":true},{"text":"Bread","isChecked":false}],
        "labels":[{"name":"home"}],"attachments":[{"filePath":"note1.png"}],"isTrashed":false
    });
    let archive = zip(&[
        ("Takeout/Keep/note1.json", serde_json::to_string(&note).unwrap().as_bytes()),
        ("Takeout/Keep/note1.png", PNG_BYTES),
    ]);
    let result = parse_zip("keep.zip", archive, JournalImportSource::GoogleKeep);
    assert_eq!(result.entries.len(), 1);
    assert_eq!(result.entries[0].body, "For the week\n\n- [x] Milk\n- Bread");
    assert_eq!(result.entries[0].tags, vec!["home"]);
    assert_eq!(result.entries[0].format, JournalEntryFormat::Markdown);
    assert_eq!(result.entries[0].attachments.len(), 1);
}

#[test]
fn superfocus_json_round_trips_attachments_and_dedupes_against_the_same_store() {
    let store = create_local_store(MemoryStorageAdapter::new());
    let now = Timestamp::new("2026-12-26T15:00:00.000Z").unwrap();
    let photo = JournalAttachment {
        id: "photo-1".to_string(),
        kind: JournalAttachmentKind::Photo,
        data_url: "data:image/png;base64,AAAA".to_string(),
        name: "desk.png".to_string(),
        mime_type: "image/png".to_string(),
        duration_ms: None,
        transcript: None,
        created_at: now.clone(),
    };
    let mut input = CreateJournalEntryInput::new("Local note");
    input.date = Some(DateKey::new("2026-12-04").unwrap());
    input.now = Some(now.clone());
    input.attachments = Some(vec![photo.clone()]);
    let entry = create_journal_entry(input).unwrap();
    store.journal_entries.save(&entry).unwrap();
    let json = export_journal_json(&[entry], now).unwrap();
    let parsed = parse_journal_import("superfocus-journal.json", &json).unwrap();
    assert_eq!(parsed.format, "superfocus-journal");
    assert_eq!(parsed.entries[0].attachments, vec![photo]);
    assert_eq!(preview_journal_import(&store.journal_entries.list().unwrap(), &parsed).new_entries.len(), 0);
    let imported = import_journal_entries(&store, &parsed).unwrap();
    assert_eq!(imported.imported, 0);
    assert_eq!(imported.skipped, 1);
    assert_eq!(store.journal_entries.list().unwrap().len(), 1);
}

#[test]
fn import_preview_dedupes_within_a_batch_and_preserves_distinct_external_ids() {
    let make = |external_id: Option<&str>| ImportedJournalEntry {
        external_id: external_id.map(str::to_string),
        date: DateKey::new("2026-12-03").unwrap(),
        body: "Same words".to_string(),
        title: None,
        kind: JournalEntryKind::Imported,
        format: JournalEntryFormat::Plain,
        source: JournalEntrySource::Csv,
        created_at: Timestamp::new("2026-12-03T12:00:00.000Z").unwrap(),
        tags: vec![],
        show_on_calendar: false,
        attachments: vec![],
    };
    let result = JournalImportResult {
        format: "csv".to_string(),
        source: Some(JournalImportSource::Csv),
        entries: vec![make(None), make(None), make(Some("same-a")), make(Some("same-b"))],
        skipped: 0,
        undated: 0,
        too_long: 0,
        photos: 0,
    };
    let preview = preview_journal_import(&[], &result);
    assert_eq!(preview.new_entries.len(), 3);
    assert_eq!(preview.known, 1);
    let store = create_local_store(MemoryStorageAdapter::new());
    let imported = import_journal_entries(&store, &result).unwrap();
    assert_eq!(imported.imported, 3);
    assert_eq!(imported.skipped, 1);
}

#[test]
fn archive_safety_limits_and_collisions_match_the_reference() {
    let error = parse_journal_import_files(
        &[JournalImportFile { name: "broken.zip".to_string(), bytes: vec![1, 2, 3, 4] }],
        Some(JournalImportSource::Markdown),
    )
    .unwrap_err();
    assert_eq!(error.to_string(), "That archive could not be opened.");
    let long = "x".repeat(20_001);
    let result = parse_journal_import_files(&[file("2026-12-16.md", &long)], Some(JournalImportSource::Markdown)).unwrap();
    assert!(result.entries.is_empty());
    assert_eq!(result.too_long, 1);

    let archive = |uuid: &str, text: &str| {
        let json = serde_json::json!({"entries":[{"uuid":uuid,"creationDate":"2026-12-01T08:15:00Z","text":text}]});
        zip(&[("Day One.json", serde_json::to_string(&json).unwrap().as_bytes())])
    };
    let result = parse_journal_import_files(
        &[
            JournalImportFile { name: "Day One.zip".to_string(), bytes: archive("one", "First archive") },
            JournalImportFile { name: "Day One (1).zip".to_string(), bytes: archive("two", "Second archive") },
        ],
        Some(JournalImportSource::DayOne),
    )
    .unwrap();
    let mut bodies = result.entries.iter().map(|entry| entry.body.clone()).collect::<Vec<_>>();
    bodies.sort();
    assert_eq!(bodies, vec!["First archive", "Second archive"]);
}

#[test]
fn photo_caps_and_legacy_source_detection_cover_the_remaining_routes() {
    let mut refs = Vec::new();
    let mut files = vec![("2026-12-09.md", Vec::new())];
    for index in 0..12 {
        refs.push(format!("![](p{index}.png)"));
        files.push((Box::leak(format!("p{index}.png").into_boxed_str()), PNG_BYTES.to_vec()));
    }
    files[0].1 = format!("Photos {}", refs.join(" ")).into_bytes();
    let refs = files.iter().map(|(name, bytes)| (*name, bytes.as_slice())).collect::<Vec<_>>();
    let result = parse_zip("trip.zip", zip(&refs), JournalImportSource::Markdown);
    assert_eq!(result.entries[0].attachments.len(), 10);
    assert_eq!(result.photos, 10);
    let legacy = parse_journal_import("obsidian-export.md", "# 2026-12-05\n\nMorning pages.").unwrap();
    assert_eq!(legacy.entries[0].source, JournalEntrySource::Obsidian);
    let json = parse_journal_import("journal.json", r#"[{"body":"Note","date":"2026-12-03"}]"#).unwrap();
    assert_eq!(json.entries[0].source, JournalEntrySource::Json);
    assert!(parse_journal_import("unrelated.json", r#"{"hello":"world"}"#).is_err());
}

#[test]
fn date_parsing_rejects_impossible_days_and_supports_reference_formats() {
    assert_eq!(parse_date_text("2026-12-26").unwrap().as_str(), "2026-12-26");
    assert_eq!(parse_date_text("12/26/2026").unwrap().as_str(), "2026-12-26");
    assert_eq!(parse_date_text("December 26, 2026").unwrap().as_str(), "2026-12-26");
    assert_eq!(parse_date_text("26 Dec 2026").unwrap().as_str(), "2026-12-26");
    assert!(parse_date_text("not a date").is_none());
    assert!(parse_date_text("2026-02-31").is_none());
}

struct FailSecondJournalWrite {
    inner: MemoryStorageAdapter,
    journal_writes: std::sync::atomic::AtomicUsize,
}

impl StorageAdapter for FailSecondJournalWrite {
    fn get(&self, collection: CollectionName, id: &str) -> Result<Option<serde_json::Value>> {
        self.inner.get(collection, id)
    }

    fn put(&self, collection: CollectionName, id: &str, value: &serde_json::Value) -> Result<()> {
        if collection == CollectionName::JournalEntries
            && self.journal_writes.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 1
        {
            return Err(CoreError::io("disk full after the first entry"));
        }
        self.inner.put(collection, id, value)
    }

    fn delete(&self, collection: CollectionName, id: &str) -> Result<()> {
        self.inner.delete(collection, id)
    }

    fn list(&self, collection: CollectionName) -> Result<Vec<serde_json::Value>> {
        self.inner.list(collection)
    }

    fn clear(&self, collection: CollectionName) -> Result<()> {
        self.inner.clear(collection)
    }

    fn replace_all(&self, collections: &std::collections::BTreeMap<CollectionName, Vec<serde_json::Value>>) -> Result<()> {
        self.inner.replace_all(collections)
    }
}

#[test]
fn partial_import_failure_reloads_the_workspace_cache_from_persisted_entries() {
    let store = create_local_store(FailSecondJournalWrite {
        inner: MemoryStorageAdapter::new(),
        journal_writes: std::sync::atomic::AtomicUsize::new(0),
    });
    let mut workspace = Workspace::open(store, DateKey::new("2026-12-29").unwrap()).unwrap();
    let item = |external_id: &str| ImportedJournalEntry {
        external_id: Some(external_id.to_string()),
        date: DateKey::new("2026-12-03").unwrap(),
        body: format!("Entry {external_id}"),
        title: None,
        kind: JournalEntryKind::Imported,
        format: JournalEntryFormat::Plain,
        source: JournalEntrySource::Csv,
        created_at: Timestamp::new("2026-12-03T12:00:00.000Z").unwrap(),
        tags: vec![],
        show_on_calendar: false,
        attachments: vec![],
    };
    let result = JournalImportResult {
        format: "csv".to_string(),
        source: Some(JournalImportSource::Csv),
        entries: vec![item("first"), item("second")],
        skipped: 0,
        undated: 0,
        too_long: 0,
        photos: 0,
    };

    assert!(workspace.import_journal(&result).is_none());
    let stored = workspace.store.journal_entries.list().unwrap();
    assert_eq!(stored.len(), 1);
    assert_eq!(workspace.journal_entries, stored, "the UI cache must include the partial import");
    assert_eq!(preview_journal_import(&workspace.journal_entries, &result).new_entries.len(), 1);
}
