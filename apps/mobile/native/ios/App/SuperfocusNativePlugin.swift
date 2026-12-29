import Foundation
import UIKit
import WebKit
import Capacitor
import SuperfocusKit
import AVFoundation
import Speech
import UserNotifications
import WidgetKit

@objc(SuperfocusNativePlugin)
public class SuperfocusNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SuperfocusNativePlugin"
    public let jsName = "SuperfocusNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getInstalledApps", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getBlockingSelection", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "presentAppPicker", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearBlockingSelection", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setBlockingConfig", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateWidgets", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateLiveActivity", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scheduleReminders", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scheduleReportNotifications", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getLaunchIntent", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "vibrate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "exitApp", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getAppInfo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSystemBars", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveExportFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "recognizeText", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "speechAvailable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startSpeech", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopSpeech", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getDebugState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "debugBack", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "debugOpenUrl", returnType: CAPPluginReturnPromise),
    ]

    private static weak var activeInstance: SuperfocusNativePlugin?
    private var e2eRunner: E2ERunner?

    public static func dispatchIntent() {
        DispatchQueue.main.async {
            activeInstance?.notifyListeners("intent", data: [:])
        }
    }

    public static func dispatchBack() {
        DispatchQueue.main.async {
            activeInstance?.notifyListeners("backButton", data: [:])
        }
    }

    @objc override public func load() {
        SuperfocusNativePlugin.activeInstance = self
        NotificationController.registerCategories()
        LiveActivityController.shared.reconcile()
        if ProcessInfo.processInfo.arguments.contains("--e2e") || ProcessInfo.processInfo.environment["SUPERFOCUS_E2E"] == "1" {
            UNUserNotificationCenter.current().requestAuthorization(options: [.provisional]) { _, _ in }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                guard let self, let webView = self.bridge?.webView else { return }
                let runner = E2ERunner(webView: webView)
                self.e2eRunner = runner
                runner.start()
            }
        }
    }

    @objc func getStatus(_ call: CAPPluginCall) {
        buildStatus { payload in
            call.resolve(payload)
        }
    }

    private func buildStatus(completion: @escaping ([String: Any]) -> Void) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            let notifications = settings.authorizationStatus == .authorized
                || settings.authorizationStatus == .provisional
                || settings.authorizationStatus == .ephemeral
            let microphone = AVAudioApplication.shared.recordPermission == .granted
            let screenTime = ScreenTimeController.shared.status()
            let payload: [String: Any] = [
                "accessibility": false,
                "overlay": false,
                "notifications": notifications,
                "exactAlarm": true,
                "microphone": microphone,
                "camera": false,
                "batteryUnrestricted": true,
                "screenTime": screenTime.authorized,
                "screenTimeAvailable": screenTime.available,
            ]
            DispatchQueue.main.async {
                completion(payload)
            }
        }
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(url, options: [:]) { _ in
                    call.resolve()
                }
            } else {
                call.resolve()
            }
        }
    }

    @objc override public func requestPermissions(_ call: CAPPluginCall) {
        let wantsNotifications = call.getBool("notifications", false)
        let wantsMicrophone = call.getBool("microphone", false)
        let wantsScreenTime = call.getBool("screenTime", false)
        let group = DispatchGroup()
        if wantsNotifications {
            group.enter()
            UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in
                group.leave()
            }
        }
        if wantsMicrophone {
            group.enter()
            SpeechController.requestPermissions { group.leave() }
        }
        if wantsScreenTime {
            group.enter()
            ScreenTimeController.shared.requestAuthorization { group.leave() }
        }
        group.notify(queue: .main) { [weak self] in
            self?.buildStatus { payload in
                call.resolve(payload)
            }
        }
    }

    @objc func getInstalledApps(_ call: CAPPluginCall) {
        call.resolve(["apps": []])
    }

    @objc func getBlockingSelection(_ call: CAPPluginCall) {
        let counts = ScreenTimeController.shared.selectionCounts()
        call.resolve(selectionPayload(counts))
    }

    @objc func presentAppPicker(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else {
                call.resolve(self.selectionPayload(ScreenTimeController.shared.selectionCounts()))
                return
            }
            ScreenTimeController.shared.presentPicker(from: presenter) { counts in
                call.resolve(self.selectionPayload(counts))
            }
        }
    }

    @objc func clearBlockingSelection(_ call: CAPPluginCall) {
        _ = ScreenTimeController.shared.clearSelection()
        call.resolve()
    }

    private func selectionPayload(_ counts: BlockingSelectionCounts) -> [String: Any] {
        [
            "apps": counts.apps,
            "categories": counts.categories,
            "webDomains": counts.webDomains,
            "available": counts.available,
            "authorized": counts.authorized,
        ]
    }

    @objc func setBlockingConfig(_ call: CAPPluginCall) {
        do {
            let data = try JSONSerialization.data(withJSONObject: call.options)
            let config = try JSONDecoder().decode(BlockingConfig.self, from: data)
            SuperfocusStore.shared.saveBlockingConfig(config)
            ScreenTimeController.shared.applyShields()
            call.resolve()
        } catch {
            call.reject("Invalid blocking config", "INVALID_CONFIG")
        }
    }

    @objc func updateWidgets(_ call: CAPPluginCall) {
        guard let snapshot = call.getObject("snapshot") else {
            call.reject("Missing snapshot", "INVALID_SNAPSHOT")
            return
        }
        do {
            let data = try JSONSerialization.data(withJSONObject: snapshot)
            let decoded = try JSONDecoder().decode(WidgetSnapshot.self, from: data)
            SuperfocusStore.shared.saveWidgetSnapshot(decoded)
            WidgetCenter.shared.reloadAllTimelines()
            call.resolve()
        } catch {
            call.reject("Invalid snapshot", "INVALID_SNAPSHOT")
        }
    }

    @objc func updateLiveActivity(_ call: CAPPluginCall) {
        do {
            let data = try JSONSerialization.data(withJSONObject: call.options)
            let state = try JSONDecoder().decode(LiveActivityState.self, from: data)
            SuperfocusStore.shared.saveLiveActivityState(state)
            LiveActivityController.shared.update(state)
            call.resolve()
        } catch {
            call.reject("Invalid live activity state", "INVALID_STATE")
        }
    }

    @objc func scheduleReminders(_ call: CAPPluginCall) {
        guard let rawReminders = call.options["reminders"] else {
            call.reject("Missing reminders", "INVALID_REMINDERS")
            return
        }
        do {
            let data = try JSONSerialization.data(withJSONObject: rawReminders)
            let reminders = try JSONDecoder().decode([MobileReminder].self, from: data)
            if let blockIds = call.getArray("blockIds", String.self) {
                SuperfocusStore.shared.saveActiveBlockIds(blockIds)
            }
            let hideDetails = call.getBool("hideDetails", true)
            SuperfocusStore.shared.saveHideDetails(hideDetails)
            var quietHours: MobileQuietHours?
            if let rawQuietHours = call.options["quietHours"], !(rawQuietHours is NSNull) {
                let data = try JSONSerialization.data(withJSONObject: rawQuietHours)
                quietHours = try JSONDecoder().decode(MobileQuietHours.self, from: data)
            }
            if let quietHours {
                SuperfocusStore.shared.saveQuietHours(quietHours)
            }
            SuperfocusStore.shared.saveReminders(reminders)
            NotificationController.reschedule(
                reminders: reminders,
                hideDetails: hideDetails,
                quietHours: quietHours ?? SuperfocusStore.shared.quietHours()
            )
            call.resolve()
        } catch {
            call.reject("Invalid reminders", "INVALID_REMINDERS")
        }
    }

    @objc func scheduleReportNotifications(_ call: CAPPluginCall) {
        guard let rawNotifications = call.options["notifications"] else {
            call.reject("Missing notifications", "INVALID_NOTIFICATIONS")
            return
        }
        do {
            let data = try JSONSerialization.data(withJSONObject: rawNotifications)
            let notifications = try JSONDecoder().decode([MobileReportNotification].self, from: data)
            NotificationController.scheduleReportNotifications(notifications)
            call.resolve()
        } catch {
            call.reject("Invalid notifications", "INVALID_NOTIFICATIONS")
        }
    }

    @objc func getLaunchIntent(_ call: CAPPluginCall) {
        guard let intent = SuperfocusStore.shared.consumePendingIntent() else {
            call.resolve()
            return
        }
        if let data = try? JSONEncoder().encode(intent),
           let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            call.resolve(object)
        } else {
            call.resolve()
        }
    }

    @objc func vibrate(_ call: CAPPluginCall) {
        let ms = call.getInt("ms", 20)
        DispatchQueue.main.async {
            let style: UIImpactFeedbackGenerator.FeedbackStyle = ms <= 10 ? .light : (ms <= 20 ? .medium : .heavy)
            let generator = UIImpactFeedbackGenerator(style: style)
            generator.prepare()
            generator.impactOccurred()
            call.resolve()
        }
    }

    @objc func exitApp(_ call: CAPPluginCall) {
        call.resolve()
    }

    @objc func getAppInfo(_ call: CAPPluginCall) {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0"
        call.resolve([
            "versionName": version,
            "versionCode": Int(build) ?? 0,
        ])
    }

    @objc func setSystemBars(_ call: CAPPluginCall) {
        let dark = call.getBool("dark", false)
        DispatchQueue.main.async {
            if let controller = self.bridge?.viewController as? CAPBridgeViewController {
                controller.setStatusBarStyle(dark ? .lightContent : .darkContent)
                controller.setNeedsStatusBarAppearanceUpdate()
            }
            call.resolve()
        }
    }

    @objc func saveExportFile(_ call: CAPPluginCall) {
        let fileName = call.getString("fileName", "superfocus-data.json")
        let content = call.getString("content", "")
        do {
            let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            let directory = documents.appendingPathComponent("Superfocus", isDirectory: true)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let file = directory.appendingPathComponent(fileName)
            try content.write(to: file, atomically: true, encoding: .utf8)
            call.resolve(["path": "On My iPhone › Superfocus Clone › Superfocus › \(fileName)"])
        } catch {
            call.reject("Could not save export", "EXPORT_FAILED")
        }
    }

    @objc func recognizeText(_ call: CAPPluginCall) {
        guard let dataUrl = call.getString("dataUrl") else {
            call.reject("No image to read.", "INVALID_IMAGE")
            return
        }
        TextRecognitionController.shared.recognize(dataUrl: dataUrl) { result in
            switch result {
            case .success(let text):
                call.resolve(["text": text, "available": true])
            case .failure(let error):
                if case TextRecognitionError.invalidImage = error {
                    call.reject("No image to read.", "INVALID_IMAGE")
                } else {
                    call.reject("Could not read text from that image.", "OCR_FAILED", error)
                }
            }
        }
    }

    @objc func speechAvailable(_ call: CAPPluginCall) {
        call.resolve(["available": SpeechController.shared.isAvailable()])
    }

    @objc func startSpeech(_ call: CAPPluginCall) {
        let language = call.getString("language", "auto")
        DispatchQueue.main.async {
            SpeechController.shared.start(
                language: language,
                onPartial: { [weak self] text in
                    self?.notifyListeners("speechPartial", data: ["text": text, "isFinal": false])
                },
                onFinal: { [weak self] text in
                    self?.notifyListeners("speechResult", data: ["text": text, "isFinal": true])
                },
                onError: { [weak self] message in
                    self?.notifyListeners("speechError", data: ["message": message])
                },
                onEnd: { [weak self] in
                    self?.notifyListeners("speechEnd", data: [:])
                }
            )
            call.resolve()
        }
    }

    @objc func stopSpeech(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            SpeechController.shared.stop()
            call.resolve()
        }
    }

    @objc func getDebugState(_ call: CAPPluginCall) {
        let store = SuperfocusStore.shared
        let screenTime = ScreenTimeController.shared.status()
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let exportDirectory = documents.appendingPathComponent("Superfocus", isDirectory: true)
        let exports = (try? FileManager.default.contentsOfDirectory(atPath: exportDirectory.path)) ?? []
        var payload: [String: Any] = [
            "liveActivityActive": LiveActivityController.shared.activeCount > 0,
            "liveActivityCount": LiveActivityController.shared.activeCount,
            "liveActivitiesEnabled": LiveActivityController.shared.activitiesEnabled,
            "liveActivityStatus": store.liveActivityState()?.status ?? "idle",
            "liveActivityPaused": store.liveActivityState()?.paused ?? false,
            "liveActivityTitle": store.liveActivityState()?.title ?? "",
            "widgetSnapshot": store.widgetSnapshot() != nil,
            "widgetEnabled": store.widgetSnapshot()?.enabled ?? false,
            "widgetNextTitle": store.widgetSnapshot()?.schedule.next?.title ?? NSNull(),
            "widgetHabitCount": store.widgetSnapshot()?.habits.count ?? 0,
            "widgetHabitGridDays": store.widgetSnapshot()?.habitGrid.days.count ?? 0,
            "screenTimeAvailable": screenTime.available,
            "screenTimeAuthorized": screenTime.authorized,
            "screenTimeSelection": selectionPayload(ScreenTimeController.shared.selectionCounts()),
            "exportFiles": exports,
            "hideDetails": store.hideDetails(),
            "activeBlockIds": store.activeBlockIds() ?? [],
            "pendingIntent": store.pendingIntent() != nil,
        ]
        if let config = store.blockingConfig(),
           let data = try? JSONEncoder().encode(config),
           let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            payload["blockingConfig"] = object
        } else {
            payload["blockingConfig"] = NSNull()
        }
        UNUserNotificationCenter.current().getPendingNotificationRequests { requests in
            let reminders = requests.filter { $0.identifier.hasPrefix(NotificationController.reminderPrefix) }
            let snoozes = requests.filter { $0.identifier.hasPrefix(NotificationController.snoozePrefix) }
            var result = payload
            result["pendingNotifications"] = reminders.count
            result["pendingSnoozes"] = snoozes.count
            result["pendingReminderTitles"] = reminders.map { $0.content.title }
            result["pendingReminderBodies"] = reminders.map { $0.content.body }
            result["pendingReminderInterruptionLevels"] = reminders.map { request -> String in
                switch request.content.interruptionLevel {
                case .timeSensitive: return "timeSensitive"
                case .critical: return "critical"
                case .passive: return "passive"
                default: return "active"
                }
            }
            result["pendingReminders"] = reminders.map { request -> [String: Any] in
                let level: String
                switch request.content.interruptionLevel {
                case .timeSensitive: level = "timeSensitive"
                case .critical: level = "critical"
                case .passive: level = "passive"
                default: level = "active"
                }
                return [
                    "id": request.identifier,
                    "title": request.content.title,
                    "body": request.content.body,
                    "level": level,
                ]
            }
            DispatchQueue.main.async {
                call.resolve(result)
            }
        }
    }

    @objc func debugBack(_ call: CAPPluginCall) {
        SuperfocusNativePlugin.dispatchBack()
        call.resolve()
    }

    @objc func debugOpenUrl(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), let url = URL(string: raw) else {
            call.reject("Invalid URL", "INVALID_URL")
            return
        }
        SuperfocusDeepLinks.handle(url)
        call.resolve()
    }
}
