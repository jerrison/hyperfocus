use std::cell::RefCell;
use std::collections::HashSet;
use std::ffi::c_void;
use std::io::Write;
use std::path::Path;
use std::ptr::NonNull;
use std::rc::Rc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::AllocAnyThread;
use objc2_app_kit::{
    NSApplicationActivationPolicy, NSBitmapImageFileType, NSBitmapImageRep, NSCompositingOperation,
    NSImage, NSImageCompressionFactor, NSRunningApplication, NSWorkspace,
    NSWorkspaceApplicationKey, NSWorkspaceDidActivateApplicationNotification,
};
use objc2_av_foundation::{
    AVAssetWriter, AVAssetWriterInput, AVAssetWriterInputPixelBufferAdaptor, AVAssetWriterStatus,
    AVFileTypeMPEG4, AVMediaTypeVideo, AVVideoCodecKey, AVVideoCodecTypeH264, AVVideoHeightKey,
    AVVideoWidthKey,
};
use objc2_core_foundation::{CFDictionary, CFRetained, CFString, CGPoint, CGRect, CGSize};
#[allow(deprecated)]
use objc2_core_graphics::{
    CGDisplayCreateImage, CGEventSourceSecondsSinceLastEventType, CGEventSourceStateID, CGEventType,
    CGImage, CGImageAlphaInfo, CGImageByteOrderInfo, CGMainDisplayID, CGPreflightScreenCaptureAccess,
    CGRequestScreenCaptureAccess, CGSessionCopyCurrentDictionary, CGWindowListCopyWindowInfo,
    CGWindowListOption, kCGNullWindowID, kCGWindowLayer, kCGWindowName, kCGWindowOwnerPID,
};
use objc2_core_media::CMTime;
use objc2_core_video::{
    CVPixelBuffer, CVPixelBufferGetBaseAddress, CVPixelBufferGetBytesPerRow,
    CVPixelBufferLockBaseAddress, CVPixelBufferLockFlags, CVPixelBufferPool,
    CVPixelBufferUnlockBaseAddress, kCVPixelBufferHeightKey, kCVPixelBufferPixelFormatTypeKey,
    kCVPixelBufferWidthKey, kCVPixelFormatType_32BGRA,
};
use objc2_foundation::{
    NSBundle, NSDataBase64EncodingOptions, NSDate, NSDictionary, NSNotification, NSOperationQueue,
    NSNumber, NSRunLoop, NSString, NSTimer, NSURL, ns_string,
};
use sf_core::tracking::Heartbeat;
use sf_core::PrivacyBlocklist;

use crate::contract::{
    AppListing, AppTarget, FrontApp, ShieldBlockedEvent, ShieldDryRun, WatchDryRun, WatchEvent,
    build_heartbeat, composite_result, screenshots_dry_run,
};
use crate::frames::{CompositeFrame, list_composite_frames};
use crate::policy::{ShieldPolicy, WatchTracker, shield_exempt_ids};
use crate::privacy::{blocks_app, blocks_title};
use crate::{HEARTBEAT_INTERVAL_SEC, JPEG_QUALITY, MAX_VIDEO_WIDTH, SCREENSHOT_INTERVAL_SEC};

pub fn stdout_line(text: &str) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{text}");
    let _ = out.flush();
}

pub fn emit_json<T: serde::Serialize>(value: &T) {
    if let Ok(text) = serde_json::to_string(value) {
        stdout_line(&text);
    }
}

fn as_any<T>(value: &T) -> &AnyObject {
    unsafe { &*(value as *const T as *const AnyObject) }
}

fn app_display_name(app: &NSRunningApplication) -> String {
    if let Some(name) = app.localizedName() {
        let name = name.to_string();
        if !name.is_empty() {
            return name;
        }
    }
    if let Some(url) = app.bundleURL() {
        if let Some(component) = url.lastPathComponent() {
            let component = component.to_string();
            let stem = component.strip_suffix(".app").unwrap_or(&component);
            return stem.to_string();
        }
    }
    app.bundleIdentifier()
        .map(|id| id.to_string())
        .unwrap_or_else(|| "Unknown".to_string())
}

fn regular_running_apps() -> Vec<Retained<NSRunningApplication>> {
    let workspace = NSWorkspace::sharedWorkspace();
    let running = workspace.runningApplications();
    let mut apps = Vec::new();
    for app in running.iter() {
        if app.activationPolicy() != NSApplicationActivationPolicy::Regular {
            continue;
        }
        if let Some(bundle_id) = app.bundleIdentifier() {
            if !bundle_id.to_string().is_empty() {
                apps.push(app);
            }
        }
    }
    apps
}

#[allow(deprecated)]
fn icon_data_url(path: &str) -> Option<String> {
    let workspace = NSWorkspace::sharedWorkspace();
    let image = workspace.iconForFile(&NSString::from_str(path));
    let target = CGSize::new(32.0, 32.0);
    let resized = NSImage::initWithSize(NSImage::alloc(), target);
    resized.lockFocus();
    let rect = CGRect::new(CGPoint::new(0.0, 0.0), target);
    let zero = CGRect::new(CGPoint::new(0.0, 0.0), CGSize::new(0.0, 0.0));
    image.drawInRect_fromRect_operation_fraction(rect, zero, NSCompositingOperation::Copy, 1.0);
    resized.unlockFocus();
    let tiff = resized.TIFFRepresentation()?;
    let rep = NSBitmapImageRep::initWithData(NSBitmapImageRep::alloc(), &tiff)?;
    let properties: Retained<NSDictionary<NSString, AnyObject>> = NSDictionary::new();
    let png = unsafe {
        rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &properties)
    }?;
    let encoded = png.base64EncodedStringWithOptions(NSDataBase64EncodingOptions(0));
    Some(format!("data:image/png;base64,{encoded}"))
}

fn info_string(bundle: &NSBundle, key: &NSString) -> Option<String> {
    let info = bundle.infoDictionary()?;
    let value = info.objectForKey(key)?;
    let text = value.downcast_ref::<NSString>()?.to_string();
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

fn inspect_installed_app(path: &str, seen: &mut HashSet<String>, results: &mut Vec<AppListing>) {
    let bundle = match NSBundle::bundleWithPath(&NSString::from_str(path)) {
        Some(bundle) => bundle,
        None => return,
    };
    let Some(bundle_id) = bundle.bundleIdentifier() else {
        return;
    };
    let bundle_id = bundle_id.to_string();
    if bundle_id.is_empty() {
        return;
    }
    if !seen.insert(bundle_id.to_lowercase()) {
        return;
    }
    let file_stem = Path::new(path)
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_default();
    let name = info_string(&bundle, ns_string!("CFBundleDisplayName"))
        .or_else(|| info_string(&bundle, ns_string!("CFBundleName")))
        .unwrap_or(file_stem);
    let icon = icon_data_url(path);
    results.push(AppListing {
        name,
        bundle_id,
        icon,
    });
}

fn scan_apps_dir(directory: &str, depth: i32, seen: &mut HashSet<String>, results: &mut Vec<AppListing>) {
    if depth < 0 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(directory) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let full = Path::new(directory).join(&name);
        let is_dir = entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false);
        if !is_dir {
            continue;
        }
        if name.to_lowercase().ends_with(".app") {
            inspect_installed_app(&full.to_string_lossy(), seen, results);
        } else if depth > 0 && !name.starts_with('.') {
            scan_apps_dir(&full.to_string_lossy(), depth - 1, seen, results);
        }
    }
}

fn installed_apps() -> Vec<AppListing> {
    let home = std::env::var("HOME").unwrap_or_default();
    let roots = [
        "/Applications".to_string(),
        "/System/Applications".to_string(),
        format!("{home}/Applications"),
    ];
    let mut seen = HashSet::new();
    let mut results = Vec::new();
    for root in &roots {
        scan_apps_dir(root, 1, &mut seen, &mut results);
    }
    results.sort_by(|left, right| {
        left.name
            .to_lowercase()
            .cmp(&right.name.to_lowercase())
            .then_with(|| left.name.cmp(&right.name))
    });
    results
}

fn list_apps() -> Vec<AppListing> {
    let mut seen = HashSet::new();
    let mut results = Vec::new();
    for app in regular_running_apps() {
        let Some(bundle_id) = app.bundleIdentifier() else {
            continue;
        };
        let bundle_id = bundle_id.to_string();
        if !seen.insert(bundle_id.to_lowercase()) {
            continue;
        }
        results.push(AppListing {
            name: app_display_name(&app),
            bundle_id,
            icon: None,
        });
    }
    results.sort_by(|left, right| left.name.cmp(&right.name));
    results
}

pub fn run_installed_apps() {
    emit_json(&installed_apps());
}

pub fn run_list_apps() {
    emit_json(&list_apps());
}

struct FrontInfo {
    bundle_id: Option<String>,
    name: String,
    pid: i32,
}

fn frontmost_info() -> Option<FrontInfo> {
    let workspace = NSWorkspace::sharedWorkspace();
    let front = workspace.frontmostApplication()?;
    Some(FrontInfo {
        bundle_id: front.bundleIdentifier().map(|id| id.to_string()),
        name: app_display_name(&front),
        pid: front.processIdentifier(),
    })
}

fn front_window_title(pid: i32) -> Option<String> {
    unsafe {
        let options = CGWindowListOption::OptionOnScreenOnly | CGWindowListOption::ExcludeDesktopElements;
        let list = CGWindowListCopyWindowInfo(options, kCGNullWindowID)?;
        let count = list.count();
        for index in 0..count {
            let dict_ptr = list.value_at_index(index) as *const CFDictionary;
            if dict_ptr.is_null() {
                continue;
            }
            let dict = &*dict_ptr;
            let owner_ptr = dict.value(kCGWindowOwnerPID as *const CFString as *const c_void);
            if owner_ptr.is_null() {
                continue;
            }
            let owner = &*(owner_ptr as *const NSNumber);
            if owner.intValue() != pid {
                continue;
            }
            let layer_ptr = dict.value(kCGWindowLayer as *const CFString as *const c_void);
            if !layer_ptr.is_null() {
                let layer = &*(layer_ptr as *const NSNumber);
                if layer.intValue() != 0 {
                    continue;
                }
            }
            let name_ptr = dict.value(kCGWindowName as *const CFString as *const c_void);
            if !name_ptr.is_null() {
                let name = &*(name_ptr as *const NSString);
                let text = name.to_string();
                if !text.is_empty() {
                    return Some(text);
                }
            }
        }
        None
    }
}

#[allow(deprecated)]
fn system_idle_seconds() -> f64 {
    let seconds = CGEventSourceSecondsSinceLastEventType(
        CGEventSourceStateID::CombinedSessionState,
        CGEventType::Null,
    );
    if seconds.is_finite() && seconds >= 0.0 {
        seconds
    } else {
        0.0
    }
}

fn screen_locked() -> bool {
    unsafe {
        let Some(session) = CGSessionCopyCurrentDictionary() else {
            return false;
        };
        let key = CFString::from_str("CGSSessionScreenIsLocked");
        let value = session.value(&*key as *const CFString as *const c_void);
        if value.is_null() {
            return false;
        }
        let number = &*(value as *const NSNumber);
        number.boolValue()
    }
}

fn iso8601_now() -> String {
    chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

fn current_heartbeat(rules: &PrivacyBlocklist, locked: bool) -> Heartbeat {
    let front = frontmost_info();
    let bundle_id = front.as_ref().and_then(|info| info.bundle_id.as_deref());
    let name = front.as_ref().map(|info| info.name.as_str());
    let app_blocked = blocks_app(rules, bundle_id, name);
    let raw_title = if app_blocked {
        None
    } else {
        front
            .as_ref()
            .and_then(|info| front_window_title(info.pid))
    };
    if let Some(info) = front.as_ref() {
        if !app_blocked && blocks_title(rules, raw_title.as_deref()) {
            // build_heartbeat applies the same title rule; computing raw_title
            // first matches the Swift helper's privacy check order.
        }
        let front_app = FrontApp {
            bundle_id: info.bundle_id.as_deref(),
            name: Some(info.name.as_str()),
        };
        build_heartbeat(
            iso8601_now(),
            Some(front_app),
            raw_title.as_deref(),
            system_idle_seconds(),
            locked,
            rules,
        )
    } else {
        build_heartbeat(
            iso8601_now(),
            None,
            None,
            system_idle_seconds(),
            locked,
            rules,
        )
    }
}

struct ShieldState {
    known_pids: HashSet<i32>,
    pending_force: Vec<(Retained<NSRunningApplication>, Instant)>,
}

fn handle_shield_app(
    app: &NSRunningApplication,
    activated: bool,
    rules: &ShieldPolicy,
    state: &Rc<RefCell<ShieldState>>,
) {
    let Some(bundle_id) = app.bundleIdentifier() else {
        return;
    };
    let bundle_id = bundle_id.to_string();
    if !rules.should_block(&bundle_id) {
        return;
    }
    let pid = app.processIdentifier();
    let is_new = state.borrow_mut().known_pids.insert(pid);
    if is_new {
        emit_json(&ShieldBlockedEvent {
            blocked: bundle_id,
            name: app_display_name(app),
            reason: Some("launched".to_string()),
        });
        app.terminate();
        let retained = unsafe {
            Retained::retain(app as *const NSRunningApplication as *mut NSRunningApplication)
        };
        if let Some(retained) = retained {
            state
                .borrow_mut()
                .pending_force
                .push((retained, Instant::now() + Duration::from_secs(1)));
        }
        return;
    }
    if activated {
        emit_json(&ShieldBlockedEvent {
            blocked: bundle_id,
            name: app_display_name(app),
            reason: None,
        });
    }
    if !app.isHidden() {
        app.hide();
    }
}

fn shield_check_all(rules: &ShieldPolicy, state: &Rc<RefCell<ShieldState>>) {
    let running = regular_running_apps();
    let mut alive = HashSet::new();
    for app in &running {
        alive.insert(app.processIdentifier());
        handle_shield_app(app, app.isActive(), rules, state);
    }
    let mut current = state.borrow_mut();
    current.known_pids.retain(|pid| alive.contains(pid));
    let now = Instant::now();
    let pending = std::mem::take(&mut current.pending_force);
    let mut keep = Vec::new();
    for (app, deadline) in pending {
        if now >= deadline {
            if !app.isTerminated() {
                app.forceTerminate();
            }
        } else {
            keep.push((app, deadline));
        }
    }
    current.pending_force = keep;
}

pub fn shield(
    apps: &[String],
    allow: &[String],
    allow_specified: bool,
    block_all: bool,
    exempt_extra: &[String],
    dry_run: bool,
) {
    let own_bundle = NSBundle::mainBundle().bundleIdentifier().map(|id| id.to_string());
    let exempt = shield_exempt_ids(exempt_extra, own_bundle.as_deref());
    let apps_set: HashSet<String> = apps.iter().cloned().collect();
    let allow_set: HashSet<String> = allow.iter().cloned().collect();
    let rules = ShieldPolicy::new(apps_set.clone(), allow_set.clone(), allow_specified, block_all, exempt);
    let running = regular_running_apps();

    if dry_run {
        let targets: Vec<AppTarget> = running
            .iter()
            .filter_map(|app| {
                let id = app.bundleIdentifier()?.to_string();
                if !rules.should_block(&id) {
                    return None;
                }
                Some(AppTarget {
                    bundle_id: id,
                    name: app_display_name(app),
                })
            })
            .collect();
        let mut apps_sorted: Vec<String> = apps_set.into_iter().collect();
        apps_sorted.sort();
        let mut allow_sorted: Vec<String> = allow_set.into_iter().collect();
        allow_sorted.sort();
        emit_json(&ShieldDryRun {
            dry_run: true,
            apps: apps_sorted,
            allow: allow_sorted,
            block_all,
            targets,
        });
        return;
    }

    let state = Rc::new(RefCell::new(ShieldState {
        known_pids: running.iter().map(|app| app.processIdentifier()).collect(),
        pending_force: Vec::new(),
    }));

    let rules_notify = rules.clone();
    let state_notify = state.clone();
    let notification_block = RcBlock::new(move |notification: NonNull<NSNotification>| {
        let notification = unsafe { notification.as_ref() };
        let Some(user_info) = notification.userInfo() else {
            return;
        };
        let key: &AnyObject = unsafe { &*(NSWorkspaceApplicationKey as *const NSString as *const AnyObject) };
        let Some(value) = user_info.objectForKey(key) else {
            return;
        };
        let Some(app) = value.downcast_ref::<NSRunningApplication>() else {
            return;
        };
        handle_shield_app(app, true, &rules_notify, &state_notify);
    });
    let center = NSWorkspace::sharedWorkspace().notificationCenter();
    let _observer = unsafe {
        center.addObserverForName_object_queue_usingBlock(
            Some(NSWorkspaceDidActivateApplicationNotification),
            None,
            Some(&NSOperationQueue::mainQueue()),
            &notification_block,
        )
    };

    let rules_timer = rules.clone();
    let state_timer = state.clone();
    let timer_block = RcBlock::new(move |_timer: NonNull<NSTimer>| {
        shield_check_all(&rules_timer, &state_timer);
    });
    let _timer = unsafe {
        NSTimer::scheduledTimerWithTimeInterval_repeats_block(0.3, true, &timer_block)
    };

    shield_check_all(&rules, &state);
    NSRunLoop::mainRunLoop().run();
}

fn current_watch_front(apps: &HashSet<String>) -> (Option<String>, Option<String>) {
    let workspace = NSWorkspace::sharedWorkspace();
    let Some(front) = workspace.frontmostApplication() else {
        return (None, None);
    };
    let Some(bundle_id) = front.bundleIdentifier() else {
        return (None, None);
    };
    let bundle_id = bundle_id.to_string().to_lowercase();
    if !apps.contains(&bundle_id) {
        return (None, None);
    }
    (Some(bundle_id), Some(app_display_name(&front)))
}

pub fn watch(apps: &[String], dry_run: bool) {
    let apps_set: HashSet<String> = apps.iter().cloned().collect();
    if dry_run {
        let (front, name) = current_watch_front(&apps_set);
        emit_json(&WatchDryRun {
            dry_run: true,
            front,
            name,
        });
        return;
    }

    let tracker = Rc::new(RefCell::new(WatchTracker::default()));
    let emit = {
        let apps_set = apps_set.clone();
        let tracker = tracker.clone();
        move |force: bool| {
            let (front, name) = current_watch_front(&apps_set);
            let should = tracker.borrow_mut().should_emit(front.as_deref(), force);
            if should {
                emit_json(&WatchEvent { front, name });
            }
        }
    };
    let emit_notify = emit.clone();
    let notification_block = RcBlock::new(move |_notification: NonNull<NSNotification>| {
        emit_notify(false);
    });
    let center = NSWorkspace::sharedWorkspace().notificationCenter();
    let _observer = unsafe {
        center.addObserverForName_object_queue_usingBlock(
            Some(NSWorkspaceDidActivateApplicationNotification),
            None,
            Some(&NSOperationQueue::mainQueue()),
            &notification_block,
        )
    };
    let emit_timer = emit.clone();
    let timer_block = RcBlock::new(move |_timer: NonNull<NSTimer>| {
        emit_timer(false);
    });
    let _timer = unsafe {
        NSTimer::scheduledTimerWithTimeInterval_repeats_block(1.0, true, &timer_block)
    };
    emit(true);
    NSRunLoop::mainRunLoop().run();
}

struct ScreenshotState {
    locked: bool,
    last_heartbeat_at: f64,
    capture_attempts: u32,
    capturing: bool,
}

fn now_seconds() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs_f64())
        .unwrap_or(0.0)
}

fn jpeg_properties() -> Retained<NSDictionary<NSString, AnyObject>> {
    let factor = NSNumber::numberWithDouble(JPEG_QUALITY);
    unsafe {
        NSDictionary::from_slices(
            &[&*NSImageCompressionFactor],
            &[as_any(&*factor)],
        )
    }
}

fn write_jpeg(image: &CGImage, path: &str) -> bool {
    let rep = NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), image);
    let properties = jpeg_properties();
    let Some(data) = (unsafe {
        rep.representationUsingType_properties(NSBitmapImageFileType::JPEG, &properties)
    }) else {
        return false;
    };
    data.writeToFile_atomically(&NSString::from_str(path), true)
}

#[allow(deprecated)]
pub fn screenshots(
    dir: &str,
    rules: &PrivacyBlocklist,
    rules_path: Option<&str>,
    dry_run: bool,
) -> Result<(), String> {
    if dry_run {
        let heartbeat = current_heartbeat(rules, false);
        emit_json(&screenshots_dry_run(dir, rules_path, rules, heartbeat));
        return Ok(());
    }

    std::fs::create_dir_all(dir).map_err(|error| format!("screenshotter: cannot create {dir}: {error}"))?;
    stdout_line("sffocuswatch: streaming heartbeats as JSONL on stdout");
    stdout_line(&format!("sffocuswatch: screenshots enabled at {dir}"));
    if !CGPreflightScreenCaptureAccess() {
        stdout_line("sffocuswatch: screenshotter: screen recording permission missing");
    }

    let state = Rc::new(RefCell::new(ScreenshotState {
        locked: screen_locked(),
        last_heartbeat_at: 0.0,
        capture_attempts: 0,
        capturing: false,
    }));

    let emit_heartbeat = {
        let rules = rules.clone();
        let state = state.clone();
        move |force: bool| {
            let now = now_seconds();
            {
                let current = state.borrow();
                if !force && now - current.last_heartbeat_at < HEARTBEAT_INTERVAL_SEC - 0.25 {
                    return;
                }
            }
            state.borrow_mut().last_heartbeat_at = now;
            let locked = state.borrow().locked;
            let beat = current_heartbeat(&rules, locked);
            emit_json(&beat);
        }
    };

    let capture = {
        let state = state.clone();
        let dir = dir.to_string();
        move || {
            {
                let mut current = state.borrow_mut();
                if current.locked || current.capturing {
                    return;
                }
                current.capturing = true;
            }
            if !CGPreflightScreenCaptureAccess() {
                let attempts = {
                    let mut current = state.borrow_mut();
                    current.capture_attempts += 1;
                    current.capturing = false;
                    current.capture_attempts
                };
                stdout_line(&format!(
                    "sffocuswatch: screenshotter: screen recording permission missing [attempt {attempts}]"
                ));
                return;
            }
            let image = CGDisplayCreateImage(CGMainDisplayID());
            let Some(image) = image else {
                state.borrow_mut().capturing = false;
                stdout_line("sffocuswatch: screenshotter: no display available");
                return;
            };
            if state.borrow().locked {
                state.borrow_mut().capturing = false;
                return;
            }
            let name = format!("{}.jpg", (now_seconds() * 1000.0) as i64);
            let path = Path::new(&dir).join(&name).to_string_lossy().into_owned();
            if !write_jpeg(&image, &path) {
                stdout_line("sffocuswatch: screenshotter: jpeg encoding failed");
            }
            state.borrow_mut().capturing = false;
        }
    };

    let heartbeat_notify = emit_heartbeat.clone();
    let notification_block = RcBlock::new(move |_notification: NonNull<NSNotification>| {
        heartbeat_notify(true);
    });
    let center = NSWorkspace::sharedWorkspace().notificationCenter();
    let _observer = unsafe {
        center.addObserverForName_object_queue_usingBlock(
            Some(NSWorkspaceDidActivateApplicationNotification),
            None,
            Some(&NSOperationQueue::mainQueue()),
            &notification_block,
        )
    };

    let heartbeat_timer_fn = emit_heartbeat.clone();
    let heartbeat_block = RcBlock::new(move |_timer: NonNull<NSTimer>| {
        heartbeat_timer_fn(false);
    });
    let _heartbeat_timer = unsafe {
        NSTimer::scheduledTimerWithTimeInterval_repeats_block(HEARTBEAT_INTERVAL_SEC, true, &heartbeat_block)
    };

    let capture_timer_fn = capture.clone();
    let capture_block = RcBlock::new(move |_timer: NonNull<NSTimer>| {
        capture_timer_fn();
    });
    let _capture_timer = unsafe {
        NSTimer::scheduledTimerWithTimeInterval_repeats_block(SCREENSHOT_INTERVAL_SEC, true, &capture_block)
    };

    emit_heartbeat(true);
    capture();
    NSRunLoop::mainRunLoop().run();
    Ok(())
}

mod cg_ffi {
    use std::ffi::c_void;

    use objc2_core_foundation::CGRect;

    extern "C" {
        pub fn CGBitmapContextCreate(
            data: *mut c_void,
            width: usize,
            height: usize,
            bits_per_component: usize,
            bytes_per_row: usize,
            space: *mut c_void,
            bitmap_info: u32,
        ) -> *mut c_void;
        pub fn CGColorSpaceCreateDeviceRGB() -> *mut c_void;
        pub fn CGColorSpaceRelease(space: *mut c_void);
        pub fn CGContextRelease(context: *mut c_void);
        pub fn CGContextSetRGBFillColor(context: *mut c_void, red: f64, green: f64, blue: f64, alpha: f64);
        pub fn CGContextFillRect(context: *mut c_void, rect: CGRect);
        pub fn CGContextDrawImage(context: *mut c_void, rect: CGRect, image: *mut c_void);
    }
}

fn writer_error(writer: &AVAssetWriter) -> String {
    unsafe {
        writer
            .error()
            .map(|error| error.localizedDescription().to_string())
            .unwrap_or_else(|| format!("writer status {}", writer.status().0))
    }
}

fn pump_run_loop(seconds: f64) {
    let until = NSDate::dateWithTimeIntervalSinceNow(seconds);
    NSRunLoop::currentRunLoop().runUntilDate(&until);
}

fn composite_frames(dir: &str, out: &str, frames: &[CompositeFrame]) -> Result<(), String> {
    let Some(first_path) = frames.first().map(|frame| frame.path.as_str()) else {
        return Err(format!("composite failed: no frames found in {dir}"));
    };
    let first_image = NSImage::initWithContentsOfFile(NSImage::alloc(), &NSString::from_str(first_path))
        .ok_or_else(|| "composite failed: cannot read first frame".to_string())?;
    let first_cg = unsafe {
        first_image.CGImageForProposedRect_context_hints(std::ptr::null_mut(), None, None)
    }
    .ok_or_else(|| "composite failed: cannot read first frame".to_string())?;
    let source_width = std::cmp::max(1, CGImage::width(Some(&first_cg))) as f64;
    let source_height = std::cmp::max(1, CGImage::height(Some(&first_cg))) as f64;
    let scale = (MAX_VIDEO_WIDTH as f64 / source_width).min(1.0);
    let mut width = std::cmp::max(2, (source_width * scale).round() as usize);
    let mut height = std::cmp::max(2, (source_height * scale).round() as usize);
    if width % 2 != 0 {
        width += 1;
    }
    if height % 2 != 0 {
        height += 1;
    }

    if let Some(parent) = Path::new(out).parent() {
        if !parent.as_os_str().is_empty() {
            let _ = std::fs::create_dir_all(parent);
        }
    }
    if Path::new(out).exists() {
        let _ = std::fs::remove_file(out);
    }

    let out_url = NSURL::fileURLWithPath(&NSString::from_str(out));
    let file_type =
        unsafe { AVFileTypeMPEG4 }.ok_or_else(|| "composite failed: unsupported file type".to_string())?;
    let writer = unsafe { AVAssetWriter::assetWriterWithURL_fileType_error(&out_url, file_type) }
        .map_err(|error| format!("composite failed: {}", error.localizedDescription()))?;

    let width_value = NSNumber::numberWithInt(width as i32);
    let height_value = NSNumber::numberWithInt(height as i32);
    let (codec_key, width_key, height_key, codec, media_type) = unsafe {
        (
            AVVideoCodecKey.ok_or_else(|| "composite failed: missing codec key".to_string())?,
            AVVideoWidthKey.ok_or_else(|| "composite failed: missing width key".to_string())?,
            AVVideoHeightKey.ok_or_else(|| "composite failed: missing height key".to_string())?,
            AVVideoCodecTypeH264.ok_or_else(|| "composite failed: missing h264 codec".to_string())?,
            AVMediaTypeVideo.ok_or_else(|| "composite failed: missing video media type".to_string())?,
        )
    };
    let output_settings: Retained<NSDictionary<NSString, AnyObject>> = NSDictionary::from_slices(
        &[codec_key, width_key, height_key],
        &[as_any(codec), as_any(&*width_value), as_any(&*height_value)],
    );
    let input = unsafe {
        AVAssetWriterInput::initWithMediaType_outputSettings(
            AVAssetWriterInput::alloc(),
            media_type,
            Some(&output_settings),
        )
    };
    unsafe { input.setExpectsMediaDataInRealTime(false) };

    let (pixel_format_key, buffer_width_key, buffer_height_key): (&NSString, &NSString, &NSString) = unsafe {
        (
            &*(kCVPixelBufferPixelFormatTypeKey as *const CFString as *const NSString),
            &*(kCVPixelBufferWidthKey as *const CFString as *const NSString),
            &*(kCVPixelBufferHeightKey as *const CFString as *const NSString),
        )
    };
    let pixel_format = NSNumber::numberWithInt(kCVPixelFormatType_32BGRA as i32);
    let attributes: Retained<NSDictionary<NSString, AnyObject>> = NSDictionary::from_slices(
        &[pixel_format_key, buffer_width_key, buffer_height_key],
        &[
            as_any(&*pixel_format),
            as_any(&*width_value),
            as_any(&*height_value),
        ],
    );
    let adaptor = unsafe {
        AVAssetWriterInputPixelBufferAdaptor::initWithAssetWriterInput_sourcePixelBufferAttributes(
            AVAssetWriterInputPixelBufferAdaptor::alloc(),
            &input,
            Some(&attributes),
        )
    };
    if !unsafe { writer.canAddInput(&input) } {
        return Err("composite failed: cannot add video input".to_string());
    }
    unsafe { writer.addInput(&input) };
    if !unsafe { writer.startWriting() } {
        return Err(format!("composite failed: {}", writer_error(&writer)));
    }
    unsafe { writer.startSessionAtSourceTime(CMTime::new(0, 1)) };

    let bitmap_info =
        CGImageByteOrderInfo::Order32Little.0 | CGImageAlphaInfo::PremultipliedFirst.0;
    let color_space = unsafe { cg_ffi::CGColorSpaceCreateDeviceRGB() };
    let mut written: Vec<CompositeFrame> = Vec::new();
    for frame in frames {
        let Some(image) = NSImage::initWithContentsOfFile(NSImage::alloc(), &NSString::from_str(&frame.path))
        else {
            continue;
        };
        let Some(cg_image) = (unsafe {
            image.CGImageForProposedRect_context_hints(std::ptr::null_mut(), None, None)
        }) else {
            continue;
        };
        while !unsafe { input.isReadyForMoreMediaData() } {
            pump_run_loop(0.002);
        }
        let Some(pool) = (unsafe { adaptor.pixelBufferPool() }) else {
            return Err("composite failed: no pixel buffer pool".to_string());
        };
        let mut raw: *mut CVPixelBuffer = std::ptr::null_mut();
        let out_ptr = NonNull::new(&mut raw as *mut *mut CVPixelBuffer).expect("pointer");
        let status = unsafe { CVPixelBufferPool::create_pixel_buffer(None, &pool, out_ptr) };
        if status != 0 || raw.is_null() {
            return Err("composite failed: cannot allocate pixel buffer".to_string());
        }
        let buffer: CFRetained<CVPixelBuffer> = unsafe { CFRetained::from_raw(NonNull::new(raw).expect("buffer")) };
        unsafe { CVPixelBufferLockBaseAddress(&buffer, CVPixelBufferLockFlags(0)) };
        let base = CVPixelBufferGetBaseAddress(&buffer);
        if !base.is_null() {
            let bytes_per_row = CVPixelBufferGetBytesPerRow(&buffer);
            let context = unsafe {
                cg_ffi::CGBitmapContextCreate(
                    base,
                    width,
                    height,
                    8,
                    bytes_per_row,
                    color_space,
                    bitmap_info,
                )
            };
            if !context.is_null() {
                let rect = CGRect::new(CGPoint::new(0.0, 0.0), CGSize::new(width as f64, height as f64));
                unsafe {
                    cg_ffi::CGContextSetRGBFillColor(context, 0.08, 0.08, 0.1, 1.0);
                    cg_ffi::CGContextFillRect(context, rect);
                    cg_ffi::CGContextDrawImage(
                        context,
                        rect,
                        &*cg_image as *const CGImage as *mut c_void,
                    );
                    cg_ffi::CGContextRelease(context);
                }
            }
        }
        unsafe { CVPixelBufferUnlockBaseAddress(&buffer, CVPixelBufferLockFlags(0)) };
        let time = unsafe { CMTime::new(written.len() as i64, 1) };
        if !unsafe { adaptor.appendPixelBuffer_withPresentationTime(&buffer, time) } {
            if !color_space.is_null() {
                unsafe { cg_ffi::CGColorSpaceRelease(color_space) };
            }
            return Err(format!("composite failed: {}", writer_error(&writer)));
        }
        written.push(frame.clone());
    }
    if !color_space.is_null() {
        unsafe { cg_ffi::CGColorSpaceRelease(color_space) };
    }
    if written.is_empty() {
        return Err("composite failed: no readable frames".to_string());
    }
    unsafe { input.markAsFinished() };
    let done = RcBlock::new(|| {});
    unsafe { writer.finishWritingWithCompletionHandler(&done) };
    let deadline = Instant::now() + Duration::from_secs(30);
    while unsafe { writer.status() } == AVAssetWriterStatus::Writing && Instant::now() < deadline {
        pump_run_loop(0.01);
    }
    if unsafe { writer.status() } != AVAssetWriterStatus::Completed {
        return Err(format!("composite failed: {}", writer_error(&writer)));
    }
    Ok(())
}

pub fn composite(dir: &str, out: &str) -> Result<crate::contract::CompositeResult, String> {
    let frames = list_composite_frames(dir);
    composite_frames(dir, out, &frames)?;
    Ok(composite_result(out, &frames))
}

pub fn request_screen() -> i32 {
    if CGRequestScreenCaptureAccess() {
        0
    } else {
        1
    }
}
