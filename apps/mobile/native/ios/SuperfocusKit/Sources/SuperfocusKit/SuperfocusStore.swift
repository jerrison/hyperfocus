import Foundation

public struct SuperfocusStore {
    public static let appGroup = "group.me.superfocus.clone"
    public static let widgetSnapshotKey = "widgetSnapshot"
    public static let remindersKey = "reminders"
    public static let activeBlockIdsKey = "activeBlockIds"
    public static let blockingConfigKey = "blockingConfig"
    public static let blockingSelectionKey = "blockingSelection"
    public static let pendingIntentKey = "pendingIntent"
    public static let hideDetailsKey = "hideDetails"
    public static let quietHoursKey = "quietHours"
    public static let liveActivityStateKey = "liveActivityState"
    public static let reportNotificationIdsKey = "reportNotificationIds"
    public static let sharedImagesDirectory = "shared-images"

    public let defaults: UserDefaults
    public let containerURL: URL?

    public init(defaults: UserDefaults? = nil, containerURL: URL? = nil) {
        self.defaults = defaults ?? UserDefaults(suiteName: Self.appGroup) ?? .standard
        self.containerURL = containerURL ?? FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.appGroup)
    }

    public static let shared = SuperfocusStore()

    private static let encoder = JSONEncoder()
    private static let decoder = JSONDecoder()

    public func save<T: Encodable>(_ value: T, forKey key: String) {
        if let data = try? Self.encoder.encode(value) {
            defaults.set(data, forKey: key)
        }
    }

    public func load<T: Decodable>(_ type: T.Type, forKey key: String) -> T? {
        guard let data = defaults.data(forKey: key) else { return nil }
        return try? Self.decoder.decode(type, from: data)
    }

    public func remove(forKey key: String) {
        defaults.removeObject(forKey: key)
    }

    public func saveWidgetSnapshot(_ snapshot: WidgetSnapshot) {
        save(snapshot, forKey: Self.widgetSnapshotKey)
    }

    public func widgetSnapshot() -> WidgetSnapshot? {
        load(WidgetSnapshot.self, forKey: Self.widgetSnapshotKey)
    }

    public func saveReminders(_ reminders: [MobileReminder]) {
        save(reminders, forKey: Self.remindersKey)
    }

    public func reminders() -> [MobileReminder] {
        load([MobileReminder].self, forKey: Self.remindersKey) ?? []
    }

    public func saveActiveBlockIds(_ ids: [String]) {
        defaults.set(ids, forKey: Self.activeBlockIdsKey)
    }

    public func activeBlockIds() -> [String]? {
        defaults.stringArray(forKey: Self.activeBlockIdsKey)
    }

    public func saveBlockingConfig(_ config: BlockingConfig) {
        save(config, forKey: Self.blockingConfigKey)
    }

    public func blockingConfig() -> BlockingConfig? {
        load(BlockingConfig.self, forKey: Self.blockingConfigKey)
    }

    public func saveBlockingSelectionCounts(_ counts: BlockingSelectionCounts) {
        save(counts, forKey: Self.blockingSelectionKey)
    }

    public func blockingSelectionCounts() -> BlockingSelectionCounts? {
        load(BlockingSelectionCounts.self, forKey: Self.blockingSelectionKey)
    }

    public func saveHideDetails(_ value: Bool) {
        defaults.set(value, forKey: Self.hideDetailsKey)
    }

    public func hideDetails() -> Bool {
        if defaults.object(forKey: Self.hideDetailsKey) == nil { return true }
        return defaults.bool(forKey: Self.hideDetailsKey)
    }

    public func saveQuietHours(_ value: MobileQuietHours) {
        save(value, forKey: Self.quietHoursKey)
    }

    public func quietHours() -> MobileQuietHours? {
        load(MobileQuietHours.self, forKey: Self.quietHoursKey)
    }

    public func saveReportNotificationIds(_ ids: Set<String>) {
        defaults.set(ids.sorted(), forKey: Self.reportNotificationIdsKey)
    }

    public func reportNotificationIds() -> Set<String> {
        Set(defaults.stringArray(forKey: Self.reportNotificationIdsKey) ?? [])
    }

    public func saveLiveActivityState(_ state: LiveActivityState) {
        save(state, forKey: Self.liveActivityStateKey)
    }

    public func liveActivityState() -> LiveActivityState? {
        load(LiveActivityState.self, forKey: Self.liveActivityStateKey)
    }

    public func setPendingIntent(_ intent: PendingIntent) {
        save(intent, forKey: Self.pendingIntentKey)
    }

    public func consumePendingIntent() -> PendingIntent? {
        guard let intent = load(PendingIntent.self, forKey: Self.pendingIntentKey) else { return nil }
        remove(forKey: Self.pendingIntentKey)
        return intent
    }

    public func pendingIntent() -> PendingIntent? {
        load(PendingIntent.self, forKey: Self.pendingIntentKey)
    }

    public func sharedImagesURL() -> URL? {
        guard let containerURL else { return nil }
        let directory = containerURL.appendingPathComponent(Self.sharedImagesDirectory, isDirectory: true)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        return directory
    }
}
