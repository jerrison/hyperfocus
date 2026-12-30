use sf_core::tracking::{
    is_blocked_identifier, is_blocked_url_title, resolve_blocked_identifiers, TRACKING_DEFAULT_HINTS,
    TRACKING_HIDDEN_TITLE,
};
use sf_core::PrivacyBlocklist;

pub const DEFAULT_PRIVACY_HINTS: [&str; 16] = TRACKING_DEFAULT_HINTS;
pub const HIDDEN_BY_PRIVACY_TITLE: &str = TRACKING_HIDDEN_TITLE;

/// Loads privacy rules the way the Swift helper does: a missing file or
/// unparseable JSON fails the load, while wrong-typed fields fall back to
/// their defaults.
pub fn load_privacy_rules(path: &str) -> Option<PrivacyBlocklist> {
    let text = std::fs::read_to_string(path).ok()?;
    parse_privacy_rules(&text)
}

pub fn parse_privacy_rules(text: &str) -> Option<PrivacyBlocklist> {
    let value: serde_json::Value = serde_json::from_str(text).ok()?;
    let object = value.as_object()?;
    let blocked_identifiers = string_array(object.get("blockedIdentifiers")).unwrap_or_default();
    let url_patterns = string_array(object.get("urlPatterns")).unwrap_or_default();
    let use_defaults = object.get("useDefaults").and_then(|value| value.as_bool()).unwrap_or(true);
    Some(PrivacyBlocklist {
        blocked_identifiers,
        url_patterns,
        use_defaults,
    })
}

fn string_array(value: Option<&serde_json::Value>) -> Option<Vec<String>> {
    let items = value?.as_array()?;
    items.iter().map(|item| item.as_str().map(str::to_string)).collect()
}

pub fn resolved_blocked_identifiers(rules: &PrivacyBlocklist) -> Vec<String> {
    let mut ids = resolve_blocked_identifiers(rules);
    ids.sort();
    ids.dedup();
    ids
}

pub fn blocks_app(rules: &PrivacyBlocklist, bundle_id: Option<&str>, name: Option<&str>) -> bool {
    is_blocked_identifier(bundle_id, name, rules)
}

pub fn blocks_title(rules: &PrivacyBlocklist, title: Option<&str>) -> bool {
    is_blocked_url_title(title, rules)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_rules_and_resolves_defaults() {
        let rules = parse_privacy_rules(
            r#"{"blockedIdentifiers":["  com.example.secret "],"urlPatterns":[" Secret Project "],"useDefaults":true}"#,
        )
        .expect("rules parse");
        assert_eq!(rules.blocked_identifiers, vec!["  com.example.secret ".to_string()]);
        assert_eq!(rules.url_patterns, vec![" Secret Project ".to_string()]);
        assert!(rules.use_defaults);

        let resolved = resolved_blocked_identifiers(&rules);
        assert!(resolved.contains(&"1password".to_string()));
        assert!(resolved.contains(&"com.example.secret".to_string()));
        assert!(resolved.contains(&"yubico".to_string()));
        assert_eq!(resolved.len(), DEFAULT_PRIVACY_HINTS.len() + 1);
        let mut sorted = resolved.clone();
        sorted.sort();
        assert_eq!(resolved, sorted);

        assert!(blocks_app(&rules, Some("com.example.secret.vault"), Some("Vault")));
        assert!(blocks_app(&rules, Some("com.1password.1password"), Some("1Password")));
        assert!(!blocks_app(&rules, Some("com.apple.Safari"), Some("Safari")));
        assert!(blocks_title(&rules, Some("Q3 Secret Project plan")));
        assert!(!blocks_title(&rules, Some("Inbox")));
        assert!(!blocks_title(&rules, None));
    }

    #[test]
    fn defaults_apply_when_fields_are_missing_or_wrong_typed() {
        let rules = parse_privacy_rules(r#"{"blockedIdentifiers":"nope","urlPatterns":42}"#).expect("rules parse");
        assert!(rules.blocked_identifiers.is_empty());
        assert!(rules.url_patterns.is_empty());
        assert!(rules.use_defaults);
        assert_eq!(resolved_blocked_identifiers(&rules).len(), DEFAULT_PRIVACY_HINTS.len());

        let mixed = parse_privacy_rules(r#"{"blockedIdentifiers":["ok",7]}"#).expect("rules parse");
        assert!(mixed.blocked_identifiers.is_empty());

        let off = parse_privacy_rules(r#"{"useDefaults":false}"#).expect("rules parse");
        assert!(!off.use_defaults);
        assert!(resolved_blocked_identifiers(&off).is_empty());
    }

    #[test]
    fn rejects_unparseable_or_non_object_documents() {
        assert!(parse_privacy_rules("not json").is_none());
        assert!(parse_privacy_rules("[]").is_none());
        assert!(load_privacy_rules("/definitely/missing/rules.json").is_none());
    }
}
