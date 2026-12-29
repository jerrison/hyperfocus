import Foundation
import UserNotifications
import SuperfocusKit

enum NotificationController {
    static let reminderCategory = "SF_REMINDER"
    static let startFocusAction = "SF_START_FOCUS"
    static let snoozeAction = "SF_SNOOZE"
    static let dismissAction = "SF_DISMISS"
    static let reminderPrefix = "sf-reminder-"
    static let snoozePrefix = "sf-snooze-"
    static let reportThread = "superfocus-reports"

    private static let lock = NSLock()
    private static var generation = 0

    static func registerCategories() {
        let start = UNNotificationAction(identifier: startFocusAction, title: "Start focus", options: [.foreground])
        let snooze = UNNotificationAction(identifier: snoozeAction, title: "Snooze 5 min", options: [])
        let dismiss = UNNotificationAction(identifier: dismissAction, title: "Dismiss", options: [.destructive])
        let category = UNNotificationCategory(
            identifier: reminderCategory,
            actions: [start, snooze, dismiss],
            intentIdentifiers: [],
            options: []
        )
        UNUserNotificationCenter.current().setNotificationCategories([category])
    }

    static func rescheduleFromStore() {
        let store = SuperfocusStore.shared
        reschedule(reminders: store.reminders(), hideDetails: store.hideDetails(), quietHours: store.quietHours())
    }

    static func reschedule(reminders: [MobileReminder], hideDetails: Bool, quietHours: MobileQuietHours? = nil) {
        lock.lock()
        generation += 1
        let current = generation
        lock.unlock()
        let center = UNUserNotificationCenter.current()
        let activeBlockIds = SuperfocusStore.shared.activeBlockIds()
        center.getPendingNotificationRequests { pending in
            lock.lock()
            let stale = current != generation
            lock.unlock()
            if stale { return }
            let toRemove = pending.filter { request in
                if request.identifier.hasPrefix(reminderPrefix) { return true }
                if request.identifier.hasPrefix(snoozePrefix) {
                    if reminders.isEmpty { return true }
                    if let active = activeBlockIds,
                       let blockId = request.content.userInfo["blockId"] as? String,
                       !blockId.isEmpty,
                       !active.contains(blockId) {
                        return true
                    }
                    return false
                }
                return false
            }.map(\.identifier)
            if !toRemove.isEmpty {
                center.removePendingNotificationRequests(withIdentifiers: toRemove)
            }
            let planned = ReminderPlanner.plan(
                reminders: reminders,
                now: Date(),
                timeZone: .current,
                hideDetails: hideDetails,
                quietHours: quietHours
            )
            for item in planned {
                center.add(makeRequest(for: item, hideDetails: hideDetails), withCompletionHandler: nil)
            }
        }
    }

    static func scheduleReportNotifications(_ notifications: [MobileReportNotification]) {
        let center = UNUserNotificationCenter.current()
        let store = SuperfocusStore.shared
        let plan = ReportNotificationPlanner.plan(
            notifications: notifications,
            delivered: store.reportNotificationIds()
        )
        if !plan.toRemove.isEmpty {
            center.removeDeliveredNotifications(withIdentifiers: plan.toRemove)
            center.removePendingNotificationRequests(withIdentifiers: plan.toRemove)
        }
        for item in plan.toPost {
            let content = UNMutableNotificationContent()
            content.title = item.title
            content.body = item.body
            content.sound = .default
            content.threadIdentifier = reportThread
            content.userInfo = [
                "reportNotificationId": item.id,
                "reportId": item.reportId,
                "url": item.url,
            ]
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 1, repeats: false)
            let identifier = ReportNotificationPlanner.identifier(for: item.id)
            center.add(UNNotificationRequest(identifier: identifier, content: content, trigger: trigger), withCompletionHandler: nil)
        }
        store.saveReportNotificationIds(plan.delivered)
    }

    private static func makeRequest(for item: PlannedReminder, hideDetails: Bool) -> UNNotificationRequest {
        let content = UNMutableNotificationContent()
        content.title = item.title
        content.body = item.body
        content.sound = .default
        content.threadIdentifier = "superfocus-reminders"
        content.userInfo = [
            "reminderId": item.id,
            "blockId": item.blockId,
            "occurrenceDate": item.occurrenceDate,
            "startMinutes": item.startMinutes,
            "leadSeconds": item.leadSeconds,
            "clock24": item.clock24,
            "startMs": item.startMs,
            "recurrence": item.recurrence ?? "",
            "seriesStartDate": item.seriesStartDate,
        ]
        let seconds = max(1, (item.atMs - Date().timeIntervalSince1970 * 1000) / 1000)
        if seconds <= 3600, Entitlements.has("com.apple.developer.usernotifications.time-sensitive") {
            content.interruptionLevel = .timeSensitive
        }
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: seconds, repeats: false)
        return UNNotificationRequest(identifier: "\(reminderPrefix)\(item.id)", content: content, trigger: trigger)
    }

    static func scheduleSnooze(
        reminderId: String,
        blockId: String,
        occurrenceDate: String,
        title: String,
        startMinutes: Int,
        clock24: Bool,
        startMs: Double,
        hideDetails: Bool
    ) {
        let content = UNMutableNotificationContent()
        content.title = hideDetails ? "Superfocus" : title
        content.body = ReminderPlanner.snoozeBody(
            startMinutes: startMinutes,
            clock24: clock24,
            startMs: startMs,
            nowMs: Date().timeIntervalSince1970 * 1000,
            hideDetails: hideDetails
        )
        content.sound = .default
        content.threadIdentifier = "superfocus-reminders"
        content.userInfo = [
            "reminderId": reminderId,
            "blockId": blockId,
            "occurrenceDate": occurrenceDate,
            "startMinutes": startMinutes,
            "clock24": clock24,
            "startMs": startMs,
        ]
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 300, repeats: false)
        let identifier = "\(snoozePrefix)\(reminderId)-\(Int(Date().timeIntervalSince1970))"
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: identifier, content: content, trigger: trigger), withCompletionHandler: nil)
    }
}
