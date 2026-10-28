import SwiftUI
import AppKit

final class AppDelegate: NSObject, NSApplicationDelegate {
    static var openMain: (() -> Void)?
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        Self.openMain?(); return true
    }
}

@main struct BtdApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var model = AppModel()
    init() {
        Typo.register()
        if CommandLine.arguments.contains("--print-server") { ServerProbe.run() }
        #if DEBUG
        if CommandLine.arguments.contains("--self-test") {
            do { try DevelopmentChecks.selfTest(); exit(0) }
            catch { FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8)); exit(1) }
        }
        #endif
    }
    var body: some Scene {
        Window("btd", id: "main") {
            ShellView(model: model).frame(minWidth: 1050, minHeight: 700)
                .preferredColorScheme(.dark)
        }
        .defaultSize(width: 1380, height: 880)
        .defaultLaunchBehavior(.presented)
        .windowToolbarStyle(.unified)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("Add a task") { model.native.showCapture() }.keyboardShortcut("n")
                Button("Search tasks") { model.page = .tasks; NotificationCenter.default.post(name: .btdSearch, object: nil) }.keyboardShortcut("f")
                Button("Commands") { NotificationCenter.default.post(name: .btdCommands, object: nil) }.keyboardShortcut("k")
            }
        }
        Settings { SettingsView(model: model).preferredColorScheme(.dark) }
    }
}

extension Notification.Name {
    static let btdSearch = Notification.Name("btd.search")
    static let btdCommands = Notification.Name("btd.commands")
    static let btdFocusCapture = Notification.Name("btd.focusCapture")
}
