import Foundation
import SuperfocusKit

let runner = CheckRunner()

func zone(_ identifier: String) -> TimeZone {
    guard let value = TimeZone(identifier: identifier) else {
        print("Missing time zone \(identifier)")
        exit(1)
    }
    return value
}

func date(_ year: Int, _ month: Int, _ day: Int, _ hour: Int, _ minute: Int, _ zone: TimeZone) -> Date {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    return calendar.date(from: DateComponents(year: year, month: month, day: day, hour: hour, minute: minute))!
}

// MARK: - ReminderPlanner

do {
    let newYork = zone("America/New_York")
    let at = ReminderPlanner.atMs(occurrenceDate: "2026-12-27", startMinutes: 11 * 60, leadSeconds: 120, timeZone: newYork)!
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = newYork
    let components = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: Date(timeIntervalSince1970: at / 1000))
    runner.equal(components.year, 2026, "new york year")
    runner.equal(components.month, 12, "new york month")
    runner.equal(components.day, 27, "new york day")
    runner.equal(components.hour, 10, "new york hour")
    runner.equal(components.minute, 58, "new york minute")

    let utc = ReminderPlanner.atMs(occurrenceDate: "2026-12-27", startMinutes: 9 * 60, leadSeconds: 0, timeZone: zone("UTC"))!
    let tokyo = ReminderPlanner.atMs(occurrenceDate: "2026-12-27", startMinutes: 9 * 60, leadSeconds: 0, timeZone: zone("Asia/Tokyo"))!
    runner.equal(utc - tokyo, 9 * 60 * 60 * 1000, accuracy: 1, "timezone offset")

    let before = ReminderPlanner.atMs(occurrenceDate: "2026-03-07", startMinutes: 9 * 60, leadSeconds: 0, timeZone: newYork)!
    let springForward = ReminderPlanner.atMs(occurrenceDate: "2026-03-08", startMinutes: 9 * 60, leadSeconds: 0, timeZone: newYork)!
    let after = ReminderPlanner.atMs(occurrenceDate: "2026-03-09", startMinutes: 9 * 60, leadSeconds: 0, timeZone: newYork)!
    runner.equal(springForward - before, 23 * 60 * 60 * 1000, accuracy: 1, "DST spring forward")
    runner.equal(after - springForward, 24 * 60 * 60 * 1000, accuracy: 1, "DST next day")

    runner.equal(ReminderPlanner.body(leadSeconds: 120, startMinutes: 11 * 60, clock24: true), "Starts in 2 minutes · 11:00", "body 24h")
    runner.equal(ReminderPlanner.body(leadSeconds: 60, startMinutes: 9 * 60 + 5, clock24: false), "Starts in 1 minute · 9:05 AM", "body 12h")
    runner.equal(ReminderPlanner.body(leadSeconds: 0, startMinutes: 9 * 60, clock24: true), "Starts now · 09:00", "body now")
    runner.equal(ReminderPlanner.snoozeBody(startMinutes: 11 * 60, clock24: true, startMs: 1_000_000, nowMs: 940_000), "Snoozed 5 minutes · starts 11:00", "snooze before")
    runner.equal(ReminderPlanner.snoozeBody(startMinutes: 11 * 60, clock24: true, startMs: 1_000_000, nowMs: 1_060_000), "Snoozed 5 minutes · started 11:00", "snooze after")
    runner.equal(ReminderPlanner.snoozeBody(startMinutes: 11 * 60, clock24: true, startMs: 1_000_000, nowMs: 940_000, hideDetails: true), "Snoozed 5 minutes. Tap to focus.", "hidden snooze body")

    let utcZone = zone("UTC")
    runner.equal(ReminderPlanner.nextOccurrenceDate(rule: "FREQ=DAILY", seriesStartKey: "2026-12-27", afterDate: "2026-12-27", exceptions: [], timeZone: utcZone), "2026-12-28", "daily")
    runner.equal(ReminderPlanner.nextOccurrenceDate(rule: "weekdays", seriesStartKey: "2026-12-25", afterDate: "2026-12-25", exceptions: [], timeZone: utcZone), "2026-12-28", "weekdays")
    runner.equal(ReminderPlanner.nextOccurrenceDate(rule: "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO", seriesStartKey: "2026-12-21", afterDate: "2026-12-21", exceptions: [], timeZone: utcZone), "2027-01-04", "biweekly monday")
    runner.equal(ReminderPlanner.nextOccurrenceDate(rule: "FREQ=DAILY", seriesStartKey: "2026-12-27", afterDate: "2026-12-27", exceptions: ["2026-12-28"], timeZone: utcZone), "2026-12-29", "exception")
    runner.equal(ReminderPlanner.nextOccurrenceDate(rule: "weekends", seriesStartKey: "2026-12-25", afterDate: "2026-12-25", exceptions: [], timeZone: utcZone), "2026-12-26", "weekends")

    let la = zone("America/Los_Angeles")
    let nowLA = date(2026, 12, 27, 13, 0, la)
    let nextFuture = ReminderPlanner.nextFutureOccurrenceDate(
        rule: "FREQ=DAILY",
        seriesStartKey: "2026-12-20",
        afterDate: "2026-12-27",
        exceptions: [],
        startMinutes: 11 * 60,
        leadSeconds: 0,
        timeZone: la,
        nowMs: nowLA.timeIntervalSince1970 * 1000
    )
    runner.equal(nextFuture, "2026-12-28", "next future occurrence")

    let nowNY = date(2026, 12, 27, 10, 0, newYork)
    let upcoming = MobileReminder(
        id: "b1:2026-12-27", blockId: "b1", occurrenceDate: "2026-12-27", title: "Deep work",
        body: "Starts in 2 minutes · 11:00", atMs: 0, startMs: 0, startMinutes: 11 * 60, leadSeconds: 120, seriesStartDate: "2026-12-27"
    )
    let past = MobileReminder(
        id: "b2:2026-12-27", blockId: "b2", occurrenceDate: "2026-12-27", title: "Past",
        body: "Starts in 2 minutes · 09:00", atMs: 0, startMs: 0, startMinutes: 9 * 60, leadSeconds: 120, seriesStartDate: "2026-12-27"
    )
    let planned = ReminderPlanner.plan(reminders: [past, upcoming], now: nowNY, timeZone: newYork, hideDetails: false)
    runner.equal(planned.map(\.id), ["b1:2026-12-27"], "plan skips past")
    runner.equal(planned.first?.title, "Deep work", "plan title")
    runner.equal(planned.first?.body, "Starts in 2 minutes · 11:00", "plan body")
    runner.equal(planned.first?.atMs ?? 0, ReminderPlanner.atMs(occurrenceDate: "2026-12-27", startMinutes: 11 * 60, leadSeconds: 120, timeZone: newYork) ?? 0, accuracy: 1, "plan atMs")

    let nowUTC = date(2026, 12, 27, 8, 0, utcZone)
    let privateReminder = MobileReminder(
        id: "b1:2026-12-27", blockId: "b1", occurrenceDate: "2026-12-27", title: "Private therapy session",
        body: "Starts in 2 minutes · 11:00", atMs: 0, startMs: 0, startMinutes: 11 * 60, leadSeconds: 120, seriesStartDate: "2026-12-27"
    )
    let hidden = ReminderPlanner.plan(reminders: [privateReminder], now: nowUTC, timeZone: utcZone, hideDetails: true)
    runner.equal(hidden.count, 1, "hidden count")
    runner.equal(hidden.first?.title, "Superfocus", "hidden title")
    runner.equal(hidden.first?.body, "Starts in 2 minutes. Tap to focus.", "hidden body")
    runner.check(!(hidden.first?.body.contains("therapy") ?? true), "hidden body must not contain the block title")

    let recurring = MobileReminder(
        id: "b1:2026-12-27", blockId: "b1", occurrenceDate: "2026-12-27", title: "Daily review",
        body: "Starts now · 11:00", atMs: 0, startMs: 0, startMinutes: 11 * 60, leadSeconds: 0,
        recurrence: "FREQ=DAILY", seriesStartDate: "2026-12-20"
    )
    let duplicate = MobileReminder(
        id: "b1:2026-12-28", blockId: "b1", occurrenceDate: "2026-12-28", title: "Daily review",
        body: "Starts now · 11:00", atMs: 0, startMs: 0, startMinutes: 11 * 60, leadSeconds: 0,
        recurrence: "FREQ=DAILY", seriesStartDate: "2026-12-20"
    )
    let rolled = ReminderPlanner.plan(reminders: [recurring, duplicate], now: nowLA, timeZone: la, hideDetails: false)
    runner.equal(rolled.map(\.id), ["b1:2026-12-28"], "recurring roll forward dedupes")
    runner.equal(rolled.first?.occurrenceDate, "2026-12-28", "recurring occurrence date")

    let midnightUTC = date(2026, 12, 27, 0, 0, utcZone)
    let many = (0..<80).map { index in
        MobileReminder(
            id: "b\(index):2026-12-27", blockId: "b\(index)", occurrenceDate: "2026-12-27", title: "Block \(index)",
            body: "", atMs: 0, startMs: 0, startMinutes: 60 + index, leadSeconds: 0, seriesStartDate: "2026-12-27"
        )
    }
    let limited = ReminderPlanner.plan(reminders: many, now: midnightUTC, timeZone: utcZone, hideDetails: false)
    runner.equal(limited.count, ReminderPlanner.maxScheduled, "pending notification limit")
    runner.equal(limited.first?.title, "Block 0", "earliest first")

    let quietMorning = MobileQuietHours(enabled: true, startMinutes: 8 * 60, endMinutes: 10 * 60)
    let quietNow = date(2026, 12, 27, 7, 0, utcZone)
    let nineAm = MobileReminder(
        id: "b3:2026-12-27", blockId: "b3", occurrenceDate: "2026-12-27", title: "Nine am",
        body: "Starts in 2 minutes · 09:00", atMs: 0, startMs: 0, startMinutes: 9 * 60, leadSeconds: 120, seriesStartDate: "2026-12-27"
    )
    let elevenAm = MobileReminder(
        id: "b4:2026-12-27", blockId: "b4", occurrenceDate: "2026-12-27", title: "Eleven am",
        body: "Starts in 2 minutes · 11:00", atMs: 0, startMs: 0, startMinutes: 11 * 60, leadSeconds: 120, seriesStartDate: "2026-12-27"
    )
    let quietPlanned = ReminderPlanner.plan(reminders: [nineAm, elevenAm], now: quietNow, timeZone: utcZone, hideDetails: true, quietHours: quietMorning)
    runner.equal(quietPlanned.map(\.id), ["b4:2026-12-27"], "quiet hours skip reminders inside the window")
    let quietOff = ReminderPlanner.plan(reminders: [nineAm, elevenAm], now: quietNow, timeZone: utcZone, hideDetails: true, quietHours: MobileQuietHours(enabled: false, startMinutes: 8 * 60, endMinutes: 10 * 60))
    runner.equal(quietOff.map(\.id), ["b3:2026-12-27", "b4:2026-12-27"], "disabled quiet hours keep reminders")
    let overnight = MobileQuietHours(enabled: true, startMinutes: 22 * 60, endMinutes: 7 * 60)
    runner.check(ReminderPlanner.isInQuietHours(atMs: ReminderPlanner.atMs(occurrenceDate: "2026-12-27", startMinutes: 23 * 60, leadSeconds: 0, timeZone: utcZone)!, quietHours: overnight, timeZone: utcZone), "overnight quiet hours late evening")
    runner.check(ReminderPlanner.isInQuietHours(atMs: ReminderPlanner.atMs(occurrenceDate: "2026-12-28", startMinutes: 6 * 60 + 59, leadSeconds: 0, timeZone: utcZone)!, quietHours: overnight, timeZone: utcZone), "overnight quiet hours early morning")
    runner.check(!ReminderPlanner.isInQuietHours(atMs: ReminderPlanner.atMs(occurrenceDate: "2026-12-28", startMinutes: 7 * 60, leadSeconds: 0, timeZone: utcZone)!, quietHours: overnight, timeZone: utcZone), "overnight quiet hours end is exclusive")
}

// MARK: - BlockingPolicy

do {
    runner.check(BlockingPolicy.shouldShield(BlockingConfig(enabled: true, mode: "block", packages: [], focusActive: true, paused: false)), "shields during active focus")
    runner.check(!BlockingPolicy.shouldShield(BlockingConfig(enabled: false, mode: "block", packages: [], focusActive: true, paused: false)), "disabled does not shield")
    runner.check(!BlockingPolicy.shouldShield(BlockingConfig(enabled: true, mode: "block", packages: [], focusActive: false, paused: false)), "idle does not shield")
    runner.check(!BlockingPolicy.shouldShield(BlockingConfig(enabled: true, mode: "block", packages: [], focusActive: true, paused: true)), "paused lifts shields")
    runner.equal(BlockingPolicy.mode(BlockingConfig(mode: "allow")), "allow", "allow mode")
    runner.equal(BlockingPolicy.mode(BlockingConfig(mode: "unknown")), "block", "fallback mode")
    runner.check(BlockingPolicy.isOwnBundle("me.superfocus.clone"), "own bundle")
    runner.check(!BlockingPolicy.isOwnBundle("com.instagram"), "other bundle")
}

// MARK: - DeepLink

do {
    let block = URL(string: "superfocus://block/b1?date=2026-12-27")!
    runner.equal(DeepLink.pendingIntent(for: block), PendingIntent(action: "openUrl", url: "superfocus://block/b1?date=2026-12-27"), "block deep link")
    runner.equal(DeepLink.pendingIntent(for: URL(string: "superfocus://quick-add")!)?.url, "superfocus://quick-add", "quick add deep link")
    runner.check(DeepLink.pendingIntent(for: URL(string: "https://example.com")!) == nil, "ignores other schemes")
    runner.check(DeepLink.isExternalFocusControl(URL(string: "superfocus://focus/pause")!), "pause is external focus control")
    runner.check(DeepLink.isExternalFocusControl(URL(string: "superfocus://focus/end")!), "end is external focus control")
    runner.check(DeepLink.isExternalFocusControl(URL(string: "superfocus://focus//pause")!), "double slash pause is external focus control")
    runner.check(!DeepLink.isExternalFocusControl(URL(string: "superfocus://focus/b1")!), "block focus link is allowed")
    runner.check(DeepLink.pendingIntent(for: URL(string: "superfocus://focus/end")!) == nil, "external end link ignored")
}

// MARK: - SuperfocusStore

do {
    let suite = "superfocus-checks-\(UUID().uuidString)"
    let defaults = UserDefaults(suiteName: suite)!
    let container = FileManager.default.temporaryDirectory.appendingPathComponent(suite, isDirectory: true)
    try? FileManager.default.createDirectory(at: container, withIntermediateDirectories: true)
    let store = SuperfocusStore(defaults: defaults, containerURL: container)
    defer { UserDefaults().removePersistentDomain(forName: suite) }

    store.saveWidgetSnapshot(.sample)
    runner.equal(store.widgetSnapshot(), .sample, "widget snapshot round trip")
    let reminder = MobileReminder(
        id: "b1:2026-12-27", blockId: "b1", occurrenceDate: "2026-12-27", title: "Deep work",
        body: "Starts in 2 minutes · 11:00", atMs: 1000, startMs: 2000, startMinutes: 660, leadSeconds: 120, seriesStartDate: "2026-12-27"
    )
    store.saveReminders([reminder])
    runner.equal(store.reminders(), [reminder], "reminders round trip")
    let config = BlockingConfig(enabled: true, mode: "allow", packages: [], focusActive: true, focusLabel: "Deep work", paused: false)
    store.saveBlockingConfig(config)
    runner.equal(store.blockingConfig(), config, "blocking config round trip")
    runner.check(store.hideDetails(), "hide details defaults to private")
    store.saveHideDetails(false)
    runner.check(!store.hideDetails(), "hide details off round trip")
    store.saveHideDetails(true)
    runner.check(store.hideDetails(), "hide details round trip")
    let quietHours = MobileQuietHours(enabled: true, startMinutes: 8 * 60, endMinutes: 10 * 60)
    store.saveQuietHours(quietHours)
    runner.equal(store.quietHours(), quietHours, "quiet hours round trip")
    store.saveActiveBlockIds(["b1", "b2"])
    runner.equal(store.activeBlockIds(), ["b1", "b2"], "active block ids round trip")
    store.setPendingIntent(PendingIntent(action: "share", text: "Hello", image: "data:image/png;base64,AA"))
    runner.equal(store.consumePendingIntent()?.text, "Hello", "pending intent consumed")
    runner.check(store.consumePendingIntent() == nil, "pending intent consumed once")
    runner.check(store.sharedImagesURL() != nil, "shared images directory exists")

    let json = """
    {"generatedAt":"2026-12-21T09:00:00.000Z","todayKey":"2026-12-21","enabled":true,"schedule":{"next":{"id":"b1:2026-12-21","blockId":"b1","occurrenceDate":"2026-12-21","title":"Deep work","timeLabel":"09:00","startMinutes":540,"endMinutes":600,"goalColor":"blue","completed":false},"items":[{"id":"b1:2026-12-21","blockId":"b1","occurrenceDate":"2026-12-21","title":"Deep work","timeLabel":"09:00","startMinutes":540,"endMinutes":600,"goalColor":"blue","completed":false}]},"progress":{"focusScore":82,"focusedMinutes":95,"completedBlocks":2,"totalBlocks":5,"habitsDone":1,"habitsTotal":2},"habits":[{"id":"h1","title":"Morning run","color":"green","completedToday":true,"streak":4,"last7":[true,false,true,true,true,true,true]}],"habitGrid":{"days":["2026-12-15"],"habits":[{"id":"h1","title":"Morning run","color":"green","cells":[true]}]}}
    """
    let snapshot = try JSONDecoder().decode(WidgetSnapshot.self, from: Data(json.utf8))
    runner.equal(snapshot.schedule.next?.title, "Deep work", "decodes JS snapshot")
    runner.equal(snapshot.progress.focusScore, 82, "decodes progress")
    runner.equal(snapshot.habits.first?.last7.count, 7, "decodes habit week")
    runner.equal(snapshot.habitGrid.habits.first?.cells, [true], "decodes habit grid")
}

// MARK: - Theme

do {
    runner.equal(SuperfocusColor(hex: "#3b82f6"), SuperfocusColor(red: 59.0 / 255, green: 130.0 / 255, blue: 246.0 / 255), "hex parse")
    runner.check(SuperfocusColor(hex: "nope") == nil, "invalid hex")
    runner.equal(SuperfocusTheme.accent(for: "blue"), SuperfocusColor(hex: "#3b82f6"), "blue accent")
    runner.equal(SuperfocusTheme.softBackground(for: "blue", dark: false), SuperfocusColor(hex: "#dbeafe"), "blue light background")
    runner.equal(SuperfocusTheme.textColor(for: "blue", dark: true), SuperfocusColor(hex: "#dbeafe"), "blue dark text")
    runner.check(SuperfocusTheme.accent(for: nil) == SuperfocusColor(red: 0.23, green: 0.51, blue: 0.96), "default accent")
}

// MARK: - WidgetPlanner

do {
    let utc = zone("UTC")
    let now = date(2026, 12, 21, 10, 30, utc)
    runner.equal(WidgetPlanner.dateKey(now, timeZone: utc), "2026-12-21", "widget date key")
    runner.equal(WidgetPlanner.minutes(now, timeZone: utc), 10 * 60 + 30, "widget minutes")
    runner.equal(WidgetPlanner.resolve(nil, now: now, timeZone: utc), .stale, "no snapshot is stale")
    runner.equal(WidgetPlanner.resolve(WidgetSnapshot(generatedAt: "", todayKey: "2026-12-21", enabled: false), now: now, timeZone: utc), .disabled, "disabled snapshot")
    runner.equal(WidgetPlanner.resolve(WidgetSnapshot(generatedAt: "", todayKey: "2026-12-20"), now: now, timeZone: utc), .stale, "previous day is stale")

    let items = [
        WidgetScheduleItem(id: "b1:2026-12-21", blockId: "b1", occurrenceDate: "2026-12-21", title: "Done block", timeLabel: "09:00", startMinutes: 540, endMinutes: 600, completed: true),
        WidgetScheduleItem(id: "b2:2026-12-21", blockId: "b2", occurrenceDate: "2026-12-21", title: "Current block", timeLabel: "10:00", startMinutes: 600, endMinutes: 660, goalColor: "blue"),
        WidgetScheduleItem(id: "b3:2026-12-21", blockId: "b3", occurrenceDate: "2026-12-21", title: "Later block", timeLabel: "11:00", startMinutes: 660, endMinutes: 720),
    ]
    let snapshot = WidgetSnapshot(
        generatedAt: "2026-12-21T10:30:00.000Z",
        todayKey: "2026-12-21",
        schedule: WidgetSchedule(next: items[0], items: items),
        progress: WidgetProgress(focusScore: 82, focusedMinutes: 95, completedBlocks: 2, totalBlocks: 5, habitsDone: 1, habitsTotal: 2),
        habits: [WidgetHabit(id: "h1", title: "Morning run", color: "green", completedToday: true, streak: 4, last7: [true, true, false, true, true, true, true])],
        habitGrid: WidgetHabitGrid(days: ["2026-12-21"], habits: [WidgetHabitGridRow(id: "h1", title: "Morning run", color: "green", cells: [true])])
    )
    if case let .ready(readySnapshot, next) = WidgetPlanner.resolve(snapshot, now: now, timeZone: utc) {
        runner.equal(readySnapshot.progress.focusScore, 82, "ready snapshot progress")
        runner.equal(next?.title, "Current block", "next skips completed and picks in-progress block")
        runner.equal(WidgetPlanner.scheduleTargetURL(next).absoluteString, "superfocus://block/b2?date=2026-12-21", "schedule deep link to next block")
    } else {
        runner.check(false, "ready snapshot expected")
    }
    runner.equal(WidgetPlanner.scheduleTargetURL(nil).absoluteString, "superfocus://calendar", "schedule deep link fallback")
    runner.equal(WidgetPlanner.scheduleTargetURL(WidgetScheduleItem(id: "x", blockId: "a b", occurrenceDate: "", title: "T", timeLabel: "", startMinutes: 0, endMinutes: 0)).absoluteString, "superfocus://block/a%20b", "schedule deep link encodes block id")

    let afterCurrent = date(2026, 12, 21, 11, 30, utc)
    if case let .ready(_, laterNext) = WidgetPlanner.resolve(snapshot, now: afterCurrent, timeZone: utc) {
        runner.equal(laterNext?.title, "Later block", "next picks later block after current ends")
    } else {
        runner.check(false, "ready snapshot expected later")
    }
    let afterAll = date(2026, 12, 21, 13, 0, utc)
    if case let .ready(_, noneNext) = WidgetPlanner.resolve(snapshot, now: afterAll, timeZone: utc) {
        runner.check(noneNext == nil, "no next block after schedule ends")
    } else {
        runner.check(false, "ready snapshot expected after all")
    }

    let truncated = WidgetSnapshot(
        generatedAt: "2026-12-21T10:30:00.000Z",
        todayKey: "2026-12-21",
        schedule: WidgetSchedule(next: items[2], items: Array(items.prefix(1)))
    )
    if case let .ready(_, fallbackNext) = WidgetPlanner.resolve(truncated, now: now, timeZone: utc) {
        runner.equal(fallbackNext?.title, "Later block", "next falls back to the snapshot next when items are truncated")
    } else {
        runner.check(false, "ready snapshot expected for truncated items")
    }

    let refresh = WidgetPlanner.nextRefreshDate(snapshot, now: now, timeZone: utc)
    runner.equal(refresh.timeIntervalSince1970, date(2026, 12, 21, 11, 0, utc).timeIntervalSince1970 + 1, accuracy: 1, "refresh at next block boundary")
    let refreshAfterAll = WidgetPlanner.nextRefreshDate(snapshot, now: afterAll, timeZone: utc)
    runner.equal(refreshAfterAll.timeIntervalSince1970, date(2026, 12, 22, 0, 0, utc).timeIntervalSince1970 + 1, accuracy: 1, "refresh at next midnight")
    let refreshDisabled = WidgetPlanner.nextRefreshDate(WidgetSnapshot(generatedAt: "", todayKey: "2026-12-21", enabled: false), now: now, timeZone: utc)
    runner.equal(refreshDisabled.timeIntervalSince1970, date(2026, 12, 22, 0, 0, utc).timeIntervalSince1970 + 1, accuracy: 1, "disabled refresh at next midnight")

    runner.equal(WidgetPlanner.formatFocusedMinutes(0), "0m", "format 0m")
    runner.equal(WidgetPlanner.formatFocusedMinutes(45), "45m", "format 45m")
    runner.equal(WidgetPlanner.formatFocusedMinutes(60), "1h", "format 1h")
    runner.equal(WidgetPlanner.formatFocusedMinutes(95), "1h 35m", "format 1h 35m")
    runner.equal(WidgetPlanner.habitCheckURL("h1")?.absoluteString, "superfocus://habit/h1", "habit check link")
    runner.equal(WidgetPlanner.habitURL("h 1")?.absoluteString, "superfocus://task/h%201", "habit link encodes id")
}


// MARK: - ReportNotificationPlanner

do {
    let first = MobileReportNotification(id: "n1", reportId: "r1", title: "Weekly report ready", body: "Strong week.", url: "superfocus://report/r1")
    let second = MobileReportNotification(id: "n2", reportId: "r2", title: "Superfocus", body: "A new report is ready.", url: "superfocus://report/r2")
    runner.equal(ReportNotificationPlanner.identifier(for: "n1"), "sf-report-n1", "report notification identifier")
    let initial = ReportNotificationPlanner.plan(notifications: [first, second], delivered: [])
    runner.equal(initial.toPost, [first, second], "initial report notifications post in order")
    runner.equal(initial.toRemove, [], "initial report notifications remove nothing")
    runner.equal(initial.delivered, ["n1", "n2"], "initial report notifications delivered set")
    let read = ReportNotificationPlanner.plan(notifications: [second], delivered: ["n1", "n2"])
    runner.equal(read.toPost, [], "already delivered report notifications are not posted twice")
    runner.equal(read.toRemove, ["sf-report-n1"], "read report notifications are removed")
    runner.equal(read.delivered, ["n2"], "read report notifications drop from delivered set")
    let cleared = ReportNotificationPlanner.plan(notifications: [], delivered: ["n2"])
    runner.equal(cleared.toRemove, ["sf-report-n2"], "clearing report notifications removes delivered")
    runner.equal(cleared.delivered, [], "clearing report notifications empties delivered set")
    let json = "[{\"id\":\"n3\",\"reportId\":\"r3\",\"title\":\"Season report ready\",\"body\":\"Done.\",\"url\":\"superfocus://report/r3\"}]".data(using: .utf8)!
    let decoded = try JSONDecoder().decode([MobileReportNotification].self, from: json)
    runner.equal(decoded.first?.reportId, "r3", "report notification decodes from JS payload")
}

runner.finish()
