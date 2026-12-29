use crate::error::{CoreError, Result};
use crate::persisted::{is_persisted_store, parse_persisted_store, PersistedStore};
use crate::storage::{CollectionName, StorageAdapter};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

pub trait JsonFileIo: Send + Sync {
    fn read(&self) -> Result<Option<String>>;
    fn write(&self, contents: &str) -> Result<()>;
    fn backup(&self, contents: &str) -> Result<()> {
        let _ = contents;
        Ok(())
    }
}

#[derive(Clone, Debug)]
pub struct FileJsonIo {
    path: PathBuf,
}

impl FileJsonIo {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into() }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

fn ensure_parent(path: &Path) -> Result<()> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    Ok(())
}

impl JsonFileIo for FileJsonIo {
    fn read(&self) -> Result<Option<String>> {
        match fs::read(&self.path) {
            Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
            Err(error) => Err(CoreError::io(error)),
        }
    }

    fn write(&self, contents: &str) -> Result<()> {
        ensure_parent(&self.path)?;
        let temp_path = format!("{}.{}.tmp", self.path.display(), std::process::id());
        fs::write(&temp_path, contents)?;
        fs::rename(&temp_path, &self.path)?;
        Ok(())
    }

    fn backup(&self, contents: &str) -> Result<()> {
        ensure_parent(&self.path)?;
        let millis = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_millis())
            .unwrap_or(0);
        let backup_path = format!("{}.corrupt-{}.bak", self.path.display(), millis);
        fs::write(backup_path, contents)?;
        Ok(())
    }
}

struct State {
    data: Option<PersistedStore>,
    corrupt_raw: Option<String>,
}

pub struct JsonFileStorageAdapter {
    io: Arc<dyn JsonFileIo>,
    state: Mutex<State>,
}

impl JsonFileStorageAdapter {
    pub fn new(io: impl JsonFileIo + 'static) -> Self {
        Self::from_arc(Arc::new(io))
    }

    pub fn from_arc(io: Arc<dyn JsonFileIo>) -> Self {
        Self {
            io,
            state: Mutex::new(State {
                data: None,
                corrupt_raw: None,
            }),
        }
    }

    pub fn from_path(path: impl Into<PathBuf>) -> Self {
        Self::new(FileJsonIo::new(path))
    }

    fn load_into(state: &mut State, io: &dyn JsonFileIo) -> Result<()> {
        if state.data.is_some() {
            return Ok(());
        }
        let raw = io.read()?;
        if let Some(raw) = &raw {
            if !raw.trim().is_empty() && !is_persisted_store(raw) {
                state.corrupt_raw = Some(raw.clone());
            }
        }
        state.data = Some(parse_persisted_store(raw.as_deref()));
        Ok(())
    }

    fn persist(state: &mut State, io: &dyn JsonFileIo) -> Result<()> {
        let snapshot = {
            let data = state.data.as_ref().expect("store loaded before persist");
            serde_json::to_string_pretty(data)?
        };
        if let Some(corrupt) = state.corrupt_raw.take() {
            if let Err(error) = io.backup(&corrupt) {
                state.corrupt_raw = Some(corrupt);
                return Err(error);
            }
        }
        io.write(&snapshot)
    }

    fn update<F>(&self, change: F) -> Result<()>
    where
        F: FnOnce(&mut PersistedStore) -> bool,
    {
        let mut state = self.state.lock().expect("json store lock");
        Self::load_into(&mut state, self.io.as_ref())?;
        let previous = state.data.clone().expect("store loaded");
        let changed = {
            let data = state.data.as_mut().expect("store loaded");
            change(data)
        };
        if !changed {
            return Ok(());
        }
        if let Err(error) = Self::persist(&mut state, self.io.as_ref()) {
            state.data = Some(previous);
            return Err(error);
        }
        Ok(())
    }
}

impl StorageAdapter for JsonFileStorageAdapter {
    fn get(&self, collection: CollectionName, id: &str) -> Result<Option<Value>> {
        let mut state = self.state.lock().expect("json store lock");
        Self::load_into(&mut state, self.io.as_ref())?;
        let data = state.data.as_ref().expect("store loaded");
        Ok(data
            .collections
            .get(&collection)
            .and_then(|bucket| bucket.get(id))
            .cloned())
    }

    fn put(&self, collection: CollectionName, id: &str, value: &Value) -> Result<()> {
        self.update(|data| {
            data.collections
                .entry(collection)
                .or_default()
                .insert(id.to_string(), value.clone());
            true
        })
    }

    fn delete(&self, collection: CollectionName, id: &str) -> Result<()> {
        self.update(|data| match data.collections.get_mut(&collection) {
            Some(bucket) => {
                bucket.remove(id);
                true
            }
            None => false,
        })
    }

    fn list(&self, collection: CollectionName) -> Result<Vec<Value>> {
        let mut state = self.state.lock().expect("json store lock");
        Self::load_into(&mut state, self.io.as_ref())?;
        let data = state.data.as_ref().expect("store loaded");
        Ok(data
            .collections
            .get(&collection)
            .map(|bucket| bucket.values().cloned().collect())
            .unwrap_or_default())
    }

    fn clear(&self, collection: CollectionName) -> Result<()> {
        self.update(|data| {
            data.collections.remove(&collection);
            true
        })
    }

    fn replace_all(&self, collections: &BTreeMap<CollectionName, Vec<Value>>) -> Result<()> {
        let mut buckets = BTreeMap::new();
        for name in CollectionName::ALL {
            let mut bucket = serde_json::Map::new();
            for item in collections.get(&name).into_iter().flatten() {
                let id = item
                    .get("id")
                    .and_then(Value::as_str)
                    .ok_or_else(|| CoreError::validation("item is missing an id"))?;
                bucket.insert(id.to_string(), item.clone());
            }
            if !bucket.is_empty() {
                buckets.insert(name, bucket);
            }
        }
        self.update(|data| {
            *data = PersistedStore {
                version: 1,
                collections: buckets,
            };
            true
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[derive(Default)]
    struct FakeIoState {
        contents: Option<String>,
        writes: usize,
        backups: Vec<String>,
        read_error: Option<String>,
        fail_first_read: bool,
        attempts: usize,
        backup_error: Option<String>,
        fail_next_write: bool,
    }

    struct FakeIo {
        state: Mutex<FakeIoState>,
    }

    impl FakeIo {
        fn new(initial: Option<&str>) -> Self {
            Self {
                state: Mutex::new(FakeIoState {
                    contents: initial.map(str::to_string),
                    ..FakeIoState::default()
                }),
            }
        }

        fn contents(&self) -> Option<String> {
            self.state.lock().unwrap().contents.clone()
        }

        fn writes(&self) -> usize {
            self.state.lock().unwrap().writes
        }

        fn backups(&self) -> Vec<String> {
            self.state.lock().unwrap().backups.clone()
        }
    }

    impl JsonFileIo for FakeIo {
        fn read(&self) -> Result<Option<String>> {
            let mut state = self.state.lock().unwrap();
            state.attempts += 1;
            if let Some(error) = state.read_error.clone() {
                return Err(CoreError::io(error));
            }
            if state.fail_first_read && state.attempts == 1 {
                return Err(CoreError::io("EACCES"));
            }
            Ok(state.contents.clone())
        }

        fn write(&self, contents: &str) -> Result<()> {
            let mut state = self.state.lock().unwrap();
            if state.fail_next_write {
                state.fail_next_write = false;
                return Err(CoreError::io("disk full"));
            }
            state.writes += 1;
            state.contents = Some(contents.to_string());
            Ok(())
        }

        fn backup(&self, contents: &str) -> Result<()> {
            let mut state = self.state.lock().unwrap();
            if let Some(error) = state.backup_error.clone() {
                return Err(CoreError::io(error));
            }
            state.backups.push(contents.to_string());
            Ok(())
        }
    }

    #[test]
    fn persists_entities_across_adapter_instances_through_the_file_io() {
        let io = Arc::new(FakeIo::new(None));
        let first = JsonFileStorageAdapter::from_arc(io.clone());
        first
            .put(
                CollectionName::Goals,
                "g",
                &json!({"id": "g", "name": "Inbox"}),
            )
            .unwrap();
        assert!(io.contents().unwrap().contains("Inbox"));

        let second = JsonFileStorageAdapter::from_arc(io.clone());
        assert_eq!(second.list(CollectionName::Goals).unwrap().len(), 1);
        second.delete(CollectionName::Goals, "g").unwrap();
        assert!(second.list(CollectionName::Goals).unwrap().is_empty());
    }

    #[test]
    fn serializes_concurrent_writes_and_keeps_the_latest_state() {
        let io = Arc::new(FakeIo::new(None));
        let adapter = Arc::new(JsonFileStorageAdapter::from_arc(io.clone()));
        let mut handles = Vec::new();
        for (id, n) in [("a", 1), ("b", 2), ("c", 3)] {
            let adapter = Arc::clone(&adapter);
            handles.push(std::thread::spawn(move || {
                adapter
                    .put(CollectionName::Tasks, id, &json!({"id": id, "n": n}))
                    .unwrap();
            }));
        }
        for handle in handles {
            handle.join().unwrap();
        }
        let reloaded = JsonFileStorageAdapter::from_arc(io.clone());
        assert_eq!(reloaded.list(CollectionName::Tasks).unwrap().len(), 3);
        assert_eq!(io.writes(), 3);
    }

    #[test]
    fn starts_empty_when_the_file_is_missing_or_corrupt() {
        let missing = JsonFileStorageAdapter::new(FakeIo::new(None));
        assert!(missing.list(CollectionName::Blocks).unwrap().is_empty());
        let corrupt = JsonFileStorageAdapter::new(FakeIo::new(Some("{oops")));
        assert!(corrupt.list(CollectionName::Blocks).unwrap().is_empty());
    }

    #[test]
    fn backs_up_a_corrupt_file_before_the_first_write_overwrites_it() {
        let io = Arc::new(FakeIo::new(Some("{oops")));
        let adapter = JsonFileStorageAdapter::from_arc(io.clone());
        assert!(adapter.list(CollectionName::Tasks).unwrap().is_empty());
        adapter
            .put(CollectionName::Tasks, "a", &json!({"id": "a", "title": "One"}))
            .unwrap();
        assert_eq!(io.backups(), vec!["{oops".to_string()]);
        assert!(io.contents().unwrap().contains("One"));
        adapter
            .put(CollectionName::Tasks, "b", &json!({"id": "b", "title": "Two"}))
            .unwrap();
        assert_eq!(io.backups(), vec!["{oops".to_string()]);
    }

    #[test]
    fn retries_the_corrupt_backup_if_it_fails_before_writing() {
        let io = Arc::new(FakeIo::new(Some("{oops")));
        io.state.lock().unwrap().backup_error = Some("read-only backup folder".to_string());
        let adapter = JsonFileStorageAdapter::from_arc(io.clone());
        assert!(adapter.list(CollectionName::Tasks).unwrap().is_empty());
        let error = adapter
            .put(CollectionName::Tasks, "a", &json!({"id": "a"}))
            .unwrap_err();
        assert!(error.to_string().contains("read-only backup folder"));
        assert_eq!(io.writes(), 0);
        io.state.lock().unwrap().backup_error = None;
        adapter
            .put(CollectionName::Tasks, "a", &json!({"id": "a"}))
            .unwrap();
        assert_eq!(io.backups(), vec!["{oops".to_string()]);
        assert_eq!(io.writes(), 1);
    }

    #[test]
    fn propagates_read_errors_instead_of_resetting_the_file() {
        let io = Arc::new(FakeIo::new(Some(r#"{"version":1,"collections":{}}"#)));
        io.state.lock().unwrap().read_error = Some("EACCES".to_string());
        let adapter = JsonFileStorageAdapter::from_arc(io.clone());
        assert!(adapter.list(CollectionName::Tasks).unwrap_err().to_string().contains("EACCES"));
        assert!(adapter
            .put(CollectionName::Tasks, "a", &json!({"id": "a"}))
            .unwrap_err()
            .to_string()
            .contains("EACCES"));
        assert_eq!(io.writes(), 0);
    }

    #[test]
    fn retries_the_initial_read_after_a_transient_read_error() {
        let io = Arc::new(FakeIo::new(Some(
            r#"{"version":1,"collections":{"tasks":{"a":{"id":"a","title":"One"}}}}"#,
        )));
        io.state.lock().unwrap().fail_first_read = true;
        let adapter = JsonFileStorageAdapter::from_arc(io.clone());
        assert!(adapter.list(CollectionName::Tasks).unwrap_err().to_string().contains("EACCES"));
        assert_eq!(
            adapter.list(CollectionName::Tasks).unwrap(),
            vec![json!({"id": "a", "title": "One"})]
        );
        assert_eq!(io.state.lock().unwrap().attempts, 2);
    }

    #[test]
    fn failed_writes_roll_back_cached_state() {
        let io = Arc::new(FakeIo::new(Some(
            r#"{"version":1,"collections":{"tasks":{"a":{"id":"a","title":"One"}}}}"#,
        )));
        let adapter = JsonFileStorageAdapter::from_arc(io.clone());
        let original = json!({"id": "a", "title": "One"});
        assert_eq!(adapter.list(CollectionName::Tasks).unwrap(), vec![original.clone()]);

        io.state.lock().unwrap().fail_next_write = true;
        let error = adapter
            .put(CollectionName::Tasks, "b", &json!({"id": "b", "title": "Two"}))
            .unwrap_err();
        assert!(error.to_string().contains("disk full"));
        assert_eq!(adapter.get(CollectionName::Tasks, "b").unwrap(), None);
        assert_eq!(adapter.list(CollectionName::Tasks).unwrap(), vec![original.clone()]);

        io.state.lock().unwrap().fail_next_write = true;
        let error = adapter.delete(CollectionName::Tasks, "a").unwrap_err();
        assert!(error.to_string().contains("disk full"));
        assert_eq!(adapter.get(CollectionName::Tasks, "a").unwrap(), Some(original.clone()));

        io.state.lock().unwrap().fail_next_write = true;
        let error = adapter.clear(CollectionName::Tasks).unwrap_err();
        assert!(error.to_string().contains("disk full"));
        assert_eq!(adapter.list(CollectionName::Tasks).unwrap(), vec![original]);

        adapter
            .put(CollectionName::Tasks, "c", &json!({"id": "c", "title": "Three"}))
            .unwrap();
        let reloaded = JsonFileStorageAdapter::from_arc(io.clone());
        let mut items = reloaded.list(CollectionName::Tasks).unwrap();
        items.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
        assert_eq!(
            items,
            vec![
                json!({"id": "a", "title": "One"}),
                json!({"id": "c", "title": "Three"}),
            ]
        );
    }

    #[test]
    fn replace_all_writes_once_and_rolls_back_on_failure() {
        let io = Arc::new(FakeIo::new(Some(
            r#"{"version":1,"collections":{"tasks":{"a":{"id":"a","title":"One"}}}}"#,
        )));
        let adapter = JsonFileStorageAdapter::from_arc(io.clone());
        let before = io.contents();
        let mut collections = BTreeMap::new();
        collections.insert(
            CollectionName::Tasks,
            vec![json!({"id": "b", "title": "Two"})],
        );

        io.state.lock().unwrap().fail_next_write = true;
        let error = adapter.replace_all(&collections).unwrap_err();
        assert!(error.to_string().contains("disk full"));
        assert_eq!(io.contents(), before);
        assert_eq!(
            adapter.list(CollectionName::Tasks).unwrap(),
            vec![json!({"id": "a", "title": "One"})]
        );

        adapter.replace_all(&collections).unwrap();
        assert_eq!(io.writes(), 1);
        let reloaded = JsonFileStorageAdapter::from_arc(io.clone());
        assert_eq!(
            reloaded.list(CollectionName::Tasks).unwrap(),
            vec![json!({"id": "b", "title": "Two"})]
        );
        assert!(reloaded.list(CollectionName::Goals).unwrap().is_empty());
    }

    #[test]
    fn file_io_writes_atomically_and_backs_up_corrupt_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested").join("store.json");
        let io = FileJsonIo::new(&path);
        assert_eq!(io.read().unwrap(), None);

        io.write(r#"{"version":1,"collections":{}}"#).unwrap();
        assert_eq!(io.read().unwrap().as_deref(), Some(r#"{"version":1,"collections":{}}"#));
        let entries: Vec<String> = fs::read_dir(path.parent().unwrap())
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries, vec!["store.json".to_string()]);

        io.backup("{oops").unwrap();
        let backups: Vec<String> = fs::read_dir(path.parent().unwrap())
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| name.starts_with("store.json.corrupt-") && name.ends_with(".bak"))
            .collect();
        assert_eq!(backups.len(), 1);
        let backup_contents = fs::read_to_string(path.parent().unwrap().join(&backups[0])).unwrap();
        assert_eq!(backup_contents, "{oops");
    }

    #[test]
    fn invalid_utf8_file_is_treated_as_corrupt_and_backed_up() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("store.json");
        fs::write(&path, [0xff, 0xfe, b'{']).unwrap();
        let io = FileJsonIo::new(&path);
        let raw = io.read().unwrap().unwrap();
        assert!(raw.contains('\u{fffd}'));
        let adapter = JsonFileStorageAdapter::from_path(&path);
        assert!(adapter.list(CollectionName::Tasks).unwrap().is_empty());
        adapter
            .put(CollectionName::Tasks, "a", &json!({"id": "a", "title": "One"}))
            .unwrap();
        let backups: Vec<String> = fs::read_dir(dir.path())
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| name.starts_with("store.json.corrupt-") && name.ends_with(".bak"))
            .collect();
        assert_eq!(backups.len(), 1);
        assert_eq!(fs::read_to_string(dir.path().join(&backups[0])).unwrap(), raw);
        assert!(is_persisted_store(&fs::read_to_string(&path).unwrap()));
    }

    #[test]
    fn real_file_store_round_trips_through_store_json() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("store.json");
        {
            let adapter = JsonFileStorageAdapter::from_path(&path);
            adapter
                .put(CollectionName::Tasks, "a", &json!({"id": "a", "title": "One"}))
                .unwrap();
        }
        let raw = fs::read_to_string(&path).unwrap();
        assert!(is_persisted_store(&raw));
        let reloaded = JsonFileStorageAdapter::from_path(&path);
        assert_eq!(
            reloaded.get(CollectionName::Tasks, "a").unwrap(),
            Some(json!({"id": "a", "title": "One"}))
        );
    }
}
