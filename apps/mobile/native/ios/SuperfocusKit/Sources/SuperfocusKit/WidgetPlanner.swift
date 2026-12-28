import Foundation

public enum WidgetDisplayState: Equatable {
    case disabled
    case stale
    case ready(snapshot: WidgetSnapshot, next: WidgetScheduleItem?)
}

public enum WidgetPlanner {
    public static func dateKey(_ date: Date, timeZone: TimeZone = .current) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let components = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", components.year ?? 0, components.month ?? 0, components.day ?? 0)
    }

    public static func minutes(_ date: Date, timeZone: TimeZone = .current) -> Int {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let components = calendar.dateComponents([.hour, .minute], from: date)
        return (components.hour ?? 0) * 60 + (components.minute ?? 0)
    }

    public static func resolve(_ snapshot: WidgetSnapshot?, now: Date, timeZone: TimeZone = .current) -> WidgetDisplayState {
        guard let snapshot else { return .stale }
        if !snapshot.enabled { return .disabled }
        if snapshot.todayKey != dateKey(now, timeZone: timeZone) { return .stale }
        let nowMinutes = minutes(now, timeZone: timeZone)
        let next = snapshot.schedule.items.first { !$0.completed && $0.endMinutes > nowMinutes }
            ?? snapshot.schedule.next.flatMap { !$0.completed && $0.endMinutes > nowMinutes ? $0 : nil }
        return .ready(snapshot: snapshot, next: next)
    }

    public static func nextRefreshDate(_ snapshot: WidgetSnapshot?, now: Date, timeZone: TimeZone = .current) -> Date {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let startOfDay = calendar.startOfDay(for: now)
        let tomorrow = calendar.date(byAdding: .day, value: 1, to: startOfDay) ?? now.addingTimeInterval(6 * 3600)
        let fallback = tomorrow.addingTimeInterval(1)
        guard let snapshot, snapshot.enabled, snapshot.todayKey == dateKey(now, timeZone: timeZone) else {
            return fallback
        }
        let nowMinutes = minutes(now, timeZone: timeZone)
        var candidates: [Int] = []
        for item in snapshot.schedule.items where !item.completed {
            if item.startMinutes > nowMinutes { candidates.append(item.startMinutes) }
            if item.endMinutes > nowMinutes { candidates.append(item.endMinutes) }
        }
        guard let nextMinutes = candidates.min() else { return fallback }
        guard let boundary = calendar.date(byAdding: .minute, value: nextMinutes, to: startOfDay) else { return fallback }
        let candidate = boundary.addingTimeInterval(1)
        return candidate > now ? candidate : fallback
    }

    public static func scheduleTargetURL(_ next: WidgetScheduleItem?) -> URL {
        guard let next, !next.blockId.isEmpty else {
            return URL(string: "superfocus://calendar")!
        }
        let encoded = next.blockId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? next.blockId
        if next.occurrenceDate.isEmpty {
            return URL(string: "superfocus://block/\(encoded)") ?? URL(string: "superfocus://calendar")!
        }
        return URL(string: "superfocus://block/\(encoded)?date=\(next.occurrenceDate)") ?? URL(string: "superfocus://calendar")!
    }

    public static func formatFocusedMinutes(_ minutes: Int) -> String {
        let rounded = max(0, minutes)
        let hours = rounded / 60
        let mins = rounded % 60
        if hours == 0 { return "\(mins)m" }
        if mins == 0 { return "\(hours)h" }
        return "\(hours)h \(mins)m"
    }

    public static func habitCheckURL(_ habitId: String) -> URL? {
        let encoded = habitId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? habitId
        return URL(string: "superfocus://habit/\(encoded)")
    }

    public static func habitURL(_ habitId: String) -> URL? {
        let encoded = habitId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? habitId
        return URL(string: "superfocus://task/\(encoded)")
    }
}
