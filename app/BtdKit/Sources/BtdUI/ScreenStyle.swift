import SwiftUI
import BtdKit

public enum ScreenStyle {
    public static let order = ["code", "writing", "design", "research", "communication", "browsing", "leisure", "utilities", "other"]
    public static func keys(_ counts: [String: Double]) -> [String] {
        order.filter { (counts[$0] ?? 0) > 0 } + counts.keys.filter { !order.contains($0) && (counts[$0] ?? 0) > 0 }.sorted()
    }
    public static func label(_ key: String) -> String {
        switch key {
        case "code": "Code"
        case "writing": "Writing & docs"
        case "design": "Design & media"
        case "research": "Reading & research"
        case "communication": "Communication & planning"
        case "browsing": "Browsing"
        case "leisure": "Social & entertainment"
        case "utilities": "Utilities"
        default: key.capitalized
        }
    }
    public static func color(_ key: String) -> Color {
        switch key {
        case "code": Color(btdHex: 0x3987E5)
        case "writing": Color(btdHex: 0xD65D24)
        case "design": Color(btdHex: 0x33B6B0)
        case "research": Color(btdHex: 0xC98500)
        case "communication": Color(btdHex: 0xD55181)
        case "browsing": Color(btdHex: 0x1F9A3F)
        case "leisure": Color(btdHex: 0x9085E9)
        case "utilities": Color(btdHex: 0x829AAB)
        default: Color(btdHex: 0x928875)
        }
    }
    public static func duration(_ seconds: Double) -> String {
        let value = max(0, Int(seconds))
        if value < 60 { return value == 0 ? "0m" : "\(value)s" }
        if value < 3600 { return "\(value / 60)m" }
        return "\(value / 3600)h \(value % 3600 / 60)m"
    }
    public static func clock(_ seconds: Double, zone: String? = nil) -> String {
        let format = DateFormatter()
        format.timeStyle = .short
        if let zone { format.timeZone = TimeZone(identifier: zone) }
        return format.string(from: Date(timeIntervalSince1970: seconds))
    }
}

private extension Color {
    init(btdHex: UInt32) { self.init(red: Double((btdHex >> 16) & 255)/255, green: Double((btdHex >> 8) & 255)/255, blue: Double(btdHex & 255)/255) }
}
