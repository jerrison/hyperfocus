import AppIntents
import Foundation
import SuperfocusKit

extension Notification.Name {
    static let superfocusIntentPending = Notification.Name("superfocusIntentPending")
}

enum SuperfocusIntentWriter {
    static func write(_ intent: PendingIntent) {
        SuperfocusStore.shared.setPendingIntent(intent)
        NotificationCenter.default.post(name: .superfocusIntentPending, object: nil)
    }

    static func open(_ path: String) {
        write(PendingIntent(action: "openUrl", url: "superfocus://\(path)"))
    }
}

struct AddTaskIntent: AppIntent {
    static var title: LocalizedStringResource = "Add a task"
    static var description = IntentDescription("Open Superfocus quick add to capture a task.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        SuperfocusIntentWriter.open("quick-add")
        return .result()
    }
}

struct BrainDumpIntent: AppIntent {
    static var title: LocalizedStringResource = "Brain dump"
    static var description = IntentDescription("Open Superfocus brain dump to clear your head.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        SuperfocusIntentWriter.open("braindump")
        return .result()
    }
}

struct StartFocusIntent: AppIntent {
    static var title: LocalizedStringResource = "Start focus"
    static var description = IntentDescription("Open Superfocus to start a focus session.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        SuperfocusIntentWriter.open("focus")
        return .result()
    }
}

struct CoachIntent: AppIntent {
    static var title: LocalizedStringResource = "Coach"
    static var description = IntentDescription("Open Superfocus coach to talk through your week.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        SuperfocusIntentWriter.open("coach")
        return .result()
    }
}

struct PauseFocusIntent: AppIntent {
    static var title: LocalizedStringResource = "Pause focus"
    static var description = IntentDescription("Pause the active Superfocus session.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        SuperfocusIntentWriter.write(PendingIntent(action: "pauseFocus"))
        return .result()
    }
}

struct EndFocusIntent: AppIntent {
    static var title: LocalizedStringResource = "End focus"
    static var description = IntentDescription("End the active Superfocus session.")
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        SuperfocusIntentWriter.write(PendingIntent(action: "endFocus"))
        return .result()
    }
}
