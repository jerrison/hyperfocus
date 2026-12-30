use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use serde_json::Value;

const HELPER: &str = env!("CARGO_BIN_EXE_sf-helper");

const TINY_JPEG_BASE64: &str = "/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAAqADAAQAAAABAAAAAgAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAgACAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8A+L6KKK/lM/38P//Z";

fn run(args: &[&str]) -> Output {
    Command::new(HELPER)
        .args(args)
        .output()
        .expect("run sf-helper")
}

fn stdout_text(output: &Output) -> String {
    String::from_utf8_lossy(&output.stdout).trim().to_string()
}

fn stderr_text(output: &Output) -> String {
    String::from_utf8_lossy(&output.stderr).trim().to_string()
}

fn json_stdout(output: &Output) -> Value {
    assert!(
        output.status.success(),
        "helper failed: status {:?} stderr {}",
        output.status,
        stderr_text(output)
    );
    serde_json::from_str(&stdout_text(output)).expect("valid JSON on stdout")
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("sf-helper-cli-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("create scratch dir");
    dir
}

fn exempt_ids() -> Vec<&'static str> {
    vec![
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
    ]
}

#[test]
fn version_help_and_usage_errors() {
    let version = run(&["--version"]);
    assert!(version.status.success());
    assert_eq!(stdout_text(&version), "sffocuswatch 1.1.0");

    let short = run(&["-v"]);
    assert_eq!(stdout_text(&short), "sffocuswatch 1.1.0");

    let help = run(&["--help"]);
    assert!(help.status.success());
    let help_text = stdout_text(&help);
    assert!(help_text.starts_with("sffocuswatch 1.1.0\nUsage:\n"));
    for needle in ["installed-apps", "list-apps", "shield --apps", "watch --apps", "composite --dir", "request-screen"] {
        assert!(help_text.contains(needle), "help missing {needle}");
    }

    let none = run(&[]);
    assert_eq!(none.status.code(), Some(2));
    assert!(stderr_text(&none).starts_with("sffocuswatch: sffocuswatch 1.1.0\nUsage:"));

    let unknown = run(&["bogus"]);
    assert_eq!(unknown.status.code(), Some(2));
    let unknown_err = stderr_text(&unknown);
    assert!(unknown_err.starts_with("sffocuswatch: unknown command \"bogus\""));
    assert!(unknown_err.contains("Usage:"));
}

#[test]
fn installed_and_list_apps_emit_json_arrays() {
    let installed = json_stdout(&run(&["installed-apps"]));
    let installed = installed.as_array().expect("installed-apps array");
    assert!(!installed.is_empty(), "expected installed apps on this Mac");
    for entry in installed {
        assert!(entry["name"].is_string());
        assert!(entry["bundleId"].is_string());
        if let Some(icon) = entry.get("icon") {
            assert!(icon.as_str().unwrap_or_default().starts_with("data:image/png;base64,"));
        }
    }

    let running = json_stdout(&run(&["list-apps"]));
    let running = running.as_array().expect("list-apps array");
    assert!(!running.is_empty(), "expected running apps on this Mac");
    for entry in running {
        assert!(entry["name"].is_string());
        assert!(entry["bundleId"].is_string());
        assert!(entry.get("icon").is_none());
    }
    let mut ids = running
        .iter()
        .map(|entry| entry["bundleId"].as_str().unwrap().to_lowercase())
        .collect::<Vec<_>>();
    let before = ids.len();
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), before, "list-apps dedupes bundle ids");
}

#[test]
fn shield_dry_run_matches_policy_contract() {
    let dry = json_stdout(&run(&[
        "shield",
        "--apps",
        "com.tinyspeck.slackmacgap",
        "--dry-run",
    ]));
    assert_eq!(dry["dryRun"], Value::Bool(true));
    assert_eq!(dry["apps"], serde_json::json!(["com.tinyspeck.slackmacgap"]));
    assert_eq!(dry["allow"], serde_json::json!([]));
    assert_eq!(dry["blockAll"], Value::Bool(false));
    assert!(dry["targets"].is_array());

    let empty_allow = json_stdout(&run(&[
        "shield",
        "--apps",
        "com.tinyspeck.slackmacgap",
        "--allow",
        "",
        "--dry-run",
    ]));
    assert_eq!(empty_allow["targets"], serde_json::json!([]));

    let running = json_stdout(&run(&["list-apps"]));
    let running = running.as_array().expect("running apps");
    let exempt = exempt_ids();
    let mut expected_block_all = running
        .iter()
        .filter_map(|entry| entry["bundleId"].as_str())
        .map(|id| id.to_lowercase())
        .filter(|id| !exempt.contains(&id.as_str()))
        .collect::<Vec<_>>();
    expected_block_all.sort();
    expected_block_all.dedup();

    let block_all = json_stdout(&run(&[
        "shield",
        "--apps",
        "com.tinyspeck.slackmacgap",
        "--block-all",
        "--dry-run",
    ]));
    assert_eq!(block_all["blockAll"], Value::Bool(true));
    let mut block_all_targets = block_all["targets"]
        .as_array()
        .expect("targets")
        .iter()
        .map(|target| target["bundleId"].as_str().unwrap().to_lowercase())
        .collect::<Vec<_>>();
    block_all_targets.sort();
    block_all_targets.dedup();
    assert_eq!(block_all_targets, expected_block_all);

    let candidate = running
        .iter()
        .find_map(|entry| {
            let id = entry["bundleId"].as_str()?;
            if exempt.contains(&id.to_lowercase().as_str()) {
                None
            } else {
                Some(id.to_string())
            }
        })
        .expect("a non-exempt running app");
    let blocked = json_stdout(&run(&["shield", "--apps", &candidate, "--dry-run"]));
    assert!(blocked["targets"]
        .as_array()
        .unwrap()
        .iter()
        .any(|target| target["bundleId"].as_str().unwrap().eq_ignore_ascii_case(&candidate)));
    let allow_empty = json_stdout(&run(&["shield", "--apps", &candidate, "--allow", "", "--dry-run"]));
    assert!(!allow_empty["targets"]
        .as_array()
        .unwrap()
        .iter()
        .any(|target| target["bundleId"].as_str().unwrap().eq_ignore_ascii_case(&candidate)));
    let allow_self = json_stdout(&run(&["shield", "--apps", &candidate, "--allow", &candidate, "--dry-run"]));
    assert!(!allow_self["targets"]
        .as_array()
        .unwrap()
        .iter()
        .any(|target| target["bundleId"].as_str().unwrap().eq_ignore_ascii_case(&candidate)));

    let exempted = json_stdout(&run(&[
        "shield",
        "--apps",
        "com.tinyspeck.slackmacgap",
        "--block-all",
        "--exempt",
        "com.apple.Safari",
        "--dry-run",
    ]));
    assert!(!exempted["targets"]
        .as_array()
        .unwrap()
        .iter()
        .any(|target| target["bundleId"].as_str().unwrap().eq_ignore_ascii_case("com.apple.Safari")));
}

#[test]
fn watch_dry_run_reports_front_key() {
    let dry = json_stdout(&run(&["watch", "--apps", "com.tinyspeck.slackmacgap", "--dry-run"]));
    assert_eq!(dry["dryRun"], Value::Bool(true));
    let object = dry.as_object().expect("object");
    assert!(object.contains_key("front"));
    assert!(dry["front"].is_null() || dry["front"].is_string());
    if let Some(name) = object.get("name") {
        assert!(name.is_string());
    }
}

#[test]
fn screenshots_dry_run_matches_reality_tracking_contract() {
    let dir = scratch("screenshots-contract");
    let rules_path = dir.join("privacy-rules.json");
    std::fs::write(
        &rules_path,
        r#"{"blockedIdentifiers":["com.example.secret"],"urlPatterns":[],"useDefaults":true}"#,
    )
    .expect("write rules");
    let frames_dir = dir.join("frames");
    let frames_str = frames_dir.to_string_lossy().into_owned();
    let rules_str = rules_path.to_string_lossy().into_owned();

    let dry = json_stdout(&run(&[
        "--screenshots",
        &frames_str,
        "--privacy-rules",
        &rules_str,
        "--dry-run",
    ]));
    assert_eq!(dry["dryRun"], Value::Bool(true));
    assert_eq!(dry["mode"], "screenshots");
    assert_eq!(dry["dir"], frames_str);
    assert_eq!(dry["privacyRules"], rules_str);
    assert_eq!(dry["useDefaults"], Value::Bool(true));
    assert_eq!(dry["screenshotIntervalSec"], 10.0);
    assert_eq!(dry["heartbeatIntervalSec"], 5.0);
    assert_eq!(dry["afkThresholdSec"], 180.0);
    assert_eq!(dry["jpegQuality"], 0.6);
    assert_eq!(dry["wouldCapture"], Value::Bool(false));
    let blocked = dry["blockedIdentifiers"]
        .as_array()
        .expect("blocked identifiers")
        .iter()
        .map(|value| value.as_str().unwrap().to_string())
        .collect::<Vec<_>>();
    for expected in ["1password", "com.example.secret", "yubico"] {
        assert!(blocked.contains(&expected.to_string()), "missing {expected}");
    }
    let mut sorted = blocked.clone();
    sorted.sort();
    assert_eq!(blocked, sorted);
    assert_eq!(blocked.len(), 17);

    let heartbeat = &dry["heartbeat"];
    assert!(heartbeat.is_object());
    assert!(heartbeat["ts"].is_string());
    assert!(heartbeat["afk"].is_boolean());
    assert!(heartbeat["blocked"].is_boolean());
    assert!(heartbeat["allowed"].is_boolean());
    assert!(heartbeat["idleSeconds"].is_number());
    assert!(heartbeat["front"].is_null() || heartbeat["front"].is_string());
    assert!(heartbeat["frontName"].is_null() || heartbeat["frontName"].is_string());
    let title = &heartbeat["title"];
    assert!(
        title.is_null() || title.as_str() == Some("hidden by your privacy settings"),
        "unexpected title {title}"
    );
    assert!(!frames_dir.exists(), "dry-run must not create the screenshots directory");

    let no_rules = json_stdout(&run(&["--screenshots", &frames_str, "--dry-run"]));
    assert_eq!(no_rules["privacyRules"], Value::Null);
    assert_eq!(
        no_rules["blockedIdentifiers"].as_array().unwrap().len(),
        16
    );

    let missing = run(&[
        "--screenshots",
        &frames_str,
        "--privacy-rules",
        "/definitely/missing/privacy-rules.json",
        "--dry-run",
    ]);
    assert_eq!(missing.status.code(), Some(2));
    assert!(stderr_text(&missing).starts_with("sffocuswatch: failed to load privacy rules at "));

    let bad_json = dir.join("bad.json");
    std::fs::write(&bad_json, "not json").expect("write bad rules");
    let invalid = run(&[
        "--screenshots",
        &frames_str,
        "--privacy-rules",
        &bad_json.to_string_lossy(),
        "--dry-run",
    ]);
    assert_eq!(invalid.status.code(), Some(2));

    let no_dir = run(&["--screenshots"]);
    assert_eq!(no_dir.status.code(), Some(2));
    assert_eq!(stderr_text(&no_dir), "sffocuswatch: --screenshots requires a directory");
    let empty_dir = run(&["--screenshots", "", "--dry-run"]);
    assert_eq!(empty_dir.status.code(), Some(2));
    assert_eq!(stderr_text(&empty_dir), "sffocuswatch: --screenshots requires a directory");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn request_screen_dry_run_matches_contract() {
    let dry = json_stdout(&run(&["request-screen", "--dry-run"]));
    assert_eq!(
        dry,
        serde_json::json!({"dryRun": true, "mode": "request-screen", "wouldPrompt": true})
    );
}

#[test]
fn composite_dry_run_lists_frames_and_real_mode_writes_mp4() {
    let dir = scratch("composite");
    let frames_dir = dir.join("frames");
    std::fs::create_dir_all(&frames_dir).expect("frames dir");
    let tiny = dir.join("tiny.jpg");
    use std::io::Write;
    let bytes = base64_decode(TINY_JPEG_BASE64);
    std::fs::File::create(&tiny)
        .and_then(|mut file| file.write_all(&bytes))
        .expect("write tiny jpeg");
    for stamp in ["1000", "2000", "3000"] {
        let out = frames_dir.join(format!("{stamp}.jpg"));
        let status = Command::new("/usr/bin/sips")
            .args([
                "-z",
                "64",
                "64",
                "-s",
                "format",
                "jpeg",
                &tiny.to_string_lossy(),
                "--out",
                &out.to_string_lossy(),
            ])
            .output()
            .expect("run sips");
        assert!(status.status.success(), "sips failed: {}", stderr_text(&status));
    }
    std::fs::write(frames_dir.join("notes.txt"), "ignored").expect("write notes");
    let out_path = dir.join("out").join("chunk.mp4");
    let frames_str = frames_dir.to_string_lossy().into_owned();
    let out_str = out_path.to_string_lossy().into_owned();

    let dry = json_stdout(&run(&["composite", "--dir", &frames_str, "--out", &out_str, "--dry-run"]));
    assert_eq!(dry["dryRun"], Value::Bool(true));
    assert_eq!(dry["mode"], "composite");
    assert_eq!(dry["dir"], frames_str);
    assert_eq!(dry["out"], out_str);
    assert_eq!(dry["frames"], 3);
    assert_eq!(dry["frameTimestampsMs"], serde_json::json!([1000, 2000, 3000]));
    assert_eq!(dry["durationSec"], 3.0);
    assert_eq!(dry["wouldWrite"], Value::Bool(false));
    assert!(!out_path.exists(), "dry-run must not write the output");

    let real = json_stdout(&run(&["composite", "--dir", &frames_str, "--out", &out_str]));
    assert_eq!(real["frames"], 3);
    assert_eq!(real["frameTimestampsMs"], serde_json::json!([1000, 2000, 3000]));
    assert_eq!(real["durationSec"], 3.0);
    assert_eq!(real["out"], out_str);
    assert!(real.get("dryRun").is_none());
    let metadata = std::fs::metadata(&out_path).expect("mp4 written");
    assert!(metadata.len() > 0, "mp4 should not be empty");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn composite_requires_dir_and_out_and_reports_empty_dirs() {
    let missing = run(&["composite", "--dir", "/tmp/x", "--dry-run"]);
    assert_eq!(missing.status.code(), Some(2));
    assert_eq!(stderr_text(&missing), "sffocuswatch: composite requires --dir and --out");
    let missing_out = run(&["composite", "--out", "/tmp/x.mp4", "--dry-run"]);
    assert_eq!(missing_out.status.code(), Some(2));
    assert_eq!(stderr_text(&missing_out), "sffocuswatch: composite requires --dir and --out");

    let dir = scratch("composite-empty");
    let empty = dir.join("frames");
    std::fs::create_dir_all(&empty).expect("empty frames");
    let out_path = dir.join("chunk.mp4");
    let frames_str = empty.to_string_lossy().into_owned();
    let out_str = out_path.to_string_lossy().into_owned();
    let dry = json_stdout(&run(&["composite", "--dir", &frames_str, "--out", &out_str, "--dry-run"]));
    assert_eq!(dry["frames"], 0);
    assert_eq!(dry["frameTimestampsMs"], serde_json::json!([]));
    assert_eq!(dry["durationSec"], 0.0);
    let real = run(&["composite", "--dir", &frames_str, "--out", &out_str]);
    assert_eq!(real.status.code(), Some(1));
    assert!(stderr_text(&real).starts_with("sffocuswatch: composite failed: no frames found in "));
    let _ = std::fs::remove_dir_all(&dir);
}

fn base64_decode(input: &str) -> Vec<u8> {
    let mut table = [255u8; 256];
    let alphabet = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    for (index, byte) in alphabet.iter().enumerate() {
        table[*byte as usize] = index as u8;
    }
    let mut output = Vec::with_capacity(input.len() * 3 / 4);
    let mut buffer = 0u32;
    let mut bits = 0u32;
    for byte in input.bytes() {
        if byte == b'=' || byte.is_ascii_whitespace() {
            continue;
        }
        let value = table[byte as usize];
        assert_ne!(value, 255, "invalid base64 byte");
        buffer = (buffer << 6) | value as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            output.push(((buffer >> bits) & 0xFF) as u8);
        }
    }
    output
}

#[allow(dead_code)]
fn assert_path_exists(path: &Path) {
    assert!(path.exists(), "expected {} to exist", path.display());
}
