import AppKit
import SwiftUI
import Carbon
import ServiceManagement

@Observable @MainActor final class NativeServices {
    /// Turns the main window to the calendar, where work items are added.
    var showCalendar: (() -> Void)?
    var menuBarContent: ((MenuBarPanelController) -> AnyView)?
    private var menuBar: MenuBarPanelController?
    var openMain: (() -> Void)?
    var openSettings: (() -> Void)?
    var toggleTimer: (() -> Void)?
    weak var mainWindow: NSWindow?
    private var hotKey: EventHotKeyRef?
    private var windowHotKey: EventHotKeyRef?
    private var eventHandler: EventHandlerRef?
    var shortcutError: String?
    var windowShortcutError: String?
    func createMenuBar() {
        guard menuBar == nil else { return }
        menuBar = MenuBarPanelController { [weak self] panel in self?.menuBarContent?(panel) ?? AnyView(EmptyView()) }
    }
    func setMenuBarTimer(running: Bool) { menuBar?.setTimer(running: running) }
    private var resolvedMainWindow: NSWindow? {
        mainWindow ?? NSApp.windows.first { $0.title == "btd" && !($0 is NSPanel) }
    }
    func toggleMainWindow() {
        if let mainWindow = resolvedMainWindow, mainWindow.isVisible && !mainWindow.isMiniaturized {
            mainWindow.orderOut(nil)
            NSApp.hide(nil)
        } else {
            openMain?()
        }
    }
    func presentMainWindow() {
        NSApp.unhide(nil)
        resolvedMainWindow?.deminiaturize(nil)
        resolvedMainWindow?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }
    func registerShortcut(choice: Int) {
        if let hotKey { UnregisterEventHotKey(hotKey); self.hotKey = nil }
        if eventHandler == nil {
            var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
            let handlerStatus = InstallEventHandler(GetApplicationEventTarget(), { _, event, context in
                guard let context, let event else { return OSStatus(eventNotHandledErr) }
                var identifier = EventHotKeyID()
                let status = GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &identifier)
                guard status == noErr, identifier.signature == 0x42544443 else { return OSStatus(eventNotHandledErr) }
                let action = identifier.id
                MainActor.assumeIsolated {
                    let service = Unmanaged<NativeServices>.fromOpaque(context).takeUnretainedValue()
                    if action == 2 { service.toggleMainWindow() } else if action == 1 { service.showCapture() }
                }
                return noErr
            }, 1, &spec, Unmanaged.passUnretained(self).toOpaque(), &eventHandler)
            guard handlerStatus == noErr else {
                shortcutError = "Could not register keyboard shortcuts."
                windowShortcutError = shortcutError
                return
            }
        }
        if windowHotKey == nil {
            let status = RegisterEventHotKey(UInt32(kVK_ANSI_Q), UInt32(controlKey), EventHotKeyID(signature: 0x42544443, id: 2), GetApplicationEventTarget(), 0, &windowHotKey)
            windowShortcutError = status == noErr ? nil : "Control Q is already in use by another app."
        }
        let modifiers = choice == 1 ? UInt32(optionKey) : choice == 2 ? UInt32(cmdKey | shiftKey) : UInt32(controlKey)
        let key = choice == 2 ? UInt32(kVK_ANSI_N) : UInt32(kVK_ANSI_W)
        let status = RegisterEventHotKey(key, modifiers, EventHotKeyID(signature: 0x42544443, id: 1), GetApplicationEventTarget(), 0, &hotKey)
        shortcutError = status == noErr ? nil : "This capture shortcut is already in use. Choose another in Settings."
    }
    /// "Add a task", from the menu, ⌘N or the global shortcut: brings the main window
    /// forward on the calendar and puts the cursor in the sidebar's add row. There is no
    /// separate capture window.
    func showCapture() {
        showCalendar?()
        openMain?()
        // The window may still be appearing; the add row listens once it exists.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { NotificationCenter.default.post(name: Notification.Name("btd.focusCapture"), object: nil) }
    }
    var launchAtLogin: Bool { SMAppService.mainApp.status == .enabled }
    func setLaunchAtLogin(_ enabled: Bool) throws {
        if enabled { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
    }
}

