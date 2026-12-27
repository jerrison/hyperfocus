import AppKit
import Foundation

// sffocuswatch — the Superfocus Clone macOS helper.
// Subcommands: installed-apps, list-apps, shield --apps <csv> [--allow <csv>] [--block-all], watch --apps <csv>
// Every subcommand accepts --dry-run, which prints what it would do and exits without touching any app.

let helperVersion = "1.0.0"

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
case "--version", "-v":
  stdoutLine("sffocuswatch \(helperVersion)")
case "":
  fail(usage())
default:
  fail("unknown command \"\(parsed.command)\"\n" + usage())
}
