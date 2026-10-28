// Ported from bkemo under GPLv3; upstream Blinko credit retained.
import AppKit
import ApplicationServices
import BtdKit
import os

/// Records the frontmost app, its focused window title and document (titles need
/// Accessibility), and in browsers the site's host, as spans on disk, all day.
@MainActor
final class FocusTracker {
    static let sampleInterval: TimeInterval = 2
    /// How often the open span is written, so readers see time up to now.
    static let checkpointInterval: TimeInterval = 15
    /// The lock screen and screen saver count as away, not as an app.
    static let ignored: Set<String> = ["com.apple.loginwindow", "com.apple.ScreenSaver.Engine", "com.apple.screensaver"]

    private let logger = Logger(subsystem: "me.gbwang.btd.recorder", category: "focus")
    private let store: ActivityStore
    private let sites = BrowserSites()
    private var timer: Timer?
    private var lastCheckpoint = Date.distantPast
    /// Asleep or locked: nothing is recorded until it wakes or unlocks.
    private var asleep = false

    private(set) var current: ActivitySpan?
    private(set) var idle = false
    /// No input for this long counts as away; the span ends at the last input.
    private var idleThreshold: TimeInterval = 5 * 60
    private var recordTitles = false
    private var recordWebsites = false
    /// Apps the account chose not to record: their time counts as away.
    private var excluded: Set<String> = []
    /// Paused from the Screen Time page; persisted by the caller.
    var paused = false {
        didSet { if paused { close(at: .now) } }
    }

    var accessibility: Bool { AXIsProcessTrusted() }
    var automationDenied: [String] { sites.denied.sorted() }
    var recording: Bool { !paused && !asleep && !idle }

    func refreshBrowserPermissions() { sites.refreshPermissions() }

    init(store: ActivityStore) {
        self.store = store
    }

    /// Applies the account's recording settings (Settings → Screen time).
    func configure(_ settings: TrackerSettings) {
        idleThreshold = settings.idleThreshold
        recordTitles = settings.recordTitles ?? false
        recordWebsites = settings.recordWebsites ?? false
        excluded = Set(settings.excludedApps ?? [])
        // Whatever is open was recorded under the old rules; start afresh.
        if let span = current, excluded.contains(span.bundleID) || (!recordTitles && span.title != nil) || (!recordWebsites && span.domain != nil) {
            close(at: .now)
        }
    }

    /// `BTD_TRACKER_HEADLESS=1` (automated checks): no permission prompts, no Apple Events.
    static let headless = ProcessInfo.processInfo.environment["BTD_TRACKER_HEADLESS"] == "1"

    func start() {
        let options = ["AXTrustedCheckOptionPrompt": !Self.headless] as CFDictionary  // kAXTrustedCheckOptionPrompt
        if recordTitles && !AXIsProcessTrustedWithOptions(options) {
            logger.notice("Accessibility not granted; window titles unavailable")
        }

        let workspace = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.willSleepNotification, NSWorkspace.screensDidSleepNotification, NSWorkspace.sessionDidResignActiveNotification] {
            workspace.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.sleep() }
            }
        }
        for name in [NSWorkspace.didWakeNotification, NSWorkspace.screensDidWakeNotification, NSWorkspace.sessionDidBecomeActiveNotification] {
            workspace.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.asleep = false }
            }
        }
        let distributed = DistributedNotificationCenter.default()
        distributed.addObserver(forName: .init("com.apple.screenIsLocked"), object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.sleep() }
        }
        distributed.addObserver(forName: .init("com.apple.screenIsUnlocked"), object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.asleep = false }
        }
        workspace.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.sample() }
        }
        NotificationCenter.default.addObserver(forName: NSApplication.willTerminateNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.close(at: .now) }
        }

        timer = Timer.scheduledTimer(withTimeInterval: Self.sampleInterval, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.sample() }
        }
        sample()
    }

    func stop() { timer?.invalidate(); timer = nil; close(at: .now) }

    private func sleep() {
        close(at: .now)
        asleep = true
    }

    private func sample() {
        let now = Date.now
        let idleFor = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!)
        idle = idleFor >= idleThreshold
        guard !paused, !asleep, !idle,
              let app = NSWorkspace.shared.frontmostApplication, let bundleID = app.bundleIdentifier,
              !Self.ignored.contains(bundleID), !excluded.contains(bundleID)
        else {
            // Away: the span ended when input stopped.
            close(at: now.addingTimeInterval(-min(idleFor, idleThreshold)))
            return
        }
        let appName = app.localizedName ?? bundleID
        let window = recordTitles ? Self.focusedWindow(pid: app.processIdentifier) : (title: nil, path: nil)
        let domain = Self.headless || !recordWebsites ? nil : sites.domain(bundleID: bundleID, appName: appName, title: window.title)
        let next = ActivitySpan(start: now, end: now, bundleID: bundleID, appName: appName, title: window.title, path: window.path, domain: domain)

        if var span = current, span.continues(next), now.timeIntervalSince(span.end) < Self.sampleInterval * 5 {
            span.end = now
            current = span
            if now.timeIntervalSince(lastCheckpoint) >= Self.checkpointInterval { checkpoint() }
        } else {
            close(at: min(now, (current?.end ?? now).addingTimeInterval(Self.sampleInterval)))
            current = next
            checkpoint()
        }
    }

    private func close(at end: Date) {
        guard var span = current else { return }
        current = nil
        span.end = max(span.start, end)
        do {
            try store.append(span)
            try store.setCurrent(nil)
        } catch {
            logger.error("Couldn't save span: \(error.localizedDescription, privacy: .public)")
        }
    }

    private func checkpoint() {
        lastCheckpoint = .now
        try? store.setCurrent(current)
    }

    private static func focusedWindow(pid: pid_t) -> (title: String?, path: String?) {
        let appElement = AXUIElementCreateApplication(pid)
        // A busy or launching app can hold an AX call for seconds (6 s by default), freezing
        // the sampler and the socket replies with it. A title can wait for the next sample.
        AXUIElementSetMessagingTimeout(appElement, 0.5)
        var window: CFTypeRef?
        guard AXUIElementCopyAttributeValue(appElement, kAXFocusedWindowAttribute as CFString, &window) == .success,
              let window, CFGetTypeID(window) == AXUIElementGetTypeID()
        else { return (nil, nil) }
        let element = window as! AXUIElement
        var title: CFTypeRef?
        var document: CFTypeRef?
        AXUIElementCopyAttributeValue(element, kAXTitleAttribute as CFString, &title)
        AXUIElementCopyAttributeValue(element, kAXDocumentAttribute as CFString, &document)
        let path = (document as? String).flatMap { URL(string: $0) }.flatMap { $0.isFileURL ? $0.path(percentEncoded: false) : nil }
        return ((title as? String).flatMap { $0.isEmpty ? nil : $0 }, path)
    }
}

/// The site open in the front browser tab, by asking the browser over Apple
/// Events. Only the host is kept. Asked again when the window title changes
/// (a new page) or every 30 s, so it costs a few milliseconds now and then.
@MainActor
final class BrowserSites {
    // A hung browser would otherwise block the sampler for up to two minutes.
    private static let safari = "with timeout of 2 seconds\ntell application id \"%@\" to get URL of current tab of front window\nend timeout"
    private static let chromium = "with timeout of 2 seconds\ntell application id \"%@\" to get URL of active tab of front window\nend timeout"
    private static let templates: [String: String] = [
        "com.apple.Safari": safari, "com.apple.SafariTechnologyPreview": safari,
        "com.google.Chrome": chromium, "com.google.Chrome.canary": chromium, "com.brave.Browser": chromium,
        "com.microsoft.edgemac": chromium, "company.thebrowser.Browser": chromium, "com.vivaldi.Vivaldi": chromium,
        "company.thebrowser.dia": chromium, "com.ardia.browser": chromium, "com.pauldavis.crest": chromium,
    ]
    private static let refresh: TimeInterval = 30

    private var scripts: [String: NSAppleScript] = [:]
    private var cache: [String: (title: String?, domain: String?, at: Date)] = [:]
    private var deniedIDs: Set<String> = []
    /// Browser names that refused Automation.
    private(set) var denied: Set<String> = []

    /// A grant may have changed while the owner was in System Settings.
    /// Retry on the next sample, only if website recording is enabled.
    func refreshPermissions() {
        deniedIDs.removeAll()
        denied.removeAll()
        cache.removeAll()
    }

    func domain(bundleID: String, appName: String, title: String?) -> String? {
        guard let template = Self.templates[bundleID], !deniedIDs.contains(bundleID) else { return nil }
        if let hit = cache[bundleID], hit.title == title, Date.now.timeIntervalSince(hit.at) < Self.refresh { return hit.domain }
        let script = scripts[bundleID] ?? NSAppleScript(source: String(format: template, bundleID))
        scripts[bundleID] = script
        var error: NSDictionary?
        let result = script?.executeAndReturnError(&error)
        if let code = error?[NSAppleScript.errorNumber] as? Int, code == -1743 {
            // The user said no in Privacy & Security → Automation; stop asking.
            deniedIDs.insert(bundleID)
            denied.insert(appName)
            return nil
        }
        let domain = result?.stringValue.flatMap(Self.host(from:))
        cache[bundleID] = (title, domain, .now)
        return domain
    }

    static func host(from url: String) -> String? {
        // Local HTML files have no host; record them under one the web app classifies.
        if url.lowercased().hasPrefix("file:") { return "file.localhost" }
        guard let parsed = URL(string: url), let scheme = parsed.scheme?.lowercased(), ["http", "https"].contains(scheme),
              var host = parsed.host()?.lowercased()
        else { return nil }
        if host.hasPrefix("www.") { host.removeFirst(4) }
        return host.isEmpty ? nil : host
    }
}
