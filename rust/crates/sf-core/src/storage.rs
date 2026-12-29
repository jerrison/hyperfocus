use crate::error::{CoreError, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fmt;
use std::str::FromStr;
use std::sync::Mutex;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CollectionName {
    Seasons,
    SeasonPlans,
    Goals,
    Milestones,
    Tasks,
    Subtasks,
    Blocks,
    FocusSessions,
    JournalEntries,
    Settings,
    FocusSettings,
    ReminderSettings,
    MusicSettings,
    DesktopSettings,
    Notices,
    CoachThreads,
    CoachMessages,
    CoachMemory,
    CoachSyncs,
    SyncSessions,
    CoachReports,
    CoachTargets,
    CompassAssessments,
    CoachKickoff,
    Loops,
    LoopRuns,
    ToolkitSettings,
    AppSettings,
    BlockingPresets,
    BlockingSettings,
    BlockingUnlocks,
    AttentionBudgetSettings,
    AttentionBudgetDays,
    TopThingSettings,
    TopThingDays,
    MobileSettings,
    TrackingChunks,
    TrackingIdleSpans,
    TrackingCards,
}

impl CollectionName {
    pub const ALL: [CollectionName; 39] = [
        CollectionName::Seasons,
        CollectionName::SeasonPlans,
        CollectionName::Goals,
        CollectionName::Milestones,
        CollectionName::Tasks,
        CollectionName::Subtasks,
        CollectionName::Blocks,
        CollectionName::FocusSessions,
        CollectionName::JournalEntries,
        CollectionName::Settings,
        CollectionName::FocusSettings,
        CollectionName::ReminderSettings,
        CollectionName::MusicSettings,
        CollectionName::DesktopSettings,
        CollectionName::Notices,
        CollectionName::CoachThreads,
        CollectionName::CoachMessages,
        CollectionName::CoachMemory,
        CollectionName::CoachSyncs,
        CollectionName::SyncSessions,
        CollectionName::CoachReports,
        CollectionName::CoachTargets,
        CollectionName::CompassAssessments,
        CollectionName::CoachKickoff,
        CollectionName::Loops,
        CollectionName::LoopRuns,
        CollectionName::ToolkitSettings,
        CollectionName::AppSettings,
        CollectionName::BlockingPresets,
        CollectionName::BlockingSettings,
        CollectionName::BlockingUnlocks,
        CollectionName::AttentionBudgetSettings,
        CollectionName::AttentionBudgetDays,
        CollectionName::TopThingSettings,
        CollectionName::TopThingDays,
        CollectionName::MobileSettings,
        CollectionName::TrackingChunks,
        CollectionName::TrackingIdleSpans,
        CollectionName::TrackingCards,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            CollectionName::Seasons => "seasons",
            CollectionName::SeasonPlans => "seasonPlans",
            CollectionName::Goals => "goals",
            CollectionName::Milestones => "milestones",
            CollectionName::Tasks => "tasks",
            CollectionName::Subtasks => "subtasks",
            CollectionName::Blocks => "blocks",
            CollectionName::FocusSessions => "focusSessions",
            CollectionName::JournalEntries => "journalEntries",
            CollectionName::Settings => "settings",
            CollectionName::FocusSettings => "focusSettings",
            CollectionName::ReminderSettings => "reminderSettings",
            CollectionName::MusicSettings => "musicSettings",
            CollectionName::DesktopSettings => "desktopSettings",
            CollectionName::Notices => "notices",
            CollectionName::CoachThreads => "coachThreads",
            CollectionName::CoachMessages => "coachMessages",
            CollectionName::CoachMemory => "coachMemory",
            CollectionName::CoachSyncs => "coachSyncs",
            CollectionName::SyncSessions => "syncSessions",
            CollectionName::CoachReports => "coachReports",
            CollectionName::CoachTargets => "coachTargets",
            CollectionName::CompassAssessments => "compassAssessments",
            CollectionName::CoachKickoff => "coachKickoff",
            CollectionName::Loops => "loops",
            CollectionName::LoopRuns => "loopRuns",
            CollectionName::ToolkitSettings => "toolkitSettings",
            CollectionName::AppSettings => "appSettings",
            CollectionName::BlockingPresets => "blockingPresets",
            CollectionName::BlockingSettings => "blockingSettings",
            CollectionName::BlockingUnlocks => "blockingUnlocks",
            CollectionName::AttentionBudgetSettings => "attentionBudgetSettings",
            CollectionName::AttentionBudgetDays => "attentionBudgetDays",
            CollectionName::TopThingSettings => "topThingSettings",
            CollectionName::TopThingDays => "topThingDays",
            CollectionName::MobileSettings => "mobileSettings",
            CollectionName::TrackingChunks => "trackingChunks",
            CollectionName::TrackingIdleSpans => "trackingIdleSpans",
            CollectionName::TrackingCards => "trackingCards",
        }
    }
}

impl fmt::Display for CollectionName {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

impl FromStr for CollectionName {
    type Err = CoreError;

    fn from_str(value: &str) -> Result<Self> {
        CollectionName::ALL
            .into_iter()
            .find(|name| name.as_str() == value)
            .ok_or_else(|| CoreError::validation(format!("unknown collection: {value}")))
    }
}

pub trait StorageAdapter: Send + Sync {
    fn get(&self, collection: CollectionName, id: &str) -> Result<Option<Value>>;
    fn put(&self, collection: CollectionName, id: &str, value: &Value) -> Result<()>;
    fn delete(&self, collection: CollectionName, id: &str) -> Result<()>;
    fn list(&self, collection: CollectionName) -> Result<Vec<Value>>;
    fn clear(&self, collection: CollectionName) -> Result<()>;
}

#[derive(Default)]
pub struct MemoryStorageAdapter {
    collections: Mutex<BTreeMap<CollectionName, serde_json::Map<String, Value>>>,
}

impl MemoryStorageAdapter {
    pub fn new() -> Self {
        Self::default()
    }
}

impl StorageAdapter for MemoryStorageAdapter {
    fn get(&self, collection: CollectionName, id: &str) -> Result<Option<Value>> {
        let collections = self.collections.lock().expect("memory storage lock");
        Ok(collections
            .get(&collection)
            .and_then(|bucket| bucket.get(id))
            .cloned())
    }

    fn put(&self, collection: CollectionName, id: &str, value: &Value) -> Result<()> {
        let mut collections = self.collections.lock().expect("memory storage lock");
        collections
            .entry(collection)
            .or_default()
            .insert(id.to_string(), value.clone());
        Ok(())
    }

    fn delete(&self, collection: CollectionName, id: &str) -> Result<()> {
        let mut collections = self.collections.lock().expect("memory storage lock");
        if let Some(bucket) = collections.get_mut(&collection) {
            bucket.remove(id);
        }
        Ok(())
    }

    fn list(&self, collection: CollectionName) -> Result<Vec<Value>> {
        let collections = self.collections.lock().expect("memory storage lock");
        Ok(collections
            .get(&collection)
            .map(|bucket| bucket.values().cloned().collect())
            .unwrap_or_default())
    }

    fn clear(&self, collection: CollectionName) -> Result<()> {
        let mut collections = self.collections.lock().expect("memory storage lock");
        collections.remove(&collection);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn collection_names_match_the_typescript_list() {
        assert_eq!(CollectionName::ALL.len(), 39);
        let names: Vec<&str> = CollectionName::ALL.iter().map(|name| name.as_str()).collect();
        assert_eq!(
            names,
            vec![
                "seasons",
                "seasonPlans",
                "goals",
                "milestones",
                "tasks",
                "subtasks",
                "blocks",
                "focusSessions",
                "journalEntries",
                "settings",
                "focusSettings",
                "reminderSettings",
                "musicSettings",
                "desktopSettings",
                "notices",
                "coachThreads",
                "coachMessages",
                "coachMemory",
                "coachSyncs",
                "syncSessions",
                "coachReports",
                "coachTargets",
                "compassAssessments",
                "coachKickoff",
                "loops",
                "loopRuns",
                "toolkitSettings",
                "appSettings",
                "blockingPresets",
                "blockingSettings",
                "blockingUnlocks",
                "attentionBudgetSettings",
                "attentionBudgetDays",
                "topThingSettings",
                "topThingDays",
                "mobileSettings",
                "trackingChunks",
                "trackingIdleSpans",
                "trackingCards",
            ]
        );
        for name in CollectionName::ALL {
            assert_eq!(serde_json::to_string(&name).unwrap(), format!("\"{}\"", name.as_str()));
            assert_eq!(name.as_str().parse::<CollectionName>().unwrap(), name);
        }
        assert!("unknown".parse::<CollectionName>().is_err());
    }

    #[test]
    fn memory_adapter_stores_lists_and_clears_by_collection() {
        let adapter = MemoryStorageAdapter::new();
        adapter.put(CollectionName::Tasks, "a", &json!({"id": "a", "title": "One"})).unwrap();
        adapter.put(CollectionName::Tasks, "b", &json!({"id": "b", "title": "Two"})).unwrap();
        adapter.put(CollectionName::Goals, "g", &json!({"id": "g"})).unwrap();

        assert_eq!(adapter.get(CollectionName::Tasks, "a").unwrap(), Some(json!({"id": "a", "title": "One"})));
        assert_eq!(adapter.get(CollectionName::Tasks, "missing").unwrap(), None);
        assert_eq!(
            adapter.list(CollectionName::Tasks).unwrap(),
            vec![json!({"id": "a", "title": "One"}), json!({"id": "b", "title": "Two"})]
        );

        adapter.delete(CollectionName::Tasks, "a").unwrap();
        assert_eq!(adapter.get(CollectionName::Tasks, "a").unwrap(), None);
        adapter.delete(CollectionName::Tasks, "missing").unwrap();

        adapter.clear(CollectionName::Tasks).unwrap();
        assert!(adapter.list(CollectionName::Tasks).unwrap().is_empty());
        assert_eq!(adapter.list(CollectionName::Goals).unwrap().len(), 1);
    }

    #[test]
    fn memory_adapter_returns_copies() {
        let adapter = MemoryStorageAdapter::new();
        let mut value = json!({"id": "a", "title": "One"});
        adapter.put(CollectionName::Tasks, "a", &value).unwrap();
        value["title"] = json!("Changed");
        let mut loaded = adapter.get(CollectionName::Tasks, "a").unwrap().unwrap();
        loaded["title"] = json!("Also changed");
        assert_eq!(
            adapter.get(CollectionName::Tasks, "a").unwrap().unwrap()["title"],
            json!("One")
        );
    }
}
