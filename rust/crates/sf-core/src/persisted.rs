use crate::storage::CollectionName;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PersistedStore {
    pub version: u32,
    pub collections: BTreeMap<CollectionName, serde_json::Map<String, Value>>,
}

pub fn empty_persisted_store() -> PersistedStore {
    PersistedStore {
        version: 1,
        collections: BTreeMap::new(),
    }
}

pub fn is_persisted_store(raw: &str) -> bool {
    if raw.is_empty() {
        return false;
    }
    match serde_json::from_str::<Value>(raw) {
        Ok(Value::Object(parsed)) => parsed.get("collections").is_some_and(Value::is_object),
        _ => false,
    }
}

pub fn parse_persisted_store(raw: Option<&str>) -> PersistedStore {
    let Some(raw) = raw.filter(|value| !value.is_empty()) else {
        return empty_persisted_store();
    };
    let Ok(Value::Object(parsed)) = serde_json::from_str::<Value>(raw) else {
        return empty_persisted_store();
    };
    let Some(Value::Object(raw_collections)) = parsed.get("collections") else {
        return empty_persisted_store();
    };
    let mut collections = BTreeMap::new();
    for name in CollectionName::ALL {
        if let Some(Value::Object(bucket)) = raw_collections.get(name.as_str()) {
            collections.insert(name, bucket.clone());
        }
    }
    PersistedStore {
        version: 1,
        collections,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn missing_and_corrupt_inputs_become_an_empty_store() {
        assert_eq!(parse_persisted_store(None), empty_persisted_store());
        assert_eq!(parse_persisted_store(Some("")), empty_persisted_store());
        assert_eq!(parse_persisted_store(Some("{oops")), empty_persisted_store());
        assert_eq!(parse_persisted_store(Some("[]")), empty_persisted_store());
        assert_eq!(parse_persisted_store(Some(r#"{"collections":[]}"#)), empty_persisted_store());
        assert!(!is_persisted_store(""));
        assert!(!is_persisted_store("{oops"));
        assert!(!is_persisted_store(r#"{"version":1}"#));
        assert!(is_persisted_store(r#"{"version":1,"collections":{}}"#));
        assert!(is_persisted_store(r#"{"collections":{"tasks":{}}}"#));
    }

    #[test]
    fn keeps_only_known_object_buckets() {
        let raw = r#"{
            "version": 1,
            "collections": {
                "tasks": {"a": {"id": "a", "title": "One"}},
                "goals": {"g": {"id": "g"}},
                "unknownCollection": {"x": {}},
                "blocks": []
            }
        }"#;
        let store = parse_persisted_store(Some(raw));
        assert_eq!(store.version, 1);
        assert_eq!(store.collections.len(), 2);
        assert!(store.collections.contains_key(&CollectionName::Tasks));
        assert!(store.collections.contains_key(&CollectionName::Goals));
        assert!(!store.collections.contains_key(&CollectionName::Blocks));
        assert_eq!(
            serde_json::to_value(&store.collections[&CollectionName::Tasks]).unwrap(),
            json!({"a": {"id": "a", "title": "One"}})
        );
    }

    #[test]
    fn serializes_in_the_typescript_store_shape() {
        let raw = r#"{
  "version": 1,
  "collections": {
    "goals": {
      "g": {
        "id": "g",
        "name": "Inbox"
      }
    },
    "tasks": {
      "a": {
        "id": "a",
        "title": "One"
      }
    }
  }
}"#;
        let store = parse_persisted_store(Some(raw));
        let serialized = serde_json::to_string_pretty(&store).unwrap();
        assert_eq!(serialized, raw);
    }
}
