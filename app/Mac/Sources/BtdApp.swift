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
    @State private var model: AppModel
    init() {
        Typo.register()
        #if !DEBUG
        if CommandLine.arguments.contains(where: { ["--demo", "--self-test", "--launch-check", "--page", "--view"].contains($0.split(separator: "=", maxSplits: 1).first.map(String.init) ?? "") }) {
            FileHandle.standardError.write(Data("This is the production app. Debug and demo launch options are unavailable.\n".utf8))
            exit(2)
        }
        #endif
        if CommandLine.arguments.contains("--print-server") { ServerProbe.run() }
        if CommandLine.arguments.contains("--print-build") { ServerProbe.build() }
        #if DEBUG
        if CommandLine.arguments.contains("--self-test") {
            do { try DevelopmentChecks.selfTest(); exit(0) }
            catch { FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8)); exit(1) }
        }
        #endif
        _model = State(initialValue: AppModel())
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
            CommandMenu("Go") {
                ForEach(Page.allCases) { page in
                    Button(page.rawValue) {
                        model.settingsPresented = false
                        model.page = page
                        model.native.openMain?()
                    }.keyboardShortcut(page.shortcut, modifiers: .control)
                }
                Divider()
                Button("Settings") {
                    model.settingsPresented = true
                    model.native.openMain?()
                }.keyboardShortcut("6", modifiers: .control)
            }
            CommandGroup(after: .windowArrangement) {
                Button("Show or hide btd") { model.native.toggleMainWindow() }
                    .keyboardShortcut("q", modifiers: .control)
            }
            CommandGroup(replacing: .appSettings) {
                Button("Settings…") {
                    model.settingsPresented = true
                    model.native.openMain?()
                }.keyboardShortcut(",")
            }
            CommandGroup(replacing: .newItem) {
                Button("Add a task") { model.native.showCapture() }.keyboardShortcut("n")
                Button("Search tasks") { model.page = .tasks; NotificationCenter.default.post(name: .btdSearch, object: nil) }.keyboardShortcut("f")
                Button("Commands") { NotificationCenter.default.post(name: .btdCommands, object: nil) }.keyboardShortcut("k")
            }
        }
    }
}

extension Notification.Name {
    static let btdSearch = Notification.Name("btd.search")
    static let btdCommands = Notification.Name("btd.commands")
    static let btdFocusCapture = Notification.Name("btd.focusCapture")
}
