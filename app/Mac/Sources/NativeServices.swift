import AppKit
import SwiftUI
import Carbon
import ServiceManagement

@Observable @MainActor final class NativeServices {
    var captureContent: (() -> AnyView)?
    var openMain: (() -> Void)?
    var openSettings: (() -> Void)?
    var syncNow: (() -> Void)?
    var toggleTimer: (() -> Void)?
    weak var mainWindow: NSWindow?
    private var panel: NSPanel?
    private var statusItem: NSStatusItem?
    private var syncInfo: NSMenuItem?
    private var timerItem: NSMenuItem?
    private var hotKey: EventHotKeyRef?
    private var windowHotKey: EventHotKeyRef?
    private var eventHandler: EventHandlerRef?
    var shortcutError: String?
    var windowShortcutError: String?
    func createMenuBar() {
        guard statusItem == nil else { return }
        let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        status.button?.title = "btd"
        status.button?.image = NSImage(systemSymbolName: "checklist", accessibilityDescription: "btd")
        status.button?.imagePosition = .imageLeading
        let menu = NSMenu()
        func item(_ title: String, _ action: Selector?) -> NSMenuItem {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: ""); item.target = self; menu.addItem(item); return item
        }
        _ = item("Open btd", #selector(showMain))
        let toggle = item("Show or hide btd", #selector(toggleMainWindow))
        toggle.keyEquivalent = "q"; toggle.keyEquivalentModifierMask = .control
        _ = item("Add a task", #selector(captureFromMenu))
        menu.addItem(.separator()); syncInfo = item("Ready", nil)
        _ = item("Sync now", #selector(syncFromMenu)); timerItem = item("Project timer…", #selector(timerFromMenu))
        _ = item("Settings…", #selector(settingsFromMenu)); menu.addItem(.separator())
        _ = item("Quit btd", #selector(quitFromMenu))
        status.menu = menu; statusItem = status
    }
    func updateMenuBar(title: String, status: String, running: Bool) {
        if statusItem?.button?.title != title { statusItem?.button?.title = title }
        syncInfo?.title = status; timerItem?.title = running ? "Manage running project timer…" : "Project timer…"
    }
    @objc private func showMain() { openMain?() }
    private var resolvedMainWindow: NSWindow? {
        mainWindow ?? NSApp.windows.first { $0.title == "btd" && !($0 is NSPanel) }
    }
    @objc func toggleMainWindow() {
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
    @objc private func captureFromMenu() { showCapture() }
    @objc private func syncFromMenu() { syncNow?() }
    @objc private func timerFromMenu() { toggleTimer?() }
    @objc private func settingsFromMenu() { openSettings?() }
    @objc private func quitFromMenu() { NSApp.terminate(nil) }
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
    func showCapture() {
        guard let captureContent else { return }
        if panel == nil {
            let window = CaptureWindow(contentRect: NSRect(x: 0, y: 0, width: 640, height: 240), styleMask: [.titled, .fullSizeContentView, .nonactivatingPanel], backing: .buffered, defer: false)
            window.title = "Add a task"; window.titleVisibility = .hidden; window.titlebarAppearsTransparent = true
            window.level = .floating; window.isReleasedWhenClosed = false
            window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
            window.contentView = NSHostingView(rootView: captureContent())
            window.center(); panel = window
        }
        NSApp.unhide(nil)
        NSApp.activate(ignoringOtherApps: true)
        panel?.makeKeyAndOrderFront(nil)
        (panel as? CaptureWindow)?.focusInput()
        NotificationCenter.default.post(name: .btdFocusCapture, object: nil)
    }
    func hideCapture() { panel?.orderOut(nil) }
    var launchAtLogin: Bool { SMAppService.mainApp.status == .enabled }
    func setLaunchAtLogin(_ enabled: Bool) throws {
        if enabled { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
    }
}

private final class CaptureWindow: NSPanel {
    override var canBecomeKey: Bool { true }
    override func cancelOperation(_ sender: Any?) { orderOut(nil) }
    override func becomeKey() { super.becomeKey(); focusInput() }
    func focusInput() {
        contentView?.layoutSubtreeIfNeeded()
        func editable(in view: NSView) -> NSView? {
            if let field = view as? NSTextField, field.isEditable { return field }
            if let field = view as? NSTextView, field.isEditable { return field }
            for child in view.subviews { if let result = editable(in: child) { return result } }
            return nil
        }
        if let contentView, let field = editable(in: contentView) { makeFirstResponder(field) }
    }
}
