use std::collections::HashSet;

pub const SYSTEM_EXEMPT_BUNDLE_IDS: [&str; 11] = [
    "me.superfocus.clone",
    "me.superfocus.desktop",
    "me.superfocus.desktop.staging",
    "com.github.electron",
    "com.apple.finder",
    "com.apple.systempreferences",
    "com.apple.screenshot.launcher",
    "com.apple.voiceoverutility",
    "superfocus.exe",
    "superfocus staging.exe",
    "explorer.exe",
];

pub fn shield_exempt_ids(extra: &[String], own_bundle: Option<&str>) -> HashSet<String> {
    let mut exempt: HashSet<String> = SYSTEM_EXEMPT_BUNDLE_IDS
        .iter()
        .map(|id| id.to_lowercase())
        .collect();
    for id in extra {
        let normalized = id.trim().to_lowercase();
        if !normalized.is_empty() {
            exempt.insert(normalized);
        }
    }
    if let Some(own) = own_bundle {
        let normalized = own.trim().to_lowercase();
        if !normalized.is_empty() {
            exempt.insert(normalized);
        }
    }
    exempt
}

#[derive(Clone, Debug)]
pub struct ShieldPolicy {
    pub apps: HashSet<String>,
    pub allow: HashSet<String>,
    pub allow_specified: bool,
    pub block_all: bool,
    pub exempt: HashSet<String>,
}

impl ShieldPolicy {
    pub fn new(
        apps: HashSet<String>,
        allow: HashSet<String>,
        allow_specified: bool,
        block_all: bool,
        exempt: HashSet<String>,
    ) -> Self {
        Self {
            apps,
            allow,
            allow_specified,
            block_all,
            exempt,
        }
    }

    pub fn should_block(&self, bundle_id: &str) -> bool {
        let id = bundle_id.to_lowercase();
        if id.is_empty() {
            return false;
        }
        if self.exempt.contains(&id) {
            return false;
        }
        if self.block_all {
            return true;
        }
        if self.allow_specified {
            return !self.allow.is_empty() && !self.allow.contains(&id);
        }
        self.apps.contains(&id)
    }
}

#[derive(Debug, Default)]
pub struct WatchTracker {
    last_front: Option<String>,
    has_emitted: bool,
}

impl WatchTracker {
    pub fn should_emit(&mut self, front: Option<&str>, force: bool) -> bool {
        if !force && self.has_emitted && self.last_front.as_deref() == front {
            return false;
        }
        self.has_emitted = true;
        self.last_front = front.map(str::to_string);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set(values: &[&str]) -> HashSet<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    #[test]
    fn exempt_ids_include_system_apps_extra_and_own_bundle() {
        let exempt = shield_exempt_ids(&["com.example.helper".to_string()], Some("com.example.Own"));
        for id in SYSTEM_EXEMPT_BUNDLE_IDS {
            assert!(exempt.contains(id), "missing {id}");
        }
        assert!(exempt.contains("com.example.helper"));
        assert!(exempt.contains("com.example.own"));
        assert!(!exempt.contains("com.example.other"));
    }

    #[test]
    fn shield_policy_matches_the_swift_rules() {
        let exempt = shield_exempt_ids(&[], None);
        let apps = set(&["com.tinyspeck.slackmacgap"]);
        let allow = set(&["com.apple.safari"]);
        let empty_allow: HashSet<String> = HashSet::new();

        let block_apps = ShieldPolicy::new(apps.clone(), empty_allow.clone(), false, false, exempt.clone());
        assert!(block_apps.should_block("com.tinyspeck.slackmacgap"));
        assert!(block_apps.should_block("COM.TINYSPECK.SLACKMACGAP"));
        assert!(!block_apps.should_block("com.apple.Safari"));
        assert!(!block_apps.should_block(""));
        assert!(!block_apps.should_block("com.apple.finder"));
        assert!(!block_apps.should_block("me.superfocus.clone"));

        let allow_mode = ShieldPolicy::new(apps.clone(), allow.clone(), true, false, exempt.clone());
        assert!(!allow_mode.should_block("com.apple.safari"));
        assert!(allow_mode.should_block("com.tinyspeck.slackmacgap"));
        assert!(!allow_mode.should_block("com.apple.finder"));

        let empty_allow_mode = ShieldPolicy::new(apps.clone(), empty_allow, true, false, exempt.clone());
        assert!(!empty_allow_mode.should_block("com.tinyspeck.slackmacgap"));

        let block_all_mode = ShieldPolicy::new(apps, allow, false, true, exempt);
        assert!(block_all_mode.should_block("com.tinyspeck.slackmacgap"));
        assert!(block_all_mode.should_block("com.apple.safari"));
        assert!(!block_all_mode.should_block("com.github.electron"));
    }

    #[test]
    fn watch_tracker_emits_on_change_and_force() {
        let mut tracker = WatchTracker::default();
        assert!(tracker.should_emit(None, true));
        assert!(!tracker.should_emit(None, false));
        assert!(tracker.should_emit(Some("com.a"), false));
        assert!(!tracker.should_emit(Some("com.a"), false));
        assert!(tracker.should_emit(Some("com.a"), true));
        assert!(tracker.should_emit(None, false));
        assert!(!tracker.should_emit(None, false));
    }
}
