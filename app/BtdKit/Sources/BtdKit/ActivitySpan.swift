// Ported from bkemo under GPLv3; upstream Blinko credit retained.
import Foundation

/// A tracked stretch of time on the Mac: one app, one window, uninterrupted.
///
/// Stored one JSON line per span with `bundleID` and seconds-since-1970 dates.
public struct ActivitySpan: Codable, Hashable, Sendable {
    public var start: Date
    public var end: Date
    public var bundleID: String
    public var appName: String
    /// The focused window's title (needs Accessibility).
    public var title: String?
    /// The focused window's document, when the app reports one.
    public var path: String?
    /// The page's host in a browser, e.g. `github.com`. Never the full URL.
    public var domain: String?

    public init(start: Date, end: Date, bundleID: String, appName: String, title: String? = nil, path: String? = nil, domain: String? = nil) {
        self.start = start
        self.end = end
        self.bundleID = bundleID
        self.appName = appName
        self.title = title
        self.path = path
        self.domain = domain
    }

    public var duration: TimeInterval { max(0, end.timeIntervalSince(start)) }

    /// Whether `other` is the same activity, so the two can be one span.
    public func continues(_ other: ActivitySpan) -> Bool {
        bundleID == other.bundleID && title == other.title && path == other.path && domain == other.domain
    }

    /// Splits the span at each midnight it crosses.
    public func splitByDay(calendar: Calendar = .current) -> [ActivitySpan] {
        var parts: [ActivitySpan] = []
        var part = self
        while let midnight = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: part.start)), midnight < part.end {
            var head = part
            head.end = midnight
            parts.append(head)
            part.start = midnight
        }
        parts.append(part)
        return parts
    }
}

/// A day as "2026-10-12", in the calendar of the Mac that recorded it.
public enum DayKey {
    public static func string(for day: Date, calendar: Calendar = .current) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: day)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    public static func date(from key: String, calendar: Calendar = .current) -> Date? {
        let parts = key.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3, key.count == 10 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }
}
