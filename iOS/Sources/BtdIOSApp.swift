import SwiftUI
import BtdKit
import BtdUI

@main struct BtdIOSApp: App {
    @State private var client: TaskClient
    @Environment(\.scenePhase) private var scenePhase
    init() {
        let preview: Bool
        #if DEBUG
        preview = CommandLine.arguments.contains("--demo")
        #else
        preview = false
        #endif
        let root = preview ? FileManager.default.temporaryDirectory.appendingPathComponent("btd-ios-demo")
            : FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("btd")
        _client = State(initialValue: TaskClient(directory: root, demoTasks: preview ? IOSPreview.tasks() : nil))
    }
    var body: some Scene {
        WindowGroup {
            MobileShell(client: client).tint(TaskColors.indigo)
                .task { client.start() }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active { client.start() } else if phase == .background { client.suspend() }
                }
        }
    }
}

/// Synthetic preview only; the production app cannot enable it.
enum IOSPreview {
    static func tasks() -> [BtdTask] {
        let lines = ["Draft the workshop outline !! due:today #work", "Review chapter seven !!! due:today #study",
                     "Plan the accessibility audit !!! #work", "Water the plants due:tmr every:3d #home",
                     "Organize the reference folder #life"]
        return lines.enumerated().compactMap { index, line in
            guard var task = try? TaskGrammar.capture(line).task else { return nil }
            task.serverID = index + 1; task.revision = 1
            if index == 0 { task.stage = .doing }
            if index == 4 { task.recordedAt = Calendar.current.date(byAdding: .day, value: -30, to: .now) ?? .now }
            return task
        }
    }
    static func screenDay(_ date: Date) -> ScreenDay {
        let start = Calendar.current.startOfDay(for: date).addingTimeInterval(9 * 3600)
        return ScreenDay.local(date: date, spans: [
            ActivitySpan(start: start, end: start.addingTimeInterval(3600), bundleID: "com.apple.dt.Xcode", appName: "Xcode", title: "Task client.swift"),
            ActivitySpan(start: start.addingTimeInterval(3900), end: start.addingTimeInterval(5700), bundleID: "com.apple.Preview", appName: "Preview", title: "Research.pdf"),
            ActivitySpan(start: start.addingTimeInterval(6000), end: start.addingTimeInterval(6600), bundleID: "com.apple.mail", appName: "Mail")])
    }
}
