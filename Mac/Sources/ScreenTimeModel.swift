import SwiftUI
import AppKit
import BtdKit

@Observable @MainActor final class ScreenTimeModel {
    var day: ScreenDay?
    var overview: ScreenOverview?
    var loading = false
    var error: String?
    var enabled: Bool
    var settings: TrackerSettings
    var todaySeconds: Double = 0
    var lastUpload: Date?
    let permissions: RecorderPermissions
    @ObservationIgnored private let activity: ActivityStore
    @ObservationIgnored private let tracker: FocusTracker
    @ObservationIgnored private let api: BtdAPIClient?
    @ObservationIgnored private let directory: URL
    @ObservationIgnored private let preferences: UserDefaults
    @ObservationIgnored private let deviceId: String
    @ObservationIgnored private var runner: Task<Void, Never>?
    @ObservationIgnored private var uploaded: [String: Date] = [:]
    @ObservationIgnored private var recordingStarted = false
    @ObservationIgnored private var loadGeneration = 0
    @ObservationIgnored private var activationObserver: NSObjectProtocol?
    let demo: Bool

    init(directory: URL, api: BtdAPIClient?, demo: Bool) {
        self.directory = directory; self.api = api; self.demo = demo
        preferences = UserDefaults(suiteName: demo ? "me.gbwang.btd.demo.recorder" : "me.gbwang.btd.recorder")!
        activity = ActivityStore(directory: directory.appendingPathComponent("ScreenTime"))
        tracker = FocusTracker(store: activity)
        let tracker = self.tracker
        permissions = RecorderPermissions(checkAccessibility: { tracker.accessibility })
        enabled = !demo && preferences.bool(forKey: "enabled")
        settings = preferences.data(forKey: "settings").flatMap { try? JSONDecoder().decode(TrackerSettings.self, from: $0) } ?? TrackerSettings()
        deviceId = preferences.string(forKey: "deviceId") ?? UUID().uuidString.lowercased()
        if !demo { preferences.set(deviceId, forKey: "deviceId") }
        uploaded = demo ? [:] : (try? JSONDecoder().decode([String: Date].self, from: Data(contentsOf: directory.appendingPathComponent("screen-uploads.json")))) ?? [:]
    }
    func start() {
        guard runner == nil, !demo else { return }
        configure()
        activationObserver = NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.refreshPermissions() }
        }
        runner = Task { [weak self] in
            while !Task.isCancelled {
                self?.refreshPermissions(retryBrowserAccess: false)
                await self?.upload()
                do { try await Task.sleep(for: .seconds(60)) } catch { return }
            }
        }
    }
    func stop() {
        loadGeneration += 1; runner?.cancel(); runner = nil; tracker.stop(); recordingStarted = false
        if let activationObserver { NotificationCenter.default.removeObserver(activationObserver) }
        activationObserver = nil
    }
    func refreshPermissions(retryBrowserAccess: Bool = true) {
        if retryBrowserAccess { tracker.refreshBrowserPermissions() }
        permissions.refresh(deniedBrowsers: tracker.automationDenied)
    }
    func configure() {
        guard !demo else { return }
        preferences.set(enabled, forKey: "enabled")
        preferences.set(try? JSONEncoder().encode(settings), forKey: "settings")
        tracker.configure(settings)
        if enabled && !recordingStarted { tracker.start(); recordingStarted = true }
        tracker.paused = !enabled
        refreshPermissions(retryBrowserAccess: false)
    }
    var permissionNote: String? {
        if settings.recordTitles == true && !permissions.accessibilityGranted { return "Accessibility is unavailable to this app build. Refresh permissions after returning from System Settings." }
        if !permissions.deniedBrowsers.isEmpty { return "Website access was denied by: " + permissions.deniedBrowsers.joined(separator: ", ") }
        return nil
    }
    func updateTotal() { if !demo { todaySeconds = activity.total(on: .now) } }
    func upload() async {
        guard !demo, let api else { return }
        updateTotal()
        do {
            for day in activity.days() where uploaded[day.key].map({ $0 < day.modified }) ?? true {
                let input = ScreenUpload(deviceId: deviceId, deviceName: Host.current().localizedName ?? "Mac", date: day.date, spans: activity.spans(on: day.date))
                try await api.uploadScreenTime(input)
                try Task.checkCancellation()
                uploaded[day.key] = day.modified; lastUpload = .now
                try JSONEncoder().encode(uploaded).write(to: directory.appendingPathComponent("screen-uploads.json"), options: .atomic)
            }
            let known = try await api.knownScreenIcons()
            var icons: [String: String] = [:]
            for span in activity.spans(on: .now) where !known.contains(span.bundleID) && icons[span.bundleID] == nil {
                guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: span.bundleID),
                      let tiff = NSWorkspace.shared.icon(forFile: url.path).tiffRepresentation,
                      let bitmap = NSBitmapImageRep(data: tiff), let png = bitmap.representation(using: .png, properties: [:]), png.count <= 256 * 1024 else { continue }
                icons[span.bundleID] = png.base64EncodedString()
            }
            if !icons.isEmpty { try await api.uploadScreenIcons(icons) }
            error = nil
        } catch is CancellationError {} catch { self.error = error.localizedDescription }
    }
    func load(date: Date, days: Int) async {
        #if DEBUG
        if demo {
            day = ScreenTimePreview.day(date)
            overview = ScreenOverview(days: (0..<days).compactMap { offset in
                guard let value = Calendar.current.date(byAdding: .day, value: -offset, to: date), let summary = ScreenTimePreview.day(value).summary else { return nil }
                return ScreenOverview.Day(date: DayKey.string(for: value), summary: summary)
            }.reversed())
            error = nil
            return
        }
        #endif
        loadGeneration += 1; let generation = loadGeneration
        loading = true
        defer { if generation == loadGeneration { loading = false } }
        let key = DayKey.string(for: date), cache = directory.appendingPathComponent("screen-\(key).json")
        let from = Calendar.current.date(byAdding: .day, value: -(days - 1), to: date) ?? date
        let rangeCache = directory.appendingPathComponent("screen-range-\(DayKey.string(for: from))-\(key).json")
        do {
            guard let api, !demo else { throw BtdError.rejected("Demo has no recorded activity.") }
            let value = try await api.screenTimeDay(key)
            let range = try await api.screenTimeOverview(from: DayKey.string(for: from), to: key)
            guard generation == loadGeneration else { return }
            day = value; overview = range; error = nil
            try BtdJSON.encoder().encode(value).write(to: cache, options: .atomic)
            try BtdJSON.encoder().encode(range).write(to: rangeCache, options: .atomic)
            if Calendar.current.isDateInToday(date) { todaySeconds = value.summary?.total ?? 0 }
        } catch {
            guard generation == loadGeneration else { return }
            day = demo ? ScreenDay.local(date: date, spans: []) : (try? BtdJSON.decoder().decode(ScreenDay.self, from: Data(contentsOf: cache)))
                ?? ScreenDay.local(date: date, spans: demo ? [] : activity.spans(on: date))
            overview = (try? BtdJSON.decoder().decode(ScreenOverview.self, from: Data(contentsOf: rangeCache))) ?? ScreenOverview(days: (0..<days).compactMap { offset in
                guard let date = Calendar.current.date(byAdding: .day, value: offset, to: from) else { return nil }
                let key = DayKey.string(for: date)
                let cache = directory.appendingPathComponent("screen-\(key).json")
                let snapshot = (try? BtdJSON.decoder().decode(ScreenDay.self, from: Data(contentsOf: cache)))
                    ?? ScreenDay.local(date: date, spans: demo ? [] : activity.spans(on: date))
                guard let summary = snapshot.summary else { return nil }
                return ScreenOverview.Day(date: key, summary: summary)
            })
            self.error = demo ? nil : "Offline view: " + error.localizedDescription
        }
    }
}
