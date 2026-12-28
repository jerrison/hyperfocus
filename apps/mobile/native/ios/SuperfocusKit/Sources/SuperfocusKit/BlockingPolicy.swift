import Foundation

public enum BlockingPolicy {
    public static let ownBundleIdentifier = "me.superfocus.clone"

    public static func shouldShield(_ config: BlockingConfig) -> Bool {
        config.enabled && config.focusActive && !config.paused
    }

    public static func mode(_ config: BlockingConfig) -> String {
        config.mode == "allow" ? "allow" : "block"
    }

    public static func isOwnBundle(_ bundleIdentifier: String, own: String = ownBundleIdentifier) -> Bool {
        bundleIdentifier == own
    }
}
