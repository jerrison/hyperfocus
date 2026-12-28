import Foundation

public struct SuperfocusColor: Equatable {
    public var red: Double
    public var green: Double
    public var blue: Double

    public init(red: Double, green: Double, blue: Double) {
        self.red = red
        self.green = green
        self.blue = blue
    }

    public init?(hex: String) {
        var value = hex.trimmingCharacters(in: .whitespacesAndNewlines)
        if value.hasPrefix("#") { value.removeFirst() }
        guard value.count == 6, let number = Int(value, radix: 16) else { return nil }
        self.red = Double((number >> 16) & 0xFF) / 255
        self.green = Double((number >> 8) & 0xFF) / 255
        self.blue = Double(number & 0xFF) / 255
    }
}

public enum SuperfocusTheme {
    private struct Palette {
        let accent: String
        let lightBackground: String
        let lightText: String
        let darkBackground: String
        let darkText: String
    }

    private static let palette: [String: Palette] = [
        "blue": Palette(accent: "#3b82f6", lightBackground: "#dbeafe", lightText: "#1d4ed8", darkBackground: "#1e40af", darkText: "#dbeafe"),
        "green": Palette(accent: "#22c55e", lightBackground: "#dcfce7", lightText: "#15803d", darkBackground: "#047857", darkText: "#dcfce7"),
        "purple": Palette(accent: "#a855f7", lightBackground: "#f3e8ff", lightText: "#7e22ce", darkBackground: "#6d28d9", darkText: "#f3e8ff"),
        "yellow": Palette(accent: "#eab308", lightBackground: "#fef9c3", lightText: "#a16207", darkBackground: "#b45309", darkText: "#fef9c3"),
        "red": Palette(accent: "#ef4444", lightBackground: "#fee2e2", lightText: "#b91c1c", darkBackground: "#b91c1c", darkText: "#fee2e2"),
        "orange": Palette(accent: "#f97316", lightBackground: "#ffedd5", lightText: "#c2410c", darkBackground: "#c2410c", darkText: "#ffedd5"),
        "pink": Palette(accent: "#ec4899", lightBackground: "#fce7f3", lightText: "#be185d", darkBackground: "#be185d", darkText: "#fce7f3"),
        "teal": Palette(accent: "#14b8a6", lightBackground: "#ccfbf1", lightText: "#0f766e", darkBackground: "#0f766e", darkText: "#ccfbf1"),
        "indigo": Palette(accent: "#6366f1", lightBackground: "#e0e7ff", lightText: "#4338ca", darkBackground: "#4338ca", darkText: "#e0e7ff"),
        "gray": Palette(accent: "#78716c", lightBackground: "#f5f5f4", lightText: "#44403c", darkBackground: "#4b5563", darkText: "#f5f5f4"),
    ]

    public static func accent(for colorName: String?) -> SuperfocusColor {
        guard let name = colorName?.lowercased(), let entry = palette[name], let color = SuperfocusColor(hex: entry.accent) else {
            return SuperfocusColor(red: 0.23, green: 0.51, blue: 0.96)
        }
        return color
    }

    public static func softBackground(for colorName: String?, dark: Bool) -> SuperfocusColor {
        guard let name = colorName?.lowercased(), let entry = palette[name] else {
            return dark ? SuperfocusColor(red: 0.17, green: 0.17, blue: 0.18) : SuperfocusColor(red: 0.96, green: 0.96, blue: 0.95)
        }
        return SuperfocusColor(hex: dark ? entry.darkBackground : entry.lightBackground)
            ?? SuperfocusColor(red: 0.96, green: 0.96, blue: 0.95)
    }

    public static func textColor(for colorName: String?, dark: Bool) -> SuperfocusColor {
        guard let name = colorName?.lowercased(), let entry = palette[name] else {
            return dark ? SuperfocusColor(red: 0.9, green: 0.9, blue: 0.9) : SuperfocusColor(red: 0.2, green: 0.2, blue: 0.2)
        }
        return SuperfocusColor(hex: dark ? entry.darkText : entry.lightText)
            ?? SuperfocusColor(red: 0.2, green: 0.2, blue: 0.2)
    }
}
