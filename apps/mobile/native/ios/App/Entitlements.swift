import Foundation

enum Entitlements {
    static func has(_ key: String) -> Bool {
        if let profile = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
           let data = try? Data(contentsOf: profile),
           let text = String(data: data, encoding: .isoLatin1),
           let start = text.range(of: "<?xml"),
           let end = text.range(of: "</plist>") {
            let plist = String(text[start.lowerBound..<end.upperBound])
            if let parsed = try? PropertyListSerialization.propertyList(from: Data(plist.utf8), options: [], format: nil) as? [String: Any],
               let entitlements = parsed["Entitlements"] as? [String: Any] {
                if let bool = entitlements[key] as? Bool { return bool }
                return entitlements[key] != nil
            }
        }
        #if targetEnvironment(simulator)
        return true
        #else
        return false
        #endif
    }
}
