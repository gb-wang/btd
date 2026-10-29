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
    private var sampleTask: Task<Void, Never>?
    private var sampleGeneration = 0
    private var observers: [(NotificationCenter, NSObjectProtocol)] = []
    private(set) var automationDenied: [String] = []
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
        didSet { if paused { invalidateSample(); close(at: .now) } }
    }

    var accessibility: Bool { AXIsProcessTrusted() }
    var recording: Bool { !paused && !asleep && !idle }

    func refreshBrowserPermissions() {
        invalidateSample()
        automationDenied = []
        Task { await sites.refreshPermissions() }
    }

    init(store: ActivityStore) {
        self.store = store
    }

    /// Applies the account's recording settings (Settings → Screen time).
    func configure(_ settings: TrackerSettings) {
        invalidateSample()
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
        guard timer == nil else { return }
        let options = ["AXTrustedCheckOptionPrompt": !Self.headless] as CFDictionary  // kAXTrustedCheckOptionPrompt
        if recordTitles && !AXIsProcessTrustedWithOptions(options) {
            logger.notice("Accessibility not granted; window titles unavailable")
        }

        func observe(_ center: NotificationCenter, _ name: Notification.Name, _ action: @escaping @MainActor (FocusTracker) -> Void) {
            let token = center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { if let self { action(self) } }
            }
            observers.append((center, token))
        }
        let workspace = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.willSleepNotification, NSWorkspace.screensDidSleepNotification, NSWorkspace.sessionDidResignActiveNotification] {
            observe(workspace, name) { $0.sleep() }
        }
        for name in [NSWorkspace.didWakeNotification, NSWorkspace.screensDidWakeNotification, NSWorkspace.sessionDidBecomeActiveNotification] {
            observe(workspace, name) { $0.asleep = false }
        }
        let distributed = DistributedNotificationCenter.default()
        observe(distributed, .init("com.apple.screenIsLocked")) { $0.sleep() }
        observe(distributed, .init("com.apple.screenIsUnlocked")) { $0.asleep = false }
        observe(workspace, NSWorkspace.didActivateApplicationNotification) { $0.sample() }
        observe(NotificationCenter.default, NSApplication.willTerminateNotification) { $0.close(at: .now) }

        timer = Timer.scheduledTimer(withTimeInterval: Self.sampleInterval, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.sample() }
        }
        sample()
    }

    func stop() {
        timer?.invalidate(); timer = nil; invalidateSample()
        for (center, token) in observers { center.removeObserver(token) }
        observers.removeAll()
        close(at: .now)
    }

    private func invalidateSample() {
        sampleGeneration += 1
        sampleTask?.cancel(); sampleTask = nil
    }
    private func sleep() {
        invalidateSample()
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
        guard sampleTask == nil else { return }
        let appName = app.localizedName ?? bundleID, pid = app.processIdentifier
        let titles = recordTitles, websites = !Self.headless && recordWebsites
        let generation = sampleGeneration
        sampleTask = Task { [weak self, sites] in
            let snapshot = await sites.inspect(pid: pid, bundleID: bundleID, appName: appName, titles: titles, websites: websites)
            guard let self else { return }
            defer { if generation == self.sampleGeneration { self.sampleTask = nil } }
            guard generation == self.sampleGeneration, !Task.isCancelled, !self.paused, !self.asleep, !self.idle,
                  self.timer != nil, NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { return }
            self.automationDenied = snapshot.denied
            self.record(ActivitySpan(start: now, end: .now, bundleID: bundleID, appName: appName, title: snapshot.title, path: snapshot.path, domain: snapshot.domain))
        }
    }

    private func record(_ next: ActivitySpan) {
        let now = next.end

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

    nonisolated fileprivate static func focusedWindow(pid: pid_t) -> (title: String?, path: String?) {
        let appElement = AXUIElementCreateApplication(pid)
        // A busy or launching app can hold an AX call for seconds (6 s by default), freezing
        // the sampler and the socket replies with it. A title can wait for the next sample.
        AXUIElementSetMessagingTimeout(appElement, 0.15)
        var window: CFTypeRef?
        guard AXUIElementCopyAttributeValue(appElement, kAXFocusedWindowAttribute as CFString, &window) == .success,
              let window, CFGetTypeID(window) == AXUIElementGetTypeID()
        else { return (nil, nil) }
        let element = window as! AXUIElement
        AXUIElementSetMessagingTimeout(element, 0.15)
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
actor BrowserSites {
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

    func inspect(pid: pid_t, bundleID: String, appName: String, titles: Bool, websites: Bool) -> (title: String?, path: String?, domain: String?, denied: [String]) {
        let window = titles ? FocusTracker.focusedWindow(pid: pid) : (title: nil, path: nil)
        let host = websites ? domain(bundleID: bundleID, appName: appName, title: window.title) : nil
        return (window.title, window.path, host, denied.sorted())
    }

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

    nonisolated static func host(from url: String) -> String? {
        // Local HTML files have no host; record them under one the web app classifies.
        if url.lowercased().hasPrefix("file:") { return "file.localhost" }
        guard let parsed = URL(string: url), let scheme = parsed.scheme?.lowercased(), ["http", "https"].contains(scheme),
              var host = parsed.host()?.lowercased()
        else { return nil }
        if host.hasPrefix("www.") { host.removeFirst(4) }
        return host.isEmpty ? nil : host
    }
}
