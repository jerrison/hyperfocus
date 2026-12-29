use crate::collection::parse_value;
use crate::domain::{default_desktop_settings, DesktopSettings, PrivacyBlocklist, Timestamp};
use crate::error::{CoreError, Result};
use crate::storage::CollectionName;
use crate::store::LocalStore;
use crate::tracking::{redact_blocked_heartbeat, Heartbeat, TrackingChunk};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;

pub const DATA_EXPORT_FORMAT: &str = "superfocus-clone-export";
pub const DATA_EXPORT_VERSION: u32 = 1;

const PROVIDER_SLOTS: [(&str, &str); 2] = [("coach", "provider"), ("journal", "transcription")];

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataExport {
    pub format: String,
    pub version: u32,
    pub exported_at: String,
    pub collections: BTreeMap<CollectionName, Vec<Value>>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ParsedDataExport {
    pub collections: BTreeMap<CollectionName, Vec<Value>>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImportDataResult {
    pub counts: BTreeMap<CollectionName, usize>,
    pub total: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SummaryRow {
    pub label: String,
    pub count: usize,
}

fn provider_in<'a>(
    item: &'a Map<String, Value>,
    section_key: &str,
    provider_key: &str,
) -> Option<&'a Map<String, Value>> {
    item.get(section_key)?
        .as_object()?
        .get(provider_key)?
        .as_object()
}

fn replace_provider(
    item: &mut Map<String, Value>,
    section_key: &str,
    provider_key: &str,
    provider: Map<String, Value>,
) {
    let mut section = item
        .get(section_key)
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    section.insert(provider_key.to_string(), Value::Object(provider));
    item.insert(section_key.to_string(), Value::Object(section));
}

fn redact_settings(item: &Value) -> Value {
    let Some(map) = item.as_object() else {
        return item.clone();
    };
    let mut next = map.clone();
    for (section_key, provider_key) in PROVIDER_SLOTS {
        let Some(provider) = provider_in(&next, section_key, provider_key) else {
            continue;
        };
        let has_key = provider
            .get("apiKey")
            .and_then(Value::as_str)
            .is_some_and(|api_key| !api_key.is_empty());
        if !has_key {
            continue;
        }
        let mut redacted = provider.clone();
        redacted.insert("apiKey".to_string(), json!(""));
        replace_provider(&mut next, section_key, provider_key, redacted);
    }
    Value::Object(next)
}

struct ProviderIdentity {
    mode: String,
    base_url: String,
    model: String,
    api_key: String,
}

fn identity_of(provider: &Map<String, Value>) -> ProviderIdentity {
    let field = |key: &str| {
        provider
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    };
    ProviderIdentity {
        mode: field("mode"),
        base_url: field("baseUrl"),
        model: field("model"),
        api_key: field("apiKey"),
    }
}

fn with_preserved_key(item: &Value, existing_settings: Option<&Value>) -> Value {
    let (Some(item_map), Some(existing_map)) = (
        item.as_object(),
        existing_settings.and_then(Value::as_object),
    ) else {
        return item.clone();
    };
    let mut next = item_map.clone();
    for (section_key, provider_key) in PROVIDER_SLOTS {
        let Some(existing_provider) = provider_in(existing_map, section_key, provider_key) else {
            continue;
        };
        let existing = identity_of(existing_provider);
        if existing.api_key.is_empty() {
            continue;
        }
        let Some(provider) = provider_in(&next, section_key, provider_key) else {
            let mut section = next
                .get(section_key)
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            section.insert(provider_key.to_string(), Value::Object(existing_provider.clone()));
            next.insert(section_key.to_string(), Value::Object(section));
            continue;
        };
        let incoming = identity_of(provider);
        if !incoming.api_key.is_empty() {
            continue;
        }
        if incoming.mode != existing.mode
            || incoming.base_url != existing.base_url
            || incoming.model != existing.model
        {
            continue;
        }
        let mut preserved = provider.clone();
        preserved.insert("apiKey".to_string(), Value::String(existing.api_key));
        replace_provider(&mut next, section_key, provider_key, preserved);
    }
    Value::Object(next)
}

fn id_of(value: &Value) -> &str {
    value.get("id").and_then(Value::as_str).unwrap_or("")
}

pub fn export_all_data(store: &LocalStore, now: &Timestamp) -> Result<DataExport> {
    let mut collections = BTreeMap::new();
    for name in CollectionName::ALL {
        let mut items = store.list_values(name)?;
        items.sort_by(|a, b| id_of(a).cmp(id_of(b)));
        if name == CollectionName::AppSettings {
            items = items.iter().map(redact_settings).collect();
        }
        collections.insert(name, items);
    }
    Ok(DataExport {
        format: DATA_EXPORT_FORMAT.to_string(),
        version: DATA_EXPORT_VERSION,
        exported_at: now.as_str().to_string(),
        collections,
    })
}

pub fn serialize_data_export(data: &DataExport) -> Result<String> {
    serde_json::to_string_pretty(data).map_err(Into::into)
}

pub fn parse_data_export(json: &str) -> Result<ParsedDataExport> {
    let parsed: Value = serde_json::from_str(json)
        .map_err(|_| CoreError::import("That file is not valid JSON."))?;
    let Some(root) = parsed.as_object() else {
        return Err(CoreError::import("That file is not a Superfocus export."));
    };
    let Some(Value::Object(raw_collections)) = root.get("collections") else {
        return Err(CoreError::import("That file is not a Superfocus export."));
    };
    let mut collections = BTreeMap::new();
    for name in CollectionName::ALL {
        let Some(bucket) = raw_collections.get(name.as_str()) else {
            continue;
        };
        let items = match bucket {
            Value::Array(items) => items.clone(),
            Value::Object(bucket) => bucket.values().cloned().collect(),
            _ => {
                return Err(CoreError::import(format!(
                    "Collection “{}” is not a list.",
                    name.as_str()
                )))
            }
        };
        collections.insert(name, items);
    }
    Ok(ParsedDataExport { collections })
}

fn sanitize_imported_chunk(chunk: &TrackingChunk, blocklist: &PrivacyBlocklist) -> TrackingChunk {
    let mut changed = false;
    let heartbeats: Vec<Heartbeat> = chunk
        .heartbeats
        .iter()
        .map(|beat| {
            let next = redact_blocked_heartbeat(beat, blocklist);
            if &next != beat {
                changed = true;
            }
            next
        })
        .collect();
    if changed {
        TrackingChunk {
            heartbeats,
            ..chunk.clone()
        }
    } else {
        chunk.clone()
    }
}

pub fn import_all_data(store: &LocalStore, json: &str) -> Result<ImportDataResult> {
    let parsed = parse_data_export(json)?;
    let existing_settings_item: Option<Value> = match store.app_settings.list()?.first() {
        Some(settings) => Some(serde_json::to_value(settings)?),
        None => None,
    };

    let mut validated: BTreeMap<CollectionName, Vec<Value>> = BTreeMap::new();
    for name in CollectionName::ALL {
        let Some(items) = parsed.collections.get(&name) else {
            continue;
        };
        let mut parsed_items = Vec::with_capacity(items.len());
        for (index, raw) in items.iter().enumerate() {
            let candidate = if name == CollectionName::AppSettings {
                with_preserved_key(raw, existing_settings_item.as_ref())
            } else {
                raw.clone()
            };
            match store.parse_item_value(name, &candidate) {
                Ok(value) => parsed_items.push(value),
                Err(_) => {
                    return Err(CoreError::import(format!(
                        "Collection “{}” has an invalid item at position {}.",
                        name.as_str(),
                        index + 1
                    )))
                }
            }
        }
        validated.insert(name, parsed_items);
    }

    let desktop_candidate: DesktopSettings = match validated
        .get(&CollectionName::DesktopSettings)
        .and_then(|items| items.first())
    {
        Some(first) => parse_value::<DesktopSettings>(first)?,
        None => match store.desktop_settings.get("desktop")? {
            Some(existing) => existing,
            None => default_desktop_settings(),
        },
    };
    let imported_blocklist = desktop_candidate.tracking.privacy_blocklist;

    let mut counts = BTreeMap::new();
    let mut total = 0usize;
    let mut final_collections: BTreeMap<CollectionName, Vec<Value>> = BTreeMap::new();
    for name in CollectionName::ALL {
        let raw_items = validated.get(&name).cloned().unwrap_or_default();
        let items: Vec<Value> = if name == CollectionName::TrackingChunks {
            raw_items
                .iter()
                .map(|raw| {
                    let chunk: TrackingChunk = parse_value(raw).expect("validated tracking chunk");
                    let sanitized = sanitize_imported_chunk(&chunk, &imported_blocklist);
                    serde_json::to_value(&sanitized).expect("tracking chunk serializes")
                })
                .collect()
        } else {
            raw_items
        };
        counts.insert(name, items.len());
        total += items.len();
        final_collections.insert(name, items);
    }
    store.adapter().replace_all(&final_collections)?;
    Ok(ImportDataResult { counts, total })
}

fn summary_label(name: CollectionName) -> Option<&'static str> {
    match name {
        CollectionName::Seasons => Some("Seasons"),
        CollectionName::Goals => Some("Goals"),
        CollectionName::Milestones => Some("Milestones"),
        CollectionName::Tasks => Some("Tasks"),
        CollectionName::Subtasks => Some("Subtasks"),
        CollectionName::Blocks => Some("Blocks"),
        CollectionName::FocusSessions => Some("Focus sessions"),
        CollectionName::JournalEntries => Some("Journal entries"),
        CollectionName::CoachThreads => Some("Coach conversations"),
        CollectionName::CoachMessages => Some("Coach messages"),
        CollectionName::CoachMemory => Some("Coach memory"),
        CollectionName::CoachReports => Some("Coach reports"),
        CollectionName::CoachTargets => Some("Coaching loops"),
        CollectionName::CompassAssessments => Some("Compass assessments"),
        CollectionName::CoachKickoff => Some("Coach kickoff"),
        CollectionName::Loops => Some("Loops"),
        CollectionName::LoopRuns => Some("Loop runs"),
        CollectionName::SyncSessions => Some("Syncs"),
        CollectionName::BlockingPresets => Some("Blocking presets"),
        CollectionName::BlockingSettings => Some("Blocking settings"),
        CollectionName::BlockingUnlocks => Some("Blocking unlocks"),
        CollectionName::AttentionBudgetSettings => Some("Attention budget settings"),
        CollectionName::AttentionBudgetDays => Some("Attention budget days"),
        CollectionName::TopThingSettings => Some("Top Thing settings"),
        CollectionName::TopThingDays => Some("Top Thing days"),
        CollectionName::TrackingChunks => Some("Tracking chunks"),
        CollectionName::TrackingIdleSpans => Some("Tracking idle spans"),
        CollectionName::TrackingCards => Some("Tracking cards"),
        CollectionName::SeasonPlans
        | CollectionName::Settings
        | CollectionName::FocusSettings
        | CollectionName::ReminderSettings
        | CollectionName::MusicSettings
        | CollectionName::DesktopSettings
        | CollectionName::Notices
        | CollectionName::CoachSyncs
        | CollectionName::ToolkitSettings
        | CollectionName::AppSettings
        | CollectionName::MobileSettings => None,
    }
}

pub fn data_export_summary(data: &DataExport) -> Vec<SummaryRow> {
    let mut rows = Vec::new();
    for name in CollectionName::ALL {
        let Some(label) = summary_label(name) else {
            continue;
        };
        let count = data.collections.get(&name).map(Vec::len).unwrap_or(0);
        if count > 0 {
            rows.push(SummaryRow {
                label: label.to_string(),
                count,
            });
        }
    }
    rows
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::*;
    use crate::ids::*;
    use crate::seed::seed_sample_data;
    use crate::storage::{MemoryStorageAdapter, StorageAdapter};
    use crate::store::create_local_store;
    use crate::tracking::{TrackingCard, TrackingCardKind, TrackingIdleSpan};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    struct FailOnceOnTasksAdapter {
        inner: MemoryStorageAdapter,
        fail_next: Arc<AtomicBool>,
    }

    impl StorageAdapter for FailOnceOnTasksAdapter {
        fn get(&self, collection: CollectionName, id: &str) -> Result<Option<Value>> {
            self.inner.get(collection, id)
        }

        fn put(&self, collection: CollectionName, id: &str, value: &Value) -> Result<()> {
            if collection == CollectionName::Tasks && self.fail_next.swap(false, Ordering::SeqCst) {
                return Err(CoreError::io("disk full"));
            }
            self.inner.put(collection, id, value)
        }

        fn delete(&self, collection: CollectionName, id: &str) -> Result<()> {
            self.inner.delete(collection, id)
        }

        fn list(&self, collection: CollectionName) -> Result<Vec<Value>> {
            self.inner.list(collection)
        }

        fn clear(&self, collection: CollectionName) -> Result<()> {
            self.inner.clear(collection)
        }
    }

    fn now() -> Timestamp {
        Timestamp::new("2026-12-26T15:00:00.000Z").unwrap()
    }

    fn seeded_store() -> LocalStore {
        let store = create_local_store(MemoryStorageAdapter::new());
        seed_sample_data(&store, &DateKey::new("2026-12-26").unwrap(), &now()).unwrap();
        store
    }

    fn save_journal_entry(store: &LocalStore, body: &str, date: &str) {
        store
            .journal_entries
            .save(&JournalEntry {
                id: JournalEntryId::new(),
                body: body.to_string(),
                date: DateKey::new(date).unwrap(),
                kind: JournalEntryKind::Note,
                created_at: now(),
                updated_at: None,
                title: None,
                format: JournalEntryFormat::Plain,
                show_on_calendar: false,
                tags: Vec::new(),
                attachments: Vec::new(),
                source: JournalEntrySource::Local,
                external_id: None,
            })
            .unwrap();
    }

    fn complete_onboarding(store: &LocalStore) {
        let mut settings = AppSettings::default();
        settings.onboarding.completed_at = Some(now());
        settings.onboarding.sample_data_choice = SampleDataChoice::Sample;
        settings.onboarding.welcome_seen_at = Some(now());
        store.app_settings.save(&settings).unwrap();
    }

    fn provider_settings(mode: CoachProviderMode, base_url: &str, model: &str, api_key: &str) -> AppSettings {
        let mut settings = AppSettings::default();
        settings.coach.provider.mode = mode;
        settings.coach.provider.base_url = base_url.to_string();
        settings.coach.provider.model = model.to_string();
        settings.coach.provider.api_key = api_key.to_string();
        settings
    }

    #[test]
    fn exports_every_collection_and_restores_it_into_a_fresh_store() {
        let source = seeded_store();
        save_journal_entry(&source, "Exported note", "2026-12-20");
        complete_onboarding(&source);
        let data = export_all_data(&source, &now()).unwrap();
        assert_eq!(data.format, "superfocus-clone-export");
        assert_eq!(data.version, 1);
        assert_eq!(data.exported_at, "2026-12-26T15:00:00.000Z");
        assert_eq!(data.collections.len(), 39);
        assert_eq!(data.collections[&CollectionName::Tasks].len(), 9);
        assert_eq!(data.collections[&CollectionName::JournalEntries].len(), 2);
        assert_eq!(data.collections[&CollectionName::AppSettings].len(), 1);
        let json = serialize_data_export(&data).unwrap();
        assert!(data_export_summary(&data)
            .iter()
            .any(|row| row.label == "Tasks" && row.count == 9));

        let target = create_local_store(MemoryStorageAdapter::new());
        let result = import_all_data(&target, &json).unwrap();
        assert_eq!(result.counts[&CollectionName::Tasks], 9);
        assert_eq!(result.counts[&CollectionName::JournalEntries], 2);
        assert!(result.total > 20);
        assert_eq!(target.tasks.list().unwrap().len(), 9);
        assert!(target
            .journal_entries
            .list()
            .unwrap()
            .iter()
            .any(|entry| entry.body == "Exported note"));
        assert_eq!(
            target.app_settings.get("app").unwrap().unwrap().onboarding.sample_data_choice,
            SampleDataChoice::Sample
        );
    }

    #[test]
    fn export_sorts_items_by_id() {
        let store = seeded_store();
        let data = export_all_data(&store, &now()).unwrap();
        for (name, items) in &data.collections {
            let ids: Vec<&str> = items.iter().map(id_of).collect();
            let mut sorted = ids.clone();
            sorted.sort();
            assert_eq!(ids, sorted, "collection {name} is not sorted by id");
        }
    }

    #[test]
    fn summarizes_coach_blocking_budget_top_thing_and_tracking_collections() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let ts = now();
        store
            .coach_reports
            .save(&CoachReport {
                id: ReportId::new(),
                kind: ReportKind::Writing,
                title: "Writing report".to_string(),
                occurred_at: ts.clone(),
                source: ReportSource::Paste,
                source_label: String::new(),
                raw_text: "Can you review the launch plan by Friday?".to_string(),
                summary: String::new(),
                went_well: Vec::new(),
                not_well: Vec::new(),
                recommendations: Vec::new(),
                action_items: Vec::new(),
                target_grades: Vec::new(),
                why: Vec::new(),
                created_at: ts.clone(),
                updated_at: ts.clone(),
            })
            .unwrap();
        store
            .coach_targets
            .save(&CoachTarget {
                id: CoachTargetId::new(),
                label: "Lead with the ask".to_string(),
                detail: String::new(),
                source: CoachTargetSource::WritingReport,
                status: CoachTargetStatus::Active,
                started_at: ts.clone(),
                ended_at: None,
                grades: Vec::new(),
            })
            .unwrap();
        store
            .compass_assessments
            .save(&CompassAssessment {
                id: CompassAssessmentId::new(),
                date: DateKey::new("2026-12-26").unwrap(),
                week: DateKey::new("2026-12-21").unwrap(),
                season_id: None,
                summary: String::new(),
                answers: Vec::new(),
                goal_lines: Vec::new(),
                recommendations: Vec::new(),
                created_at: ts.clone(),
            })
            .unwrap();
        store
            .coach_kickoff
            .save(&CoachKickoff {
                status: CoachKickoffStatus::Later,
                ..CoachKickoff::default()
            })
            .unwrap();
        store
            .blocking_presets
            .save(&BlockingPreset {
                id: BlockingPresetId::new(),
                name: "Deep work".to_string(),
                mode: BlockingPresetMode::Block,
                websites: Vec::new(),
                desktop_apps: Vec::new(),
                locks_during: BlockingLocksDuring::default(),
                order: 0,
                created_at: ts.clone(),
                updated_at: ts.clone(),
            })
            .unwrap();
        store
            .attention_budget_settings
            .save(&AttentionBudgetSettings::default())
            .unwrap();
        let start = ts.to_datetime().timestamp_millis() as u64 - 60_000;
        store
            .tracking_chunks
            .save(&TrackingChunk {
                id: "chunk-1".to_string(),
                started_at_ms: start,
                ended_at_ms: start + 60_000,
                frame_timestamps_ms: Vec::new(),
                heartbeats: Vec::new(),
                video_file: None,
                video_bytes: 0,
                timezone: "local".to_string(),
                platform: "darwin".to_string(),
                created_at: ts.clone(),
            })
            .unwrap();
        store
            .tracking_idle_spans
            .save(&TrackingIdleSpan {
                id: "idle-1".to_string(),
                started_at_ms: start,
                ended_at_ms: start + 60_000,
                timezone: "local".to_string(),
                created_at: ts.clone(),
            })
            .unwrap();
        store
            .tracking_cards
            .save(&TrackingCard {
                id: "card-1".to_string(),
                started_at_ms: start,
                ended_at_ms: start + 60_000,
                label: "Deep work".to_string(),
                kind: TrackingCardKind::IdleFill,
                task_id: None,
                block_id: None,
                created_at: ts.clone(),
                updated_at: ts.clone(),
            })
            .unwrap();
        let summary = data_export_summary(&export_all_data(&store, &now()).unwrap());
        let expected = vec![
            SummaryRow { label: "Coach reports".to_string(), count: 1 },
            SummaryRow { label: "Coaching loops".to_string(), count: 1 },
            SummaryRow { label: "Compass assessments".to_string(), count: 1 },
            SummaryRow { label: "Coach kickoff".to_string(), count: 1 },
            SummaryRow { label: "Blocking presets".to_string(), count: 1 },
            SummaryRow { label: "Attention budget settings".to_string(), count: 1 },
            SummaryRow { label: "Tracking chunks".to_string(), count: 1 },
            SummaryRow { label: "Tracking idle spans".to_string(), count: 1 },
            SummaryRow { label: "Tracking cards".to_string(), count: 1 },
        ];
        for row in expected {
            assert!(summary.contains(&row), "missing summary row {row:?} in {summary:?}");
        }
    }

    #[test]
    fn scrubs_blocked_titles_in_imported_tracking_chunks_using_the_imported_blocklist() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let start = now().to_datetime().timestamp_millis() - 60_000;
        let json = serde_json::json!({
            "version": 1,
            "collections": {
                "desktopSettings": [
                    {
                        "id": "desktop",
                        "tracking": {
                            "privacyBlocklist": {
                                "blockedIdentifiers": ["com.tinyspeck.slackmacgap"],
                                "urlPatterns": ["project secret"],
                                "useDefaults": false
                            }
                        }
                    }
                ],
                "trackingChunks": [
                    {
                        "id": "chunk-1",
                        "startedAtMs": start,
                        "endedAtMs": start + 60_000,
                        "frameTimestampsMs": [],
                        "heartbeats": [
                            {
                                "ts": "2026-12-26T14:59:00.000Z",
                                "afk": false,
                                "front": "com.tinyspeck.slackmacgap",
                                "frontName": "Slack",
                                "title": "#general — Slack",
                                "blocked": false,
                                "allowed": true,
                                "idleSeconds": 0
                            },
                            {
                                "ts": "2026-12-26T14:59:01.000Z",
                                "afk": false,
                                "front": "com.google.Chrome",
                                "frontName": "Chrome",
                                "title": "Project Secret plan",
                                "blocked": false,
                                "allowed": true,
                                "idleSeconds": 0
                            },
                            {
                                "ts": "2026-12-26T14:59:02.000Z",
                                "afk": false,
                                "front": "com.microsoft.VSCode",
                                "frontName": "Code",
                                "title": "tracking.ts — hyperfocus",
                                "blocked": false,
                                "allowed": true,
                                "idleSeconds": 0
                            }
                        ],
                        "videoFile": "videos/123.mp4",
                        "videoBytes": 12,
                        "timezone": "local",
                        "platform": "darwin",
                        "createdAt": "2026-12-26T15:00:00.000Z"
                    }
                ]
            }
        })
        .to_string();
        import_all_data(&store, &json).unwrap();
        let chunks = store.tracking_chunks.list().unwrap();
        assert_eq!(chunks.len(), 1);
        let chunk = &chunks[0];
        assert_eq!(chunk.video_file.as_deref(), Some("videos/123.mp4"));
        assert!(chunk.heartbeats[0].blocked);
        assert!(!chunk.heartbeats[0].allowed);
        assert_eq!(chunk.heartbeats[0].title.as_deref(), Some("hidden by your privacy settings"));
        assert!(chunk.heartbeats[1].blocked);
        assert_eq!(chunk.heartbeats[1].title.as_deref(), Some("hidden by your privacy settings"));
        assert!(!chunk.heartbeats[2].blocked);
        assert!(chunk.heartbeats[2].allowed);
        assert_eq!(chunk.heartbeats[2].title.as_deref(), Some("tracking.ts — hyperfocus"));
    }

    #[test]
    fn rejects_tracking_chunks_whose_video_file_points_outside_the_tracking_videos_folder() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let start = now().to_datetime().timestamp_millis() - 60_000;
        let json = serde_json::json!({
            "version": 1,
            "collections": {
                "trackingChunks": [
                    {
                        "id": "chunk-1",
                        "startedAtMs": start,
                        "endedAtMs": start + 60_000,
                        "frameTimestampsMs": [],
                        "heartbeats": [],
                        "videoFile": "../../outside.mp4",
                        "videoBytes": 12,
                        "timezone": "local",
                        "platform": "darwin",
                        "createdAt": "2026-12-26T15:00:00.000Z"
                    }
                ]
            }
        })
        .to_string();
        let error = import_all_data(&store, &json).unwrap_err();
        assert!(error.to_string().contains("invalid item"));
        assert!(store.tracking_chunks.list().unwrap().is_empty());
    }

    #[test]
    fn accepts_a_persisted_store_json_shape_and_rejects_invalid_files() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let persisted = serde_json::json!({
            "version": 1,
            "collections": {
                "goals": {
                    "a": {
                        "id": "11111111-1111-4111-8111-111111111111",
                        "name": "Inbox",
                        "kind": "inbox",
                        "color": "gray",
                        "icon": "inbox",
                        "archived": false,
                        "completedAt": null,
                        "order": 0,
                        "createdAt": "2026-12-26T15:00:00.000Z"
                    }
                }
            }
        })
        .to_string();
        let parsed = parse_data_export(&persisted).unwrap();
        assert_eq!(parsed.collections[&CollectionName::Goals].len(), 1);
        let result = import_all_data(&store, &persisted).unwrap();
        assert_eq!(result.counts[&CollectionName::Goals], 1);
        assert_eq!(store.goals.list().unwrap().len(), 1);

        let error = import_all_data(&store, "not json").unwrap_err();
        assert_eq!(error.to_string(), "That file is not valid JSON.");
        let error = import_all_data(&store, r#"{"collections":{"tasks":[{"id":"bad"}]}}"#).unwrap_err();
        assert!(error.to_string().contains("invalid item"));
        assert_eq!(store.goals.list().unwrap().len(), 1);
        let result = import_all_data(&store, r#"{"collections":{}}"#).unwrap();
        assert_eq!(result.total, 0);
        assert!(store.goals.list().unwrap().is_empty());

        assert_eq!(
            import_all_data(&store, "[]").unwrap_err().to_string(),
            "That file is not a Superfocus export."
        );
        assert_eq!(
            import_all_data(&store, r#"{"collections":[]}"#).unwrap_err().to_string(),
            "That file is not a Superfocus export."
        );
        assert_eq!(
            import_all_data(&store, r#"{"collections":{"tasks":42}}"#).unwrap_err().to_string(),
            "Collection “tasks” is not a list."
        );
    }

    #[test]
    fn redacts_the_coach_provider_api_key_on_export_and_preserves_the_local_key_on_import() {
        let source = create_local_store(MemoryStorageAdapter::new());
        source
            .app_settings
            .save(&provider_settings(
                CoachProviderMode::OpenAiCompatible,
                "https://provider.example/v1",
                "demo-model",
                "local-demo-token",
            ))
            .unwrap();
        let data = export_all_data(&source, &now()).unwrap();
        let json = serialize_data_export(&data).unwrap();
        assert!(!json.contains("local-demo-token"));
        let exported_settings = &data.collections[&CollectionName::AppSettings][0];
        assert_eq!(exported_settings["coach"]["provider"]["apiKey"], json!(""));

        let target = create_local_store(MemoryStorageAdapter::new());
        target
            .app_settings
            .save(&provider_settings(
                CoachProviderMode::OpenAiCompatible,
                "https://provider.example/v1",
                "demo-model",
                "existing-token",
            ))
            .unwrap();
        import_all_data(&target, &json).unwrap();
        assert_eq!(
            target.app_settings.get("app").unwrap().unwrap().coach.provider.api_key,
            "existing-token"
        );

        let fresh = create_local_store(MemoryStorageAdapter::new());
        import_all_data(&fresh, &json).unwrap();
        assert_eq!(
            fresh.app_settings.get("app").unwrap().unwrap().coach.provider.api_key,
            ""
        );

        let other = create_local_store(MemoryStorageAdapter::new());
        other
            .app_settings
            .save(&provider_settings(
                CoachProviderMode::OpenAiCompatible,
                "https://other-provider.example/v1",
                "other-model",
                "other-token",
            ))
            .unwrap();
        import_all_data(&other, &json).unwrap();
        assert_eq!(
            other.app_settings.get("app").unwrap().unwrap().coach.provider.api_key,
            ""
        );
    }

    #[test]
    fn redacts_the_journal_transcription_api_key_on_export_and_preserves_it_on_import() {
        let source = create_local_store(MemoryStorageAdapter::new());
        let mut settings = AppSettings::default();
        settings.journal.transcription.mode = TranscriptionProviderMode::OpenAiCompatible;
        settings.journal.transcription.base_url = "https://speech.example/v1".to_string();
        settings.journal.transcription.model = "whisper-1".to_string();
        settings.journal.transcription.api_key = "speech-secret-token".to_string();
        source.app_settings.save(&settings).unwrap();
        let data = export_all_data(&source, &now()).unwrap();
        let json = serialize_data_export(&data).unwrap();
        assert!(!json.contains("speech-secret-token"));
        let exported_settings = &data.collections[&CollectionName::AppSettings][0];
        assert_eq!(exported_settings["journal"]["transcription"]["apiKey"], json!(""));

        let target = create_local_store(MemoryStorageAdapter::new());
        let mut existing = AppSettings::default();
        existing.journal.transcription.mode = TranscriptionProviderMode::OpenAiCompatible;
        existing.journal.transcription.base_url = "https://speech.example/v1".to_string();
        existing.journal.transcription.model = "whisper-1".to_string();
        existing.journal.transcription.api_key = "existing-speech-token".to_string();
        target.app_settings.save(&existing).unwrap();
        import_all_data(&target, &json).unwrap();
        assert_eq!(
            target.app_settings.get("app").unwrap().unwrap().journal.transcription.api_key,
            "existing-speech-token"
        );

        let fresh = create_local_store(MemoryStorageAdapter::new());
        import_all_data(&fresh, &json).unwrap();
        assert_eq!(
            fresh.app_settings.get("app").unwrap().unwrap().journal.transcription.api_key,
            ""
        );

        let mut legacy_export: Value = serde_json::from_str(&json).unwrap();
        legacy_export["collections"]["appSettings"][0]
            .as_object_mut()
            .unwrap()
            .remove("journal");
        import_all_data(&target, &legacy_export.to_string()).unwrap();
        assert_eq!(
            target.app_settings.get("app").unwrap().unwrap().journal.transcription.api_key,
            "existing-speech-token"
        );
    }

    #[test]
    fn failed_import_restores_the_previous_store_state() {
        let source = seeded_store();
        save_journal_entry(&source, "Imported note", "2026-12-20");
        let json = serialize_data_export(&export_all_data(&source, &now()).unwrap()).unwrap();

        let fail_next = Arc::new(AtomicBool::new(false));
        let target = create_local_store(FailOnceOnTasksAdapter {
            inner: MemoryStorageAdapter::new(),
            fail_next: Arc::clone(&fail_next),
        });
        seed_sample_data(&target, &DateKey::new("2026-12-20").unwrap(), &now()).unwrap();
        save_journal_entry(&target, "Existing note", "2026-12-19");
        let mut before = BTreeMap::new();
        for name in CollectionName::ALL {
            let mut values = target.list_values(name).unwrap();
            values.sort_by(|a, b| id_of(a).cmp(id_of(b)));
            before.insert(name, values);
        }

        fail_next.store(true, Ordering::SeqCst);
        let error = import_all_data(&target, &json).unwrap_err();
        assert!(error.to_string().contains("disk full"));

        for name in CollectionName::ALL {
            let mut actual = target.list_values(name).unwrap();
            actual.sort_by(|a, b| id_of(a).cmp(id_of(b)));
            assert_eq!(actual, before[&name], "collection {name} should match its pre-import state");
        }
    }

    #[test]
    fn import_replaces_existing_collections_and_deletes_removed_ids() {
        let store = seeded_store();
        let data = export_all_data(&store, &now()).unwrap();
        let mut trimmed = data.clone();
        let removed_id = id_of(&trimmed.collections[&CollectionName::Tasks][0]).to_string();
        trimmed.collections.get_mut(&CollectionName::Tasks).unwrap().remove(0);
        let json = serialize_data_export(&trimmed).unwrap();
        let result = import_all_data(&store, &json).unwrap();
        assert_eq!(result.counts[&CollectionName::Tasks], 8);
        let remaining = store.tasks.list().unwrap();
        assert_eq!(remaining.len(), 8);
        assert!(remaining.iter().all(|task| task.id.to_string() != removed_id));
    }
}
