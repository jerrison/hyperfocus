//! Top Thing settings, daily records, completion into the Journal, history and
//! lock preset resolution (port of `packages/core/src/topThing.ts`).

use crate::date::{add_days, date_key_of_timestamp};
use crate::domain::{
    default_top_thing_settings, BlockingPreset, DateKey, JournalEntry, JournalEntryFormat,
    JournalEntryKind, JournalEntrySource, Task, Timestamp, TopThingDay, TopThingDayState,
    TopThingSettings,
};
use crate::error::{CoreError, Result};
use crate::ids::{BlockingPresetId, JournalEntryId, TaskId};
use crate::store::LocalStore;

pub fn get_top_thing_settings(store: &LocalStore) -> Result<TopThingSettings> {
    Ok(store
        .top_thing_settings
        .get("topThing")?
        .unwrap_or_else(default_top_thing_settings))
}

pub fn save_top_thing_settings(store: &LocalStore, settings: &TopThingSettings) -> Result<TopThingSettings> {
    let next = TopThingSettings {
        id: "topThing".to_string(),
        done_note: settings.done_note,
        keep_closed: settings.keep_closed,
        preset_id: settings.preset_id,
    };
    store.top_thing_settings.save(&next)?;
    Ok(next)
}

pub fn get_top_thing_day(store: &LocalStore, date: &DateKey) -> Result<Option<TopThingDay>> {
    store.top_thing_days.get(date.as_str())
}

#[derive(Clone, Debug)]
pub struct SetTopThingInput {
    pub date: DateKey,
    pub task_id: TaskId,
    pub preset_id: Option<Option<BlockingPresetId>>,
    pub lock_off: bool,
    pub now: Timestamp,
}

pub fn set_top_thing(store: &LocalStore, input: SetTopThingInput) -> Result<TopThingDay> {
    let task = store.tasks.get(&input.task_id.to_string())?;
    if task.is_none() {
        return Err(CoreError::validation("Task not found"));
    }
    let existing = store.top_thing_days.get(input.date.as_str())?;
    let preset_id = match input.preset_id {
        Some(value) => value,
        None => existing.and_then(|day| day.preset_id),
    };
    let day = TopThingDay {
        id: input.date.clone(),
        date: input.date.clone(),
        state: TopThingDayState::Planned,
        task_id: input.task_id,
        preset_id,
        lock_off: input.lock_off,
        done_note: None,
        done_at: None,
        keep_task_open: false,
        created_at: input.now.clone(),
        updated_at: input.now,
    };
    store.top_thing_days.save(&day)?;
    Ok(day)
}

pub fn clear_top_thing(store: &LocalStore, date: &DateKey) -> Result<bool> {
    if store.top_thing_days.get(date.as_str())?.is_none() {
        return Ok(false);
    }
    store.top_thing_days.delete(date.as_str())?;
    Ok(true)
}

pub fn force_unlock_top_thing(store: &LocalStore, date: &DateKey) -> Result<bool> {
    clear_top_thing(store, date)
}

#[derive(Clone, Debug)]
pub struct CompleteTopThingInput {
    pub date: DateKey,
    pub done_note: Option<String>,
    pub keep_task_open: bool,
    pub now: Timestamp,
}

#[derive(Clone, Debug, PartialEq)]
pub struct CompleteTopThingResult {
    pub day: TopThingDay,
    pub journal_entry: Option<JournalEntry>,
    pub task: Option<Task>,
}

pub fn complete_top_thing(store: &LocalStore, input: CompleteTopThingInput) -> Result<CompleteTopThingResult> {
    let Some(day) = store.top_thing_days.get(input.date.as_str())? else {
        return Err(CoreError::validation("No top thing set for this day"));
    };
    if day.state == TopThingDayState::Done {
        return Ok(CompleteTopThingResult {
            day: day.clone(),
            journal_entry: None,
            task: store.tasks.get(&day.task_id.to_string())?,
        });
    }
    let settings = get_top_thing_settings(store)?;
    let note = input.done_note.unwrap_or_default().trim().to_string();
    if settings.done_note && note.is_empty() {
        return Err(CoreError::validation("Share what you got done to mark it done."));
    }
    let keep_task_open = input.keep_task_open;
    let next_day = TopThingDay {
        state: TopThingDayState::Done,
        done_note: if note.is_empty() { None } else { Some(note.clone()) },
        done_at: Some(input.now.clone()),
        keep_task_open,
        updated_at: input.now.clone(),
        ..day.clone()
    };
    store.top_thing_days.save(&next_day)?;

    let mut task = store.tasks.get(&day.task_id.to_string())?;
    if let Some(current) = &task {
        if !keep_task_open && current.completed_at.is_none() {
            let mut completed = current.clone();
            completed.completed_at = Some(input.now.clone());
            store.tasks.save(&completed)?;
            task = Some(completed);
        }
    }

    let mut journal_entry = None;
    if !note.is_empty() {
        let title = match &task {
            Some(task) => format!("Top Thing: {}", task.title),
            None => "Top Thing".to_string(),
        };
        let entry = create_journal_entry(
            &note,
            &input.date,
            JournalEntryKind::Reflection,
            Some(title),
            &input.now,
        );
        store.journal_entries.save(&entry)?;
        journal_entry = Some(entry);
    }
    Ok(CompleteTopThingResult {
        day: next_day,
        journal_entry,
        task,
    })
}

pub fn create_journal_entry(
    body: &str,
    date: &DateKey,
    kind: JournalEntryKind,
    title: Option<String>,
    now: &Timestamp,
) -> JournalEntry {
    JournalEntry {
        id: JournalEntryId::new(),
        body: body.to_string(),
        date: date.clone(),
        kind,
        created_at: now.clone(),
        updated_at: None,
        title,
        format: JournalEntryFormat::Plain,
        show_on_calendar: false,
        tags: Vec::new(),
        attachments: Vec::new(),
        source: JournalEntrySource::Local,
        external_id: None,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TopThingHistoryState {
    Done,
    Planned,
    Missed,
    NotPlanned,
}

impl TopThingHistoryState {
    pub fn as_str(self) -> &'static str {
        match self {
            TopThingHistoryState::Done => "done",
            TopThingHistoryState::Planned => "planned",
            TopThingHistoryState::Missed => "missed",
            TopThingHistoryState::NotPlanned => "notPlanned",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TopThingHistoryEntry {
    pub date: DateKey,
    pub state: TopThingHistoryState,
}

pub fn top_thing_history(
    days: &[TopThingDay],
    today_key: &DateKey,
    count: usize,
) -> Vec<TopThingHistoryEntry> {
    let mut entries = Vec::new();
    for offset in (0..count).rev() {
        let date = add_days(today_key, -(offset as i64));
        let day = days.iter().find(|day| day.date == date);
        let state = match day.map(|day| day.state) {
            Some(TopThingDayState::Done) => TopThingHistoryState::Done,
            Some(TopThingDayState::Planned) => {
                if &date == today_key {
                    TopThingHistoryState::Planned
                } else {
                    TopThingHistoryState::Missed
                }
            }
            None => TopThingHistoryState::NotPlanned,
        };
        entries.push(TopThingHistoryEntry { date, state });
    }
    entries
}

pub fn top_thing_history_summary(entries: &[TopThingHistoryEntry]) -> (u32, u32) {
    let mut set_on = 0;
    let mut done_on = 0;
    for entry in entries {
        if entry.state != TopThingHistoryState::NotPlanned {
            set_on += 1;
        }
        if entry.state == TopThingHistoryState::Done {
            done_on += 1;
        }
    }
    (set_on, done_on)
}

pub fn top_thing_lock_preset(
    day: Option<&TopThingDay>,
    settings: &TopThingSettings,
    presets: &[BlockingPreset],
) -> Option<BlockingPreset> {
    let day = day?;
    if day.state != TopThingDayState::Planned || day.lock_off {
        return None;
    }
    if !settings.keep_closed {
        return None;
    }
    let explicit_id = day.preset_id.or(settings.preset_id);
    if let Some(explicit_id) = explicit_id {
        if let Some(explicit) = presets.iter().find(|preset| preset.id == explicit_id) {
            return Some(explicit.clone());
        }
    }
    presets
        .iter()
        .find(|preset| preset.locks_during.top_thing)
        .cloned()
}

pub fn today_date_key(now: &Timestamp) -> DateKey {
    date_key_of_timestamp(now)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{
        BlockingLocksDuring, BlockingPresetMode, JournalEntryKind, Task, TopThingDayState,
    };
    use crate::ids::{BlockingPresetId, TaskId};
    use crate::storage::MemoryStorageAdapter;
    use crate::store::create_local_store;

    fn now() -> Timestamp {
        Timestamp::new("2026-12-27T10:00:00.000Z").unwrap()
    }

    fn today() -> DateKey {
        DateKey::new("2026-12-27").unwrap()
    }

    fn task() -> Task {
        Task {
            id: TaskId::new(),
            title: "Write the report".to_string(),
            notes: String::new(),
            goal_id: None,
            milestone_id: None,
            estimated_minutes: None,
            deadline: None,
            planned_for: None,
            planned_order: None,
            is_habit: false,
            recurrence: None,
            completed_at: None,
            completion_dates: Vec::new(),
            order: 0,
            created_at: now(),
        }
    }

    fn preset(overrides: impl FnOnce(&mut BlockingPreset)) -> BlockingPreset {
        let mut preset = BlockingPreset {
            id: BlockingPresetId::new(),
            name: "Deep work".to_string(),
            mode: BlockingPresetMode::Block,
            websites: Vec::new(),
            desktop_apps: Vec::new(),
            locks_during: BlockingLocksDuring::default(),
            order: 0,
            created_at: now(),
            updated_at: now(),
        };
        overrides(&mut preset);
        preset
    }

    fn day_record(task_id: TaskId, overrides: impl FnOnce(&mut TopThingDay)) -> TopThingDay {
        let mut day = TopThingDay {
            id: today(),
            date: today(),
            state: TopThingDayState::Planned,
            task_id,
            preset_id: None,
            lock_off: false,
            done_note: None,
            done_at: None,
            keep_task_open: false,
            created_at: now(),
            updated_at: now(),
        };
        overrides(&mut day);
        day
    }

    #[test]
    fn saves_settings_and_sets_clears_and_force_unlocks_a_day() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let defaults = get_top_thing_settings(&store).unwrap();
        assert!(defaults.done_note);
        assert!(defaults.keep_closed);
        assert!(defaults.preset_id.is_none());
        let saved = save_top_thing_settings(
            &store,
            &TopThingSettings {
                done_note: false,
                keep_closed: false,
                ..defaults.clone()
            },
        )
        .unwrap();
        assert!(!saved.done_note);
        assert!(!saved.keep_closed);

        let t = task();
        store.tasks.save(&t).unwrap();
        let day = set_top_thing(
            &store,
            SetTopThingInput {
                date: today(),
                task_id: t.id,
                preset_id: None,
                lock_off: false,
                now: now(),
            },
        )
        .unwrap();
        assert_eq!(day.id, today());
        assert_eq!(day.state, TopThingDayState::Planned);
        assert_eq!(day.task_id, t.id);
        assert!(!day.lock_off);
        assert_eq!(get_top_thing_day(&store, &today()).unwrap(), Some(day));

        let missing = set_top_thing(
            &store,
            SetTopThingInput {
                date: today(),
                task_id: TaskId::new(),
                preset_id: None,
                lock_off: false,
                now: now(),
            },
        );
        assert_eq!(missing.unwrap_err().to_string(), "Task not found");

        assert!(clear_top_thing(&store, &today()).unwrap());
        assert!(!clear_top_thing(&store, &today()).unwrap());

        set_top_thing(
            &store,
            SetTopThingInput {
                date: today(),
                task_id: t.id,
                preset_id: None,
                lock_off: false,
                now: now(),
            },
        )
        .unwrap();
        assert!(force_unlock_top_thing(&store, &today()).unwrap());
        assert!(get_top_thing_day(&store, &today()).unwrap().is_none());
    }

    #[test]
    fn replaces_the_day_record_when_a_new_top_thing_is_set_and_clears_preset_id_explicitly() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let t = task();
        store.tasks.save(&t).unwrap();
        let preset_id = BlockingPresetId::new();
        let first = set_top_thing(
            &store,
            SetTopThingInput {
                date: today(),
                task_id: t.id,
                preset_id: Some(Some(preset_id)),
                lock_off: true,
                now: now(),
            },
        )
        .unwrap();
        assert_eq!(first.preset_id, Some(preset_id));
        assert!(first.lock_off);
        assert_eq!(first.created_at, now());
        let later = Timestamp::new("2026-12-27T10:01:00.000Z").unwrap();
        let second = set_top_thing(
            &store,
            SetTopThingInput {
                date: today(),
                task_id: t.id,
                preset_id: Some(None),
                lock_off: false,
                now: later.clone(),
            },
        )
        .unwrap();
        assert!(second.preset_id.is_none());
        assert!(!second.lock_off);
        assert_eq!(second.created_at, later);
    }

    #[test]
    fn completes_the_top_thing_with_a_required_done_note_task_completion_and_journal_entry() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let t = task();
        store.tasks.save(&t).unwrap();
        set_top_thing(
            &store,
            SetTopThingInput {
                date: today(),
                task_id: t.id,
                preset_id: None,
                lock_off: false,
                now: now(),
            },
        )
        .unwrap();
        let empty = complete_top_thing(
            &store,
            CompleteTopThingInput {
                date: today(),
                done_note: Some("  ".to_string()),
                keep_task_open: false,
                now: now(),
            },
        );
        assert_eq!(
            empty.unwrap_err().to_string(),
            "Share what you got done to mark it done."
        );
        let result = complete_top_thing(
            &store,
            CompleteTopThingInput {
                date: today(),
                done_note: Some("Shipped the draft".to_string()),
                keep_task_open: false,
                now: now(),
            },
        )
        .unwrap();
        assert_eq!(result.day.state, TopThingDayState::Done);
        assert_eq!(result.day.done_note.as_deref(), Some("Shipped the draft"));
        assert!(!result.day.keep_task_open);
        assert_eq!(result.day.done_at, Some(now()));
        assert_eq!(result.task.as_ref().unwrap().completed_at, Some(now()));
        assert_eq!(
            store.tasks.get(&t.id.to_string()).unwrap().unwrap().completed_at,
            Some(now())
        );
        let entry = result.journal_entry.clone().unwrap();
        assert_eq!(entry.body, "Shipped the draft");
        assert_eq!(entry.date, today());
        assert_eq!(entry.kind, JournalEntryKind::Reflection);
        assert_eq!(entry.title.as_deref(), Some("Top Thing: Write the report"));
        assert_eq!(store.journal_entries.list().unwrap().len(), 1);

        let again = complete_top_thing(
            &store,
            CompleteTopThingInput {
                date: today(),
                done_note: Some("Second note".to_string()),
                keep_task_open: false,
                now: now(),
            },
        )
        .unwrap();
        assert_eq!(again.day, result.day);
        assert!(again.journal_entry.is_none());
        assert_eq!(store.journal_entries.list().unwrap().len(), 1);
    }

    #[test]
    fn can_keep_the_task_open_and_allows_an_empty_note_when_done_notes_are_off() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let t = task();
        store.tasks.save(&t).unwrap();
        set_top_thing(
            &store,
            SetTopThingInput {
                date: today(),
                task_id: t.id,
                preset_id: None,
                lock_off: false,
                now: now(),
            },
        )
        .unwrap();
        let kept = complete_top_thing(
            &store,
            CompleteTopThingInput {
                date: today(),
                done_note: Some("Good progress".to_string()),
                keep_task_open: true,
                now: now(),
            },
        )
        .unwrap();
        assert!(kept.day.keep_task_open);
        assert!(kept.task.as_ref().unwrap().completed_at.is_none());
        assert!(store.tasks.get(&t.id.to_string()).unwrap().unwrap().completed_at.is_none());
        assert!(kept.journal_entry.is_some());

        let other = task();
        store.tasks.save(&other).unwrap();
        save_top_thing_settings(
            &store,
            &TopThingSettings {
                done_note: false,
                ..get_top_thing_settings(&store).unwrap()
            },
        )
        .unwrap();
        set_top_thing(
            &store,
            SetTopThingInput {
                date: today(),
                task_id: other.id,
                preset_id: None,
                lock_off: false,
                now: now(),
            },
        )
        .unwrap();
        let empty = complete_top_thing(
            &store,
            CompleteTopThingInput {
                date: today(),
                done_note: None,
                keep_task_open: false,
                now: now(),
            },
        )
        .unwrap();
        assert_eq!(empty.day.state, TopThingDayState::Done);
        assert!(empty.day.done_note.is_none());
        assert!(empty.journal_entry.is_none());
    }

    #[test]
    fn rejects_completing_a_day_with_no_top_thing() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let error = complete_top_thing(
            &store,
            CompleteTopThingInput {
                date: today(),
                done_note: Some("Done".to_string()),
                keep_task_open: false,
                now: now(),
            },
        )
        .unwrap_err();
        assert_eq!(error.to_string(), "No top thing set for this day");
    }

    #[test]
    fn summarises_the_last_seven_days() {
        let task_id = TaskId::new();
        let days = vec![
            day_record(task_id, |day| {
                day.date = DateKey::new("2026-12-27").unwrap();
                day.state = TopThingDayState::Done;
            }),
            day_record(task_id, |day| {
                day.date = DateKey::new("2026-12-26").unwrap();
                day.state = TopThingDayState::Planned;
            }),
            day_record(task_id, |day| {
                day.date = DateKey::new("2026-12-24").unwrap();
                day.state = TopThingDayState::Done;
            }),
            day_record(task_id, |day| {
                day.date = DateKey::new("2026-12-21").unwrap();
            }),
        ];
        let history = top_thing_history(&days, &today(), 7);
        assert_eq!(history.len(), 7);
        assert_eq!(history[6].date, today());
        assert_eq!(history[6].state, TopThingHistoryState::Done);
        assert_eq!(history[5].date, DateKey::new("2026-12-26").unwrap());
        assert_eq!(history[5].state, TopThingHistoryState::Missed);
        assert_eq!(history[4].state, TopThingHistoryState::NotPlanned);
        assert_eq!(history[3].state, TopThingHistoryState::Done);
        assert_eq!(history[0].date, DateKey::new("2026-12-21").unwrap());
        assert_eq!(history[0].state, TopThingHistoryState::Missed);
        let (set_on, done_on) = top_thing_history_summary(&history);
        assert_eq!((set_on, done_on), (4, 2));
    }

    #[test]
    fn picks_the_lock_preset_from_the_day_settings_or_a_preset_that_locks_during_top_thing() {
        let task_id = TaskId::new();
        let fallback = preset(|preset| {
            preset.name = "Fallback".to_string();
            preset.locks_during.top_thing = true;
        });
        let explicit = preset(|preset| preset.name = "Explicit".to_string());
        let presets = vec![fallback.clone(), explicit.clone()];
        let settings = TopThingSettings::default();
        let planned = day_record(task_id, |_| {});
        assert_eq!(
            top_thing_lock_preset(Some(&planned), &settings, &presets).map(|preset| preset.name),
            Some("Fallback".to_string())
        );
        let with_day_preset = day_record(task_id, |day| day.preset_id = Some(explicit.id));
        assert_eq!(
            top_thing_lock_preset(Some(&with_day_preset), &settings, &presets).map(|preset| preset.name),
            Some("Explicit".to_string())
        );
        let with_settings_preset = TopThingSettings {
            preset_id: Some(explicit.id),
            ..settings.clone()
        };
        assert_eq!(
            top_thing_lock_preset(Some(&planned), &with_settings_preset, &presets).map(|preset| preset.name),
            Some("Explicit".to_string())
        );
        let off = TopThingSettings {
            keep_closed: false,
            ..settings.clone()
        };
        assert!(top_thing_lock_preset(Some(&planned), &off, &presets).is_none());
        let lock_off = day_record(task_id, |day| day.lock_off = true);
        assert!(top_thing_lock_preset(Some(&lock_off), &settings, &presets).is_none());
        let done = day_record(task_id, |day| day.state = TopThingDayState::Done);
        assert!(top_thing_lock_preset(Some(&done), &settings, &presets).is_none());
        let no_marked = vec![explicit.clone()];
        assert!(top_thing_lock_preset(Some(&planned), &settings, &no_marked).is_none());
        assert!(top_thing_lock_preset(None, &settings, &presets).is_none());
        let missing_explicit = TopThingSettings {
            preset_id: Some(BlockingPresetId::new()),
            ..settings
        };
        assert_eq!(
            top_thing_lock_preset(Some(&planned), &missing_explicit, &presets).map(|preset| preset.name),
            Some("Fallback".to_string())
        );
    }
}
