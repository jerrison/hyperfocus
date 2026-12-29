import Foundation

public struct WidgetScheduleItem: Codable, Equatable, Identifiable {
    public var id: String
    public var blockId: String
    public var occurrenceDate: String
    public var title: String
    public var timeLabel: String
    public var startMinutes: Int
    public var endMinutes: Int
    public var goalColor: String?
    public var completed: Bool

    public init(
        id: String,
        blockId: String,
        occurrenceDate: String,
        title: String,
        timeLabel: String,
        startMinutes: Int,
        endMinutes: Int,
        goalColor: String? = nil,
        completed: Bool = false
    ) {
        self.id = id
        self.blockId = blockId
        self.occurrenceDate = occurrenceDate
        self.title = title
        self.timeLabel = timeLabel
        self.startMinutes = startMinutes
        self.endMinutes = endMinutes
        self.goalColor = goalColor
        self.completed = completed
    }
}

public struct WidgetSchedule: Codable, Equatable {
    public var next: WidgetScheduleItem?
    public var items: [WidgetScheduleItem]

    public init(next: WidgetScheduleItem? = nil, items: [WidgetScheduleItem] = []) {
        self.next = next
        self.items = items
    }
}

public struct WidgetProgress: Codable, Equatable {
    public var focusScore: Int
    public var focusedMinutes: Int
    public var completedBlocks: Int
    public var totalBlocks: Int
    public var habitsDone: Int
    public var habitsTotal: Int

    public init(
        focusScore: Int = 0,
        focusedMinutes: Int = 0,
        completedBlocks: Int = 0,
        totalBlocks: Int = 0,
        habitsDone: Int = 0,
        habitsTotal: Int = 0
    ) {
        self.focusScore = focusScore
        self.focusedMinutes = focusedMinutes
        self.completedBlocks = completedBlocks
        self.totalBlocks = totalBlocks
        self.habitsDone = habitsDone
        self.habitsTotal = habitsTotal
    }
}

public struct WidgetHabit: Codable, Equatable, Identifiable {
    public var id: String
    public var title: String
    public var color: String?
    public var completedToday: Bool
    public var streak: Int
    public var last7: [Bool]

    public init(id: String, title: String, color: String? = nil, completedToday: Bool = false, streak: Int = 0, last7: [Bool] = []) {
        self.id = id
        self.title = title
        self.color = color
        self.completedToday = completedToday
        self.streak = streak
        self.last7 = last7
    }
}

public struct WidgetHabitGridRow: Codable, Equatable, Identifiable {
    public var id: String
    public var title: String
    public var color: String?
    public var cells: [Bool]

    public init(id: String, title: String, color: String? = nil, cells: [Bool] = []) {
        self.id = id
        self.title = title
        self.color = color
        self.cells = cells
    }
}

public struct WidgetHabitGrid: Codable, Equatable {
    public var days: [String]
    public var habits: [WidgetHabitGridRow]

    public init(days: [String] = [], habits: [WidgetHabitGridRow] = []) {
        self.days = days
        self.habits = habits
    }
}

public struct WidgetSnapshot: Codable, Equatable {
    public var generatedAt: String
    public var todayKey: String
    public var enabled: Bool
    public var schedule: WidgetSchedule
    public var progress: WidgetProgress
    public var habits: [WidgetHabit]
    public var habitGrid: WidgetHabitGrid

    public init(
        generatedAt: String,
        todayKey: String,
        enabled: Bool = true,
        schedule: WidgetSchedule = WidgetSchedule(),
        progress: WidgetProgress = WidgetProgress(),
        habits: [WidgetHabit] = [],
        habitGrid: WidgetHabitGrid = WidgetHabitGrid()
    ) {
        self.generatedAt = generatedAt
        self.todayKey = todayKey
        self.enabled = enabled
        self.schedule = schedule
        self.progress = progress
        self.habits = habits
        self.habitGrid = habitGrid
    }

    public static let sample = WidgetSnapshot(
        generatedAt: "2026-12-21T09:00:00.000Z",
        todayKey: "2026-12-21",
        enabled: true,
        schedule: WidgetSchedule(
            next: WidgetScheduleItem(
                id: "b1:2026-12-21",
                blockId: "b1",
                occurrenceDate: "2026-12-21",
                title: "Deep work: Studio brand guidelines",
                timeLabel: "09:00",
                startMinutes: 540,
                endMinutes: 600,
                goalColor: "blue"
            ),
            items: [
                WidgetScheduleItem(
                    id: "b1:2026-12-21",
                    blockId: "b1",
                    occurrenceDate: "2026-12-21",
                    title: "Deep work: Studio brand guidelines",
                    timeLabel: "09:00",
                    startMinutes: 540,
                    endMinutes: 600,
                    goalColor: "blue"
                ),
                WidgetScheduleItem(
                    id: "b2:2026-12-21",
                    blockId: "b2",
                    occurrenceDate: "2026-12-21",
                    title: "Client call · Northwind",
                    timeLabel: "11:00",
                    startMinutes: 660,
                    endMinutes: 690,
                    goalColor: "green"
                )
            ]
        ),
        progress: WidgetProgress(
            focusScore: 82,
            focusedMinutes: 95,
            completedBlocks: 2,
            totalBlocks: 5,
            habitsDone: 1,
            habitsTotal: 2
        ),
        habits: [
            WidgetHabit(
                id: "h1",
                title: "Morning run",
                color: "green",
                completedToday: true,
                streak: 4,
                last7: [true, true, false, true, true, true, true]
            ),
            WidgetHabit(
                id: "h2",
                title: "Read 20 pages",
                color: "pink",
                completedToday: false,
                streak: 2,
                last7: [false, true, true, false, false, true, false]
            )
        ],
        habitGrid: WidgetHabitGrid(
            days: ["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21"],
            habits: [
                WidgetHabitGridRow(id: "h1", title: "Morning run", color: "green", cells: [true, true, false, true, true, true, true]),
                WidgetHabitGridRow(id: "h2", title: "Read 20 pages", color: "pink", cells: [false, true, true, false, false, true, false])
            ]
        )
    )
}

public struct MobileReminder: Codable, Equatable {
    public var id: String
    public var blockId: String
    public var occurrenceDate: String
    public var title: String
    public var body: String
    public var atMs: Double
    public var startMs: Double
    public var startMinutes: Int
    public var leadSeconds: Int
    public var goalId: String?
    public var recurrence: String?
    public var recurrenceExceptions: [String]
    public var seriesStartDate: String
    public var clock24: Bool

    public init(
        id: String,
        blockId: String,
        occurrenceDate: String,
        title: String,
        body: String,
        atMs: Double,
        startMs: Double,
        startMinutes: Int,
        leadSeconds: Int,
        goalId: String? = nil,
        recurrence: String? = nil,
        recurrenceExceptions: [String] = [],
        seriesStartDate: String,
        clock24: Bool = true
    ) {
        self.id = id
        self.blockId = blockId
        self.occurrenceDate = occurrenceDate
        self.title = title
        self.body = body
        self.atMs = atMs
        self.startMs = startMs
        self.startMinutes = startMinutes
        self.leadSeconds = leadSeconds
        self.goalId = goalId
        self.recurrence = recurrence
        self.recurrenceExceptions = recurrenceExceptions
        self.seriesStartDate = seriesStartDate
        self.clock24 = clock24
    }
}

public struct MobileQuietHours: Codable, Equatable {
    public var enabled: Bool
    public var startMinutes: Int
    public var endMinutes: Int

    public init(enabled: Bool = false, startMinutes: Int = 1320, endMinutes: Int = 420) {
        self.enabled = enabled
        self.startMinutes = startMinutes
        self.endMinutes = endMinutes
    }
}

public struct BlockingConfig: Codable, Equatable {
    public var enabled: Bool
    public var mode: String
    public var packages: [String]
    public var focusActive: Bool
    public var focusLabel: String?
    public var focusGoalColor: String?
    public var sessionStartedAt: Double?
    public var paused: Bool

    public init(
        enabled: Bool = false,
        mode: String = "block",
        packages: [String] = [],
        focusActive: Bool = false,
        focusLabel: String? = nil,
        focusGoalColor: String? = nil,
        sessionStartedAt: Double? = nil,
        paused: Bool = false
    ) {
        self.enabled = enabled
        self.mode = mode
        self.packages = packages
        self.focusActive = focusActive
        self.focusLabel = focusLabel
        self.focusGoalColor = focusGoalColor
        self.sessionStartedAt = sessionStartedAt
        self.paused = paused
    }
}

public struct BlockingSelectionCounts: Codable, Equatable {
    public var apps: Int
    public var categories: Int
    public var webDomains: Int
    public var available: Bool
    public var authorized: Bool

    public init(apps: Int = 0, categories: Int = 0, webDomains: Int = 0, available: Bool = false, authorized: Bool = false) {
        self.apps = apps
        self.categories = categories
        self.webDomains = webDomains
        self.available = available
        self.authorized = authorized
    }
}

public struct LiveActivityState: Codable, Equatable {
    public var status: String
    public var title: String?
    public var goalColor: String?
    public var elapsedMs: Double
    public var chronometerBase: Double?
    public var paused: Bool

    public init(
        status: String = "idle",
        title: String? = nil,
        goalColor: String? = nil,
        elapsedMs: Double = 0,
        chronometerBase: Double? = nil,
        paused: Bool = false
    ) {
        self.status = status
        self.title = title
        self.goalColor = goalColor
        self.elapsedMs = elapsedMs
        self.chronometerBase = chronometerBase
        self.paused = paused
    }
}

public struct PendingIntent: Codable, Equatable {
    public var action: String?
    public var tab: String?
    public var blockId: String?
    public var occurrenceDate: String?
    public var taskId: String?
    public var text: String?
    public var image: String?
    public var url: String?

    public init(
        action: String? = nil,
        tab: String? = nil,
        blockId: String? = nil,
        occurrenceDate: String? = nil,
        taskId: String? = nil,
        text: String? = nil,
        image: String? = nil,
        url: String? = nil
    ) {
        self.action = action
        self.tab = tab
        self.blockId = blockId
        self.occurrenceDate = occurrenceDate
        self.taskId = taskId
        self.text = text
        self.image = image
        self.url = url
    }
}

public struct PlannedReminder: Equatable {
    public var id: String
    public var blockId: String
    public var occurrenceDate: String
    public var title: String
    public var body: String
    public var atMs: Double
    public var startMs: Double
    public var startMinutes: Int
    public var leadSeconds: Int
    public var clock24: Bool
    public var recurrence: String?
    public var recurrenceExceptions: [String]
    public var seriesStartDate: String

    public init(
        id: String,
        blockId: String,
        occurrenceDate: String,
        title: String,
        body: String,
        atMs: Double,
        startMs: Double,
        startMinutes: Int,
        leadSeconds: Int,
        clock24: Bool,
        recurrence: String?,
        recurrenceExceptions: [String],
        seriesStartDate: String
    ) {
        self.id = id
        self.blockId = blockId
        self.occurrenceDate = occurrenceDate
        self.title = title
        self.body = body
        self.atMs = atMs
        self.startMs = startMs
        self.startMinutes = startMinutes
        self.leadSeconds = leadSeconds
        self.clock24 = clock24
        self.recurrence = recurrence
        self.recurrenceExceptions = recurrenceExceptions
        self.seriesStartDate = seriesStartDate
    }
}


public struct MobileReportNotification: Codable, Equatable, Identifiable {
    public var id: String
    public var reportId: String
    public var title: String
    public var body: String
    public var url: String

    public init(id: String, reportId: String, title: String, body: String, url: String) {
        self.id = id
        self.reportId = reportId
        self.title = title
        self.body = body
        self.url = url
    }
}
