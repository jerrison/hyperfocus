use crate::error::{CoreError, Result};
use serde::{de, Deserialize, Deserializer, Serialize, Serializer};
use std::fmt;
use std::str::FromStr;
use uuid::Uuid;

fn parse_canonical_uuid(value: &str) -> Result<Uuid> {
    let bytes = value.as_bytes();
    let canonical = bytes.len() == 36
        && bytes[8] == b'-'
        && bytes[13] == b'-'
        && bytes[18] == b'-'
        && bytes[23] == b'-'
        && bytes.iter().enumerate().all(|(index, byte)| {
            matches!(index, 8 | 13 | 18 | 23) || byte.is_ascii_hexdigit()
        });
    if !canonical {
        return Err(CoreError::validation(format!("invalid UUID: {value}")));
    }
    Uuid::parse_str(value).map_err(|_| CoreError::validation(format!("invalid UUID: {value}")))
}

macro_rules! define_uuid_id {
    ($name:ident) => {
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
        pub struct $name(Uuid);

        impl $name {
            pub fn new() -> Self {
                Self(Uuid::new_v4())
            }

            pub fn from_uuid(uuid: Uuid) -> Self {
                Self(uuid)
            }

            pub fn as_uuid(self) -> Uuid {
                self.0
            }
        }

        impl Default for $name {
            fn default() -> Self {
                Self::new()
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                write!(f, "{}", self.0)
            }
        }

        impl FromStr for $name {
            type Err = CoreError;

            fn from_str(value: &str) -> Result<Self> {
                parse_canonical_uuid(value).map(Self)
            }
        }

        impl Serialize for $name {
            fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
                serializer.collect_str(&self.0)
            }
        }

        impl<'de> Deserialize<'de> for $name {
            fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
                let value = String::deserialize(deserializer)?;
                value.parse::<Self>().map_err(de::Error::custom)
            }
        }
    };
}

define_uuid_id!(SeasonId);
define_uuid_id!(SeasonPlanId);
define_uuid_id!(GoalId);
define_uuid_id!(MilestoneId);
define_uuid_id!(TaskId);
define_uuid_id!(SubtaskId);
define_uuid_id!(BlockId);
define_uuid_id!(FocusSessionId);
define_uuid_id!(JournalEntryId);
define_uuid_id!(NoticeId);
define_uuid_id!(CoachThreadId);
define_uuid_id!(CoachMessageId);
define_uuid_id!(CoachMemoryId);
define_uuid_id!(LoopId);
define_uuid_id!(LoopRunId);
define_uuid_id!(SyncSessionId);
define_uuid_id!(ReportId);
define_uuid_id!(CoachTargetId);
define_uuid_id!(CompassAssessmentId);
define_uuid_id!(CompassRecommendationId);
define_uuid_id!(BlockingPresetId);
define_uuid_id!(BlockingUnlockId);
define_uuid_id!(AttentionBudgetLimitId);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_ids_are_random_v4_uuids() {
        let first = GoalId::new();
        let second = GoalId::new();
        assert_ne!(first, second);
        assert_eq!(first.as_uuid().get_version_num(), 4);
        assert_eq!(first.to_string().len(), 36);
        assert_eq!(first.to_string().parse::<GoalId>().unwrap(), first);
    }

    #[test]
    fn ids_round_trip_as_json_strings() {
        let id = TaskId::new();
        let json = serde_json::to_string(&id).unwrap();
        assert_eq!(json, format!("\"{id}\""));
        let parsed: TaskId = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed, id);
    }

    #[test]
    fn rejects_non_canonical_uuids() {
        assert!("bad".parse::<SeasonId>().is_err());
        assert!("11111111111141118111111111111111".parse::<SeasonId>().is_err());
        assert!(serde_json::from_str::<TaskId>("\"bad\"").is_err());
        assert!(serde_json::from_str::<TaskId>("42").is_err());
        let valid = "11111111-1111-4111-8111-111111111111".parse::<SeasonId>().unwrap();
        assert_eq!(valid.to_string(), "11111111-1111-4111-8111-111111111111");
    }
}
