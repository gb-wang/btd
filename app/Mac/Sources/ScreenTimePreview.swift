#if DEBUG
import Foundation
import BtdKit

/// Synthetic only. Never reads recordings, account caches or credentials.
enum ScreenTimePreview {
    static func day(_ date: Date) -> ScreenDay {
        let start = Calendar.current.startOfDay(for: date)
        let offset = Calendar.current.component(.day, from: date) % 4
        let schedule: [(Int, Int, String, String, String, String?)] = [
            (15, 42, "com.apple.Preview", "Preview", "Design research.pdf", nil),
            (42, 55, "com.apple.dt.Xcode", "Xcode", "ScreenTime.swift", nil),
            (55, 68, "com.apple.Safari", "Safari", "Swift Charts documentation", "developer.apple.com"),
            (68, 82, "com.apple.Music", "Music", "Evening playlist", nil),
            (9 * 60, 9 * 60 + 38, "com.apple.dt.Xcode", "Xcode", "Chart interactions.swift", nil),
            (9 * 60 + 38, 10 * 60 + 12, "com.apple.Safari", "Safari", "ChartProxy documentation", "developer.apple.com"),
            (10 * 60 + 12, 10 * 60 + 24, "com.apple.mail", "Mail", "Project discussion", nil),
            (11 * 60, 11 * 60 + 45, "com.apple.Preview", "Preview", "Interaction design.pdf", nil),
            (11 * 60 + 45, 12 * 60 + 24, "com.apple.dt.Xcode", "Xcode", "ScreenTimePage.swift", nil),
            (13 * 60 + 10, 13 * 60 + 32, "md.obsidian", "Obsidian", "Research notes", nil),
            (13 * 60 + 32, 14 * 60 + 5, "com.apple.Preview", "Preview", "Data visualization.pdf", nil),
            (14 * 60 + 5, 14 * 60 + 25, "com.apple.Music", "Music", "Afternoon playlist", nil),
            (15 * 60 + offset * 3, 15 * 60 + 35, "com.apple.dt.Xcode", "Xcode", "Timeline.swift", nil),
            (15 * 60 + 35, 15 * 60 + 45, "com.apple.finder", "Finder", "Downloads", nil),
        ]
        return ScreenDay.local(date: date, spans: schedule.map { from, to, bundle, name, title, domain in
            ActivitySpan(start: start.addingTimeInterval(Double(from * 60)), end: start.addingTimeInterval(Double(to * 60)), bundleID: bundle, appName: name, title: title, domain: domain)
        })
    }
}
#endif
