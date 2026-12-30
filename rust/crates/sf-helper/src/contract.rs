use crate::privacy::{blocks_app, blocks_title, HIDDEN_BY_PRIVACY_TITLE};
use crate::{AFK_THRESHOLD_SEC, HEARTBEAT_INTERVAL_SEC, JPEG_QUALITY, SCREENSHOT_INTERVAL_SEC};
use serde::{Deserialize, Serialize};
use sf_core::tracking::Heartbeat;
use sf_core::{NonNegativeNumber, PrivacyBlocklist};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppTarget {
    pub bundle_id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppListing {
    pub name: String,
    pub bundle_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShieldDryRun {
    pub dry_run: bool,
    pub apps: Vec<String>,
    pub allow: Vec<String>,
    pub block_all: bool,
    pub targets: Vec<AppTarget>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ShieldBlockedEvent {
    pub blocked: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WatchEvent {
    pub front: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WatchDryRun {
    pub dry_run: bool,
    pub front: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotsDryRun {
    pub dry_run: bool,
    pub mode: &'static str,
    pub dir: String,
    pub privacy_rules: Option<String>,
    pub blocked_identifiers: Vec<String>,
    pub use_defaults: bool,
    pub screenshot_interval_sec: f64,
    pub heartbeat_interval_sec: f64,
    pub afk_threshold_sec: f64,
    pub jpeg_quality: f64,
    pub would_capture: bool,
    pub heartbeat: Heartbeat,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CompositeDryRun {
    pub dry_run: bool,
    pub mode: &'static str,
    pub dir: String,
    pub out: String,
    pub frames: usize,
    pub frame_timestamps_ms: Vec<i64>,
    pub duration_sec: f64,
    pub would_write: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CompositeResult {
    pub frames: usize,
    pub frame_timestamps_ms: Vec<i64>,
    pub duration_sec: f64,
    pub out: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RequestScreenDryRun {
    pub dry_run: bool,
    pub mode: &'static str,
    pub would_prompt: bool,
}

#[derive(Debug, Clone, Copy)]
pub struct FrontApp<'a> {
    pub bundle_id: Option<&'a str>,
    pub name: Option<&'a str>,
}

/// Builds a heartbeat the same way the Swift helper's `currentHeartbeat` does:
/// blocked apps and blocked titles hide the window title, and AFK is true when
/// the screen is locked or the user has been idle past the threshold.
pub fn build_heartbeat(
    ts: String,
    front: Option<FrontApp<'_>>,
    raw_title: Option<&str>,
    idle_seconds: f64,
    locked: bool,
    rules: &PrivacyBlocklist,
) -> Heartbeat {
    let bundle_id = front.and_then(|app| app.bundle_id);
    let name = front.and_then(|app| app.name);
    let app_blocked = blocks_app(rules, bundle_id, name);
    let mut blocked = app_blocked;
    let mut title: Option<String> = None;
    if app_blocked {
        title = Some(HIDDEN_BY_PRIVACY_TITLE.to_string());
    } else if front.is_some() {
        if blocks_title(rules, raw_title) {
            blocked = true;
            title = Some(HIDDEN_BY_PRIVACY_TITLE.to_string());
        } else {
            title = raw_title.map(str::to_string);
        }
    }
    let idle = if idle_seconds.is_finite() && idle_seconds >= 0.0 {
        idle_seconds
    } else {
        0.0
    };
    let afk = locked || idle >= AFK_THRESHOLD_SEC;
    Heartbeat {
        ts,
        afk,
        front: bundle_id.map(str::to_string),
        front_name: name.map(str::to_string),
        title,
        blocked,
        allowed: !blocked,
        idle_seconds: NonNegativeNumber::new(idle).unwrap_or_else(|_| NonNegativeNumber::from(0u64)),
    }
}

pub fn screenshots_dry_run(
    dir: &str,
    rules_path: Option<&str>,
    rules: &PrivacyBlocklist,
    mut heartbeat: Heartbeat,
) -> ScreenshotsDryRun {
    if !heartbeat.blocked {
        heartbeat.title = None;
    }
    ScreenshotsDryRun {
        dry_run: true,
        mode: "screenshots",
        dir: dir.to_string(),
        privacy_rules: rules_path.map(str::to_string),
        blocked_identifiers: crate::privacy::resolved_blocked_identifiers(rules),
        use_defaults: rules.use_defaults,
        screenshot_interval_sec: SCREENSHOT_INTERVAL_SEC,
        heartbeat_interval_sec: HEARTBEAT_INTERVAL_SEC,
        afk_threshold_sec: AFK_THRESHOLD_SEC,
        jpeg_quality: JPEG_QUALITY,
        would_capture: false,
        heartbeat,
    }
}

pub fn composite_dry_run(
    dir: &str,
    out: &str,
    frames: &[crate::frames::CompositeFrame],
) -> CompositeDryRun {
    CompositeDryRun {
        dry_run: true,
        mode: "composite",
        dir: dir.to_string(),
        out: out.to_string(),
        frames: frames.len(),
        frame_timestamps_ms: frames.iter().map(|frame| frame.timestamp_ms).collect(),
        duration_sec: frames.len() as f64,
        would_write: false,
    }
}

pub fn composite_result(
    out: &str,
    frames: &[crate::frames::CompositeFrame],
) -> CompositeResult {
    CompositeResult {
        frames: frames.len(),
        frame_timestamps_ms: frames.iter().map(|frame| frame.timestamp_ms).collect(),
        duration_sec: frames.len() as f64,
        out: out.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::privacy::parse_privacy_rules;
    use serde_json::json;

    fn default_rules() -> PrivacyBlocklist {
        parse_privacy_rules("{}").expect("default rules")
    }

    #[test]
    fn heartbeat_hides_blocked_apps_and_blocked_titles() {
        let rules = parse_privacy_rules(
            r#"{"blockedIdentifiers":["com.example.secret"],"urlPatterns":["secret project"]}"#,
        )
        .expect("rules");

        let blocked_app = build_heartbeat(
            "2026-12-29T10:00:00.000Z".to_string(),
            Some(FrontApp {
                bundle_id: Some("com.example.secret.vault"),
                name: Some("Vault"),
            }),
            Some("My Passwords"),
            12.0,
            false,
            &rules,
        );
        assert!(blocked_app.blocked);
        assert!(!blocked_app.allowed);
        assert_eq!(blocked_app.title.as_deref(), Some(HIDDEN_BY_PRIVACY_TITLE));
        assert!(!blocked_app.afk);
        assert_eq!(blocked_app.front.as_deref(), Some("com.example.secret.vault"));
        assert_eq!(blocked_app.front_name.as_deref(), Some("Vault"));

        let blocked_title = build_heartbeat(
            "2026-12-29T10:00:00.000Z".to_string(),
            Some(FrontApp {
                bundle_id: Some("com.apple.Safari"),
                name: Some("Safari"),
            }),
            Some("Q3 Secret Project plan"),
            30.0,
            false,
            &rules,
        );
        assert!(blocked_title.blocked);
        assert_eq!(blocked_title.title.as_deref(), Some(HIDDEN_BY_PRIVACY_TITLE));

        let allowed = build_heartbeat(
            "2026-12-29T10:00:00.000Z".to_string(),
            Some(FrontApp {
                bundle_id: Some("com.apple.Safari"),
                name: Some("Safari"),
            }),
            Some("Inbox"),
            200.0,
            false,
            &rules,
        );
        assert!(!allowed.blocked);
        assert!(allowed.allowed);
        assert_eq!(allowed.title.as_deref(), Some("Inbox"));
        assert!(allowed.afk);

        let locked = build_heartbeat(
            "2026-12-29T10:00:00.000Z".to_string(),
            Some(FrontApp {
                bundle_id: Some("com.apple.finder"),
                name: Some("Finder"),
            }),
            None,
            0.0,
            true,
            &default_rules(),
        );
        assert!(locked.afk);
        assert_eq!(locked.title, None);

        let no_front = build_heartbeat(
            "2026-12-29T10:00:00.000Z".to_string(),
            None,
            Some("Should be ignored"),
            0.0,
            false,
            &rules,
        );
        assert_eq!(no_front.front, None);
        assert_eq!(no_front.title, None);
        assert!(!no_front.blocked);
    }

    #[test]
    fn screenshots_dry_run_redacts_unblocked_titles_and_matches_contract() {
        let rules = parse_privacy_rules(r#"{"blockedIdentifiers":["com.example.secret"]}"#).expect("rules");
        let heartbeat = build_heartbeat(
            "2026-12-29T10:00:00.000Z".to_string(),
            Some(FrontApp {
                bundle_id: Some("com.apple.Safari"),
                name: Some("Safari"),
            }),
            Some("Visible title"),
            0.0,
            false,
            &rules,
        );
        let report = screenshots_dry_run("/tmp/frames", Some("/tmp/rules.json"), &rules, heartbeat);
        let value = serde_json::to_value(&report).expect("json");
        assert_eq!(
            value,
            json!({
                "dryRun": true,
                "mode": "screenshots",
                "dir": "/tmp/frames",
                "privacyRules": "/tmp/rules.json",
                "blockedIdentifiers": report.blocked_identifiers.clone(),
                "useDefaults": true,
                "screenshotIntervalSec": 10.0,
                "heartbeatIntervalSec": 5.0,
                "afkThresholdSec": 180.0,
                "jpegQuality": 0.6,
                "wouldCapture": false,
                "heartbeat": {
                    "ts": "2026-12-29T10:00:00.000Z",
                    "afk": false,
                    "front": "com.apple.Safari",
                    "frontName": "Safari",
                    "title": null,
                    "blocked": false,
                    "allowed": true,
                    "idleSeconds": 0
                }
            })
        );
        assert!(report.blocked_identifiers.contains(&"1password".to_string()));
        assert!(report.blocked_identifiers.contains(&"com.example.secret".to_string()));
        assert!(report.blocked_identifiers.contains(&"yubico".to_string()));

        let blocked_heartbeat = build_heartbeat(
            "2026-12-29T10:00:00.000Z".to_string(),
            Some(FrontApp {
                bundle_id: Some("com.1password.1password"),
                name: Some("1Password"),
            }),
            None,
            0.0,
            false,
            &rules,
        );
        let blocked_report = screenshots_dry_run("/tmp/frames", None, &rules, blocked_heartbeat);
        let blocked_value = serde_json::to_value(&blocked_report).expect("json");
        assert_eq!(blocked_value["heartbeat"]["title"], json!(HIDDEN_BY_PRIVACY_TITLE));
        assert_eq!(blocked_value["privacyRules"], serde_json::Value::Null);
        assert_eq!(blocked_value["heartbeat"]["blocked"], json!(true));
    }

    #[test]
    fn watch_and_shield_events_omit_absent_fields() {
        let watch = WatchEvent {
            front: None,
            name: None,
        };
        assert_eq!(serde_json::to_value(&watch).unwrap(), json!({"front": null}));
        let dry = WatchDryRun {
            dry_run: true,
            front: Some("com.a".to_string()),
            name: Some("A".to_string()),
        };
        assert_eq!(
            serde_json::to_value(&dry).unwrap(),
            json!({"dryRun": true, "front": "com.a", "name": "A"})
        );
        let launched = ShieldBlockedEvent {
            blocked: "com.a".to_string(),
            name: "A".to_string(),
            reason: Some("launched".to_string()),
        };
        assert_eq!(
            serde_json::to_value(&launched).unwrap(),
            json!({"blocked": "com.a", "name": "A", "reason": "launched"})
        );
        let activated = ShieldBlockedEvent {
            blocked: "com.a".to_string(),
            name: "A".to_string(),
            reason: None,
        };
        assert_eq!(
            serde_json::to_value(&activated).unwrap(),
            json!({"blocked": "com.a", "name": "A"})
        );
    }

    #[test]
    fn request_screen_and_composite_dry_run_match_contract() {
        let request = RequestScreenDryRun {
            dry_run: true,
            mode: "request-screen",
            would_prompt: true,
        };
        assert_eq!(
            serde_json::to_value(&request).unwrap(),
            json!({"dryRun": true, "mode": "request-screen", "wouldPrompt": true})
        );

        let frames: Vec<crate::frames::CompositeFrame> = [1000i64, 2000, 3000]
            .iter()
            .map(|stamp| crate::frames::CompositeFrame {
                name: format!("{stamp}.jpg"),
                path: format!("/tmp/frames/{stamp}.jpg"),
                timestamp_ms: *stamp,
            })
            .collect();
        let report = composite_dry_run("/tmp/frames", "/tmp/out/chunk.mp4", &frames);
        assert_eq!(
            serde_json::to_value(&report).unwrap(),
            json!({
                "dryRun": true,
                "mode": "composite",
                "dir": "/tmp/frames",
                "out": "/tmp/out/chunk.mp4",
                "frames": 3,
                "frameTimestampsMs": [1000, 2000, 3000],
                "durationSec": 3.0,
                "wouldWrite": false
            })
        );
    }
}
