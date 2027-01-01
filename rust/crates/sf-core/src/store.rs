use crate::collection::Collection;
use crate::domain::*;
use crate::error::Result;
use crate::storage::{CollectionName, StorageAdapter};
use crate::tracking::{TrackingCard, TrackingChunk, TrackingIdleSpan};
use serde_json::Value;
use std::sync::{Arc, Mutex, MutexGuard};

macro_rules! define_local_store {
    ($( $field:ident : $ty:ty => $name:ident ),* $(,)?) => {
        #[derive(Clone)]
        pub struct LocalStore {
            adapter: Arc<dyn StorageAdapter>,
            seed_lock: Arc<Mutex<()>>,
            $(pub $field: Collection<$ty>,)*
        }

        impl LocalStore {
            pub fn new(adapter: Arc<dyn StorageAdapter>) -> Self {
                Self {
                    adapter: Arc::clone(&adapter),
                    seed_lock: Arc::new(Mutex::new(())),
                    $($field: Collection::new(Arc::clone(&adapter), CollectionName::$name),)*
                }
            }

            pub fn adapter(&self) -> Arc<dyn StorageAdapter> {
                Arc::clone(&self.adapter)
            }

            pub(crate) fn lock_seeding(&self) -> MutexGuard<'_, ()> {
                self.seed_lock
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
            }

            pub fn list_values(&self, name: CollectionName) -> Result<Vec<Value>> {
                match name {
                    $(
                        CollectionName::$name => self
                            .$field
                            .list()?
                            .iter()
                            .map(serde_json::to_value)
                            .collect::<std::result::Result<Vec<_>, _>>()
                            .map_err(Into::into),
                    )*
                }
            }

            pub fn parse_item_value(&self, name: CollectionName, value: &Value) -> Result<Value> {
                match name {
                    $(
                        CollectionName::$name => {
                            let parsed: $ty = crate::collection::parse_value(value)?;
                            serde_json::to_value(&parsed).map_err(Into::into)
                        }
                    )*
                }
            }

            pub fn save_item_value(&self, name: CollectionName, value: &Value) -> Result<()> {
                match name {
                    $(
                        CollectionName::$name => {
                            let parsed: $ty = crate::collection::parse_value(value)?;
                            self.$field.save(&parsed)
                        }
                    )*
                }
            }

            pub fn delete_id(&self, name: CollectionName, id: &str) -> Result<()> {
                match name {
                    $(CollectionName::$name => self.$field.delete(id),)*
                }
            }
        }
    };
}

define_local_store! {
    seasons: Season => Seasons,
    season_plans: SeasonPlan => SeasonPlans,
    goals: Goal => Goals,
    milestones: Milestone => Milestones,
    tasks: Task => Tasks,
    subtasks: Subtask => Subtasks,
    blocks: Block => Blocks,
    focus_sessions: FocusSession => FocusSessions,
    journal_entries: JournalEntry => JournalEntries,
    settings: CalendarSettings => Settings,
    focus_settings: FocusSettings => FocusSettings,
    reminder_settings: ReminderSettings => ReminderSettings,
    music_settings: MusicSettings => MusicSettings,
    desktop_settings: DesktopSettings => DesktopSettings,
    notices: Notice => Notices,
    coach_threads: CoachThread => CoachThreads,
    coach_messages: CoachMessage => CoachMessages,
    coach_memory: CoachMemoryEntry => CoachMemory,
    coach_syncs: CoachSync => CoachSyncs,
    sync_sessions: SyncSession => SyncSessions,
    coach_reports: CoachReport => CoachReports,
    coach_targets: CoachTarget => CoachTargets,
    compass_assessments: CompassAssessment => CompassAssessments,
    coach_kickoff: CoachKickoff => CoachKickoff,
    loops: Loop => Loops,
    loop_runs: LoopRun => LoopRuns,
    toolkit_settings: ToolkitSettings => ToolkitSettings,
    app_settings: AppSettings => AppSettings,
    blocking_presets: BlockingPreset => BlockingPresets,
    blocking_settings: BlockingSettings => BlockingSettings,
    blocking_unlocks: BlockingUnlock => BlockingUnlocks,
    attention_budget_settings: AttentionBudgetSettings => AttentionBudgetSettings,
    attention_budget_days: AttentionBudgetDay => AttentionBudgetDays,
    top_thing_settings: TopThingSettings => TopThingSettings,
    top_thing_days: TopThingDay => TopThingDays,
    mobile_settings: MobileSettings => MobileSettings,
    tracking_chunks: TrackingChunk => TrackingChunks,
    tracking_idle_spans: TrackingIdleSpan => TrackingIdleSpans,
    tracking_cards: TrackingCard => TrackingCards,
}

pub fn create_local_store(adapter: impl StorageAdapter + 'static) -> LocalStore {
    LocalStore::new(Arc::new(adapter))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::Timestamp;
    use crate::ids::{GoalId, MilestoneId, SeasonId, SeasonPlanId, TaskId};
    use crate::storage::MemoryStorageAdapter;

    fn now() -> Timestamp {
        Timestamp::new("2026-12-26T12:00:00.000Z").unwrap()
    }

    fn make_task(now: &Timestamp) -> Task {
        Task {
            id: TaskId::new(),
            title: "Draft the season plan".to_string(),
            notes: String::new(),
            goal_id: Some(GoalId::new()),
            milestone_id: None,
            estimated_minutes: Some(45),
            deadline: None,
            planned_for: Some(DateKey::new("2026-12-26").unwrap()),
            planned_order: Some(0),
            is_habit: false,
            recurrence: None,
            completed_at: None,
            completion_dates: Vec::new(),
            order: 0,
            created_at: now.clone(),
        }
    }

    fn make_season(now: &Timestamp) -> Season {
        Season {
            id: SeasonId::new(),
            name: "Winter 2026".to_string(),
            number: 1,
            start_date: DateKey::new("2026-12-01").unwrap(),
            end_date: DateKey::new("2027-02-28").unwrap(),
            status: SeasonStatus::Active,
            manifesto: None,
            manifesto_signer_name: None,
            manifesto_signed_at: None,
            wrapped_at: None,
            keep_coach_memory: true,
            created_at: now.clone(),
        }
    }

    #[test]
    fn saves_reads_lists_and_deletes_entities() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let task = make_task(&now());
        store.tasks.save(&task).unwrap();
        assert_eq!(store.tasks.get(&task.id.to_string()).unwrap(), Some(task.clone()));
        assert_eq!(store.tasks.list().unwrap(), vec![task.clone()]);
        store.tasks.delete(&task.id.to_string()).unwrap();
        assert_eq!(store.tasks.get(&task.id.to_string()).unwrap(), None);
        assert!(store.tasks.list().unwrap().is_empty());
    }

    #[test]
    fn shares_data_between_stores_backed_by_the_same_adapter() {
        let adapter = Arc::new(MemoryStorageAdapter::new());
        let first = LocalStore::new(adapter.clone());
        let second = LocalStore::new(adapter);
        let season = make_season(&now());
        first.seasons.save(&season).unwrap();
        assert_eq!(second.seasons.get(&season.id.to_string()).unwrap(), Some(season));
    }

    #[test]
    fn rejects_malformed_entities_at_the_boundary() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let mut task = make_task(&now());
        task.title = String::new();
        assert!(store.tasks.save(&task).is_err());
        assert!(store.tasks.list().unwrap().is_empty());

        let adapter = store.adapter();
        adapter
            .put(CollectionName::Tasks, "bad", &serde_json::json!({"id": "bad"}))
            .unwrap();
        assert!(store.tasks.list().is_err());
        assert!(store.tasks.get("bad").is_err());
    }

    #[test]
    fn returns_copies_so_callers_cannot_mutate_stored_state() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let task = make_task(&now());
        store.tasks.save(&task).unwrap();
        let mut loaded = store.tasks.get(&task.id.to_string()).unwrap().unwrap();
        loaded.title = "Changed".to_string();
        assert_eq!(
            store.tasks.get(&task.id.to_string()).unwrap().unwrap().title,
            "Draft the season plan"
        );
    }

    #[test]
    fn stores_milestones_and_season_plans() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let milestone = Milestone {
            id: MilestoneId::new(),
            goal_id: GoalId::new(),
            title: "Ship the beta".to_string(),
            due_date: Some(DateKey::new("2026-12-30").unwrap()),
            completed_at: None,
            order: 0,
            created_at: now(),
        };
        let plan = SeasonPlan {
            id: SeasonPlanId::new(),
            step: SeasonPlanStep::Ramble,
            duration_weeks: 12,
            start_date: DateKey::new("2026-12-26").unwrap(),
            selected_goal_ids: Vec::new(),
            draft_goals: Vec::new(),
            ramble_text: "Run a half marathon".to_string(),
            followups: Vec::new(),
            manifesto_text: String::new(),
            signer_name: String::new(),
            keep_coach_memory: true,
            created_at: now(),
            updated_at: now(),
        };
        store.milestones.save(&milestone).unwrap();
        store.season_plans.save(&plan).unwrap();
        assert_eq!(store.milestones.list().unwrap(), vec![milestone.clone()]);
        assert_eq!(store.season_plans.list().unwrap(), vec![plan.clone()]);
        store.milestones.delete(&milestone.id.to_string()).unwrap();
        store.season_plans.delete(&plan.id.to_string()).unwrap();
        assert!(store.milestones.list().unwrap().is_empty());
        assert!(store.season_plans.list().unwrap().is_empty());
    }

    #[test]
    fn clears_a_collection_without_touching_others() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let task = make_task(&now());
        let season = make_season(&now());
        store.tasks.save(&task).unwrap();
        store.seasons.save(&season).unwrap();
        store.tasks.clear().unwrap();
        assert!(store.tasks.list().unwrap().is_empty());
        assert_eq!(store.seasons.list().unwrap(), vec![season]);
    }

    #[test]
    fn stores_default_settings_and_lists_normalized_values() {
        let store = create_local_store(MemoryStorageAdapter::new());
        store.settings.save(&CalendarSettings::default()).unwrap();
        store.focus_settings.save(&FocusSettings::default()).unwrap();
        store.app_settings.save(&AppSettings::default()).unwrap();
        assert_eq!(store.settings.get("calendar").unwrap(), Some(CalendarSettings::default()));
        assert_eq!(store.focus_settings.get("focus").unwrap(), Some(FocusSettings::default()));
        assert_eq!(store.app_settings.get("app").unwrap(), Some(AppSettings::default()));
        let values = store.list_values(CollectionName::Settings).unwrap();
        assert_eq!(values.len(), 1);
        assert_eq!(values[0]["view"], serde_json::json!("week"));
    }
}
