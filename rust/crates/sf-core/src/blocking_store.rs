//! Workspace-facing blocking, budget and Top Thing operations that keep the
//! cached collections in sync with the local store.

use crate::blocking::{
    self, AddBlockingUnlockInput, BlockingPresetPatch, BlockingState, CreateBlockingPresetInput,
};
use crate::budget::{
    self, BudgetLimitPatch, BudgetSnapshot, CreateBudgetLimitInput,
};
use crate::date::date_key_of_timestamp;
use crate::domain::{
    AttentionBudgetDay, AttentionBudgetLimit, AttentionBudgetSettings, BlockingPreset,
    BlockingSettings, BlockingUnlock, DateKey, JournalEntry, JournalEntryKind, Task, Timestamp,
    ToolkitSettings, TopThingDay, TopThingSettings,
};
use crate::error::Result;
use crate::ids::{AttentionBudgetLimitId, BlockingPresetId};
use crate::top_thing::{
    self, CompleteTopThingInput, CompleteTopThingResult, SetTopThingInput,
};
use crate::workspace::{upsert, Workspace};

impl Workspace {
    pub fn reload_blocking_cache(&mut self) -> Result<()> {
        self.blocking_presets = blocking::list_blocking_presets(&self.store)?;
        self.blocking_settings = blocking::get_blocking_settings(&self.store)?;
        self.blocking_unlocks = self.store.blocking_unlocks.list()?;
        self.attention_budget_settings = budget::get_attention_budget_settings(&self.store)?;
        self.attention_budget_days = self.store.attention_budget_days.list()?;
        self.top_thing_settings = top_thing::get_top_thing_settings(&self.store)?;
        self.top_thing_days = self.store.top_thing_days.list()?;
        self.toolkit_settings = self
            .store
            .toolkit_settings
            .get("toolkit")?
            .unwrap_or_default();
        Ok(())
    }

    fn refresh_blocking_presets(&mut self) {
        match blocking::list_blocking_presets(&self.store) {
            Ok(presets) => self.blocking_presets = presets,
            Err(error) => self.set_error(error),
        }
    }

    fn refresh_top_thing(&mut self) {
        match (
            top_thing::get_top_thing_settings(&self.store),
            self.store.top_thing_days.list(),
        ) {
            (Ok(settings), Ok(days)) => {
                self.top_thing_settings = settings;
                self.top_thing_days = days;
            }
            (Err(error), _) | (_, Err(error)) => self.set_error(error),
        }
    }

    pub fn save_blocking_settings(&mut self, settings: BlockingSettings) -> BlockingSettings {
        match blocking::save_blocking_settings(&self.store, &settings) {
            Ok(saved) => {
                self.blocking_settings = saved.clone();
                saved
            }
            Err(error) => {
                self.set_error(error);
                self.blocking_settings.clone()
            }
        }
    }

    pub fn save_toolkit_settings(&mut self, settings: ToolkitSettings) -> ToolkitSettings {
        let next = ToolkitSettings {
            id: "toolkit".to_string(),
            ..settings
        };
        match self.store.toolkit_settings.save(&next) {
            Ok(()) => {
                self.toolkit_settings = next.clone();
                next
            }
            Err(error) => {
                self.set_error(error);
                self.toolkit_settings.clone()
            }
        }
    }

    pub fn save_attention_budget_settings(
        &mut self,
        settings: AttentionBudgetSettings,
    ) -> AttentionBudgetSettings {
        match budget::save_attention_budget_settings(&self.store, &settings) {
            Ok(saved) => {
                self.attention_budget_settings = saved.clone();
                saved
            }
            Err(error) => {
                self.set_error(error);
                self.attention_budget_settings.clone()
            }
        }
    }

    pub fn save_top_thing_settings(&mut self, settings: TopThingSettings) -> TopThingSettings {
        match top_thing::save_top_thing_settings(&self.store, &settings) {
            Ok(saved) => {
                self.top_thing_settings = saved.clone();
                saved
            }
            Err(error) => {
                self.set_error(error);
                self.top_thing_settings.clone()
            }
        }
    }

    pub fn create_blocking_preset(
        &mut self,
        input: CreateBlockingPresetInput,
        now: &Timestamp,
    ) -> Option<BlockingPreset> {
        match blocking::create_blocking_preset(&self.store, input, now) {
            Ok(preset) => {
                self.refresh_blocking_presets();
                Some(preset)
            }
            Err(error) => {
                self.set_error(error);
                None
            }
        }
    }

    pub fn update_blocking_preset(
        &mut self,
        id: BlockingPresetId,
        patch: BlockingPresetPatch,
        now: &Timestamp,
    ) -> Option<BlockingPreset> {
        match blocking::update_blocking_preset(&self.store, id, patch, now) {
            Ok(updated) => {
                self.refresh_blocking_presets();
                updated
            }
            Err(error) => {
                self.set_error(error);
                None
            }
        }
    }

    pub fn duplicate_blocking_preset(
        &mut self,
        id: BlockingPresetId,
        now: &Timestamp,
    ) -> Option<BlockingPreset> {
        match blocking::duplicate_blocking_preset(&self.store, id, now) {
            Ok(copy) => {
                self.refresh_blocking_presets();
                copy
            }
            Err(error) => {
                self.set_error(error);
                None
            }
        }
    }

    pub fn delete_blocking_preset(&mut self, id: BlockingPresetId) -> bool {
        match blocking::delete_blocking_preset(&self.store, id) {
            Ok(removed) => {
                if removed {
                    self.refresh_blocking_presets();
                    self.refresh_top_thing();
                }
                removed
            }
            Err(error) => {
                self.set_error(error);
                false
            }
        }
    }

    pub fn add_blocking_unlock(
        &mut self,
        input: AddBlockingUnlockInput,
        now: &Timestamp,
    ) -> Option<BlockingUnlock> {
        match blocking::add_blocking_unlock(&self.store, input, now) {
            Ok(unlock) => {
                self.blocking_unlocks = self.store.blocking_unlocks.list().unwrap_or_default();
                Some(unlock)
            }
            Err(error) => {
                self.set_error(error);
                None
            }
        }
    }

    pub fn prune_blocking_unlocks(&mut self, now: &Timestamp) -> usize {
        match blocking::prune_blocking_unlocks(&self.store, now) {
            Ok(removed) => {
                if removed > 0 {
                    self.blocking_unlocks = self.store.blocking_unlocks.list().unwrap_or_default();
                }
                removed
            }
            Err(error) => {
                self.set_error(error);
                0
            }
        }
    }

    pub fn blocking_state(&self, now: &Timestamp) -> BlockingState {
        let today_key = date_key_of_timestamp(now);
        let top_thing_day = self
            .top_thing_days
            .iter()
            .find(|day| day.date == today_key)
            .cloned();
        let top_thing_task = top_thing_day
            .as_ref()
            .and_then(|day| self.tasks.iter().find(|task| task.id == day.task_id).cloned());
        blocking::build_blocking_state(
            now,
            self.blocking_presets.clone(),
            self.blocking_settings.clone(),
            self.blocking_unlocks.clone(),
            self.open_focus_session(),
            &self.blocks,
            &self.calendar_settings,
            &self.toolkit_settings,
            top_thing_day,
            top_thing_task,
            self.top_thing_settings.clone(),
        )
    }

    pub fn force_unlock_blocking(&mut self, now: &Timestamp) -> usize {
        match blocking::force_unlock_blocking(&self.store, now) {
            Ok(count) => {
                self.blocking_unlocks = self.store.blocking_unlocks.list().unwrap_or_default();
                count
            }
            Err(error) => {
                self.set_error(error);
                0
            }
        }
    }

    pub fn add_unlock_reason_journal(
        &mut self,
        reason: &str,
        title: &str,
        now: &Timestamp,
    ) -> Option<JournalEntry> {
        let entry = crate::journal::create_journal_entry(crate::journal::CreateJournalEntryInput {
            body: reason.to_string(),
            date: Some(date_key_of_timestamp(now)),
            kind: Some(JournalEntryKind::UnlockReason),
            title: Some(title.to_string()),
            created_at: Some(now.clone()),
            ..crate::journal::CreateJournalEntryInput::new("")
        });
        let entry = match entry {
            Ok(entry) => entry,
            Err(error) => {
                self.set_error(error);
                return None;
            }
        };
        match self.store.journal_entries.save(&entry) {
            Ok(()) => {
                upsert(&mut self.journal_entries, entry.clone());
                Some(entry)
            }
            Err(error) => {
                self.set_error(error);
                None
            }
        }
    }

    pub fn create_budget_limit(
        &mut self,
        input: CreateBudgetLimitInput,
        now: &Timestamp,
    ) -> Option<AttentionBudgetLimit> {
        match budget::create_budget_limit(&self.store, input, now) {
            Ok(limit) => {
                if let Ok(settings) = budget::get_attention_budget_settings(&self.store) {
                    self.attention_budget_settings = settings;
                }
                Some(limit)
            }
            Err(error) => {
                self.set_error(error);
                None
            }
        }
    }

    pub fn update_budget_limit(
        &mut self,
        id: AttentionBudgetLimitId,
        patch: BudgetLimitPatch,
        now: &Timestamp,
    ) -> Option<AttentionBudgetLimit> {
        match budget::update_budget_limit(&self.store, id, patch, now) {
            Ok(updated) => {
                if let Ok(settings) = budget::get_attention_budget_settings(&self.store) {
                    self.attention_budget_settings = settings;
                }
                updated
            }
            Err(error) => {
                self.set_error(error);
                None
            }
        }
    }

    pub fn delete_budget_limit(&mut self, id: AttentionBudgetLimitId) -> bool {
        match budget::delete_budget_limit(&self.store, id) {
            Ok(removed) => {
                if removed {
                    if let Ok(settings) = budget::get_attention_budget_settings(&self.store) {
                        self.attention_budget_settings = settings;
                    }
                }
                removed
            }
            Err(error) => {
                self.set_error(error);
                false
            }
        }
    }

    pub fn budget_day(&self, date_key: &DateKey) -> AttentionBudgetDay {
        self.attention_budget_days
            .iter()
            .find(|day| &day.id == date_key)
            .cloned()
            .unwrap_or_else(|| budget::empty_budget_day(date_key))
    }

    pub fn save_attention_budget_day(&mut self, day: &AttentionBudgetDay) -> bool {
        match self.store.attention_budget_days.save(day) {
            Ok(()) => {
                upsert(&mut self.attention_budget_days, day.clone());
                true
            }
            Err(error) => {
                self.set_error(error);
                false
            }
        }
    }

    pub fn budget_snapshot(&self, date_key: &DateKey) -> BudgetSnapshot {
        let day = self.budget_day(date_key);
        let statuses =
            budget::budget_status_for_day(&self.attention_budget_settings, &day, date_key);
        let closed_apps = if self.toolkit_settings.extensions.attention_budget {
            budget::budget_closed_apps(&statuses)
        } else {
            Vec::new()
        };
        BudgetSnapshot {
            date_key: date_key.clone(),
            day,
            statuses,
            closed_apps,
        }
    }

    pub fn extend_budget_limit(
        &mut self,
        limit_id: AttentionBudgetLimitId,
        date_key: &DateKey,
    ) -> AttentionBudgetDay {
        let day = self.budget_day(date_key);
        let next = budget::extend_budget_limit(&day, limit_id, budget::BUDGET_EXTEND_SECONDS);
        self.save_attention_budget_day(&next);
        next
    }

    pub fn unlock_budget_limit_today(
        &mut self,
        limit_id: AttentionBudgetLimitId,
        date_key: &DateKey,
        reason: Option<&str>,
        now: &Timestamp,
    ) -> AttentionBudgetDay {
        let day = self.budget_day(date_key);
        let next = budget::unlock_budget_limit_today(&day, limit_id, reason, now);
        self.save_attention_budget_day(&next);
        next
    }

    pub fn force_unlock_budget_today(
        &mut self,
        date_key: &DateKey,
        now: &Timestamp,
    ) -> AttentionBudgetDay {
        let day = self.budget_day(date_key);
        let next = budget::force_unlock_budget_today(
            &self.attention_budget_settings,
            &day,
            date_key,
            now,
        );
        self.save_attention_budget_day(&next);
        next
    }

    pub fn set_top_thing(&mut self, input: SetTopThingInput) -> Result<TopThingDay> {
        let result = top_thing::set_top_thing(&self.store, input);
        match result {
            Ok(day) => {
                self.refresh_top_thing();
                Ok(day)
            }
            Err(error) => {
                let message = error.to_string();
                self.set_error(error);
                Err(crate::error::CoreError::validation(message))
            }
        }
    }

    pub fn clear_top_thing(&mut self, date: &DateKey) -> bool {
        match top_thing::clear_top_thing(&self.store, date) {
            Ok(removed) => {
                if removed {
                    self.top_thing_days = self.store.top_thing_days.list().unwrap_or_default();
                }
                removed
            }
            Err(error) => {
                self.set_error(error);
                false
            }
        }
    }

    pub fn force_unlock_top_thing(&mut self, date: &DateKey) -> bool {
        self.clear_top_thing(date)
    }

    pub fn complete_top_thing(&mut self, input: CompleteTopThingInput) -> Result<CompleteTopThingResult> {
        match top_thing::complete_top_thing(&self.store, input) {
            Ok(result) => {
                self.refresh_top_thing();
                self.tasks = self.store.tasks.list()?;
                self.journal_entries = self.store.journal_entries.list()?;
                Ok(result)
            }
            Err(error) => {
                let message = error.to_string();
                self.set_error(error);
                Err(crate::error::CoreError::validation(message))
            }
        }
    }

    pub fn top_thing_day(&self, date: &DateKey) -> Option<TopThingDay> {
        self.top_thing_days
            .iter()
            .find(|day| &day.date == date)
            .cloned()
    }

    pub fn top_thing_lock_preset(&self, day: Option<&TopThingDay>) -> Option<BlockingPreset> {
        top_thing::top_thing_lock_preset(day, &self.top_thing_settings, &self.blocking_presets)
    }

    pub fn task_by_id(&self, id: &crate::ids::TaskId) -> Option<&Task> {
        self.tasks.iter().find(|task| &task.id == id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clock::{Clock, TestClock};
    use crate::domain::{
        default_blocking_settings, BlockingLocksDuring, BlockingPresetMode, DesktopAppRef,
        ExtensionToggles,
    };
    use crate::storage::MemoryStorageAdapter;
    use crate::store::create_local_store;
    use crate::tasks::{create_task, CreateTaskInput};
    use crate::budget::CreateBudgetLimitInput;
    use crate::domain::AttentionBudgetItem;

    fn workspace_at() -> (Workspace, TestClock) {
        let date = DateKey::new("2026-12-29").unwrap();
        let clock = TestClock::at_local_date(&date, 10, 0);
        let store = create_local_store(MemoryStorageAdapter::new());
        let ws = Workspace::open_at(store, std::sync::Arc::new(clock.clone())).unwrap();
        (ws, clock)
    }

    #[test]
    fn preset_and_settings_actions_persist_and_update_the_cache() {
        let (mut ws, clock) = workspace_at();
        let now = clock.now();
        let preset = ws
            .create_blocking_preset(
                CreateBlockingPresetInput {
                    name: Some("Deep work".to_string()),
                    websites: Some(vec!["x.com".to_string()]),
                    desktop_apps: Some(vec![DesktopAppRef {
                        bundle_id: "com.tinyspeck.slackmacgap".to_string(),
                        name: "Slack".to_string(),
                        icon: None,
                    }]),
                    locks_during: Some(BlockingLocksDuring {
                        focus: true,
                        ..Default::default()
                    }),
                    ..Default::default()
                },
                &now,
            )
            .unwrap();
        assert_eq!(ws.blocking_presets.len(), 1);
        let updated = ws
            .update_blocking_preset(
                preset.id,
                BlockingPresetPatch {
                    mode: Some(BlockingPresetMode::Allow),
                    ..Default::default()
                },
                &now,
            )
            .unwrap();
        assert_eq!(updated.mode, BlockingPresetMode::Allow);
        assert_eq!(ws.blocking_presets[0].mode, BlockingPresetMode::Allow);
        let copy = ws.duplicate_blocking_preset(preset.id, &now).unwrap();
        assert_eq!(copy.name, "Deep work copy");
        assert_eq!(ws.blocking_presets.len(), 2);
        assert!(ws.delete_blocking_preset(preset.id));
        assert_eq!(ws.blocking_presets.len(), 1);

        let saved = ws.save_blocking_settings(BlockingSettings {
            hold_seconds: Some(crate::domain::HoldSeconds::Twenty),
            ..default_blocking_settings()
        });
        assert_eq!(saved.hold_seconds, Some(crate::domain::HoldSeconds::Twenty));
        assert_eq!(
            ws.blocking_settings.hold_seconds,
            Some(crate::domain::HoldSeconds::Twenty)
        );

        let toolkit = ws.save_toolkit_settings(ToolkitSettings {
            extensions: ExtensionToggles {
                distraction_blocking: true,
                attention_budget: true,
                top_thing: true,
                ..Default::default()
            },
            ..ToolkitSettings::default()
        });
        assert!(toolkit.extensions.distraction_blocking);
        assert!(ws.toolkit_settings.extensions.top_thing);
    }

    #[test]
    fn blocking_state_reflects_workspace_caches_and_force_unlock_persists() {
        let (mut ws, clock) = workspace_at();
        let now = clock.now();
        ws.save_toolkit_settings(ToolkitSettings {
            extensions: ExtensionToggles {
                distraction_blocking: true,
                top_thing: true,
                ..Default::default()
            },
            ..ToolkitSettings::default()
        });
        ws.create_blocking_preset(
            CreateBlockingPresetInput {
                name: Some("Focus lock".to_string()),
                locks_during: Some(BlockingLocksDuring {
                    focus: true,
                    top_thing: true,
                    ..Default::default()
                }),
                ..Default::default()
            },
            &now,
        )
        .unwrap();
        let task = create_task(CreateTaskInput {
            title: "Write the report".to_string(),
            now: Some(now.clone()),
            ..Default::default()
        });
        ws.store.tasks.save(&task).unwrap();
        ws.tasks.push(task.clone());
        ws.set_top_thing(SetTopThingInput {
            date: ws.today.clone(),
            task_id: task.id,
            preset_id: None,
            lock_off: false,
            now: now.clone(),
        })
        .unwrap();
        let state = ws.blocking_state(&now);
        assert_eq!(state.active_windows.len(), 1);
        assert_eq!(state.active_windows[0].kind, blocking::ShieldWindowKind::TopThing);
        assert_eq!(ws.force_unlock_blocking(&now), 1);
        assert!(ws.blocking_state(&now).active_windows.is_empty());
        assert_eq!(ws.blocking_unlocks.len(), 1);
    }

    #[test]
    fn budget_actions_persist_through_the_workspace() {
        let (mut ws, clock) = workspace_at();
        let now = clock.now();
        ws.save_toolkit_settings(ToolkitSettings {
            extensions: ExtensionToggles {
                attention_budget: true,
                ..Default::default()
            },
            ..ToolkitSettings::default()
        });
        let limit = ws
            .create_budget_limit(
                CreateBudgetLimitInput {
                    name: Some("Social".to_string()),
                    limit_minutes: 5,
                    items: Some(vec![AttentionBudgetItem::Website {
                        url_pattern: "x.com".to_string(),
                    }]),
                    ..Default::default()
                },
                &now,
            )
            .unwrap();
        assert_eq!(ws.attention_budget_settings.limits.len(), 1);
        let today = clock.today();
        let mut day = ws.budget_day(&today);
        day.used_ms.insert(
            limit.id.to_string(),
            crate::domain::NonNegativeNumber::new(5.0 * 60_000.0).unwrap(),
        );
        assert!(ws.save_attention_budget_day(&day));
        let snapshot = ws.budget_snapshot(&today);
        assert_eq!(snapshot.statuses[0].state, budget::BudgetLimitState::Reached);
        assert_eq!(snapshot.closed_apps.len(), 0);
        let extended = ws.extend_budget_limit(limit.id, &today);
        assert_eq!(extended.extended_seconds[&limit.id.to_string()].value(), 300.0);
        let unlocked = ws.unlock_budget_limit_today(limit.id, &today, Some("Call"), &now);
        assert_eq!(unlocked.unlocked_today[&limit.id.to_string()].reason.as_deref(), Some("Call"));
        let forced = ws.force_unlock_budget_today(&today, &now);
        assert_eq!(
            forced.unlocked_today[&limit.id.to_string()].reason.as_deref(),
            Some(budget::BUDGET_FORCE_UNLOCK_REASON)
        );
        let updated = ws
            .update_budget_limit(
                limit.id,
                BudgetLimitPatch {
                    limit_minutes: Some(30),
                    ..Default::default()
                },
                &now,
            )
            .unwrap();
        assert_eq!(updated.limit_minutes, 30);
        assert!(ws.delete_budget_limit(limit.id));
        assert!(ws.attention_budget_settings.limits.is_empty());
    }

    #[test]
    fn top_thing_actions_complete_into_the_journal_and_refresh_tasks() {
        let (mut ws, clock) = workspace_at();
        let now = clock.now();
        let task = create_task(CreateTaskInput {
            title: "Write the report".to_string(),
            now: Some(now.clone()),
            ..Default::default()
        });
        ws.store.tasks.save(&task).unwrap();
        ws.tasks.push(task.clone());
        let today = clock.today();
        let day = ws
            .set_top_thing(SetTopThingInput {
                date: today.clone(),
                task_id: task.id,
                preset_id: None,
                lock_off: false,
                now: now.clone(),
            })
            .unwrap();
        assert_eq!(day.state, crate::domain::TopThingDayState::Planned);
        assert!(ws.top_thing_day(&today).is_some());
        let result = ws
            .complete_top_thing(CompleteTopThingInput {
                date: today.clone(),
                done_note: Some("Shipped the draft".to_string()),
                keep_task_open: false,
                now: now.clone(),
            })
            .unwrap();
        assert!(result.journal_entry.is_some());
        assert!(ws.task_by_id(&task.id).unwrap().completed_at.is_some());
        assert_eq!(ws.journal_entries.len(), 1);
        assert_eq!(ws.journal_entries[0].kind, JournalEntryKind::Reflection);
        let unlocked = ws.force_unlock_top_thing(&today);
        assert!(unlocked);
        assert!(ws.top_thing_day(&today).is_none());
        let entry = ws
            .add_unlock_reason_journal("Waiting on deploy", "Unlocked Deep work", &now)
            .unwrap();
        assert_eq!(entry.kind, JournalEntryKind::UnlockReason);
        assert_eq!(ws.journal_entries.len(), 2);
    }
}
