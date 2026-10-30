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
    static var tasksView: String {
        let args = CommandLine.arguments
        if let value = args.first(where: { $0.hasPrefix("--view=") }) {
            return ["List", "Matrix", "Board", "Calendar", "Archive"].first { $0.lowercased() == String(value.dropFirst(7)).lowercased() } ?? "List"
        }
        guard let index = args.firstIndex(of: "--view"), index + 1 < args.count else { return "List" }
        return ["List", "Matrix", "Board", "Calendar", "Archive"].first { $0.lowercased() == args[index + 1].lowercased() } ?? "List"
    }
    static func selfTest() throws {
        let model = AppModel(demoOverride: true)
        func check(_ condition: Bool, _ message: String) throws { if !condition { throw BtdError.rejected(message) } }
        try check(model.tasks.count == 13, "Demo seed failed")
        try check(model.capture("Native smoke task !! due:today #synthetic"), "Capture failed")
        guard let task = model.tasks.first(where: { $0.title == "Native smoke task" }) else { throw BtdError.missingTask }
        let opened = Date.now, pendingBeforeOpen = try model.store?.pendingCount
        model.noteTaskOpened(task, at: opened)
        try check(model.taskOpenedAt[task.id] == opened, "Opening did not refresh feed attention")
        let savedAttention = try model.store?.taskOpenDates()[task.id]
        let pendingAfterOpen = try model.store?.pendingCount
        try check(savedAttention == opened, "Task attention did not persist")
        try check(pendingAfterOpen == pendingBeforeOpen, "Opening created a sync operation")
        model.move(task, to: .doing)
        try check(model.tasks.first(where: { $0.id == task.id })?.stage == .doing, "Stage change failed")
        model.search = "Native smoke"; try check(model.filtered.count == 1, "Search failed")
        model.search = ""; model.delete(task)
        try check(model.tasks.first(where: { $0.id == task.id })?.deletedAt != nil, "Delete failed")
        model.restore(task)
        try check(model.tasks.first(where: { $0.id == task.id })?.deletedAt == nil, "Restore failed")
        let child = BtdTask(title: "Smoke subtask")
        try model.store?.create(child, parent: task.id); model.refresh()
        guard let parent = model.tasks.first(where: { $0.id == task.id }) else { throw BtdError.missingTask }
        model.move(parent, to: .done)
        try check(model.completionCandidate?.id == parent.id, "Parent completion did not ask about subtasks")
        model.finishParent(children: true)
        try check(model.tasks.first(where: { $0.id == child.id })?.stage == .done, "Subtask completion failed")
        let start = Date(timeIntervalSince1970: 1000)
        let session = ProjectTimerSession(id: UUID().uuidString, taskId: task.id, taskTitle: task.title, deviceId: "synthetic-device",
            startedAt: start, endedAt: start.addingTimeInterval(180), status: .stopped, lastHeartbeatAt: start.addingTimeInterval(180),
            segments: [.init(start: start, end: start.addingTimeInterval(60)), .init(start: start.addingTimeInterval(120), end: start.addingTimeInterval(180))], revision: 1)
        try check(session.elapsed() == 120 && session.display() == "00:02:00", "Project timer counted paused time")
        print("Native smoke checks passed: capture, stages, search, delete, restore, subtask confirmation and project timer elapsed time.")
    }
    static func reportLaunch(to path: String, model: AppModel) throws {
        guard let window = NSApp.windows.first(where: { $0.isVisible && $0.title == "btd" }),
              window.contentView != nil, window.frame.width >= 1050, window.frame.height >= 700 else {
            throw BtdError.rejected("The app window is not ready.")
        }
        let receipt: [String: Any] = ["page": model.page.rawValue, "tasksView": tasksView,
            "taskCount": model.tasks.count, "width": window.frame.width, "height": window.frame.height,
            "demo": model.demo, "mainWindowVisible": true]
        try JSONSerialization.data(withJSONObject: receipt, options: [.sortedKeys]).write(to: URL(fileURLWithPath: path), options: .atomic)
        print("Native launch completed: \(model.page.rawValue)")
    }
}
#endif
