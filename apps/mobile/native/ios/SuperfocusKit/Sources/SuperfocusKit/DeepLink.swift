import Foundation

public enum DeepLink {
    public static func pathSegments(_ url: URL) -> [String] {
        var parts: [String] = []
        if let host = url.host, !host.isEmpty { parts.append(host) }
        for segment in url.path.split(separator: "/") {
            if !segment.isEmpty { parts.append(String(segment)) }
        }
        return parts
    }

    public static func isExternalFocusControl(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "superfocus" else { return false }
        let segments = pathSegments(url).map { $0.lowercased() }
        guard segments.first == "focus" else { return false }
        let second = segments.dropFirst().first
        return second == "pause" || second == "end"
    }

    public static func pendingIntent(for url: URL) -> PendingIntent? {
        guard url.scheme?.lowercased() == "superfocus" else { return nil }
        if isExternalFocusControl(url) { return nil }
        return PendingIntent(action: "openUrl", url: url.absoluteString)
    }

    public static func appShortcutURL(_ path: String) -> URL? {
        URL(string: "superfocus://\(path)")
    }
}
