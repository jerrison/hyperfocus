import Foundation

public struct ReportNotificationPlan: Equatable {
    public let toPost: [MobileReportNotification]
    public let toRemove: [String]
    public let delivered: Set<String>

    public init(toPost: [MobileReportNotification], toRemove: [String], delivered: Set<String>) {
        self.toPost = toPost
        self.toRemove = toRemove
        self.delivered = delivered
    }
}

public enum ReportNotificationPlanner {
    public static let identifierPrefix = "sf-report-"

    public static func identifier(for id: String) -> String {
        "\(identifierPrefix)\(id)"
    }

    public static func plan(notifications: [MobileReportNotification], delivered: Set<String>) -> ReportNotificationPlan {
        let keepIds = Set(notifications.map(\.id))
        let toRemove = delivered.subtracting(keepIds).map(identifier(for:)).sorted()
        let toPost = notifications.filter { !delivered.contains($0.id) }
        let nextDelivered = delivered.intersection(keepIds).union(toPost.map(\.id))
        return ReportNotificationPlan(toPost: toPost, toRemove: toRemove, delivered: nextDelivered)
    }
}
