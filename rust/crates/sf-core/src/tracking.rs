use crate::domain::{NonNegativeNumber, PrivacyBlocklist, Timestamp};
use crate::ids::{BlockId, TaskId};
use crate::error::Result;
use crate::validation::{ensure_non_empty, ensure_tracking_video_file, Validate};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const TRACKING_HIDDEN_TITLE: &str = "hidden by your privacy settings";

pub const TRACKING_DEFAULT_HINTS: [&str; 16] = [
    "1password",
    "authy",
    "bitwarden",
    "dashlane",
    "enpass",
    "keeper",
    "keepass",
    "keychainaccess",
    "lastpass",
    "ledger",
    "nordpass",
    "passwords",
    "protonpass",
    "secrets",
    "trezor",
    "yubico",
];

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Heartbeat {
    pub ts: String,
    #[serde(default)]
    pub afk: bool,
    pub front: Option<String>,
    pub front_name: Option<String>,
    pub title: Option<String>,
    #[serde(default)]
    pub blocked: bool,
    #[serde(default = "crate::domain::default_true")]
    pub allowed: bool,
    #[serde(default)]
    pub idle_seconds: NonNegativeNumber,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackingChunk {
    pub id: String,
    pub started_at_ms: u64,
    pub ended_at_ms: u64,
    #[serde(default)]
    pub frame_timestamps_ms: Vec<u64>,
    #[serde(default)]
    pub heartbeats: Vec<Heartbeat>,
    pub video_file: Option<String>,
    #[serde(default)]
    pub video_bytes: u64,
    #[serde(default = "crate::domain::default_local")]
    pub timezone: String,
    #[serde(default = "crate::domain::default_darwin")]
    pub platform: String,
    pub created_at: Timestamp,
}

impl Validate for TrackingChunk {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.id, "trackingChunk.id")?;
        if let Some(video_file) = &self.video_file {
            ensure_tracking_video_file(video_file, "trackingChunk.videoFile")?;
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackingIdleSpan {
    pub id: String,
    pub started_at_ms: u64,
    pub ended_at_ms: u64,
    #[serde(default = "crate::domain::default_local")]
    pub timezone: String,
    pub created_at: Timestamp,
}

impl Validate for TrackingIdleSpan {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.id, "trackingIdleSpan.id")
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TrackingCardKind {
    #[default]
    IdleFill,
    Card,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackingCard {
    pub id: String,
    pub started_at_ms: u64,
    pub ended_at_ms: u64,
    pub label: String,
    #[serde(default)]
    pub kind: TrackingCardKind,
    pub task_id: Option<TaskId>,
    pub block_id: Option<BlockId>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Validate for TrackingCard {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.id, "trackingCard.id")?;
        ensure_non_empty(&self.label, "trackingCard.label")
    }
}

pub fn normalize_identifier(value: &str) -> String {
    value
        .trim()
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join("")
}

pub fn resolve_blocked_identifiers(blocklist: &PrivacyBlocklist) -> Vec<String> {
    let mut resolved = Vec::new();
    let mut seen = HashSet::new();
    for identifier in &blocklist.blocked_identifiers {
        let normalized = normalize_identifier(identifier);
        if !normalized.is_empty() && seen.insert(normalized.clone()) {
            resolved.push(normalized);
        }
    }
    if blocklist.use_defaults {
        for hint in TRACKING_DEFAULT_HINTS {
            if seen.insert(hint.to_string()) {
                resolved.push(hint.to_string());
            }
        }
    }
    resolved
}

pub fn is_blocked_identifier(
    bundle_id: Option<&str>,
    name: Option<&str>,
    blocklist: &PrivacyBlocklist,
) -> bool {
    let candidates: Vec<String> = [bundle_id, name]
        .into_iter()
        .flatten()
        .map(normalize_identifier)
        .filter(|value| !value.is_empty())
        .collect();
    if candidates.is_empty() {
        return false;
    }
    resolve_blocked_identifiers(blocklist)
        .iter()
        .any(|identifier| candidates.iter().any(|candidate| candidate.contains(identifier)))
}

pub fn is_blocked_url_title(title: Option<&str>, blocklist: &PrivacyBlocklist) -> bool {
    let Some(title) = title.filter(|value| !value.is_empty()) else {
        return false;
    };
    let haystack = title.to_lowercase();
    blocklist
        .url_patterns
        .iter()
        .map(|pattern| pattern.trim().to_lowercase())
        .filter(|pattern| !pattern.is_empty())
        .any(|pattern| haystack.contains(&pattern))
}

pub fn is_blocked_window(
    bundle_id: Option<&str>,
    name: Option<&str>,
    title: Option<&str>,
    blocklist: &PrivacyBlocklist,
) -> bool {
    is_blocked_identifier(bundle_id, name, blocklist) || is_blocked_url_title(title, blocklist)
}

pub fn redact_blocked_heartbeat(beat: &Heartbeat, blocklist: &PrivacyBlocklist) -> Heartbeat {
    let hidden_title = Some(TRACKING_HIDDEN_TITLE);
    let blocked = beat.blocked
        || beat.title.as_deref() == Some(TRACKING_HIDDEN_TITLE)
        || is_blocked_window(
            beat.front.as_deref(),
            beat.front_name.as_deref(),
            beat.title.as_deref(),
            blocklist,
        );
    if !blocked {
        return beat.clone();
    }
    if beat.blocked && !beat.allowed && beat.title.as_deref() == Some(TRACKING_HIDDEN_TITLE) {
        return beat.clone();
    }
    Heartbeat {
        blocked: true,
        allowed: false,
        title: hidden_title.map(str::to_string),
        ..beat.clone()
    }
}

impl_entity_id!(TrackingChunk);
impl_entity_id!(TrackingIdleSpan);
impl_entity_id!(TrackingCard);


#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::default_privacy_blocklist;

    fn heartbeat(front: &str, name: &str, title: &str) -> Heartbeat {
        Heartbeat {
            ts: "2026-12-26T14:59:00.000Z".to_string(),
            afk: false,
            front: Some(front.to_string()),
            front_name: Some(name.to_string()),
            title: Some(title.to_string()),
            blocked: false,
            allowed: true,
            idle_seconds: NonNegativeNumber::default(),
        }
    }

    #[test]
    fn normalizes_identifiers_and_resolves_defaults() {
        assert_eq!(normalize_identifier("  Slack  Team "), "slackteam");
        let blocklist = default_privacy_blocklist();
        let resolved = resolve_blocked_identifiers(&blocklist);
        assert!(resolved.contains(&"1password".to_string()));
        assert_eq!(resolved.len(), TRACKING_DEFAULT_HINTS.len());
        let custom = PrivacyBlocklist {
            blocked_identifiers: vec!["  My Bank ".to_string()],
            url_patterns: vec!["  Secret Project ".to_string()],
            use_defaults: false,
        };
        assert_eq!(resolve_blocked_identifiers(&custom), vec!["mybank".to_string()]);
        assert!(is_blocked_identifier(Some("com.mybank.app"), Some("My Bank"), &custom));
        assert!(!is_blocked_identifier(Some("com.apple.Safari"), Some("Safari"), &custom));
        assert!(is_blocked_identifier(Some("com.1password.1password"), Some("1Password"), &blocklist));
        assert!(is_blocked_identifier(None, Some("Bitwarden"), &blocklist));
        assert!(is_blocked_url_title(Some("Q3 secret project plan"), &custom));
        assert!(!is_blocked_url_title(Some("Inbox"), &custom));
        assert!(!is_blocked_url_title(None, &custom));
    }

    #[test]
    fn redacts_blocked_heartbeats_and_keeps_already_hidden_ones() {
        let blocklist = PrivacyBlocklist {
            blocked_identifiers: vec!["com.tinyspeck.slackmacgap".to_string()],
            url_patterns: vec!["project secret".to_string()],
            use_defaults: false,
        };
        let slack = heartbeat("com.tinyspeck.slackmacgap", "Slack", "#general — Slack");
        let redacted = redact_blocked_heartbeat(&slack, &blocklist);
        assert!(redacted.blocked);
        assert!(!redacted.allowed);
        assert_eq!(redacted.title.as_deref(), Some(TRACKING_HIDDEN_TITLE));

        let chrome = heartbeat("com.google.Chrome", "Chrome", "Project Secret plan");
        let redacted = redact_blocked_heartbeat(&chrome, &blocklist);
        assert!(redacted.blocked);
        assert!(!redacted.allowed);

        let code = heartbeat("com.microsoft.VSCode", "Code", "tracking.ts — hyperfocus");
        assert_eq!(redact_blocked_heartbeat(&code, &blocklist), code);

        let already = Heartbeat {
            blocked: true,
            allowed: false,
            title: Some(TRACKING_HIDDEN_TITLE.to_string()),
            ..chrome.clone()
        };
        assert_eq!(redact_blocked_heartbeat(&already, &blocklist), already);
    }

    #[test]
    fn tracking_schemas_parse_with_defaults_and_validate() {
        let chunk: TrackingChunk = serde_json::from_str(
            r#"{
                "id": "chunk-1",
                "startedAtMs": 1000,
                "endedAtMs": 2000,
                "videoFile": "videos/123.mp4",
                "createdAt": "2026-12-26T15:00:00.000Z"
            }"#,
        )
        .unwrap();
        chunk.validate().unwrap();
        assert!(chunk.frame_timestamps_ms.is_empty());
        assert!(chunk.heartbeats.is_empty());
        assert_eq!(chunk.video_bytes, 0);
        assert_eq!(chunk.timezone, "local");
        assert_eq!(chunk.platform, "darwin");

        let bad: TrackingChunk = serde_json::from_str(
            r#"{
                "id": "chunk-1",
                "startedAtMs": 1000,
                "endedAtMs": 2000,
                "videoFile": "../../outside.mp4",
                "createdAt": "2026-12-26T15:00:00.000Z"
            }"#,
        )
        .unwrap();
        assert!(bad.validate().is_err());

        let beat: Heartbeat = serde_json::from_str(r#"{"ts":"2026-12-26T15:00:00.000Z"}"#).unwrap();
        assert!(!beat.afk);
        assert!(beat.allowed);
        assert!(!beat.blocked);
        assert_eq!(beat.idle_seconds.value(), 0.0);
        assert_eq!(serde_json::to_value(&beat).unwrap()["idleSeconds"], serde_json::json!(0));

        let card: TrackingCard = serde_json::from_str(
            r#"{
                "id": "card-1",
                "startedAtMs": 1000,
                "endedAtMs": 2000,
                "label": "Deep work",
                "createdAt": "2026-12-26T15:00:00.000Z",
                "updatedAt": "2026-12-26T15:00:00.000Z"
            }"#,
        )
        .unwrap();
        card.validate().unwrap();
        assert_eq!(card.kind, TrackingCardKind::IdleFill);
        assert_eq!(serde_json::to_value(&card).unwrap()["kind"], serde_json::json!("idle-fill"));

        let span: TrackingIdleSpan = serde_json::from_str(
            r#"{
                "id": "idle-1",
                "startedAtMs": 1000,
                "endedAtMs": 2000,
                "createdAt": "2026-12-26T15:00:00.000Z"
            }"#,
        )
        .unwrap();
        span.validate().unwrap();
        assert_eq!(span.timezone, "local");
    }
}
