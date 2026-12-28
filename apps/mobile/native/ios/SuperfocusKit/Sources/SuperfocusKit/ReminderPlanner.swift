import Foundation

public enum ReminderPlanner {
    public static let maxScheduled = 60

    private struct Rule {
        let frequency: String
        let interval: Int
        let weekdays: Set<Int>?
    }

    public static func formatMinutes(_ minutes: Int, clock24: Bool) -> String {
        let total = ((Int((Double(minutes)).rounded()) % 1440) + 1440) % 1440
        let hours = total / 60
        let mins = total % 60
        if clock24 {
            return String(format: "%02d:%02d", hours, mins)
        }
        let suffix = hours < 12 ? "AM" : "PM"
        let hour12 = hours % 12 == 0 ? 12 : hours % 12
        return String(format: "%d:%02d %@", hour12, mins, suffix)
    }

    public static func leadCopy(_ leadSeconds: Int) -> String {
        if leadSeconds <= 0 { return "Starts now" }
        if leadSeconds % 60 == 0 {
            let minutes = leadSeconds / 60
            return "Starts in \(minutes) \(minutes == 1 ? "minute" : "minutes")"
        }
        return "Starts in \(leadSeconds) seconds"
    }

    public static func body(leadSeconds: Int, startMinutes: Int, clock24: Bool) -> String {
        "\(leadCopy(leadSeconds)) · \(formatMinutes(startMinutes, clock24: clock24))"
    }

    public static func snoozeBody(startMinutes: Int, clock24: Bool, startMs: Double, nowMs: Double, hideDetails: Bool = false) -> String {
        if hideDetails { return "Snoozed 5 minutes. Tap to focus." }
        let prefix = nowMs < startMs ? "starts " : "started "
        return "Snoozed 5 minutes · \(prefix)\(formatMinutes(startMinutes, clock24: clock24))"
    }

    public static func isInQuietHours(atMs: Double, quietHours: MobileQuietHours?, timeZone: TimeZone) -> Bool {
        guard let quietHours, quietHours.enabled else { return false }
        let start = ((quietHours.startMinutes % 1440) + 1440) % 1440
        let end = ((quietHours.endMinutes % 1440) + 1440) % 1440
        if start == end { return false }
        let date = Date(timeIntervalSince1970: atMs / 1000)
        let components = calendar(timeZone: timeZone).dateComponents([.hour, .minute], from: date)
        let minutes = (components.hour ?? 0) * 60 + (components.minute ?? 0)
        if start < end { return minutes >= start && minutes < end }
        return minutes >= start || minutes < end
    }

    private static func calendar(timeZone: TimeZone) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        return calendar
    }

    private static func parseDateKey(_ key: String, timeZone: TimeZone) -> Date? {
        let parts = key.split(separator: "-")
        guard parts.count == 3,
              let year = Int(parts[0]),
              let month = Int(parts[1]),
              let day = Int(parts[2]) else { return nil }
        var components = DateComponents()
        components.year = year
        components.month = month
        components.day = day
        components.hour = 0
        components.minute = 0
        components.second = 0
        return calendar(timeZone: timeZone).date(from: components)
    }

    private static func dateKey(_ date: Date, timeZone: TimeZone) -> String {
        let components = calendar(timeZone: timeZone).dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", components.year ?? 0, components.month ?? 0, components.day ?? 0)
    }

    public static func atMs(occurrenceDate: String, startMinutes: Int, leadSeconds: Int, timeZone: TimeZone) -> Double? {
        let parts = occurrenceDate.split(separator: "-")
        guard parts.count == 3,
              let year = Int(parts[0]),
              let month = Int(parts[1]),
              let day = Int(parts[2]) else { return nil }
        let minutes = max(0, startMinutes)
        var components = DateComponents()
        components.year = year
        components.month = month
        components.day = day
        components.hour = minutes / 60
        components.minute = minutes % 60
        components.second = 0
        guard let date = calendar(timeZone: timeZone).date(from: components) else { return nil }
        return date.timeIntervalSince1970 * 1000 - Double(max(0, leadSeconds)) * 1000
    }

    private static func parseRecurrence(_ rule: String?) -> Rule? {
        guard let rule else { return nil }
        let trimmed = rule.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return nil }
        switch trimmed.lowercased() {
        case "daily":
            return Rule(frequency: "daily", interval: 1, weekdays: nil)
        case "weekly":
            return Rule(frequency: "weekly", interval: 1, weekdays: nil)
        case "weekdays":
            return Rule(frequency: "weekly", interval: 1, weekdays: [1, 2, 3, 4, 5])
        case "weekends":
            return Rule(frequency: "weekly", interval: 1, weekdays: [0, 6])
        default:
            break
        }
        var parts: [String: String] = [:]
        for chunk in trimmed.split(separator: ";") {
            let pair = chunk.split(separator: "=")
            if pair.count == 2 {
                parts[String(pair[0]).trimmingCharacters(in: .whitespaces).uppercased()] =
                    String(pair[1]).trimmingCharacters(in: .whitespaces).uppercased()
            }
        }
        guard let frequency = parts["FREQ"], frequency == "DAILY" || frequency == "WEEKLY" else { return nil }
        var interval = 1
        if let raw = parts["INTERVAL"], let parsed = Int(raw), parsed >= 1 {
            interval = parsed
        }
        var weekdays: Set<Int>?
        if let byDay = parts["BYDAY"] {
            let codes: [String: Int] = ["SU": 0, "MO": 1, "TU": 2, "WE": 3, "TH": 4, "FR": 5, "SA": 6]
            var parsed = Set<Int>()
            for code in byDay.split(separator: ",") {
                if let day = codes[String(code).trimmingCharacters(in: .whitespaces)] {
                    parsed.insert(day)
                }
            }
            if !parsed.isEmpty { weekdays = parsed }
        }
        return Rule(frequency: frequency == "DAILY" ? "daily" : "weekly", interval: interval, weekdays: weekdays)
    }

    private static func weekdayIndex(_ date: Date, timeZone: TimeZone) -> Int {
        calendar(timeZone: timeZone).component(.weekday, from: date) - 1
    }

    private static func startOfWeek(_ date: Date, timeZone: TimeZone) -> Date {
        let cal = calendar(timeZone: timeZone)
        let index = weekdayIndex(date, timeZone: timeZone)
        let offset = index == 0 ? 6 : index - 1
        return cal.date(byAdding: .day, value: -offset, to: cal.startOfDay(for: date)) ?? date
    }

    private static func matches(_ rule: Rule, date: Date, seriesStart: Date, timeZone: TimeZone) -> Bool {
        let cal = calendar(timeZone: timeZone)
        let day = cal.startOfDay(for: date)
        let start = cal.startOfDay(for: seriesStart)
        if day < start { return false }
        let diffDays = cal.dateComponents([.day], from: start, to: day).day ?? 0
        if rule.frequency == "daily" {
            return diffDays % rule.interval == 0
        }
        let weekday = weekdayIndex(day, timeZone: timeZone)
        if let weekdays = rule.weekdays {
            if !weekdays.contains(weekday) { return false }
        } else if weekday != weekdayIndex(start, timeZone: timeZone) {
            return false
        }
        if rule.interval == 1 { return true }
        let weeks = cal.dateComponents([.day], from: startOfWeek(start, timeZone: timeZone), to: startOfWeek(day, timeZone: timeZone)).day ?? 0
        return (weeks / 7) % rule.interval == 0
    }

    public static func nextOccurrenceDate(
        rule: String?,
        seriesStartKey: String,
        afterDate: String?,
        exceptions: Set<String>,
        timeZone: TimeZone
    ) -> String? {
        guard let parsed = parseRecurrence(rule),
              let seriesStart = parseDateKey(seriesStartKey, timeZone: timeZone) else { return nil }
        let cal = calendar(timeZone: timeZone)
        var cursor: Date
        if let afterDate, let after = parseDateKey(afterDate, timeZone: timeZone) {
            cursor = cal.date(byAdding: .day, value: 1, to: after) ?? after
        } else {
            cursor = seriesStart
        }
        if cursor < seriesStart { cursor = seriesStart }
        for _ in 0..<732 {
            let key = dateKey(cursor, timeZone: timeZone)
            if !exceptions.contains(key) && matches(parsed, date: cursor, seriesStart: seriesStart, timeZone: timeZone) {
                return key
            }
            guard let next = cal.date(byAdding: .day, value: 1, to: cursor) else { return nil }
            cursor = next
        }
        return nil
    }

    public static func nextFutureOccurrenceDate(
        rule: String?,
        seriesStartKey: String,
        afterDate: String?,
        exceptions: Set<String>,
        startMinutes: Int,
        leadSeconds: Int,
        timeZone: TimeZone,
        nowMs: Double
    ) -> String? {
        var cursor = afterDate
        for _ in 0..<400 {
            guard let next = nextOccurrenceDate(rule: rule, seriesStartKey: seriesStartKey, afterDate: cursor, exceptions: exceptions, timeZone: timeZone) else {
                return nil
            }
            if let at = atMs(occurrenceDate: next, startMinutes: startMinutes, leadSeconds: leadSeconds, timeZone: timeZone), at > nowMs {
                return next
            }
            cursor = next
        }
        return nil
    }

    public static func plan(
        reminders: [MobileReminder],
        now: Date,
        timeZone: TimeZone,
        hideDetails: Bool,
        quietHours: MobileQuietHours? = nil,
        limit: Int = maxScheduled
    ) -> [PlannedReminder] {
        let nowMs = now.timeIntervalSince1970 * 1000
        var seen = Set<String>()
        var planned: [PlannedReminder] = []
        for reminder in reminders {
            var id = reminder.id
            var occurrenceDate = reminder.occurrenceDate
            var at = atMs(occurrenceDate: occurrenceDate, startMinutes: reminder.startMinutes, leadSeconds: reminder.leadSeconds, timeZone: timeZone) ?? reminder.atMs
            let recurrence = reminder.recurrence?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if at <= nowMs && !recurrence.isEmpty {
                if let nextDate = nextFutureOccurrenceDate(
                    rule: recurrence,
                    seriesStartKey: reminder.seriesStartDate,
                    afterDate: occurrenceDate,
                    exceptions: Set(reminder.recurrenceExceptions),
                    startMinutes: reminder.startMinutes,
                    leadSeconds: reminder.leadSeconds,
                    timeZone: timeZone,
                    nowMs: nowMs
                ) {
                    occurrenceDate = nextDate
                    at = atMs(occurrenceDate: nextDate, startMinutes: reminder.startMinutes, leadSeconds: reminder.leadSeconds, timeZone: timeZone) ?? 0
                    if !reminder.blockId.isEmpty { id = "\(reminder.blockId):\(nextDate)" }
                }
            }
            if at <= nowMs { continue }
            if isInQuietHours(atMs: at, quietHours: quietHours, timeZone: timeZone) { continue }
            if seen.contains(id) { continue }
            seen.insert(id)
            let start = atMs(occurrenceDate: occurrenceDate, startMinutes: reminder.startMinutes, leadSeconds: 0, timeZone: timeZone) ?? reminder.startMs
            let title = hideDetails ? "Superfocus" : reminder.title
            let bodyText = hideDetails
                ? "\(leadCopy(reminder.leadSeconds)). Tap to focus."
                : body(leadSeconds: reminder.leadSeconds, startMinutes: reminder.startMinutes, clock24: reminder.clock24)
            planned.append(
                PlannedReminder(
                    id: id,
                    blockId: reminder.blockId,
                    occurrenceDate: occurrenceDate,
                    title: title,
                    body: bodyText,
                    atMs: at,
                    startMs: start,
                    startMinutes: reminder.startMinutes,
                    leadSeconds: reminder.leadSeconds,
                    clock24: reminder.clock24,
                    recurrence: reminder.recurrence,
                    recurrenceExceptions: reminder.recurrenceExceptions,
                    seriesStartDate: reminder.seriesStartDate
                )
            )
        }
        planned.sort { $0.atMs == $1.atMs ? $0.id < $1.id : $0.atMs < $1.atMs }
        return Array(planned.prefix(limit))
    }
}
