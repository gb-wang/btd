import SwiftUI
import AppKit

/// Own synthetic windows only. No keyboard synthesis or access to other apps.
@main struct WindowChecks {
    @MainActor static func main() throws {
        func check(_ value: Bool, _ message: String) throws {
            if !value { throw NSError(domain: "btd.windowCheck", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }
        }
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        let window = NSWindow(contentRect: NSRect(x: 100, y: 100, width: 200, height: 100), styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
        window.title = "Synthetic btd window check"
        window.isReleasedWhenClosed = false
        let native = NativeServices()
        native.mainWindow = window
        native.openMain = { native.presentMainWindow() }
        window.makeKeyAndOrderFront(nil)
        try check(window.isVisible, "Initial window did not show")
        native.toggleMainWindow()
        try check(!window.isVisible, "Toggle did not hide the main window")
        try check(app.isHidden, "Hiding left btd active instead of yielding to the previous app")
        native.toggleMainWindow()
        try check(window.isVisible, "Toggle did not reopen the hidden window")
        window.close()
        try check(!window.isVisible, "Close did not hide the window")
        native.toggleMainWindow()
        try check(window.isVisible, "Toggle did not recover a closed window")
        native.toggleMainWindow()
        try check(!window.isVisible, "Repeated toggling did not hide the same window")
        print("Window checks passed: show, hide, reopen, close recovery and repeated toggle. Synthetic window only.")
    }
}

// The capture notification belongs to BtdApp. This standalone check never
// opens capture; provide only the unused notification dependency.
extension Notification.Name {
    static let btdFocusCapture = Notification.Name("btd.synthetic.unusedCapture")
}

/// NativeServices is compiled alone here, so its status item is a stand-in.
@MainActor final class MenuBarPanelController {
    init(content: @escaping (MenuBarPanelController) -> AnyView) {}
    func setTimer(running: Bool) {}
}
