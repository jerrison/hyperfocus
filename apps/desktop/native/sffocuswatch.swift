import AppKit
import AVFoundation
import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation
import ScreenCaptureKit

// sffocuswatch — the Superfocus Clone macOS helper.
// Subcommands: installed-apps, list-apps, shield --apps <csv> [--allow <csv>] [--block-all], watch --apps <csv>,
//   --screenshots <dir> --privacy-rules <file>, composite --dir <dir> --out <mp4>, request-screen
// Every subcommand accepts --dry-run, which prints what it would do and exits without touching any app or the screen.

let helperVersion = "1.1.0"

let systemExemptBundleIds: Set<String> = [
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

let defaultPrivacyHints: [String] = [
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
]

let hiddenByPrivacyTitle = "hidden by your privacy settings"
let trackingScreenshotIntervalSec: Double = 10
let trackingHeartbeatIntervalSec: Double = 5
let trackingAfkThresholdSec: Double = 180
let trackingJpegQuality: Double = 0.6
let trackingMaxVideoWidth: Int = 1280

func stdoutLine(_ text: String) {
  FileHandle.standardOutput.write(Data((text + "\n").utf8))
}

func emitJSON(_ object: Any) {
  guard JSONSerialization.isValidJSONObject(object),
        let data = try? JSONSerialization.data(withJSONObject: object, options: []),
        let text = String(data: data, encoding: .utf8) else { return }
  stdoutLine(text)
}

func emitEvent(_ object: [String: Any]) {
  emitJSON(object)
}

func fail(_ message: String, code: Int32 = 2) -> Never {
  FileHandle.standardError.write(Data(("sffocuswatch: " + message + "\n").utf8))
  exit(code)
}

func usage() -> String {
  return """
  sffocuswatch \(helperVersion)
  Usage:
    sffocuswatch installed-apps
    sffocuswatch list-apps
    sffocuswatch shield --apps <bundleIds> [--allow <bundleIds>] [--block-all] [--exempt <bundleIds>] [--dry-run]
    sffocuswatch watch --apps <bundleIds> [--dry-run]
    sffocuswatch --screenshots <dir> --privacy-rules <file> [--dry-run]
    sffocuswatch composite --dir <chunkDir> --out <mp4> [--dry-run]
    sffocuswatch request-screen [--dry-run]
    sffocuswatch --version
  """
}

func splitList(_ value: String) -> [String] {
  return value
    .split(separator: ",")
    .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
    .filter { !$0.isEmpty }
}

struct ParsedArgs {
  var command: String = ""
  var apps: [String] = []
  var allow: [String] = []
  var allowSpecified = false
  var blockAll = false
  var exempt: [String] = []
  var dryRun = false
  var screenshotsDir: String?
  var privacyRulesPath: String?
  var compositeDir: String?
  var compositeOut: String?
}

func parseArgs(_ arguments: [String]) -> ParsedArgs {
  var parsed = ParsedArgs()
  var index = 0
  while index < arguments.count {
    let arg = arguments[index]
    switch arg {
    case "--apps":
      index += 1
      if index < arguments.count { parsed.apps = splitList(arguments[index]) }
    case "--allow":
      parsed.allowSpecified = true
      index += 1
      if index < arguments.count { parsed.allow = splitList(arguments[index]) }
    case "--block-all":
      parsed.blockAll = true
    case "--exempt":
      index += 1
      if index < arguments.count { parsed.exempt = splitList(arguments[index]) }
    case "--screenshots":
      if parsed.command.isEmpty { parsed.command = "screenshots" }
      index += 1
      if index < arguments.count { parsed.screenshotsDir = arguments[index] }
    case "--privacy-rules":
      index += 1
      if index < arguments.count { parsed.privacyRulesPath = arguments[index] }
    case "--dir":
      index += 1
      if index < arguments.count { parsed.compositeDir = arguments[index] }
    case "--out":
      index += 1
      if index < arguments.count { parsed.compositeOut = arguments[index] }
    case "--dry-run":
      parsed.dryRun = true
    case "--version", "-v":
      stdoutLine("sffocuswatch \(helperVersion)")
      exit(0)
    case "--help", "-h":
      stdoutLine(usage())
      exit(0)
    default:
      if parsed.command.isEmpty && !arg.hasPrefix("-") {
        parsed.command = arg
      }
    }
    index += 1
  }
  return parsed
}

func appDisplayName(_ app: NSRunningApplication) -> String {
  if let name = app.localizedName, !name.isEmpty { return name }
  if let url = app.bundleURL { return url.deletingPathExtension().lastPathComponent }
  return app.bundleIdentifier ?? "Unknown"
}

func regularRunningApps() -> [NSRunningApplication] {
  return NSWorkspace.shared.runningApplications.filter { app in
    app.activationPolicy == .regular && app.bundleIdentifier != nil && !(app.bundleIdentifier ?? "").isEmpty
  }
}

func iconDataURL(for path: String) -> String? {
  let image = NSWorkspace.shared.icon(forFile: path)
  let target = NSSize(width: 32, height: 32)
  let resized = NSImage(size: target)
  resized.lockFocus()
  image.draw(in: NSRect(origin: .zero, size: target), from: .zero, operation: .copy, fraction: 1.0)
  resized.unlockFocus()
  guard let tiff = resized.tiffRepresentation,
        let rep = NSBitmapImageRep(data: tiff),
        let png = rep.representation(using: .png, properties: [:]) else { return nil }
  return "data:image/png;base64," + png.base64EncodedString()
}

func installedApps() -> [[String: Any]] {
  let home = FileManager.default.homeDirectoryForCurrentUser.path
  let roots = ["/Applications", "/System/Applications", home + "/Applications"]
  let fm = FileManager.default
  var seen = Set<String>()
  var results: [[String: Any]] = []

  func inspect(_ url: URL, depth: Int) {
    guard url.pathExtension.lowercased() == "app" else { return }
    let path = url.path
    guard let bundle = Bundle(path: path) else { return }
    guard let bundleId = bundle.bundleIdentifier, !bundleId.isEmpty else { return }
    let key = bundleId.lowercased()
    if seen.contains(key) { return }
    seen.insert(key)
    let info = bundle.infoDictionary
    let name = (info?["CFBundleDisplayName"] as? String)
      ?? (info?["CFBundleName"] as? String)
      ?? url.deletingPathExtension().lastPathComponent
    var entry: [String: Any] = ["name": name, "bundleId": bundleId]
    if let icon = iconDataURL(for: path) { entry["icon"] = icon }
    results.append(entry)
  }

  func scan(_ directory: String, depth: Int) {
    guard depth >= 0 else { return }
    let contents = (try? fm.contentsOfDirectory(atPath: directory)) ?? []
    for item in contents {
      let full = directory + "/" + item
      var isDir: ObjCBool = false
      guard fm.fileExists(atPath: full, isDirectory: &isDir), isDir.boolValue else { continue }
      if item.lowercased().hasSuffix(".app") {
        inspect(URL(fileURLWithPath: full), depth: depth)
      } else if depth > 0 && !item.hasPrefix(".") {
        scan(full, depth: depth - 1)
      }
    }
  }

  for root in roots {
    scan(root, depth: 1)
  }
  results.sort { (($0["name"] as? String) ?? "").localizedCaseInsensitiveCompare(($1["name"] as? String) ?? "") == .orderedAscending }
  return results
}

func listApps() -> [[String: Any]] {
  var seen = Set<String>()
  var results: [[String: Any]] = []
  for app in regularRunningApps() {
    guard let bundleId = app.bundleIdentifier else { continue }
    let key = bundleId.lowercased()
    if seen.contains(key) { continue }
    seen.insert(key)
    results.append(["bundleId": bundleId, "name": appDisplayName(app)])
  }
  results.sort { (($0["name"] as? String) ?? "") < (($1["name"] as? String) ?? "") }
  return results
}

final class ShieldRunner {
  let apps: Set<String>
  let allow: Set<String>
  let allowSpecified: Bool
  let blockAll: Bool
  let exempt: Set<String>
  let dryRun: Bool
  var knownPids = Set<pid_t>()
  var timer: Timer?
  var observer: NSObjectProtocol?

  init(apps: Set<String>, allow: Set<String>, allowSpecified: Bool, blockAll: Bool, exempt: Set<String>, dryRun: Bool) {
    self.apps = apps
    self.allow = allow
    self.allowSpecified = allowSpecified
    self.blockAll = blockAll
    self.exempt = exempt
    self.dryRun = dryRun
  }

  func shouldBlock(_ bundleId: String) -> Bool {
    let id = bundleId.lowercased()
    if id.isEmpty { return false }
    if exempt.contains(id) { return false }
    if blockAll { return true }
    if allowSpecified { return !allow.isEmpty && !allow.contains(id) }
    return apps.contains(id)
  }

  func run() {
    let running = regularRunningApps()
    if dryRun {
      let targets = running.compactMap { app -> [String: Any]? in
        guard let id = app.bundleIdentifier, shouldBlock(id) else { return nil }
        return ["bundleId": id, "name": appDisplayName(app)]
      }
      emitJSON([
        "dryRun": true,
        "apps": Array(apps).sorted(),
        "allow": Array(allow).sorted(),
        "blockAll": blockAll,
        "targets": targets,
      ])
      return
    }
    for app in running {
      knownPids.insert(app.processIdentifier)
    }
    observer = NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didActivateApplicationNotification,
      object: nil,
      queue: OperationQueue.main
    ) { [weak self] notification in
      guard let self = self else { return }
      if let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication {
        self.handle(app, activated: true)
      }
    }
    timer = Timer.scheduledTimer(withTimeInterval: 0.3, repeats: true) { [weak self] _ in
      self?.checkAll()
    }
    checkAll()
    RunLoop.main.run()
  }

  func checkAll() {
    let running = regularRunningApps()
    var alive = Set<pid_t>()
    for app in running {
      alive.insert(app.processIdentifier)
      handle(app, activated: app.isActive)
    }
    knownPids = knownPids.intersection(alive)
  }

  func handle(_ app: NSRunningApplication, activated: Bool) {
    guard let bundleId = app.bundleIdentifier, shouldBlock(bundleId) else { return }
    let pid = app.processIdentifier
    let isNew = !knownPids.contains(pid)
    if isNew {
      knownPids.insert(pid)
      emitEvent(["blocked": bundleId, "name": appDisplayName(app), "reason": "launched"])
      app.terminate()
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
        if !app.isTerminated {
          app.forceTerminate()
        }
      }
      return
    }
    if activated {
      emitEvent(["blocked": bundleId, "name": appDisplayName(app)])
    }
    if !app.isHidden {
      app.hide()
    }
  }
}

final class WatchRunner {
  let apps: Set<String>
  let dryRun: Bool
  var lastFront: String? = nil
  var hasEmitted = false
  var timer: Timer?
  var observer: NSObjectProtocol?

  init(apps: Set<String>, dryRun: Bool) {
    self.apps = apps
    self.dryRun = dryRun
  }

  func currentFront() -> (String?, String?) {
    guard let front = NSWorkspace.shared.frontmostApplication,
          let bundleId = front.bundleIdentifier?.lowercased(),
          apps.contains(bundleId) else {
      return (nil, nil)
    }
    return (bundleId, appDisplayName(front))
  }

  func emitIfChanged(force: Bool = false) {
    let (front, name) = currentFront()
    if !force && hasEmitted && front == lastFront { return }
    hasEmitted = true
    lastFront = front
    var event: [String: Any] = ["front": front ?? NSNull()]
    if let name = name { event["name"] = name }
    emitEvent(event)
  }

  func run() {
    if dryRun {
      let (front, name) = currentFront()
      var event: [String: Any] = ["dryRun": true, "front": front ?? NSNull()]
      if let name = name { event["name"] = name }
      emitJSON(event)
      return
    }
    observer = NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didActivateApplicationNotification,
      object: nil,
      queue: OperationQueue.main
    ) { [weak self] _ in
      self?.emitIfChanged()
    }
    timer = Timer.scheduledTimer(withTimeInterval: 1.0, repeats: true) { [weak self] _ in
      self?.emitIfChanged()
    }
    emitIfChanged(force: true)
    RunLoop.main.run()
  }
}

// MARK: - Reality Tracking

func normalizeIdentifier(_ value: String) -> String {
  return value
    .trimmingCharacters(in: .whitespacesAndNewlines)
    .lowercased()
    .filter { !$0.isWhitespace }
}

struct PrivacyRules: Codable {
  var blockedIdentifiers: [String] = []
  var urlPatterns: [String] = []
  var useDefaults: Bool = true

  enum CodingKeys: String, CodingKey {
    case blockedIdentifiers
    case urlPatterns
    case useDefaults
  }

  init() {}

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    blockedIdentifiers = (try? container.decode([String].self, forKey: .blockedIdentifiers)) ?? []
    urlPatterns = (try? container.decode([String].self, forKey: .urlPatterns)) ?? []
    useDefaults = (try? container.decode(Bool.self, forKey: .useDefaults)) ?? true
  }

  func resolvedBlockedIdentifiers() -> [String] {
    var ids = blockedIdentifiers.map(normalizeIdentifier).filter { !$0.isEmpty }
    if useDefaults {
      ids.append(contentsOf: defaultPrivacyHints)
    }
    return Array(Set(ids)).sorted()
  }

  func blocks(bundleId: String?, name: String?) -> Bool {
    let candidates = [bundleId, name].compactMap { $0.map(normalizeIdentifier) }.filter { !$0.isEmpty }
    guard !candidates.isEmpty else { return false }
    let ids = resolvedBlockedIdentifiers()
    return ids.contains { id in candidates.contains { $0.contains(id) } }
  }

  func blocksTitle(_ title: String?) -> Bool {
    guard let title = title else { return false }
    let haystack = title.lowercased()
    return urlPatterns
      .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
      .filter { !$0.isEmpty }
      .contains { haystack.contains($0) }
  }
}

func loadPrivacyRules(at path: String) -> PrivacyRules? {
  guard let data = FileManager.default.contents(atPath: path) else { return nil }
  return try? JSONDecoder().decode(PrivacyRules.self, from: data)
}

struct Heartbeat: Codable {
  let ts: String
  let afk: Bool
  let front: String?
  let frontName: String?
  let title: String?
  let blocked: Bool
  let allowed: Bool
  let idleSeconds: Double

  func dictionary() -> [String: Any] {
    var result: [String: Any] = [
      "ts": ts,
      "afk": afk,
      "blocked": blocked,
      "allowed": allowed,
      "idleSeconds": idleSeconds,
    ]
    result["front"] = front ?? NSNull()
    result["frontName"] = frontName ?? NSNull()
    result["title"] = title ?? NSNull()
    return result
  }
}

func iso8601Now() -> String {
  let formatter = ISO8601DateFormatter()
  formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  return formatter.string(from: Date())
}

func systemIdleSeconds() -> Double {
  let seconds = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .null)
  guard seconds.isFinite, seconds >= 0 else { return 0 }
  return seconds
}

func frontWindowTitle(pid: pid_t) -> String? {
  let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
  guard let infoList = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else { return nil }
  for info in infoList {
    guard let ownerPid = info[kCGWindowOwnerPID as String] as? pid_t, ownerPid == pid else { continue }
    if let layer = info[kCGWindowLayer as String] as? Int, layer != 0 { continue }
    if let name = info[kCGWindowName as String] as? String, !name.isEmpty {
      return name
    }
  }
  return nil
}

func currentHeartbeat(rules: PrivacyRules, locked: Bool) -> Heartbeat {
  let front = NSWorkspace.shared.frontmostApplication
  let bundleId = front?.bundleIdentifier
  let name = front.map { appDisplayName($0) }
  let appBlocked = rules.blocks(bundleId: bundleId, name: name)
  var blocked = appBlocked
  let title: String?
  if appBlocked {
    title = hiddenByPrivacyTitle
  } else if let front = front {
    let rawTitle = frontWindowTitle(pid: front.processIdentifier)
    if rules.blocksTitle(rawTitle) {
      blocked = true
      title = hiddenByPrivacyTitle
    } else {
      title = rawTitle
    }
  } else {
    title = nil
  }
  let idle = systemIdleSeconds()
  let afk = locked || idle >= trackingAfkThresholdSec
  return Heartbeat(
    ts: iso8601Now(),
    afk: afk,
    front: bundleId,
    frontName: name,
    title: title,
    blocked: blocked,
    allowed: !blocked,
    idleSeconds: idle
  )
}

final class Screenshotter {
  let dir: String
  let rules: PrivacyRules
  let dryRun: Bool
  let rulesPath: String?
  var heartbeatTimer: Timer?
  var captureTimer: Timer?
  var activationObserver: NSObjectProtocol?
  var lockObservers: [NSObjectProtocol] = []
  var locked = false
  var lastHeartbeatAt: TimeInterval = 0
  var captureAttempts = 0
  var capturing = false
  var running = false
  let captureStateLock = NSLock()

  func beginCapture() -> Bool {
    captureStateLock.lock()
    defer { captureStateLock.unlock() }
    if capturing { return false }
    capturing = true
    return true
  }

  func endCapture() {
    captureStateLock.lock()
    capturing = false
    captureStateLock.unlock()
  }

  func setLocked(_ value: Bool) {
    captureStateLock.lock()
    locked = value
    captureStateLock.unlock()
  }

  func isLocked() -> Bool {
    captureStateLock.lock()
    defer { captureStateLock.unlock() }
    return locked
  }

  init(dir: String, rules: PrivacyRules, rulesPath: String?, dryRun: Bool) {
    self.dir = dir
    self.rules = rules
    self.rulesPath = rulesPath
    self.dryRun = dryRun
  }

  func dryRunReport() -> [String: Any] {
    let sample = currentHeartbeat(rules: rules, locked: false)
    var sampleDict = sample.dictionary()
    if sampleDict["title"] is String, sample.blocked == false {
      sampleDict["title"] = NSNull()
    }
    return [
      "dryRun": true,
      "mode": "screenshots",
      "dir": dir,
      "privacyRules": rulesPath ?? NSNull(),
      "blockedIdentifiers": rules.resolvedBlockedIdentifiers(),
      "useDefaults": rules.useDefaults,
      "screenshotIntervalSec": trackingScreenshotIntervalSec,
      "heartbeatIntervalSec": trackingHeartbeatIntervalSec,
      "afkThresholdSec": trackingAfkThresholdSec,
      "jpegQuality": trackingJpegQuality,
      "wouldCapture": false,
      "heartbeat": sampleDict,
    ]
  }

  func run() {
    if dryRun {
      emitJSON(dryRunReport())
      return
    }
    let fm = FileManager.default
    do {
      try fm.createDirectory(atPath: dir, withIntermediateDirectories: true)
    } catch {
      fail("screenshotter: cannot create \(dir): \(error.localizedDescription)", code: 1)
    }
    stdoutLine("sffocuswatch: streaming heartbeats as JSONL on stdout")
    stdoutLine("sffocuswatch: screenshots enabled at \(dir)")
    if !CGPreflightScreenCaptureAccess() {
      stdoutLine("sffocuswatch: screenshotter: screen recording permission missing")
    }
    activationObserver = NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didActivateApplicationNotification,
      object: nil,
      queue: OperationQueue.main
    ) { [weak self] _ in
      self?.emitHeartbeat(force: true)
    }
    if let session = CGSessionCopyCurrentDictionary() as? [String: Any],
       let screenLocked = session["CGSSessionScreenIsLocked"] as? Bool {
      setLocked(screenLocked)
    }
    let distributed = DistributedNotificationCenter.default()
    for (name, isLock) in [
      ("com.apple.screenIsLocked", true),
      ("com.apple.screensaver.didstart", true),
      ("com.apple.screenIsUnlocked", false),
      ("com.apple.screensaver.didstop", false),
    ] {
      let observer = distributed.addObserver(
        forName: NSNotification.Name(name),
        object: nil,
        queue: OperationQueue.main
      ) { [weak self] _ in
        self?.setLocked(isLock)
      }
      lockObservers.append(observer)
    }
    heartbeatTimer = Timer.scheduledTimer(withTimeInterval: trackingHeartbeatIntervalSec, repeats: true) { [weak self] _ in
      self?.emitHeartbeat(force: false)
    }
    captureTimer = Timer.scheduledTimer(withTimeInterval: trackingScreenshotIntervalSec, repeats: true) { [weak self] _ in
      self?.captureFrame()
    }
    emitHeartbeat(force: true)
    captureFrame()
    running = true
    RunLoop.main.run()
  }

  func emitHeartbeat(force: Bool) {
    let now = Date().timeIntervalSince1970
    if !force && now - lastHeartbeatAt < trackingHeartbeatIntervalSec - 0.25 { return }
    lastHeartbeatAt = now
    let beat = currentHeartbeat(rules: rules, locked: isLocked())
    emitJSON(beat.dictionary())
  }

  func captureFrame() {
    guard !isLocked(), beginCapture() else { return }
    guard CGPreflightScreenCaptureAccess() else {
      endCapture()
      captureAttempts += 1
      stdoutLine("sffocuswatch: screenshotter: screen recording permission missing [attempt \(captureAttempts)]")
      return
    }
    Task { [weak self] in
      guard let self = self else { return }
      defer { self.endCapture() }
      do {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = content.displays.first else {
          stdoutLine("sffocuswatch: screenshotter: no display available")
          return
        }
        let filter = SCContentFilter(display: display, excludingWindows: [])
        let config = SCStreamConfiguration()
        config.width = display.width
        config.height = display.height
        config.showsCursor = false
        let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        guard !self.isLocked() else { return }
        let rep = NSBitmapImageRep(cgImage: image)
        guard let data = rep.representation(using: .jpeg, properties: [.compressionFactor: trackingJpegQuality]) else {
          stdoutLine("sffocuswatch: screenshotter: jpeg encoding failed")
          return
        }
        let name = "\(Int(Date().timeIntervalSince1970 * 1000)).jpg"
        let path = (self.dir as NSString).appendingPathComponent(name)
        try data.write(to: URL(fileURLWithPath: path), options: .atomic)
      } catch {
        stdoutLine("sffocuswatch: screenshotter: \(error.localizedDescription)")
      }
    }
  }
}

struct CompositeFrame {
  let url: URL
  let timestampMs: Int
}

func listCompositeFrames(dir: String) -> [CompositeFrame] {
  let fm = FileManager.default
  guard let names = try? fm.contentsOfDirectory(atPath: dir) else { return [] }
  var frames: [CompositeFrame] = []
  for name in names where name.lowercased().hasSuffix(".jpg") {
    let base = String(name.dropLast(4))
    guard let ts = Int(base) else { continue }
    frames.append(CompositeFrame(url: URL(fileURLWithPath: (dir as NSString).appendingPathComponent(name)), timestampMs: ts))
  }
  frames.sort { $0.timestampMs < $1.timestampMs }
  return frames
}

func runComposite(dir: String, out: String, dryRun: Bool) {
  let frames = listCompositeFrames(dir: dir)
  if dryRun {
    emitJSON([
      "dryRun": true,
      "mode": "composite",
      "dir": dir,
      "out": out,
      "frames": frames.count,
      "frameTimestampsMs": frames.map { $0.timestampMs },
      "durationSec": Double(frames.count),
      "wouldWrite": false,
    ])
    return
  }
  if frames.isEmpty {
    fail("composite failed: no frames found in \(dir)", code: 1)
  }
  guard let firstImage = NSImage(contentsOf: frames[0].url),
        let firstCg = firstImage.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    fail("composite failed: cannot read first frame", code: 1)
  }
  let sourceWidth = max(1, firstCg.width)
  let sourceHeight = max(1, firstCg.height)
  let scale = min(1.0, Double(trackingMaxVideoWidth) / Double(sourceWidth))
  var width = max(2, Int((Double(sourceWidth) * scale).rounded()))
  var height = max(2, Int((Double(sourceHeight) * scale).rounded()))
  if width % 2 != 0 { width += 1 }
  if height % 2 != 0 { height += 1 }

  let outUrl = URL(fileURLWithPath: out)
  let fm = FileManager.default
  try? fm.createDirectory(at: outUrl.deletingLastPathComponent(), withIntermediateDirectories: true)
  if fm.fileExists(atPath: out) {
    try? fm.removeItem(atPath: out)
  }
  do {
    let writer = try AVAssetWriter(outputURL: outUrl, fileType: .mp4)
    let settings: [String: Any] = [
      AVVideoCodecKey: AVVideoCodecType.h264,
      AVVideoWidthKey: width,
      AVVideoHeightKey: height,
    ]
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
    input.expectsMediaDataInRealTime = false
    let attributes: [String: Any] = [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
      kCVPixelBufferWidthKey as String: width,
      kCVPixelBufferHeightKey as String: height,
    ]
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: attributes)
    guard writer.canAdd(input) else {
      fail("composite failed: cannot add video input", code: 1)
    }
    writer.add(input)
    guard writer.startWriting() else {
      fail("composite failed: \(writer.error?.localizedDescription ?? "cannot start writer")", code: 1)
    }
    writer.startSession(atSourceTime: .zero)

    let colorSpace = CGColorSpaceCreateDeviceRGB()
    var written: [CompositeFrame] = []
    for frame in frames {
      guard let image = NSImage(contentsOf: frame.url),
            let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { continue }
      while !input.isReadyForMoreMediaData {
        RunLoop.current.run(until: Date().addingTimeInterval(0.002))
      }
      guard let pool = adaptor.pixelBufferPool else {
        fail("composite failed: no pixel buffer pool", code: 1)
      }
      var pixelBuffer: CVPixelBuffer?
      let status = CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &pixelBuffer)
      guard status == kCVReturnSuccess, let buffer = pixelBuffer else {
        fail("composite failed: cannot allocate pixel buffer", code: 1)
      }
      CVPixelBufferLockBaseAddress(buffer, [])
      if let base = CVPixelBufferGetBaseAddress(buffer) {
        let bytesPerRow = CVPixelBufferGetBytesPerRow(buffer)
        let context = CGContext(
          data: base,
          width: width,
          height: height,
          bitsPerComponent: 8,
          bytesPerRow: bytesPerRow,
          space: colorSpace,
          bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue
        )
        context?.setFillColor(CGColor(red: 0.08, green: 0.08, blue: 0.1, alpha: 1))
        context?.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context?.draw(cgImage, in: CGRect(x: 0, y: 0, width: width, height: height))
      }
      CVPixelBufferUnlockBaseAddress(buffer, [])
      let time = CMTime(value: Int64(written.count), timescale: 1)
      if !adaptor.append(buffer, withPresentationTime: time) {
        fail("composite failed: \(writer.error?.localizedDescription ?? "append failed")", code: 1)
      }
      written.append(frame)
    }
    if written.isEmpty {
      fail("composite failed: no readable frames", code: 1)
    }
    input.markAsFinished()
    let semaphore = DispatchSemaphore(value: 0)
    writer.finishWriting {
      semaphore.signal()
    }
    semaphore.wait()
    guard writer.status == .completed else {
      fail("composite failed: \(writer.error?.localizedDescription ?? "writer status \(writer.status.rawValue)")", code: 1)
    }
    emitJSON([
      "frames": written.count,
      "frameTimestampsMs": written.map { $0.timestampMs },
      "durationSec": Double(written.count),
      "out": out,
    ])
  } catch {
    fail("composite failed: \(error.localizedDescription)", code: 1)
  }
}

func runRequestScreen(dryRun: Bool) {
  if dryRun {
    emitJSON(["dryRun": true, "mode": "request-screen", "wouldPrompt": true])
    return
  }
  #if os(macOS)
  let granted = CGRequestScreenCaptureAccess()
  exit(granted ? 0 : 1)
  #else
  exit(0)
  #endif
}

let parsed = parseArgs(Array(CommandLine.arguments.dropFirst()))

switch parsed.command {
case "installed-apps":
  emitJSON(installedApps())
case "list-apps":
  emitJSON(listApps())
case "shield":
  let ownBundle = (Bundle.main.bundleIdentifier ?? "").lowercased()
  var exempt = systemExemptBundleIds
  for id in parsed.exempt { exempt.insert(id) }
  if !ownBundle.isEmpty { exempt.insert(ownBundle) }
  let runner = ShieldRunner(
    apps: Set(parsed.apps),
    allow: Set(parsed.allow),
    allowSpecified: parsed.allowSpecified,
    blockAll: parsed.blockAll,
    exempt: exempt,
    dryRun: parsed.dryRun
  )
  runner.run()
case "watch":
  let runner = WatchRunner(apps: Set(parsed.apps), dryRun: parsed.dryRun)
  runner.run()
case "screenshots":
  guard let dir = parsed.screenshotsDir, !dir.isEmpty else {
    fail("--screenshots requires a directory")
  }
  let rules: PrivacyRules
  if let rulesPath = parsed.privacyRulesPath {
    guard let loaded = loadPrivacyRules(at: rulesPath) else {
      fail("failed to load privacy rules at \(rulesPath)")
    }
    rules = loaded
  } else {
    rules = PrivacyRules()
  }
  let runner = Screenshotter(dir: dir, rules: rules, rulesPath: parsed.privacyRulesPath, dryRun: parsed.dryRun)
  runner.run()
case "composite":
  guard let dir = parsed.compositeDir, !dir.isEmpty, let out = parsed.compositeOut, !out.isEmpty else {
    fail("composite requires --dir and --out")
  }
  runComposite(dir: dir, out: out, dryRun: parsed.dryRun)
case "request-screen":
  runRequestScreen(dryRun: parsed.dryRun)
case "--version", "-v":
  stdoutLine("sffocuswatch \(helperVersion)")
case "":
  fail(usage())
default:
  fail("unknown command \"\(parsed.command)\"\n" + usage())
}
