import Foundation

#if canImport(ActivityKit) && os(iOS)
import ActivityKit

public struct FocusActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        public var title: String
        public var goalColor: String?
        public var paused: Bool
        public var elapsedMs: Double
        public var chronometerBase: Double?
        public var status: String

        public init(
            title: String,
            goalColor: String? = nil,
            paused: Bool = false,
            elapsedMs: Double = 0,
            chronometerBase: Double? = nil,
            status: String = "running"
        ) {
            self.title = title
            self.goalColor = goalColor
            self.paused = paused
            self.elapsedMs = elapsedMs
            self.chronometerBase = chronometerBase
            self.status = status
        }
    }

    public var taskTitle: String
    public var goalColor: String?

    public init(taskTitle: String, goalColor: String? = nil) {
        self.taskTitle = taskTitle
        self.goalColor = goalColor
    }
}
#endif
