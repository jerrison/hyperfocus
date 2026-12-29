use serde_json::Value;
use sf_core::*;
use std::collections::BTreeMap;
use std::sync::Arc;

const TS_STORE: &str = include_str!("fixtures/ts-store.json");
const TS_EXPORT: &str = include_str!("fixtures/ts-export.json");
const NOW: &str = "2026-12-26T15:00:00.000Z";

fn now() -> Timestamp {
    Timestamp::new(NOW).unwrap()
}

fn id_str(value: &Value) -> &str {
    value.get("id").and_then(Value::as_str).unwrap_or("")
}

fn first_diff(expected: &Value, actual: &Value, path: &str) -> Option<String> {
    match (expected, actual) {
        (Value::Object(expected_map), Value::Object(actual_map)) => {
            for (key, expected_value) in expected_map {
                match actual_map.get(key) {
                    Some(actual_value) => {
                        if let Some(diff) = first_diff(expected_value, actual_value, &format!("{path}.{key}")) {
                            return Some(diff);
                        }
                    }
                    None => return Some(format!("{path}.{key}: missing in actual")),
                }
            }
            for key in actual_map.keys() {
                if !expected_map.contains_key(key) {
                    return Some(format!("{path}.{key}: extra in actual"));
                }
            }
            None
        }
        (Value::Array(expected_items), Value::Array(actual_items)) => {
            if expected_items.len() != actual_items.len() {
                return Some(format!(
                    "{path}: array length {} expected, {} actual",
                    expected_items.len(),
                    actual_items.len()
                ));
            }
            for (index, (expected_item, actual_item)) in expected_items.iter().zip(actual_items).enumerate() {
                if let Some(diff) = first_diff(expected_item, actual_item, &format!("{path}[{index}]")) {
                    return Some(diff);
                }
            }
            None
        }
        _ => {
            if expected != actual {
                Some(format!("{path}: expected {expected}, got {actual}"))
            } else {
                None
            }
        }
    }
}

fn load_store_from_file(contents: &str) -> (tempfile::TempDir, std::path::PathBuf, LocalStore) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("store.json");
    std::fs::write(&path, contents).unwrap();
    let adapter = Arc::new(JsonFileStorageAdapter::from_path(&path));
    let store = LocalStore::new(adapter);
    (dir, path, store)
}

#[test]
fn ts_store_json_loads_every_collection_in_rust() {
    let (_dir, _path, store) = load_store_from_file(TS_STORE);

    let seasons = store.seasons.list().unwrap();
    assert_eq!(seasons.len(), 1);
    let season = &seasons[0];
    assert_eq!(season.name, "Winter 2026");
    assert_eq!(season.number, 1);
    assert_eq!(season.start_date.as_str(), "2026-12-21");
    assert_eq!(season.end_date.as_str(), "2027-03-20");
    assert_eq!(season.status, SeasonStatus::Active);
    assert_eq!(season.manifesto_signer_name.as_deref(), Some("Jerrison Li"));
    assert_eq!(season.created_at.as_str(), NOW);

    let goals = store.goals.list().unwrap();
    assert_eq!(goals.len(), 7);
    assert_eq!(goals[0].name, "Get parents' OK for a limited PMT trial");
    assert_eq!(goals[4].name, "Inbox");
    assert_eq!(goals[4].kind, GoalKind::Inbox);
    assert_eq!(goals[6].name, "Health & Habits");
    assert_eq!(goals[6].kind, GoalKind::Support);

    let milestones = store.milestones.list().unwrap();
    assert_eq!(milestones.len(), 4);
    assert_eq!(milestones[0].title, "PMT trial approved");

    let tasks = store.tasks.list().unwrap();
    assert_eq!(tasks.len(), 9);
    assert_eq!(tasks[0].title, "Configuring GitHub Copilot and Stripe tax settings");
    assert_eq!(tasks[0].estimated_minutes, Some(60));
    assert_eq!(tasks[2].title, "Draft the season plan");
    assert!(tasks[2].completed_at.is_some());
    assert!(tasks[6].is_habit);

    let subtasks = store.subtasks.list().unwrap();
    assert_eq!(subtasks.len(), 4);
    assert_eq!(subtasks[0].title, "Enable Copilot billing");

    let blocks = store.blocks.list().unwrap();
    assert_eq!(blocks.len(), 11);
    assert_eq!(blocks[0].title, "Deep work");
    assert_eq!(blocks[0].block_type, BlockType::Protected);
    assert_eq!(
        blocks[0].recurrence.as_deref(),
        Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")
    );
    assert_eq!(blocks[1].title, "lunch");
    assert!(blocks[1].excluded_from_focus_score);
    assert_eq!(blocks[3].title, "Draft the season plan");
    assert!(blocks[3].is_completed);
    assert_eq!(blocks[10].title, "Winter break");
    assert!(blocks[10].is_all_day);

    let sessions = store.focus_sessions.list().unwrap();
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0].status, FocusSessionStatus::Ended);
    assert_eq!(sessions[0].focus_quality, Some(83));
    assert_eq!(sessions[0].planned_duration_ms, Some(3_600_000));
    assert_eq!(sessions[0].label.as_deref(), Some("Draft the season plan"));
    assert_eq!(sessions[0].block_id, Some(blocks[3].id));
    assert_eq!(sessions[0].task_id, Some(tasks[2].id));

    let entries = store.journal_entries.list().unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].body, "Season kickoff: protect the mornings and ship the calendar.");
    assert_eq!(entries[0].kind, JournalEntryKind::Note);

    let settings = store.settings.get("calendar").unwrap().unwrap();
    assert_eq!(settings.view, CalendarView::Day);
    assert_eq!(settings.hour_height, 80);
    assert_eq!(settings.time_format, TimeFormat::TwelveHour);
    assert_eq!(settings.protected_time_scope, ProtectedTimeScope::Today);
    assert!(settings.show_all_finished_tasks);

    let focus_settings = store.focus_settings.get("focus").unwrap().unwrap();
    assert!(focus_settings.pomodoro.enabled);
    assert_eq!(focus_settings.pomodoro.work_minutes, 50);
    assert_eq!(focus_settings.pomodoro.break_minutes, 10);
    assert_eq!(focus_settings.chime_style, ChimeStyle::Bowl);
    assert!(!focus_settings.update_block_times);

    let reminder_settings = store.reminder_settings.get("reminders").unwrap().unwrap();
    assert_eq!(reminder_settings.lead_seconds, 300);
    assert_eq!(reminder_settings.dismissed.day.as_str(), "2026-12-26");
    assert_eq!(reminder_settings.dismissed.keys, vec!["block-1".to_string()]);

    let music_settings = store.music_settings.get("music").unwrap().unwrap();
    assert_eq!(music_settings.volume, 55);
    assert_eq!(music_settings.station, Some(MusicStationId::Lofi));
    assert_eq!(music_settings.track.as_deref(), Some("Slow Morning"));
    assert!(!music_settings.playing);

    let desktop_settings = store.desktop_settings.get("desktop").unwrap().unwrap();
    assert!(desktop_settings.notification_permission_primed);
    assert_eq!(desktop_settings.budget_heads_up.keys, vec!["budget-1".to_string()]);
    assert_eq!(desktop_settings.summary_owner, Some(SummaryOwner::Main));
    assert!(desktop_settings.summary_migration_done);
    assert_eq!(
        desktop_settings.tracking.privacy_blocklist.blocked_identifiers,
        vec!["com.tinyspeck.slackmacgap".to_string()]
    );
    assert_eq!(
        desktop_settings.tracking.privacy_blocklist.url_patterns,
        vec!["project secret".to_string()]
    );
    assert!(!desktop_settings.tracking.privacy_blocklist.use_defaults);
    assert!(desktop_settings.tracking.did_seed_default_blocked_apps);
    assert!(desktop_settings.tracking.did_prompt_screen_recording);
    assert!(desktop_settings.tracking.intro_seen);
    assert_eq!(desktop_settings.tracking.tracking_since_ms, Some(1_798_326_000_000));

    let blocking_settings = store.blocking_settings.get("blocking").unwrap().unwrap();
    assert_eq!(blocking_settings.hold_seconds, Some(HoldSeconds::Twenty));
    assert!(blocking_settings.website_blocking.hosts_applied);
    assert_eq!(blocking_settings.website_blocking.last_applied_at, Some(now()));
    assert_eq!(blocking_settings.website_blocking.extension_generated_at, None);

    let top_thing_settings = store.top_thing_settings.get("topThing").unwrap().unwrap();
    assert!(!top_thing_settings.done_note);
    assert!(top_thing_settings.keep_closed);

    let mobile_settings = store.mobile_settings.get("mobile").unwrap().unwrap();
    assert!(mobile_settings.blocking.enabled);
    assert_eq!(mobile_settings.blocking.apps.len(), 1);
    assert_eq!(mobile_settings.blocking.apps[0].package_name, "com.instagram.android");
    assert_eq!(mobile_settings.blocking.selection.apps, 1);
    assert!(mobile_settings.notifications.quiet_hours.enabled);
    assert_eq!(mobile_settings.notifications.quiet_hours.start_minutes, 1380);
    assert_eq!(mobile_settings.notifications.quiet_hours.end_minutes, 450);
    assert_eq!(mobile_settings.notifications.lead_seconds, 300);
    assert!(!mobile_settings.widgets.enabled);

    let toolkit_settings = store.toolkit_settings.get("toolkit").unwrap().unwrap();
    assert!(toolkit_settings.extensions.pomodoro);
    assert!(toolkit_settings.extensions.top_thing);
    assert!(toolkit_settings.extensions.attention_budget);
    assert!(!toolkit_settings.extensions.distraction_blocking);
    assert!(toolkit_settings.extensions.stack);
    assert_eq!(toolkit_settings.system_calendar.last_file_name.as_deref(), Some("work.ics"));
    assert_eq!(toolkit_settings.system_calendar.event_count, 3);

    let app_settings = store.app_settings.get("app").unwrap().unwrap();
    assert_eq!(app_settings.profile.display_name, "Friend");
    assert_eq!(app_settings.onboarding.sample_data_choice, SampleDataChoice::Sample);
    assert_eq!(app_settings.onboarding.completed_at, Some(now()));
    assert!(app_settings.sidebar_tasks_shortcut);
    assert_eq!(app_settings.coach.provider.mode, CoachProviderMode::OpenAiCompatible);
    assert_eq!(app_settings.coach.provider.api_key, "store-demo-token");
    assert_eq!(
        app_settings.journal.transcription.mode,
        TranscriptionProviderMode::OpenAiCompatible
    );
    assert_eq!(app_settings.journal.transcription.api_key, "store-speech-token");

    let kickoff = store.coach_kickoff.get("kickoff").unwrap().unwrap();
    assert_eq!(kickoff.status, CoachKickoffStatus::InProgress);
    assert_eq!(kickoff.step, 2);
    assert_eq!(kickoff.answers.get("focus").map(String::as_str), Some("Ship the Rust rewrite"));

    let syncs = store.coach_syncs.list().unwrap();
    assert_eq!(syncs.len(), 1);
    assert_eq!(syncs[0].name, "Daily sync");
    assert_eq!(syncs[0].time, "08:00");
    assert_eq!(syncs[0].weekdays, vec![1, 2, 3, 4, 5]);
    assert_eq!(syncs[0].instructions, "Plan the day");

    for name in CollectionName::ALL {
        let values = store.list_values(name).unwrap();
        let expected = serde_json::from_str::<Value>(TS_STORE).unwrap()["collections"]
            .get(name.as_str())
            .and_then(Value::as_object)
            .map(|bucket| bucket.len())
            .unwrap_or(0);
        assert_eq!(values.len(), expected, "collection {name} count");
    }
}

#[test]
fn ts_store_json_round_trips_through_rust() {
    let parsed = parse_persisted_store(Some(TS_STORE));
    let reserialized = serde_json::to_value(&parsed).unwrap();
    let original: Value = serde_json::from_str(TS_STORE).unwrap();
    assert_eq!(reserialized, original);

    let (_dir, path, store) = load_store_from_file(TS_STORE);
    let before: BTreeMap<CollectionName, Vec<Value>> = CollectionName::ALL
        .into_iter()
        .map(|name| (name, store.list_values(name).unwrap()))
        .collect();

    let new_task = Task {
        id: TaskId::new(),
        title: "Added in Rust".to_string(),
        notes: "Round-trip".to_string(),
        goal_id: before[&CollectionName::Goals]
            .first()
            .and_then(|goal| goal.get("id"))
            .and_then(Value::as_str)
            .map(|id| id.parse::<GoalId>().unwrap()),
        milestone_id: None,
        estimated_minutes: Some(25),
        deadline: None,
        planned_for: Some(DateKey::new("2026-12-27").unwrap()),
        planned_order: Some(0),
        is_habit: false,
        recurrence: None,
        completed_at: None,
        completion_dates: Vec::new(),
        order: 9,
        created_at: now(),
    };
    store.tasks.save(&new_task).unwrap();

    let raw = std::fs::read_to_string(&path).unwrap();
    assert!(is_persisted_store(&raw));
    let reloaded_adapter = Arc::new(JsonFileStorageAdapter::from_path(&path));
    let reloaded = LocalStore::new(reloaded_adapter);
    assert_eq!(reloaded.tasks.list().unwrap().len(), 10);
    let saved = reloaded.tasks.get(&new_task.id.to_string()).unwrap().unwrap();
    assert_eq!(saved.title, "Added in Rust");
    assert_eq!(saved.notes, "Round-trip");

    for name in CollectionName::ALL {
        let mut after = reloaded.list_values(name).unwrap();
        if name == CollectionName::Tasks {
            let added_id = new_task.id.to_string();
            after.retain(|item| item.get("id").and_then(Value::as_str) != Some(added_id.as_str()));
        }
        let mut before_values = before[&name].clone();
        before_values.sort_by(|a, b| id_str(a).cmp(id_str(b)));
        after.sort_by(|a, b| id_str(a).cmp(id_str(b)));
        assert_eq!(after, before_values, "collection {name} changed after round-trip");
    }

    let exported = export_all_data(&reloaded, &now()).unwrap();
    let fresh = create_local_store(MemoryStorageAdapter::new());
    import_all_data(&fresh, &serialize_data_export(&exported).unwrap()).unwrap();
    for name in CollectionName::ALL {
        let mut imported = fresh.list_values(name).unwrap();
        if name == CollectionName::Tasks {
            let added_id = new_task.id.to_string();
            imported.retain(|item| item.get("id").and_then(Value::as_str) != Some(added_id.as_str()));
        }
        let mut original_values = reloaded.list_values(name).unwrap();
        if name == CollectionName::Tasks {
            let added_id = new_task.id.to_string();
            original_values.retain(|item| item.get("id").and_then(Value::as_str) != Some(added_id.as_str()));
        }
        if name == CollectionName::AppSettings {
            for value in original_values.iter_mut() {
                value["coach"]["provider"]["apiKey"] = Value::String(String::new());
                value["journal"]["transcription"]["apiKey"] = Value::String(String::new());
            }
        }
        imported.sort_by(|a, b| id_str(a).cmp(id_str(b)));
        original_values.sort_by(|a, b| id_str(a).cmp(id_str(b)));
        assert_eq!(imported, original_values, "collection {name} export/import round-trip");
    }
}

#[test]
fn ts_export_imports_and_reexports_identically() {
    let expected: Value = serde_json::from_str(TS_EXPORT).unwrap();
    let expected_collections = expected["collections"].as_object().unwrap();
    assert_eq!(expected["format"], "superfocus-clone-export");
    assert_eq!(expected["version"], 1);
    assert_eq!(expected["exportedAt"], NOW);
    assert_eq!(expected_collections.len(), 39);

    let store = create_local_store(MemoryStorageAdapter::new());
    let result = import_all_data(&store, TS_EXPORT).unwrap();
    let mut expected_total = 0usize;
    for name in CollectionName::ALL {
        let expected_len = expected_collections[name.as_str()].as_array().unwrap().len();
        expected_total += expected_len;
        assert_eq!(result.counts[&name], expected_len, "count for {name}");
    }
    assert_eq!(result.total, expected_total);
    assert_eq!(result.counts[&CollectionName::Tasks], 9);
    assert_eq!(result.counts[&CollectionName::Blocks], 11);
    assert_eq!(result.counts[&CollectionName::JournalEntries], 3);
    assert_eq!(result.counts[&CollectionName::CoachMessages], 2);
    assert_eq!(result.counts[&CollectionName::Notices], 2);
    assert_eq!(result.counts[&CollectionName::CoachSyncs], 3);
    assert_eq!(result.counts[&CollectionName::TrackingChunks], 1);
    assert_eq!(result.counts[&CollectionName::AppSettings], 1);

    let journal = store.journal_entries.list().unwrap();
    let with_photo = journal
        .iter()
        .find(|entry| entry.body == "With a photo")
        .expect("journal entry with photo");
    assert_eq!(with_photo.format, JournalEntryFormat::Markdown);
    assert_eq!(with_photo.attachments.len(), 1);
    assert_eq!(with_photo.attachments[0].kind, JournalAttachmentKind::Photo);
    assert_eq!(with_photo.attachments[0].name, "photo.png");

    let plans = store.season_plans.list().unwrap();
    assert_eq!(plans.len(), 1);
    assert_eq!(plans[0].step, SeasonPlanStep::Ramble);
    assert_eq!(plans[0].duration_weeks, 12);
    assert_eq!(plans[0].draft_goals[0].name, "Run a half marathon");
    assert_eq!(plans[0].followups[0].answer, "Finish strong");

    let presets = store.blocking_presets.list().unwrap();
    assert_eq!(presets.len(), 1);
    assert_eq!(presets[0].name, "Deep work");
    assert_eq!(presets[0].websites, vec!["x.com", "news.ycombinator.com"]);
    assert_eq!(presets[0].desktop_apps[0].bundle_id, "com.tinyspeck.slackmacgap");
    assert!(presets[0].locks_during.focus);
    assert!(presets[0].locks_during.protected_time);
    assert!(presets[0].locks_during.top_thing);

    let budget = store.attention_budget_settings.get("budget").unwrap().unwrap();
    assert_eq!(budget.limits.len(), 1);
    let limit = &budget.limits[0];
    assert_eq!(limit.name, "Social");
    assert_eq!(limit.limit_minutes, 30);
    assert_eq!(limit.weekdays, vec![1, 2, 3, 4, 5]);
    assert_eq!(limit.items.len(), 2);
    assert_eq!(
        limit.items[0],
        AttentionBudgetItem::DesktopApp {
            bundle_id: "com.burbn.instagram".to_string(),
            name: "Instagram".to_string(),
            icon: None,
        }
    );
    assert_eq!(
        limit.items[1],
        AttentionBudgetItem::Website {
            url_pattern: "x.com".to_string()
        }
    );

    let days = store.attention_budget_days.list().unwrap();
    assert_eq!(days.len(), 1);
    assert_eq!(days[0].id.as_str(), "2026-12-26");
    assert_eq!(days[0].used_ms[&limit.id.to_string()].value(), 75_000.0);
    assert_eq!(days[0].extended_seconds[&limit.id.to_string()].value(), 120.0);
    assert_eq!(days[0].warned, vec![limit.id.to_string()]);
    assert_eq!(
        days[0].unlocked_today[&limit.id.to_string()].reason.as_deref(),
        Some("Quick check")
    );

    let reports = store.coach_reports.list().unwrap();
    assert_eq!(reports.len(), 1);
    assert_eq!(reports[0].kind, ReportKind::Writing);
    assert_eq!(reports[0].source, ReportSource::Paste);
    assert_eq!(reports[0].title, "Writing review · 2026-12-26");
    assert_eq!(
        reports[0].raw_text,
        "Can you review the launch plan by Friday? We need to confirm the rollout."
    );
    assert!(!reports[0].went_well.is_empty());
    assert!(!reports[0].recommendations.is_empty());
    assert_eq!(reports[0].target_grades.len(), 1);
    assert_eq!(reports[0].target_grades[0].label, "Lead with the ask");
    assert!((1..=5).contains(&reports[0].target_grades[0].score));

    let targets = store.coach_targets.list().unwrap();
    assert_eq!(targets.len(), 1);
    assert_eq!(targets[0].label, "Lead with the ask");
    assert_eq!(targets[0].detail, "Open with the decision");
    assert_eq!(targets[0].grades.len(), 1);
    assert_eq!(targets[0].grades[0].report_id, reports[0].id);

    let assessments = store.compass_assessments.list().unwrap();
    assert_eq!(assessments.len(), 1);
    assert!(!assessments[0].goal_lines.is_empty());
    assert!(!assessments[0].recommendations.is_empty());
    assert_eq!(assessments[0].date.as_str(), "2026-12-26");
    assert_eq!(assessments[0].week.as_str(), "2026-12-21");

    let threads = store.coach_threads.list().unwrap();
    assert_eq!(threads.len(), 1);
    assert_eq!(threads[0].title, "Launch plan");
    let messages = store.coach_messages.list().unwrap();
    assert_eq!(messages.len(), 2);
    let coach_message = messages
        .iter()
        .find(|message| message.role == CoachMessageRole::Coach)
        .expect("coach message");
    assert_eq!(coach_message.suggestions, vec!["Plan tomorrow", "Review week"]);
    let proposal = coach_message.proposal.as_ref().expect("proposal");
    assert_eq!(proposal.id, "proposal-1");
    assert_eq!(proposal.kind, CoachProposalKind::CreateTask);
    assert_eq!(proposal.payload["title"], "Review launch plan");

    let memory = store.coach_memory.list().unwrap();
    assert_eq!(memory.len(), 1);
    assert_eq!(memory[0].kind, CoachMemoryKind::Preference);
    assert_eq!(memory[0].source, CoachMemorySource::Answer);
    assert_eq!(memory[0].text, "Prefers deep work in the morning");

    let syncs = store.coach_syncs.list().unwrap();
    assert_eq!(syncs.len(), 3);
    let weekly = syncs
        .iter()
        .find(|sync| sync.name == "Weekly review")
        .expect("weekly sync");
    assert_eq!(weekly.kind, CoachSyncKind::Weekly);
    assert_eq!(weekly.time, "16:30");
    assert_eq!(weekly.weekdays, vec![5]);

    let sync_sessions = store.sync_sessions.list().unwrap();
    assert_eq!(sync_sessions.len(), 1);
    assert_eq!(sync_sessions[0].status, SyncSessionStatus::Completed);
    assert_eq!(sync_sessions[0].answers[0].answer, "Ship the Rust core");
    assert_eq!(sync_sessions[0].thread_id, Some(threads[0].id));

    let loops = store.loops.list().unwrap();
    assert_eq!(loops.len(), 1);
    assert_eq!(loops[0].name, "Morning brief");
    assert_eq!(loops[0].template_id.as_deref(), Some("morning-brief"));
    assert_eq!(loops[0].schedule, LoopSchedule::Daily);
    let loop_runs = store.loop_runs.list().unwrap();
    assert_eq!(loop_runs.len(), 1);
    assert_eq!(loop_runs[0].status, LoopRunStatus::Ok);
    assert_eq!(loop_runs[0].loop_id, loops[0].id);

    let unlocks = store.blocking_unlocks.list().unwrap();
    assert_eq!(unlocks.len(), 1);
    assert_eq!(unlocks[0].kind, BlockingUnlockKind::Timed);
    assert_eq!(unlocks[0].window_id, "window-1");

    let notices = store.notices.list().unwrap();
    assert_eq!(notices.len(), 2);
    assert_eq!(notices.iter().filter(|notice| notice.report_id.is_some()).count(), 1);
    let report_notice = notices
        .iter()
        .find(|notice| notice.report_id.is_some())
        .unwrap();
    assert_eq!(report_notice.report_id.as_deref(), Some(reports[0].id.to_string().as_str()));

    let top_thing_days = store.top_thing_days.list().unwrap();
    assert_eq!(top_thing_days.len(), 1);
    assert_eq!(top_thing_days[0].id.as_str(), "2026-12-26");
    let top_task = store
        .tasks
        .list()
        .unwrap()
        .into_iter()
        .find(|task| task.id == top_thing_days[0].task_id)
        .expect("top thing task");
    assert_eq!(top_task.title, "Configuring GitHub Copilot and Stripe tax settings");
    assert_eq!(top_thing_days[0].preset_id, Some(presets[0].id));
    let top_thing_settings = store.top_thing_settings.get("topThing").unwrap().unwrap();
    assert!(!top_thing_settings.done_note);
    assert!(!top_thing_settings.keep_closed);

    let chunks = store.tracking_chunks.list().unwrap();
    assert_eq!(chunks.len(), 1);
    assert_eq!(chunks[0].video_file.as_deref(), Some("videos/1.mp4"));
    assert_eq!(chunks[0].frame_timestamps_ms, vec![1_798_325_940_000, 1_798_325_950_000]);
    assert_eq!(chunks[0].heartbeats.len(), 2);
    assert!(chunks[0].heartbeats[0].blocked);
    assert_eq!(chunks[0].heartbeats[1].idle_seconds.value(), 12.5);
    let spans = store.tracking_idle_spans.list().unwrap();
    assert_eq!(spans.len(), 1);
    let cards = store.tracking_cards.list().unwrap();
    assert_eq!(cards.len(), 1);
    assert_eq!(cards[0].label, "Deep work");
    assert_eq!(cards[0].task_id, Some(top_task.id));

    let app_settings = store.app_settings.get("app").unwrap().unwrap();
    assert_eq!(app_settings.onboarding.sample_data_choice, SampleDataChoice::Sample);
    assert_eq!(app_settings.coach.provider.api_key, "");
    assert_eq!(app_settings.journal.transcription.api_key, "");
    assert_eq!(app_settings.coach.provider.base_url, "https://provider.example/v1");
    assert_eq!(app_settings.coach.provider.model, "demo-model");

    let desktop = store.desktop_settings.get("desktop").unwrap().unwrap();
    assert_eq!(desktop.summary_owner, Some(SummaryOwner::Widget));
    assert_eq!(
        desktop.tracking.privacy_blocklist.blocked_identifiers,
        vec!["com.tinyspeck.slackmacgap".to_string()]
    );

    let exported = export_all_data(&store, &now()).unwrap();
    let serialized = serialize_data_export(&exported).unwrap();
    let rust_export: Value = serde_json::from_str(&serialized).unwrap();
    if let Some(diff) = first_diff(&expected, &rust_export, "$") {
        panic!("re-export differs from the TypeScript export: {diff}");
    }
    assert_eq!(rust_export, expected);
    assert_eq!(
        data_export_summary(&exported),
        vec![
            SummaryRow { label: "Seasons".to_string(), count: 1 },
            SummaryRow { label: "Goals".to_string(), count: 7 },
            SummaryRow { label: "Milestones".to_string(), count: 4 },
            SummaryRow { label: "Tasks".to_string(), count: 9 },
            SummaryRow { label: "Subtasks".to_string(), count: 4 },
            SummaryRow { label: "Blocks".to_string(), count: 11 },
            SummaryRow { label: "Focus sessions".to_string(), count: 1 },
            SummaryRow { label: "Journal entries".to_string(), count: 3 },
            SummaryRow { label: "Coach conversations".to_string(), count: 1 },
            SummaryRow { label: "Coach messages".to_string(), count: 2 },
            SummaryRow { label: "Coach memory".to_string(), count: 1 },
            SummaryRow { label: "Syncs".to_string(), count: 1 },
            SummaryRow { label: "Coach reports".to_string(), count: 1 },
            SummaryRow { label: "Coaching loops".to_string(), count: 1 },
            SummaryRow { label: "Compass assessments".to_string(), count: 1 },
            SummaryRow { label: "Coach kickoff".to_string(), count: 1 },
            SummaryRow { label: "Loops".to_string(), count: 1 },
            SummaryRow { label: "Loop runs".to_string(), count: 1 },
            SummaryRow { label: "Blocking presets".to_string(), count: 1 },
            SummaryRow { label: "Blocking settings".to_string(), count: 1 },
            SummaryRow { label: "Blocking unlocks".to_string(), count: 1 },
            SummaryRow { label: "Attention budget settings".to_string(), count: 1 },
            SummaryRow { label: "Attention budget days".to_string(), count: 1 },
            SummaryRow { label: "Top Thing settings".to_string(), count: 1 },
            SummaryRow { label: "Top Thing days".to_string(), count: 1 },
            SummaryRow { label: "Tracking chunks".to_string(), count: 1 },
            SummaryRow { label: "Tracking idle spans".to_string(), count: 1 },
            SummaryRow { label: "Tracking cards".to_string(), count: 1 },
        ]
    );
}

#[test]
fn importing_the_ts_export_preserves_a_matching_local_provider_key() {
    let store = create_local_store(MemoryStorageAdapter::new());
    let mut existing = AppSettings::default();
    existing.coach.provider.mode = CoachProviderMode::OpenAiCompatible;
    existing.coach.provider.base_url = "https://provider.example/v1".to_string();
    existing.coach.provider.model = "demo-model".to_string();
    existing.coach.provider.api_key = "existing-token".to_string();
    existing.journal.transcription.mode = TranscriptionProviderMode::OpenAiCompatible;
    existing.journal.transcription.base_url = "https://speech.example/v1".to_string();
    existing.journal.transcription.model = "whisper-1".to_string();
    existing.journal.transcription.api_key = "existing-speech-token".to_string();
    store.app_settings.save(&existing).unwrap();

    import_all_data(&store, TS_EXPORT).unwrap();
    let settings = store.app_settings.get("app").unwrap().unwrap();
    assert_eq!(settings.coach.provider.api_key, "existing-token");
    assert_eq!(settings.journal.transcription.api_key, "existing-speech-token");
}

#[test]
fn importing_a_ts_export_scrubs_heartbeats_with_the_imported_blocklist() {
    let mut export: Value = serde_json::from_str(TS_EXPORT).unwrap();
    let chunk = &mut export["collections"]["trackingChunks"][0];
    chunk["heartbeats"].as_array_mut().unwrap().push(serde_json::json!({
        "ts": "2026-12-26T14:59:20.000Z",
        "afk": false,
        "front": "com.google.Chrome",
        "frontName": "Chrome",
        "title": "Project Secret launch plan",
        "blocked": false,
        "allowed": true,
        "idleSeconds": 0
    }));
    let store = create_local_store(MemoryStorageAdapter::new());
    import_all_data(&store, &export.to_string()).unwrap();
    let chunks = store.tracking_chunks.list().unwrap();
    let added = chunks[0].heartbeats.last().unwrap();
    assert!(added.blocked);
    assert!(!added.allowed);
    assert_eq!(added.title.as_deref(), Some(TRACKING_HIDDEN_TITLE));
}
