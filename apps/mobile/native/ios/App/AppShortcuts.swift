import AppIntents

struct SuperfocusShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AddTaskIntent(),
            phrases: [
                "Add a task in \(.applicationName)",
                "Quick add in \(.applicationName)",
            ],
            shortTitle: "Add task",
            systemImageName: "plus.circle"
        )
        AppShortcut(
            intent: BrainDumpIntent(),
            phrases: [
                "Brain dump in \(.applicationName)",
                "Clear my head in \(.applicationName)",
            ],
            shortTitle: "Brain dump",
            systemImageName: "tray.and.arrow.down"
        )
        AppShortcut(
            intent: StartFocusIntent(),
            phrases: [
                "Start focus in \(.applicationName)",
                "Start a focus session in \(.applicationName)",
            ],
            shortTitle: "Start focus",
            systemImageName: "timer"
        )
        AppShortcut(
            intent: OpenStatsIntent(),
            phrases: [
                "Open stats in \(.applicationName)",
                "Show my stats in \(.applicationName)",
            ],
            shortTitle: "Open stats",
            systemImageName: "chart.bar"
        )
    }
}
