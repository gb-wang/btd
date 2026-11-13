#if DEBUG
import AppKit
import SwiftUI
import BtdKit

/// In-process checks and launch receipts. Never reads another app or the desktop.
enum DevelopmentChecks {
    static var launchCheckPath: String? {
        let args = CommandLine.arguments
        if let value = args.first(where: { $0.hasPrefix("--launch-check=") }) { return String(value.dropFirst(15)) }
        return nil
    }
    static var page: Page? {
        let args = CommandLine.arguments
        if let value = args.first(where: { $0.hasPrefix("--page=") }) {
            return Page.allCases.first { $0.rawValue.lowercased().replacingOccurrences(of: " ", with: "-") == String(value.dropFirst(7)) }
        }
        guard let index = args.firstIndex(of: "--page"), index + 1 < args.count else { return nil }
        return Page.allCases.first { $0.rawValue.lowercased().replacingOccurrences(of: " ", with: "-") == args[index + 1] }
    }
    /// Demo data only: the model's rules for work items, with no server and no window.
    static func selfTest() throws {
        let model = AppModel(demoOverride: true)
        func check(_ condition: Bool, _ message: String) throws { if !condition { throw BtdError.rejected(message) } }
        let plane = try model.plane ?? { throw BtdError.rejected("Demo work items are missing") }()
        try check(plane.items.count == 10 && plane.projects.count == 3, "Demo seed failed")
        try check(plane.items.allSatisfy(\.isOpen), "A finished item is listed as open")
        model.search = "essay"; try check(model.filtered.map(\.title) == ["Outline the essay"], "Search failed")
        model.search = ""; model.projectFilter = "p-home"
        try check(model.filtered.count == 2, "Project filter failed")
        model.projectFilter = nil
        let today = DayKey.string(for: .now)
        let index = CalendarIndex(dates: [.now], plane: plane, feed: model.calendar, search: "")
        try check(index.day(.now).open.map(\.due) == [today, today], "Items due today are not on today's cell")
        try check(index.day(.now).open.first?.priority == .urgent, "Today's items are not in priority order")
        try check(index.day(.now).done.map(\.title) == ["Publish the meeting notes"], "An item finished today is not on today's cell")
        try check(CalendarIndex(dates: [.now], plane: plane, feed: model.calendar, search: "chapter").day(.now).open.count == 1, "Search does not narrow the calendar")
        try check(plane.overdueCount() == 1, "The overdue item is not counted")
        let groups = plane.agenda
        try check(groups[.overdue]?.count == 1 && groups[.today]?.count == 2 && groups[.undated]?.count == 3, "Agenda grouping failed")
        try check(model.defaultProject == "p-study", "No default project for a new item")
        let start = Date(timeIntervalSince1970: 1000)
        let session = ProjectTimerSession(id: UUID().uuidString, project: "study", title: "Outline the essay", deviceId: "synthetic-device",
            startedAt: start, endedAt: start.addingTimeInterval(180), status: .stopped, lastHeartbeatAt: start.addingTimeInterval(180),
            segments: [.init(start: start, end: start.addingTimeInterval(60)), .init(start: start.addingTimeInterval(120), end: start.addingTimeInterval(180))], revision: 1)
        try check(session.elapsed() == 120 && session.display() == "00:02:00", "Project timer counted paused time")
        print("Native smoke checks passed: demo work items, search, project filter, calendar placement, agenda groups and project timer elapsed time.")
    }
    static func reportLaunch(to path: String, model: AppModel) throws {
        guard let window = NSApp.windows.first(where: { $0.isVisible && $0.title == "btd" }),
              window.contentView != nil, window.frame.width >= 1050, window.frame.height >= 700 else {
            throw BtdError.rejected("The app window is not ready.")
        }
        let receipt: [String: Any] = ["page": model.page.rawValue,
            "itemCount": model.plane?.items.count ?? 0, "width": window.frame.width, "height": window.frame.height,
            "demo": model.demo, "mainWindowVisible": true]
        try JSONSerialization.data(withJSONObject: receipt, options: [.sortedKeys]).write(to: URL(fileURLWithPath: path), options: .atomic)
        print("Native launch completed: \(model.page.rawValue)")
    }
}
#endif
