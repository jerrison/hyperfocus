//! Process runner for the native `sffocuswatch` helper (port of `helper.ts`).

use serde_json::Value;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Clone, Debug, PartialEq)]
pub enum HelperStreamMessage {
    Event(Value),
    Exited,
}

pub trait HelperProcess {
    fn stop(&mut self);
    fn stopped(&self) -> bool;
}

pub trait HelperRunner: Send + Sync {
    fn path(&self) -> Option<String>;
    fn available(&self) -> bool {
        self.path().is_some()
    }
    fn run_json(&self, args: &[String], timeout_ms: u64) -> Option<Value>;
    fn run_exit(&self, args: &[String], timeout_ms: u64) -> bool;
    fn spawn_stream(
        &self,
        args: &[String],
        sender: Sender<HelperStreamMessage>,
    ) -> Option<Box<dyn HelperProcess>>;
}

pub fn parse_json_line(line: &str) -> Option<Value> {
    let trimmed = line.trim();
    if !trimmed.starts_with('{') {
        return None;
    }
    match serde_json::from_str::<Value>(trimmed) {
        Ok(value) if value.is_object() => Some(value),
        _ => None,
    }
}

/// Picks the helper binary: explicit override, then macOS-only candidates
/// next to the running executable (dev build `sf-helper`, packaged
/// `sffocuswatch`, or app resources).
pub fn resolve_helper_path(
    platform: &str,
    override_path: Option<&str>,
    candidates: &[PathBuf],
) -> Option<String> {
    if let Some(path) = override_path.filter(|path| !path.is_empty()) {
        return Some(path.to_string());
    }
    if platform != "macos" {
        return None;
    }
    candidates
        .iter()
        .find(|candidate| candidate.exists())
        .map(|candidate| candidate.to_string_lossy().into_owned())
}

fn default_helper_path() -> Option<String> {
    let override_path = std::env::var("SUPERFOCUS_HELPER_PATH").ok();
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("sffocuswatch"));
            candidates.push(dir.join("sf-helper"));
            candidates.push(dir.join("Resources").join("sffocuswatch"));
            if let Some(contents) = dir.parent() {
                candidates.push(contents.join("Resources").join("sffocuswatch"));
            }
        }
    }
    let platform = if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "linux"
    };
    resolve_helper_path(platform, override_path.as_deref(), &candidates)
}

pub struct NativeHelperRunner {
    resolve_path: Arc<dyn Fn() -> Option<String> + Send + Sync>,
    env: Option<HashMap<String, String>>,
}

impl Default for NativeHelperRunner {
    fn default() -> Self {
        Self::new()
    }
}

impl NativeHelperRunner {
    pub fn new() -> Self {
        Self {
            resolve_path: Arc::new(default_helper_path),
            env: None,
        }
    }

    pub fn with_resolver(resolve_path: impl Fn() -> Option<String> + Send + Sync + 'static) -> Self {
        Self {
            resolve_path: Arc::new(resolve_path),
            env: None,
        }
    }

    pub fn with_env(mut self, env: HashMap<String, String>) -> Self {
        self.env = Some(env);
        self
    }

    fn command(&self, args: &[String]) -> Option<Command> {
        let bin = (self.resolve_path)()?;
        let mut command = Command::new(bin);
        command
            .args(args)
            .stdin(Stdio::null())
            .stderr(Stdio::null());
        if let Some(env) = &self.env {
            command.envs(env);
        }
        Some(command)
    }

    fn run_capture(&self, args: &[String], timeout_ms: u64) -> Option<(bool, String)> {
        let mut command = self.command(args)?;
        command.stdout(Stdio::piped());
        let mut child = command.spawn().ok()?;
        let stdout = child.stdout.take();
        let reader = std::thread::spawn(move || {
            let mut buffer = String::new();
            if let Some(mut out) = stdout {
                let _ = out.read_to_string(&mut buffer);
            }
            buffer
        });
        let deadline = Instant::now() + Duration::from_millis(timeout_ms);
        loop {
            match child.try_wait() {
                Ok(Some(status)) => {
                    let output = reader.join().unwrap_or_default();
                    return Some((status.success(), output));
                }
                Ok(None) => {
                    if Instant::now() >= deadline {
                        let _ = child.kill();
                        let _ = child.wait();
                        let _ = reader.join();
                        return None;
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(_) => {
                    let _ = reader.join();
                    return None;
                }
            }
        }
    }
}

impl HelperRunner for NativeHelperRunner {
    fn path(&self) -> Option<String> {
        (self.resolve_path)()
    }

    fn run_json(&self, args: &[String], timeout_ms: u64) -> Option<Value> {
        let (_, stdout) = self.run_capture(args, timeout_ms)?;
        serde_json::from_str(stdout.trim()).ok()
    }

    fn run_exit(&self, args: &[String], timeout_ms: u64) -> bool {
        self.run_capture(args, timeout_ms)
            .map(|(success, _)| success)
            .unwrap_or(false)
    }

    fn spawn_stream(
        &self,
        args: &[String],
        sender: Sender<HelperStreamMessage>,
    ) -> Option<Box<dyn HelperProcess>> {
        let mut command = self.command(args)?;
        command.stdout(Stdio::piped());
        let mut child = command.spawn().ok()?;
        let stdout = child.stdout.take()?;
        let stopped = Arc::new(AtomicBool::new(false));
        let child_handle = Arc::new(Mutex::new(child));
        let reader_stopped = Arc::clone(&stopped);
        std::thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines() {
                if reader_stopped.load(Ordering::SeqCst) {
                    return;
                }
                let Ok(line) = line else {
                    break;
                };
                if let Some(event) = parse_json_line(&line) {
                    if reader_stopped.load(Ordering::SeqCst) {
                        return;
                    }
                    if sender.send(HelperStreamMessage::Event(event)).is_err() {
                        return;
                    }
                }
            }
            if !reader_stopped.swap(true, Ordering::SeqCst) {
                let _ = sender.send(HelperStreamMessage::Exited);
            }
        });
        Some(Box::new(NativeHelperProcess {
            child: child_handle,
            stopped,
        }))
    }
}

struct NativeHelperProcess {
    child: Arc<Mutex<Child>>,
    stopped: Arc<AtomicBool>,
}

impl HelperProcess for NativeHelperProcess {
    fn stop(&mut self) {
        if self.stopped.swap(true, Ordering::SeqCst) {
            return;
        }
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }
}

pub fn stream_channel() -> (Sender<HelperStreamMessage>, Receiver<HelperStreamMessage>) {
    mpsc::channel()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn script(name: &str, body: &str) -> String {
        let dir = std::env::temp_dir().join(format!("sf-desktop-helper-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("scratch dir");
        let path = dir.join("helper.sh");
        std::fs::write(&path, format!("#!/bin/sh\n{body}")).expect("write script");
        let mut perms = std::fs::metadata(&path).expect("meta").permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&path, perms).expect("chmod");
        path.to_string_lossy().into_owned()
    }

    fn runner_for(path: String) -> NativeHelperRunner {
        NativeHelperRunner::with_resolver(move || Some(path.clone()))
    }

    #[test]
    fn resolves_override_before_candidates_and_requires_macos() {
        let candidate = PathBuf::from("/definitely/missing/helper");
        assert_eq!(
            resolve_helper_path("linux", Some("/custom/helper"), &[candidate.clone()]),
            Some("/custom/helper".to_string())
        );
        assert_eq!(resolve_helper_path("linux", None, &[candidate.clone()]), None);
        assert_eq!(resolve_helper_path("macos", Some(""), &[candidate.clone()]), None);
        let existing = std::env::current_exe().expect("current exe");
        assert_eq!(
            resolve_helper_path("macos", None, &[candidate, existing.clone()]),
            Some(existing.to_string_lossy().into_owned())
        );
    }

    #[test]
    fn parses_only_json_object_lines() {
        assert_eq!(parse_json_line("  {\"a\":1}  "), Some(serde_json::json!({"a": 1})));
        assert_eq!(parse_json_line("[1,2]"), None);
        assert_eq!(parse_json_line("noise"), None);
        assert_eq!(parse_json_line("{broken"), None);
    }

    #[test]
    fn run_json_reads_helper_output_and_missing_helper_returns_none() {
        let path = script("json", "echo '{\"ok\":true,\"n\":2}'\n");
        let runner = runner_for(path);
        assert!(runner.available());
        let value = runner.run_json(&["installed-apps".to_string()], 5_000).expect("json");
        assert_eq!(value, serde_json::json!({"ok": true, "n": 2}));

        let bad = script("bad", "echo 'not json'\n");
        assert_eq!(runner_for(bad).run_json(&[], 5_000), None);

        let missing = NativeHelperRunner::with_resolver(|| None);
        assert!(!missing.available());
        assert_eq!(missing.run_json(&[], 5_000), None);
        assert!(!missing.run_exit(&[], 5_000));
        let (tx, _rx) = stream_channel();
        assert!(missing.spawn_stream(&[], tx).is_none());
    }

    #[test]
    fn run_exit_reports_exit_code_and_timeout() {
        let ok = script("ok", "exit 0\n");
        let failed = script("failed", "exit 3\n");
        let slow = script("slow", "sleep 2\n");
        assert!(runner_for(ok).run_exit(&[], 5_000));
        assert!(!runner_for(failed).run_exit(&[], 5_000));
        assert!(!runner_for(slow).run_exit(&[], 120));
    }

    #[test]
    fn streams_json_lines_ignores_noise_and_reports_exit_once() {
        let path = script(
            "stream",
            "echo 'noise'\necho '{\"blocked\":\"com.a\",\"name\":\"A\"}'\necho 'not json'\necho '{\"front\":null}'\n",
        );
        let runner = runner_for(path);
        let (tx, rx) = stream_channel();
        let process = runner.spawn_stream(&["watch".to_string()], tx).expect("spawn");
        let mut events = Vec::new();
        let mut exited = 0;
        while let Ok(message) = rx.recv_timeout(Duration::from_secs(2)) {
            match message {
                HelperStreamMessage::Event(value) => events.push(value),
                HelperStreamMessage::Exited => {
                    exited += 1;
                    break;
                }
            }
        }
        assert_eq!(
            events,
            vec![
                serde_json::json!({"blocked": "com.a", "name": "A"}),
                serde_json::json!({"front": null}),
            ]
        );
        assert_eq!(exited, 1);
        assert!(process.stopped());
    }

    #[test]
    fn stop_ignores_events_that_arrive_afterwards() {
        let path = script("stop", "echo '{\"front\":\"com.a\"}'\nsleep 1\necho '{\"front\":\"com.b\"}'\n");
        let runner = runner_for(path);
        let (tx, rx) = stream_channel();
        let mut process = runner.spawn_stream(&["watch".to_string()], tx).expect("spawn");
        let first = rx.recv_timeout(Duration::from_secs(2)).expect("first event");
        assert_eq!(first, HelperStreamMessage::Event(serde_json::json!({"front": "com.a"})));
        assert!(!process.stopped());
        process.stop();
        assert!(process.stopped());
        let mut late = Vec::new();
        while let Ok(message) = rx.recv_timeout(Duration::from_millis(1500)) {
            late.push(message);
        }
        assert!(late.is_empty(), "expected no late messages, got {late:?}");
    }
}
