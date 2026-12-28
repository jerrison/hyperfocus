import SwiftUI
import WidgetKit
import SuperfocusKit

extension Color {
    init(_ color: SuperfocusColor) {
        self.init(red: color.red, green: color.green, blue: color.blue)
    }
}

struct WidgetPalette {
    let background: Color
    let surface: Color
    let text: Color
    let muted: Color
    let accent: Color
    let border: Color

    init(_ scheme: ColorScheme) {
        if scheme == .dark {
            background = Color(red: 0.11, green: 0.11, blue: 0.12)
            surface = Color(red: 0.17, green: 0.17, blue: 0.18)
            text = Color(red: 0.95, green: 0.95, blue: 0.95)
            muted = Color(red: 0.68, green: 0.68, blue: 0.70)
            accent = Color(red: 0.145, green: 0.388, blue: 0.922)
            border = Color.white.opacity(0.14)
        } else {
            background = Color(red: 0.98, green: 0.98, blue: 0.97)
            surface = Color(red: 0.94, green: 0.94, blue: 0.93)
            text = Color(red: 0.12, green: 0.12, blue: 0.13)
            muted = Color(red: 0.42, green: 0.42, blue: 0.45)
            accent = Color(red: 0.145, green: 0.388, blue: 0.922)
            border = Color.black.opacity(0.08)
        }
    }
}

struct WidgetBackground: View {
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        WidgetPalette(colorScheme).background
    }
}

struct SnapshotEntry: TimelineEntry {
    let date: Date
    let state: WidgetDisplayState
}

struct SnapshotProvider: TimelineProvider {
    func placeholder(in context: Context) -> SnapshotEntry {
        SnapshotEntry(date: Date(), state: WidgetPlanner.resolve(WidgetSnapshot.sample, now: Date()))
    }

    func getSnapshot(in context: Context, completion: @escaping (SnapshotEntry) -> Void) {
        let snapshot = SuperfocusStore.shared.widgetSnapshot() ?? WidgetSnapshot.sample
        completion(SnapshotEntry(date: Date(), state: WidgetPlanner.resolve(snapshot, now: Date())))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<SnapshotEntry>) -> Void) {
        let now = Date()
        let snapshot = SuperfocusStore.shared.widgetSnapshot()
        let entry = SnapshotEntry(date: now, state: WidgetPlanner.resolve(snapshot, now: now))
        let refresh = WidgetPlanner.nextRefreshDate(snapshot, now: now)
        completion(Timeline(entries: [entry], policy: .after(refresh)))
    }
}

struct WidgetHeader: View {
    let title: String
    let palette: WidgetPalette

    var body: some View {
        Text(title)
            .font(.caption.weight(.bold))
            .foregroundStyle(palette.muted)
            .textCase(.uppercase)
    }
}

struct FocusPill: View {
    let palette: WidgetPalette

    var body: some View {
        Link(destination: URL(string: "superfocus://focus")!) {
            Label("Focus", systemImage: "timer")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.white)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(palette.accent)
                .clipShape(Capsule())
                .frame(minHeight: 44)
        }
        .accessibilityLabel("Start focus")
    }
}

struct WidgetMessageView: View {
    let title: String
    let message: String
    let symbol: String
    let palette: WidgetPalette
    let url: URL

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Image(systemName: symbol)
                .font(.title3)
                .foregroundStyle(palette.muted)
            Text(title)
                .font(.headline)
                .foregroundStyle(palette.text)
                .lineLimit(2)
            Text(message)
                .font(.caption)
                .foregroundStyle(palette.muted)
                .lineLimit(2)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(14)
        .widgetURL(url)
    }
}

struct ScheduleWidgetView: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.widgetFamily) private var family
    let entry: SnapshotEntry

    var body: some View {
        let palette = WidgetPalette(colorScheme)
        switch entry.state {
        case .disabled:
            WidgetMessageView(
                title: "Widgets are off",
                message: "Turn on in Settings",
                symbol: "iphone.slash",
                palette: palette,
                url: URL(string: "superfocus://settings")!
            )
        case .stale:
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    WidgetHeader(title: "Up next", palette: palette)
                    Spacer()
                    FocusPill(palette: palette)
                }
                Text("Open Superfocus to refresh")
                    .font(.headline)
                    .foregroundStyle(palette.text)
                    .lineLimit(2)
                Text("Today's data needs a refresh")
                    .font(.caption)
                    .foregroundStyle(palette.muted)
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(14)
            .widgetURL(URL(string: "superfocus://calendar")!)
        case let .ready(snapshot, next):
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    WidgetHeader(title: "Up next", palette: palette)
                    Spacer()
                    FocusPill(palette: palette)
                }
                if let next {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(Color(SuperfocusTheme.accent(for: next.goalColor)))
                            .frame(width: 8, height: 8)
                        Text(next.title)
                            .font(.headline)
                            .foregroundStyle(palette.text)
                            .lineLimit(2)
                    }
                    Text(next.timeLabel)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.muted)
                } else {
                    Text("Nothing scheduled")
                        .font(.headline)
                        .foregroundStyle(palette.text)
                    Text("Open space")
                        .font(.caption)
                        .foregroundStyle(palette.muted)
                }
                if family != .systemSmall {
                    Divider().overlay(palette.border)
                    let limit = family == .systemLarge ? 5 : 3
                    let items = Array(snapshot.schedule.items.prefix(limit))
                    if items.isEmpty {
                        Text("No blocks today")
                            .font(.caption)
                            .foregroundStyle(palette.muted)
                    } else {
                        VStack(alignment: .leading, spacing: 6) {
                            ForEach(items) { item in
                                HStack(spacing: 6) {
                                    Circle()
                                        .fill(Color(SuperfocusTheme.accent(for: item.goalColor)))
                                        .frame(width: 6, height: 6)
                                    Text(item.timeLabel)
                                        .font(.caption2.weight(.semibold))
                                        .foregroundStyle(palette.muted)
                                        .frame(width: 44, alignment: .leading)
                                    Text(item.title)
                                        .font(.caption)
                                        .foregroundStyle(item.completed ? palette.muted : palette.text)
                                        .strikethrough(item.completed)
                                        .lineLimit(1)
                                    Spacer(minLength: 0)
                                }
                            }
                        }
                    }
                    Spacer(minLength: 0)
                } else {
                    Spacer(minLength: 0)
                    Text(snapshot.schedule.items.isEmpty ? "No blocks today" : "\(snapshot.schedule.items.count) blocks today")
                        .font(.caption)
                        .foregroundStyle(palette.muted)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(14)
            .widgetURL(WidgetPlanner.scheduleTargetURL(next))
        }
    }
}

struct ScheduleWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "SuperfocusSchedule", provider: SnapshotProvider()) { entry in
            ScheduleWidgetView(entry: entry)
                .containerBackground(for: .widget) { WidgetBackground() }
        }
        .configurationDisplayName("Up next")
        .description("Today's next block and schedule at a glance.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

struct ProgressWidgetView: View {
    @Environment(\.colorScheme) private var colorScheme
    let entry: SnapshotEntry

    var body: some View {
        let palette = WidgetPalette(colorScheme)
        switch entry.state {
        case .disabled:
            WidgetMessageView(
                title: "Widgets are off",
                message: "Turn on in Settings",
                symbol: "chart.bar",
                palette: palette,
                url: URL(string: "superfocus://settings")!
            )
        case .stale:
            WidgetMessageView(
                title: "Open Superfocus to refresh",
                message: "Today's data needs a refresh",
                symbol: "chart.bar",
                palette: palette,
                url: URL(string: "superfocus://stats")!
            )
        case let .ready(snapshot, _):
            let progress = snapshot.progress
            VStack(alignment: .leading, spacing: 4) {
                WidgetHeader(title: "Progress today", palette: palette)
                Text("\(progress.focusScore)%")
                    .font(.title.weight(.bold))
                    .foregroundStyle(palette.text)
                    .minimumScaleFactor(0.7)
                    .lineLimit(1)
                Text("\(WidgetPlanner.formatFocusedMinutes(progress.focusedMinutes)) focused · \(progress.completedBlocks)/\(progress.totalBlocks) blocks")
                    .font(.caption)
                    .foregroundStyle(palette.text)
                    .lineLimit(2)
                Spacer(minLength: 0)
                Text(progress.habitsTotal > 0 ? "Habits \(progress.habitsDone)/\(progress.habitsTotal)" : "No habits yet")
                    .font(.caption)
                    .foregroundStyle(palette.muted)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(14)
            .widgetURL(URL(string: "superfocus://stats")!)
        }
    }
}

struct ProgressWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "SuperfocusProgress", provider: SnapshotProvider()) { entry in
            ProgressWidgetView(entry: entry)
                .containerBackground(for: .widget) { WidgetBackground() }
        }
        .configurationDisplayName("Progress today")
        .description("Today's focus score, focused time and habits.")
        .supportedFamilies([.systemSmall, .systemMedium])
        .contentMarginsDisabled()
    }
}

struct HabitWidgetView: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.widgetFamily) private var family
    let entry: SnapshotEntry

    var body: some View {
        let palette = WidgetPalette(colorScheme)
        switch entry.state {
        case .disabled:
            WidgetMessageView(
                title: "Widgets are off",
                message: "Turn on in Settings",
                symbol: "checkmark.circle",
                palette: palette,
                url: URL(string: "superfocus://settings")!
            )
        case .stale:
            WidgetMessageView(
                title: "Open Superfocus to refresh",
                message: "Today's data needs a refresh",
                symbol: "checkmark.circle",
                palette: palette,
                url: URL(string: "superfocus://tasks")!
            )
        case let .ready(snapshot, _):
            let habits = Array(snapshot.habits.prefix(family == .systemSmall ? 2 : 3))
            VStack(alignment: .leading, spacing: 4) {
                WidgetHeader(title: "Habits", palette: palette)
                if habits.isEmpty {
                    Text("No habits yet")
                        .font(.caption)
                        .foregroundStyle(palette.muted)
                    Text("Add one in Tasks")
                        .font(.caption2)
                        .foregroundStyle(palette.muted)
                    Spacer(minLength: 0)
                } else {
                    ForEach(habits) { habit in
                        HabitRow(habit: habit, palette: palette)
                    }
                    Spacer(minLength: 0)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(14)
            .widgetURL(URL(string: "superfocus://tasks")!)
        }
    }
}

struct HabitRow: View {
    let habit: WidgetHabit
    let palette: WidgetPalette

    var body: some View {
        let accent = Color(SuperfocusTheme.accent(for: habit.color))
        HStack(spacing: 6) {
            if let url = WidgetPlanner.habitURL(habit.id) {
                Link(destination: url) {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(habit.title)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(palette.text)
                            .lineLimit(1)
                        if habit.streak > 0 {
                            Text("\(habit.streak)d streak")
                                .font(.caption2)
                                .foregroundStyle(palette.muted)
                                .lineLimit(1)
                        }
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                }
                .accessibilityLabel("Open \(habit.title)")
            }
            if let checkURL = WidgetPlanner.habitCheckURL(habit.id) {
                Link(destination: checkURL) {
                    Image(systemName: habit.completedToday ? "checkmark.circle.fill" : "circle")
                        .font(.title3)
                        .foregroundStyle(habit.completedToday ? accent : palette.muted)
                        .frame(width: 44, height: 44)
                }
                .accessibilityLabel(habit.completedToday ? "\(habit.title) checked in" : "Check in \(habit.title)")
            }
        }
    }
}

struct HabitWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "SuperfocusHabit", provider: SnapshotProvider()) { entry in
            HabitWidgetView(entry: entry)
                .containerBackground(for: .widget) { WidgetBackground() }
        }
        .configurationDisplayName("Habits")
        .description("Today's habits with streaks. Tap a habit to check in.")
        .supportedFamilies([.systemSmall, .systemMedium])
        .contentMarginsDisabled()
    }
}

struct HabitGridWidgetView: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.widgetFamily) private var family
    let entry: SnapshotEntry

    private static let weekdayFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale.current
        formatter.setLocalizedDateFormatFromTemplate("EEEEE")
        return formatter
    }()

    private func weekdayLetter(_ key: String) -> String {
        let parts = key.split(separator: "-")
        guard parts.count == 3,
              let year = Int(parts[0]),
              let month = Int(parts[1]),
              let day = Int(parts[2]) else { return "·" }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        guard let date = calendar.date(from: DateComponents(year: year, month: month, day: day)) else { return "·" }
        return Self.weekdayFormatter.string(from: date).uppercased()
    }

    var body: some View {
        let palette = WidgetPalette(colorScheme)
        switch entry.state {
        case .disabled:
            WidgetMessageView(
                title: "Widgets are off",
                message: "Turn on in Settings",
                symbol: "square.grid.3x3",
                palette: palette,
                url: URL(string: "superfocus://settings")!
            )
        case .stale:
            WidgetMessageView(
                title: "Open Superfocus to refresh",
                message: "Today's data needs a refresh",
                symbol: "square.grid.3x3",
                palette: palette,
                url: URL(string: "superfocus://tasks")!
            )
        case let .ready(snapshot, _):
            let grid = snapshot.habitGrid
            let rows = Array(grid.habits.prefix(family == .systemLarge ? 6 : 4))
            VStack(alignment: .leading, spacing: 6) {
                WidgetHeader(title: "Habit grid", palette: palette)
                if rows.isEmpty {
                    Text("No habits yet")
                        .font(.caption)
                        .foregroundStyle(palette.muted)
                    Spacer(minLength: 0)
                } else {
                    HStack(spacing: 4) {
                        Spacer(minLength: 0)
                        ForEach(grid.days.indices, id: \.self) { index in
                            Text(weekdayLetter(grid.days[index]))
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(palette.muted)
                                .frame(width: 16)
                        }
                    }
                    ForEach(rows) { habit in
                        HStack(spacing: 4) {
                            Text(habit.title)
                                .font(.caption)
                                .foregroundStyle(palette.text)
                                .lineLimit(1)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            ForEach(habit.cells.indices, id: \.self) { index in
                                let done = habit.cells[index]
                                Circle()
                                    .fill(done ? Color(SuperfocusTheme.accent(for: habit.color)) : palette.surface)
                                    .overlay(Circle().stroke(done ? Color.clear : palette.border, lineWidth: 1))
                                    .frame(width: 12, height: 12)
                                    .frame(width: 16, height: 16)
                            }
                        }
                        .frame(minHeight: 20)
                    }
                    Spacer(minLength: 0)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .padding(14)
            .widgetURL(URL(string: "superfocus://tasks")!)
        }
    }
}

struct HabitGridWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "SuperfocusHabitGrid", provider: SnapshotProvider()) { entry in
            HabitGridWidgetView(entry: entry)
                .containerBackground(for: .widget) { WidgetBackground() }
        }
        .configurationDisplayName("Habit grid")
        .description("The last 7 days of habit check-ins.")
        .supportedFamilies([.systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

struct QuickActionsWidgetView: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.widgetFamily) private var family

    private struct Action: Identifiable {
        let id: String
        let title: String
        let symbol: String
        let url: URL
    }

    private let actions: [Action] = [
        Action(id: "add", title: "Add task", symbol: "plus.circle.fill", url: URL(string: "superfocus://quick-add")!),
        Action(id: "dump", title: "Brain dump", symbol: "tray.and.arrow.down", url: URL(string: "superfocus://braindump")!),
        Action(id: "focus", title: "Start focus", symbol: "timer", url: URL(string: "superfocus://focus")!),
        Action(id: "coach", title: "Coach", symbol: "bubble.left.and.bubble.right.fill", url: URL(string: "superfocus://coach")!),
    ]

    var body: some View {
        let palette = WidgetPalette(colorScheme)
        VStack(alignment: .leading, spacing: 8) {
            WidgetHeader(title: "Quick actions", palette: palette)
            if family == .systemSmall {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                    ForEach(actions) { action in
                        tile(action, palette: palette, compact: true)
                    }
                }
            } else {
                HStack(spacing: 8) {
                    ForEach(actions) { action in
                        tile(action, palette: palette, compact: false)
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(14)
        .widgetURL(URL(string: "superfocus://quick-add")!)
    }

    private func tile(_ action: Action, palette: WidgetPalette, compact: Bool) -> some View {
        Link(destination: action.url) {
            VStack(spacing: 4) {
                Image(systemName: action.symbol)
                    .font(compact ? .body : .title3)
                    .foregroundStyle(palette.accent)
                Text(action.title)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(palette.text)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity, minHeight: 44)
            .padding(.vertical, compact ? 6 : 10)
            .background(palette.surface)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .accessibilityLabel(action.title)
    }
}

struct QuickActionsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "SuperfocusQuickActions", provider: SnapshotProvider()) { _ in
            QuickActionsWidgetView()
                .containerBackground(for: .widget) { WidgetBackground() }
        }
        .configurationDisplayName("Quick actions")
        .description("Add a task, brain dump, start focus or talk to your coach in one tap.")
        .supportedFamilies([.systemSmall, .systemMedium])
        .contentMarginsDisabled()
    }
}
