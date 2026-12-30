//! Website blocking: localhost config/shield server, managed hosts block and
//! MV3 extension generation (port of `websiteBlocker.ts`).

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;

use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use sf_core::{
    blocking::get_blocking_settings, blocking::save_blocking_settings, build_extension_files,
    build_extension_rules, build_shield_page_html, budget_closed_websites, budget_status_for_day,
    get_attention_budget_day, get_attention_budget_settings, hosts_has_block,
    list_blocking_presets, load_blocking_state, merge_hosts_file, strip_hosts_block,
    unique_websites, AttentionBudgetItem, BlockingPresetMode, LocalStore, Timestamp,
    ToolkitSettings, WebsiteBlockerStatus,
};

pub const WEBSITE_BLOCKER_PORT: u16 = 47821;
const EXTENSION_DIR_NAME: &str = "website-blocker-extension";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostsApplyResult {
    pub applied: bool,
    pub websites: Vec<String>,
    pub hosts_file_path: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostsRemoveResult {
    pub applied: bool,
    pub hosts_file_path: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionGenerateResult {
    pub dir: String,
    pub websites: Vec<String>,
}

type NowFn = Arc<dyn Fn() -> Timestamp + Send + Sync>;
type RunAdminFn = Arc<dyn Fn(&str, &[String]) -> Result<(), String> + Send + Sync>;

struct ServerHandle {
    shutdown: Arc<AtomicBool>,
    join: Option<JoinHandle<()>>,
}

pub struct WebsiteBlocker {
    store: LocalStore,
    user_data_dir: String,
    platform: String,
    env: HashMap<String, String>,
    hosts_file_override: Option<String>,
    now: NowFn,
    run_admin: RunAdminFn,
    server: Option<ServerHandle>,
    port: Option<u16>,
}

impl WebsiteBlocker {
    pub fn new(store: LocalStore, user_data_dir: &str, platform: &str) -> Self {
        Self {
            store,
            user_data_dir: user_data_dir.to_string(),
            platform: platform.to_string(),
            env: HashMap::new(),
            hosts_file_override: None,
            now: Arc::new(Timestamp::now),
            run_admin: Arc::new(default_run_admin),
            server: None,
            port: None,
        }
    }

    pub fn with_env(mut self, env: HashMap<String, String>) -> Self {
        self.env = env;
        self
    }

    pub fn with_hosts_file(mut self, path: &str) -> Self {
        self.hosts_file_override = Some(path.to_string());
        self
    }

    pub fn with_now(mut self, now: NowFn) -> Self {
        self.now = now;
        self
    }

    pub fn with_run_admin(mut self, run_admin: RunAdminFn) -> Self {
        self.run_admin = run_admin;
        self
    }

    pub fn extension_dir(&self) -> String {
        Path::new(&self.user_data_dir)
            .join(EXTENSION_DIR_NAME)
            .to_string_lossy()
            .into_owned()
    }

    pub fn hosts_file_path(&self) -> String {
        if let Some(path) = &self.hosts_file_override {
            return path.clone();
        }
        if let Some(override_path) = self.env.get("SUPERFOCUS_HOSTS_FILE").filter(|value| !value.is_empty()) {
            return override_path.clone();
        }
        if self.platform == "win32" || self.platform == "windows" {
            let root = self
                .env
                .get("SystemRoot")
                .cloned()
                .unwrap_or_else(|| "C:\\Windows".to_string());
            let root = root.trim_end_matches(['\\', '/']);
            return format!("{root}\\System32\\drivers\\etc\\hosts");
        }
        "/etc/hosts".to_string()
    }

    pub fn base_url(&self) -> Option<String> {
        self.port.map(|port| format!("http://127.0.0.1:{port}"))
    }

    pub fn port(&self) -> Option<u16> {
        self.port
    }

    pub fn start(&mut self) {
        if self.server.is_some() {
            return;
        }
        let listener = TcpListener::bind(("127.0.0.1", WEBSITE_BLOCKER_PORT))
            .or_else(|_| TcpListener::bind(("127.0.0.1", 0)));
        let Ok(listener) = listener else {
            return;
        };
        let port = listener.local_addr().map(|addr| addr.port()).unwrap_or(0);
        let _ = listener.set_nonblocking(true);
        self.port = Some(port);
        let base_url = format!("http://127.0.0.1:{port}");
        let store = LocalStore::new(self.store.adapter());
        let now = Arc::clone(&self.now);
        let shutdown = Arc::new(AtomicBool::new(false));
        let shutdown_thread = Arc::clone(&shutdown);
        let join = std::thread::spawn(move || {
            while !shutdown_thread.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((stream, _addr)) => {
                        handle_connection(stream, &store, &now, &base_url);
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(5));
                    }
                    Err(_) => break,
                }
            }
        });
        self.server = Some(ServerHandle {
            shutdown,
            join: Some(join),
        });
        let _ = self.generate_extension();
    }

    pub fn stop(&mut self) {
        let Some(mut handle) = self.server.take() else {
            self.port = None;
            return;
        };
        handle.shutdown.store(true, Ordering::SeqCst);
        if let Some(join) = handle.join.take() {
            let _ = join.join();
        }
        self.port = None;
    }

    pub fn blocked_websites(&self) -> Vec<String> {
        blocked_websites_for(&self.store, (self.now)())
    }

    pub fn managed_websites(&self) -> Vec<String> {
        managed_websites_for(&self.store)
    }

    pub fn apply_hosts(&mut self) -> Result<HostsApplyResult, String> {
        let websites = self.managed_websites();
        if websites.is_empty() {
            let _ = self.remove_hosts_once()?;
            return Ok(HostsApplyResult {
                applied: false,
                websites,
                hosts_file_path: self.hosts_file_path(),
            });
        }
        let existing = self.read_hosts()?;
        let next = merge_hosts_file(&existing, &websites);
        self.write_hosts(&next)?;
        let now = (self.now)();
        let current = get_blocking_settings(&self.store).map_err(|error| error.to_string())?;
        let mut website_blocking = current.website_blocking.clone();
        website_blocking.hosts_applied = true;
        website_blocking.last_applied_at = Some(now);
        save_blocking_settings(
            &self.store,
            &sf_core::BlockingSettings {
                website_blocking,
                ..current
            },
        )
        .map_err(|error| error.to_string())?;
        Ok(HostsApplyResult {
            applied: true,
            websites,
            hosts_file_path: self.hosts_file_path(),
        })
    }

    pub fn remove_hosts(&mut self) -> Result<HostsRemoveResult, String> {
        self.remove_hosts_once()
    }

    fn remove_hosts_once(&mut self) -> Result<HostsRemoveResult, String> {
        let existing = self.read_hosts()?;
        let next = strip_hosts_block(&existing);
        if next != existing {
            self.write_hosts(&next)?;
        }
        let current = get_blocking_settings(&self.store).map_err(|error| error.to_string())?;
        if current.website_blocking.hosts_applied || current.website_blocking.last_applied_at.is_some() {
            let mut website_blocking = current.website_blocking.clone();
            website_blocking.hosts_applied = false;
            website_blocking.last_applied_at = None;
            save_blocking_settings(
                &self.store,
                &sf_core::BlockingSettings {
                    website_blocking,
                    ..current
                },
            )
            .map_err(|error| error.to_string())?;
        }
        Ok(HostsRemoveResult {
            applied: false,
            hosts_file_path: self.hosts_file_path(),
        })
    }

    fn read_hosts(&self) -> Result<String, String> {
        match std::fs::read_to_string(self.hosts_file_path()) {
            Ok(contents) => Ok(contents),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
            Err(error) => Err(error.to_string()),
        }
    }

    fn write_hosts(&self, contents: &str) -> Result<(), String> {
        let target = self.hosts_file_path();
        let is_default_hosts = target == "/etc/hosts";
        if !is_default_hosts || self.platform != "darwin" {
            return std::fs::write(&target, contents).map_err(|error| error.to_string());
        }
        let temp_path = Path::new(&self.user_data_dir)
            .join("hosts.tmp")
            .to_string_lossy()
            .into_owned();
        std::fs::create_dir_all(&self.user_data_dir).map_err(|error| error.to_string())?;
        std::fs::write(&temp_path, contents).map_err(|error| error.to_string())?;
        let script = format!(
            "do shell script \"cp \" & quoted form of {} & \" \" & quoted form of {} with administrator privileges",
            applescript_string(&temp_path),
            applescript_string(&target)
        );
        (self.run_admin)("osascript", &["-e".to_string(), script])
    }

    pub fn generate_extension(&mut self) -> Result<ExtensionGenerateResult, String> {
        let base = self
            .base_url()
            .ok_or_else(|| "Website blocker server is not running".to_string())?;
        let websites = self.managed_websites();
        let files = build_extension_files(
            &websites,
            &format!("{base}/blocked-sites.json"),
            &format!("{base}/shield"),
        );
        let dir = self.extension_dir();
        std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        std::fs::write(Path::new(&dir).join("manifest.json"), files.manifest_json)
            .map_err(|error| error.to_string())?;
        std::fs::write(Path::new(&dir).join("background.js"), files.background_js)
            .map_err(|error| error.to_string())?;
        Ok(ExtensionGenerateResult { dir, websites })
    }

    pub fn status(&self) -> WebsiteBlockerStatus {
        let settings = get_blocking_settings(&self.store).unwrap_or_default();
        let hosts_applied = match std::fs::read_to_string(self.hosts_file_path()) {
            Ok(contents) => hosts_has_block(&contents),
            Err(_) => settings.website_blocking.hosts_applied,
        };
        let extension_generated_at = std::fs::metadata(Path::new(&self.extension_dir()).join("manifest.json"))
            .ok()
            .and_then(|metadata| metadata.modified().ok())
            .map(|modified| {
                let date: DateTime<Utc> = modified.into();
                date.to_rfc3339_opts(SecondsFormat::Millis, true)
            })
            .or_else(|| {
                settings
                    .website_blocking
                    .extension_generated_at
                    .map(|timestamp| timestamp.as_str().to_string())
            });
        WebsiteBlockerStatus {
            running: self.server.is_some(),
            port: self.port,
            base_url: self.base_url(),
            extension_dir: self.extension_dir(),
            hosts_file_path: self.hosts_file_path(),
            hosts_applied,
            extension_generated_at,
        }
    }
}

fn default_run_admin(command: &str, args: &[String]) -> Result<(), String> {
    let output = std::process::Command::new(command)
        .args(args)
        .output()
        .map_err(|error| error.to_string())?;
    if output.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
    }
}

fn applescript_string(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| "\"\"".to_string())
}

fn blocked_websites_for(store: &LocalStore, now: Timestamp) -> Vec<String> {
    let mut websites: Vec<String> = Vec::new();
    if let Ok(state) = load_blocking_state(store, &now) {
        for window in &state.active_windows {
            if window.mode == BlockingPresetMode::Block {
                websites.extend(window.websites.iter().cloned());
            }
        }
    }
    let toolkit = toolkit_settings(store);
    {
        if toolkit.extensions.attention_budget {
            if let (Ok(settings), Ok(day)) = (
                get_attention_budget_settings(store),
                get_attention_budget_day(store, &sf_core::date_key_of_timestamp(&now)),
            ) {
                let date_key = sf_core::date_key_of_timestamp(&now);
                let statuses = budget_status_for_day(&settings, &day, &date_key);
                websites.extend(budget_closed_websites(&statuses));
            }
        }
    }
    unique_websites(&websites)
}

fn managed_websites_for(store: &LocalStore) -> Vec<String> {
    let mut websites: Vec<String> = Vec::new();
    let toolkit = toolkit_settings(store);
    if toolkit.extensions.distraction_blocking {
        if let Ok(presets) = list_blocking_presets(store) {
            for preset in presets {
                if preset.mode != BlockingPresetMode::Block {
                    continue;
                }
                websites.extend(preset.websites.iter().cloned());
            }
        }
    }
    if toolkit.extensions.attention_budget {
        if let Ok(settings) = get_attention_budget_settings(store) {
            for limit in settings.limits {
                if !limit.enabled {
                    continue;
                }
                for item in limit.items {
                    if let AttentionBudgetItem::Website { url_pattern } = item {
                        websites.push(url_pattern);
                    }
                }
            }
        }
    }
    unique_websites(&websites)
}

fn toolkit_settings(store: &LocalStore) -> ToolkitSettings {
    store
        .toolkit_settings
        .get("toolkit")
        .ok()
        .flatten()
        .unwrap_or_default()
}

fn handle_connection(
    mut stream: TcpStream,
    store: &LocalStore,
    now: &NowFn,
    base_url: &str,
) {
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    let mut buffer = [0u8; 16_384];
    let read = stream.read(&mut buffer).unwrap_or(0);
    if read == 0 {
        return;
    }
    let request = String::from_utf8_lossy(&buffer[..read]);
    let mut lines = request.split("\r\n");
    let Some(request_line) = lines.next() else {
        return;
    };
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("/");
    let (path, query) = match target.split_once('?') {
        Some((path, query)) => (path, Some(query)),
        None => (target, None),
    };
    let head_only = method == "HEAD";
    let response = if method != "GET" && method != "HEAD" {
        (405, "text/plain; charset=utf-8", "Method not allowed".to_string())
    } else if path == "/blocked-sites.json" {
        let websites = blocked_websites_for(store, now());
        let rules = build_extension_rules(&websites, &format!("{base_url}/shield"));
        let payload = serde_json::json!({
            "websites": websites,
            "rules": rules,
            "updatedAt": now().as_str(),
        });
        (
            200,
            "application/json; charset=utf-8",
            serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_string()),
        )
    } else if path == "/shield" {
        let site = query.and_then(|query| {
            query
                .split('&')
                .find_map(|pair| pair.split_once('=').filter(|(key, _)| *key == "site"))
                .map(|(_, value)| percent_decode(value))
        });
        (
            200,
            "text/html; charset=utf-8",
            build_shield_page_html(site.as_deref()),
        )
    } else if path == "/health" {
        (
            200,
            "application/json; charset=utf-8",
            "{\"ok\":true}".to_string(),
        )
    } else {
        (404, "text/plain; charset=utf-8", "Not found".to_string())
    };
    let (status, content_type, body) = response;
    let reason = match status {
        200 => "OK",
        404 => "Not Found",
        405 => "Method Not Allowed",
        _ => "Error",
    };
    let header = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    if !head_only {
        let _ = stream.write_all(body.as_bytes());
    }
    let _ = stream.flush();
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'+' => {
                out.push(b' ');
                index += 1;
            }
            b'%' if index + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[index + 1..index + 3]).ok();
                if let Some(byte) = hex.and_then(|hex| u8::from_str_radix(hex, 16).ok()) {
                    out.push(byte);
                    index += 3;
                } else {
                    out.push(bytes[index]);
                    index += 1;
                }
            }
            byte => {
                out.push(byte);
                index += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;
    use sf_core::{
        create_task, BlockingLocksDuring, CreateBlockingPresetInput,
        CreateBudgetLimitInput, CreateTaskInput, DesktopAppRef, DesktopCommand, ExtensionToggles,
        MemoryStorageAdapter, SetTopThingInput, TestClock, ToolkitSettings, Workspace,
    };
    use sf_core::DateKey;
    use std::sync::atomic::AtomicI64;

    struct Harness {
        ws: Workspace,
        blocker: WebsiteBlocker,
        now_ms: Arc<AtomicI64>,
    }

    fn scratch(name: &str) -> String {
        let dir = std::env::temp_dir().join(format!("sf-website-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("scratch dir");
        dir.to_string_lossy().into_owned()
    }

    fn harness(name: &str) -> Harness {
        let clock = TestClock::at_local_date(&DateKey::new("2026-12-27").unwrap(), 10, 0);
        let adapter = Arc::new(MemoryStorageAdapter::new());
        let store = LocalStore::new(adapter.clone());
        let mut ws = Workspace::open_at(store, Arc::new(clock.clone())).expect("workspace");
        ws.save_toolkit_settings(ToolkitSettings {
            extensions: ExtensionToggles {
                distraction_blocking: true,
                attention_budget: true,
                top_thing: true,
                ..Default::default()
            },
            ..ToolkitSettings::default()
        });
        let now_ms = Arc::new(AtomicI64::new(clock.now_ms()));
        let now_for_blocker = Arc::clone(&now_ms);
        let dir = scratch(name);
        let hosts = Path::new(&dir).join("hosts").to_string_lossy().into_owned();
        std::fs::write(&hosts, "127.0.0.1 localhost\n").expect("hosts fixture");
        let blocker = WebsiteBlocker::new(LocalStore::new(adapter.clone()), &dir, "linux")
            .with_now(Arc::new(move || Timestamp::from_millis(now_for_blocker.load(Ordering::SeqCst))))
            .with_hosts_file(&hosts);
        Harness {
            ws,
            blocker,
            now_ms,
        }
    }

    impl Harness {
        fn now(&self) -> Timestamp {
            Timestamp::from_millis(self.now_ms.load(Ordering::SeqCst))
        }

        fn add_block_preset(&mut self) {
            let now = self.now();
            self.ws
                .create_blocking_preset(
                    CreateBlockingPresetInput {
                        name: Some("Deep work".to_string()),
                        websites: Some(vec!["x.com".to_string(), "reddit.com".to_string()]),
                        locks_during: Some(BlockingLocksDuring {
                            focus: true,
                            ..Default::default()
                        }),
                        ..Default::default()
                    },
                    &now,
                )
                .expect("preset");
        }

        fn add_allow_preset(&mut self) {
            let now = self.now();
            self.ws
                .create_blocking_preset(
                    CreateBlockingPresetInput {
                        name: Some("Allow list".to_string()),
                        mode: Some(BlockingPresetMode::Allow),
                        websites: Some(vec!["allowed.com".to_string()]),
                        ..Default::default()
                    },
                    &now,
                )
                .expect("preset");
        }

        fn start_focus(&mut self) {
            let now = self.now();
            let task = create_task(CreateTaskInput {
                title: "Deep work".to_string(),
                now: Some(now.clone()),
                ..Default::default()
            });
            self.ws.store.tasks.save(&task).unwrap();
            self.ws.tasks.push(task.clone());
            self.ws.execute_focus_command(
                DesktopCommand::StartTask { task_id: task.id },
                Some(now),
            );
        }

        fn add_limit(&mut self, minutes: u32) -> sf_core::AttentionBudgetLimit {
            let now = self.now();
            self.ws
                .create_budget_limit(
                    CreateBudgetLimitInput {
                        name: Some("Social".to_string()),
                        limit_minutes: minutes,
                        items: Some(vec![AttentionBudgetItem::Website {
                            url_pattern: "youtube.com".to_string(),
                        }]),
                        ..Default::default()
                    },
                    &now,
                )
                .expect("limit")
        }

        fn reach_limit(&mut self, limit: &sf_core::AttentionBudgetLimit) {
            let now = self.now();
            let date_key = sf_core::date_key_of_timestamp(&now);
            let mut day = self.ws.budget_day(&date_key);
            day.used_ms.insert(
                limit.id.to_string(),
                sf_core::NonNegativeNumber::new(minutes_to_ms(limit.limit_minutes)).unwrap(),
            );
            self.ws.save_attention_budget_day(&day);
        }
    }

    fn minutes_to_ms(minutes: u32) -> f64 {
        minutes as f64 * 60_000.0
    }

    fn http_request(port: u16, request: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connect");
        stream.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        stream.write_all(request.as_bytes()).expect("write request");
        let mut response = String::new();
        stream.read_to_string(&mut response).expect("read response");
        response
    }

    fn body_of(response: &str) -> &str {
        response.split_once("\r\n\r\n").map(|(_, body)| body).unwrap_or("")
    }

    #[test]
    fn serves_blocked_sites_and_the_shield_page_on_localhost() {
        let mut h = harness("serve");
        h.add_block_preset();
        h.start_focus();
        h.blocker.start();
        let port = h.blocker.port().expect("port");
        let response = http_request(port, "GET /blocked-sites.json HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(response.starts_with("HTTP/1.1 200 OK"));
        let payload: serde_json::Value = serde_json::from_str(body_of(&response)).expect("json");
        assert_eq!(payload["websites"], serde_json::json!(["reddit.com", "x.com"]));
        let rules = payload["rules"].as_array().expect("rules");
        assert_eq!(rules.len(), 2);
        assert_eq!(
            rules[0]["action"]["redirect"]["url"],
            format!("http://127.0.0.1:{port}/shield?site=reddit.com")
        );
        assert_eq!(payload["updatedAt"], h.now().as_str());
        assert!(response.contains("Cache-Control: no-store"));

        let shield = http_request(port, "GET /shield?site=x.com HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(shield.starts_with("HTTP/1.1 200 OK"));
        assert!(shield.contains("text/html"));
        assert!(shield.contains("x.com is blocked"));

        let health = http_request(port, "GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert_eq!(body_of(&health), "{\"ok\":true}");

        let not_found = http_request(port, "GET /nope HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(not_found.starts_with("HTTP/1.1 404 Not Found"));
        assert_eq!(body_of(&not_found), "Not found");

        let method = http_request(port, "POST /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(method.starts_with("HTTP/1.1 405 Method Not Allowed"));
        assert_eq!(body_of(&method), "Method not allowed");
        h.blocker.stop();
    }

    #[test]
    fn writes_the_browser_extension_with_initial_rules_and_config_url() {
        let mut h = harness("extension");
        h.add_block_preset();
        h.blocker.start();
        let port = h.blocker.port().expect("port");
        let result = h.blocker.generate_extension().expect("extension");
        assert_eq!(result.websites, vec!["reddit.com", "x.com"]);
        let manifest_path = Path::new(&result.dir).join("manifest.json");
        let background_path = Path::new(&result.dir).join("background.js");
        let manifest: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&manifest_path).unwrap()).unwrap();
        assert_eq!(manifest["manifest_version"], 3);
        assert_eq!(manifest["background"]["service_worker"], "background.js");
        let background = std::fs::read_to_string(&background_path).unwrap();
        assert!(background.contains(&format!("http://127.0.0.1:{port}/blocked-sites.json")));
        assert!(background.contains(&format!("http://127.0.0.1:{port}/shield")));
        assert!(background.contains("reddit.com"));
        h.blocker.stop();
    }

    #[test]
    fn does_not_expose_the_blocked_sites_list_to_other_origins() {
        let mut h = harness("cors");
        h.add_block_preset();
        h.start_focus();
        h.blocker.start();
        let port = h.blocker.port().expect("port");
        let response = http_request(
            port,
            "GET /blocked-sites.json HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: https://evil.example\r\n\r\n",
        );
        assert!(response.starts_with("HTTP/1.1 200 OK"));
        assert!(!response.to_lowercase().contains("access-control-allow-origin"));
        h.blocker.stop();
    }

    #[test]
    fn reports_hosts_applied_from_the_hosts_file_after_the_store_is_cleared() {
        let mut h = harness("status-hosts");
        h.add_block_preset();
        let applied = h.blocker.apply_hosts().expect("apply");
        assert!(applied.applied);
        let settings = get_blocking_settings(&h.ws.store).unwrap();
        assert!(settings.website_blocking.hosts_applied);
        assert!(settings.website_blocking.last_applied_at.is_some());

        let hosts = std::fs::read_to_string(h.blocker.hosts_file_path()).unwrap();
        assert!(hosts.contains("x.com"));

        let mut cleared = h.ws.save_blocking_settings(sf_core::BlockingSettings::default());
        cleared.website_blocking.hosts_applied = false;
        h.ws.save_blocking_settings(cleared);
        let status = h.blocker.status();
        assert!(status.hosts_applied);
        assert_eq!(status.hosts_file_path, h.blocker.hosts_file_path());
    }

    #[test]
    fn ignores_preset_websites_while_distraction_blocking_is_off() {
        let mut h = harness("preset-off");
        h.add_block_preset();
        let mut toolkit = h.ws.toolkit_settings.clone();
        toolkit.extensions.distraction_blocking = false;
        h.ws.save_toolkit_settings(toolkit);
        assert!(h.blocker.managed_websites().is_empty());
    }

    #[test]
    fn ignores_budget_websites_while_the_attention_budget_extension_is_off() {
        let mut h = harness("budget-off");
        h.add_limit(1);
        let mut toolkit = h.ws.toolkit_settings.clone();
        toolkit.extensions.attention_budget = false;
        h.ws.save_toolkit_settings(toolkit);
        assert!(h.blocker.managed_websites().is_empty());
    }

    #[test]
    fn uses_the_windows_hosts_path_by_default_on_win32() {
        let dir = scratch("windows-path");
        let adapter = Arc::new(MemoryStorageAdapter::new());
        let mut env = HashMap::new();
        env.insert("SystemRoot".to_string(), "D:\\Windows\\".to_string());
        let blocker = WebsiteBlocker::new(LocalStore::new(adapter), &dir, "win32")
            .with_env(env.clone());
        assert_eq!(blocker.hosts_file_path(), "D:\\Windows\\System32\\drivers\\etc\\hosts");
        env.insert("SUPERFOCUS_HOSTS_FILE".to_string(), "/tmp/custom-hosts".to_string());
        let blocker = WebsiteBlocker::new(LocalStore::new(Arc::new(MemoryStorageAdapter::new())), &dir, "win32")
            .with_env(env);
        assert_eq!(blocker.hosts_file_path(), "/tmp/custom-hosts");
    }

    #[test]
    fn applies_and_removes_the_managed_hosts_block_idempotently() {
        let mut h = harness("hosts-idempotent");
        h.add_block_preset();
        let applied = h.blocker.apply_hosts().expect("apply");
        assert!(applied.applied);
        let first = std::fs::read_to_string(h.blocker.hosts_file_path()).unwrap();
        assert!(first.contains("0.0.0.0 x.com"));
        assert!(first.contains("0.0.0.0 www.x.com"));
        assert!(first.contains("0.0.0.0 reddit.com"));
        let again = h.blocker.apply_hosts().expect("apply again");
        assert!(again.applied);
        let second = std::fs::read_to_string(h.blocker.hosts_file_path()).unwrap();
        assert_eq!(second, first);
        assert_eq!(second.split(sf_core::websites::HOSTS_BLOCK_START).count(), 2);

        let removed = h.blocker.remove_hosts().expect("remove");
        assert!(!removed.applied);
        let after = std::fs::read_to_string(h.blocker.hosts_file_path()).unwrap();
        assert_eq!(after, "127.0.0.1 localhost\n");
        let settings = get_blocking_settings(&h.ws.store).unwrap();
        assert!(!settings.website_blocking.hosts_applied);
        assert!(settings.website_blocking.last_applied_at.is_none());
    }

    #[test]
    fn removes_the_hosts_block_when_nothing_is_managed() {
        let mut h = harness("hosts-empty");
        h.add_block_preset();
        h.blocker.apply_hosts().expect("apply");
        let mut toolkit = h.ws.toolkit_settings.clone();
        toolkit.extensions.distraction_blocking = false;
        h.ws.save_toolkit_settings(toolkit);
        let result = h.blocker.apply_hosts().expect("apply empty");
        assert!(!result.applied);
        let after = std::fs::read_to_string(h.blocker.hosts_file_path()).unwrap();
        assert_eq!(after, "127.0.0.1 localhost\n");
    }

    #[test]
    fn skips_allowlist_presets_when_collecting_managed_websites() {
        let mut h = harness("allowlist");
        h.add_block_preset();
        h.add_allow_preset();
        assert_eq!(h.blocker.managed_websites(), vec!["reddit.com", "x.com"]);
    }

    #[test]
    fn uses_an_administrator_prompt_for_the_real_hosts_file_on_macos() {
        let dir = scratch("mac-admin");
        let adapter = Arc::new(MemoryStorageAdapter::new());
        let mut ws = Workspace::open_at(
            LocalStore::new(adapter.clone()),
            Arc::new(TestClock::at_local_date(&DateKey::new("2026-12-27").unwrap(), 10, 0)),
        )
        .expect("workspace");
        ws.save_toolkit_settings(ToolkitSettings {
            extensions: ExtensionToggles {
                distraction_blocking: true,
                ..Default::default()
            },
            ..ToolkitSettings::default()
        });
        let now = ws.now();
        ws.create_blocking_preset(
            CreateBlockingPresetInput {
                name: Some("Deep work".to_string()),
                websites: Some(vec!["x.com".to_string()]),
                ..Default::default()
            },
            &now,
        )
        .unwrap();
        let calls: Arc<Mutex<Vec<(String, Vec<String>)>>> = Arc::new(Mutex::new(Vec::new()));
        let calls_admin = Arc::clone(&calls);
        let mut blocker = WebsiteBlocker::new(LocalStore::new(adapter), &dir, "darwin")
            .with_hosts_file("/etc/hosts")
            .with_run_admin(Arc::new(move |command, args| {
                calls_admin
                    .lock()
                    .unwrap()
                    .push((command.to_string(), args.to_vec()));
                Ok(())
            }));
        let result = blocker.apply_hosts().expect("apply");
        assert!(result.applied);
        let calls = calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].0, "osascript");
        assert_eq!(calls[0].1.first().map(String::as_str), Some("-e"));
        let script = &calls[0].1[1];
        assert!(script.contains("with administrator privileges"));
        assert!(script.contains("quoted form of"));
        assert!(script.contains("/etc/hosts"));
        let temp = Path::new(&dir).join("hosts.tmp");
        let contents = std::fs::read_to_string(temp).expect("temp hosts");
        assert!(contents.contains("0.0.0.0 x.com"));
    }

    #[test]
    fn stops_serving_requests_after_stop() {
        let mut h = harness("stop");
        h.add_block_preset();
        h.blocker.start();
        let port = h.blocker.port().expect("port");
        let response = http_request(port, "GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(response.starts_with("HTTP/1.1 200 OK"));
        h.blocker.stop();
        assert_eq!(h.blocker.port(), None);
        assert!(TcpStream::connect(("127.0.0.1", port)).is_err());
        let status = h.blocker.status();
        assert!(!status.running);
    }

    #[test]
    fn serves_budget_closed_websites_when_budget_is_enabled() {
        let mut h = harness("budget-blocked");
        let limit = h.add_limit(1);
        h.reach_limit(&limit);
        h.blocker.start();
        let port = h.blocker.port().expect("port");
        let response = http_request(port, "GET /blocked-sites.json HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        let payload: serde_json::Value = serde_json::from_str(body_of(&response)).expect("json");
        assert_eq!(payload["websites"], serde_json::json!(["youtube.com"]));
        h.blocker.stop();
    }

    #[allow(dead_code)]
    fn _keep(_: CreateTaskInput, _: DesktopAppRef, _: SetTopThingInput) {}
}
