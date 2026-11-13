import SwiftUI
import AppKit
import BtdKit

/// No Dock icon and no menu bar item: the recorder runs in the background from login.
/// Opening the app again shows its one window, which is also where it is connected.
final class RecorderDelegate: NSObject, NSApplicationDelegate {
    static var show: (() -> Void)?
    func applicationDidFinishLaunching(_ notification: Notification) { NSApp.setActivationPolicy(.accessory) }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool { Self.show?(); return true }
}

@main struct RecorderApp: App {
    @NSApplicationDelegateAdaptor(RecorderDelegate.self) private var delegate
    @State private var model: RecorderModel
    @Environment(\.openWindow) private var openWindow

    init() {
        if CommandLine.arguments.contains("--print-build") { ServerProbe.build() }
        let model = RecorderModel()
        _model = State(initialValue: model)
        model.start()
    }

    var body: some Scene {
        Window("btd Recorder", id: "status") {
            RecorderView(model: model)
                .frame(width: 440)
                .onAppear { RecorderDelegate.show = { [openWindow] in openWindow(id: "status"); NSApp.activate() } }
        }
        .windowResizability(.contentSize)
        // Launched at login it stays in the background; launched by hand, or before it is connected, it shows itself.
        .defaultLaunchBehavior(model.connected && !Self.launchedByUser ? .suppressed : .presented)
    }

    private static var launchedByUser: Bool {
        guard let event = NSAppleEventManager.shared().currentAppleEvent else { return true }
        return event.paramDescriptor(forKeyword: keyAELaunchedAsLogInItem) == nil
    }
}
