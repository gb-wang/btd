import Foundation
import Observation
import BtdKit

/// The iPhone app's session: who is signed in, the server, and the Plane work items
/// it mirrors. Tasks live in Plane; nothing here keeps its own copy or a queue of edits.
@Observable @MainActor final class MobileClient {
    private(set) var session: BtdSession?
    private(set) var accountName: String?
    private(set) var api: BtdAPIClient?
    /// Open work items and the ones around the calendar's month.
    private(set) var plane: PlaneModel?
    var error: String?
    var signingIn = false
    let demo: Bool
    let directory: URL
    @ObservationIgnored private let preferences: UserDefaults
    @ObservationIgnored private var runner: Task<Void, Never>?
    @ObservationIgnored private var generation = 0

    init(directory: URL, preferences: UserDefaults = .standard, demo: PlaneModel? = nil) {
        self.directory = directory; self.preferences = preferences; self.demo = demo != nil
        if let demo { plane = demo; accountName = "Demo account"; return }
        guard let data = preferences.data(forKey: "native.session"), let saved = try? BtdJSON.decoder().decode(BtdSession.self, from: data),
              let value = try? BtdSession(server: saved.server, account: saved.account) else { return }
        session = value
        accountName = preferences.string(forKey: "native.name.\(value.key)")
        // The last copy is readable before the server answers, and without a token.
        plane = PlaneModel(transport: nil, directory: directory.appendingPathComponent(value.key).appendingPathComponent("plane"))
    }
    var connected: Bool { demo || session != nil }
    var accountDirectory: URL { session.map { directory.appendingPathComponent($0.key) } ?? directory.appendingPathComponent("demo") }
    /// One line at the bottom of each tab: where the work items stand.
    var syncLabel: String {
        if demo { return "Demo · offline" }
        guard session != nil else { return "Signed out" }
        guard api != nil, let plane else { return "Sign in again" }
        if let error = plane.error { return error }
        guard let at = plane.syncedAt else { return plane.loading ? "Loading work items…" : "Waiting for the server" }
        return "Work items · refreshed " + at.formatted(date: .omitted, time: .shortened)
    }
    var healthy: Bool { demo || (plane?.connected == true && plane?.error == nil) }

    /// Called when the app becomes active: connects if needed, then follows the server's change signal.
    func start() {
        guard !demo, runner == nil, let session else { return }
        if api == nil {
            guard let token = TokenKeychain.token(for: session) else { return }
            let api = BtdAPIClient(configuration: session, token: token)
            self.api = api
            plane = PlaneModel(transport: api, directory: accountDirectory.appendingPathComponent("plane"))
        }
        guard let api, let plane else { return }
        runner = Task { [weak plane] in
            var wait = 2.0
            while !Task.isCancelled {
                await plane?.refresh()
                let refresher = Task { [weak plane] in
                    while !Task.isCancelled {
                        do { try await Task.sleep(for: .seconds(300)) } catch { return }
                        await plane?.refresh()
                    }
                }
                do { for try await _ in api.dirtyEvents() { wait = 2; await plane?.refresh() } } catch {}
                refresher.cancel()
                do { try await Task.sleep(for: .seconds(wait)) } catch { return }
                wait = min(wait * 2, 60)
            }
        }
    }
    func suspend() { runner?.cancel(); runner = nil }
    func syncNow() async { await plane?.refresh() }

    /// Apps sign in with an access token created on the web (Settings → Security & API).
    func connect(server: String, token: String) async {
        guard !demo, !signingIn else { return }
        signingIn = true; defer { signingIn = false }
        generation += 1; let request = generation
        do {
            let url = try ServerAddress.normalize(server)
            let bearer = token.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !bearer.isEmpty else { throw BtdError.unauthorized }
            let provisional = try BtdSession(server: url, account: "verify")
            let identity = try await BtdAPIClient(configuration: provisional, token: bearer).account()
            let saved = try BtdSession(server: url, account: String(identity.id))
            let api = BtdAPIClient(configuration: saved, token: bearer)
            // The token must at least read work items; a narrower one is refused here, not later.
            _ = try await api.planeItems()
            try Task.checkCancellation(); guard request == generation else { return }
            try TokenKeychain.save(bearer, for: saved)
            suspend(); session = saved; accountName = identity.name; self.api = api
            preferences.set(try BtdJSON.encoder().encode(saved), forKey: "native.session")
            preferences.set(identity.name, forKey: "native.name.\(saved.key)")
            plane = PlaneModel(transport: api, directory: accountDirectory.appendingPathComponent("plane"))
            error = nil
            start()
        } catch { self.error = error.localizedDescription }
    }
    func signOut() {
        guard !demo else { return }
        generation += 1; suspend()
        do { if let session { try TokenKeychain.remove(for: session) } }
        catch { self.error = error.localizedDescription; return }
        preferences.removeObject(forKey: "native.session")
        session = nil; accountName = nil; api = nil; plane = nil
    }

    // MARK: work items

    /// Where a new item goes when nothing was chosen: the last project used, else the first.
    var defaultProject: String? {
        let projects = plane?.projects ?? []
        return projects.first { $0.id == preferences.string(forKey: "native.addProject") }?.id ?? projects.first?.id
    }
    /// Adds a work item. A failure is shown and the caller keeps its draft.
    @discardableResult func add(_ title: String, projectId: String?, due: String?) async -> Bool {
        guard let plane else { error = "Sign in before adding work items."; return false }
        guard let project = projectId ?? defaultProject else {
            error = "There is no project yet. Add one on the web in Settings › Projects."
            return false
        }
        guard await plane.create(projectId: project, title: title, due: due) != nil else { error = plane.error; return false }
        preferences.set(project, forKey: "native.addProject")
        return true
    }
    /// The ring: an open item is marked done in Plane, a finished one reopened.
    func toggle(_ item: PlaneItem) {
        Task { if let plane, await plane.toggle(item) == nil { error = plane.error } }
    }
    @discardableResult func update(_ item: PlaneItem, _ patch: PlaneItemPatch) async -> Bool {
        guard let plane else { return false }
        if await plane.update(item, patch) == nil { error = plane.error; return false }
        return true
    }
}

/// Synthetic preview only; the production app cannot enable it.
enum IOSPreview {
    static func plane(now: Date = .now) -> PlaneModel {
        func day(_ offset: Int) -> String { DayKey.string(for: Calendar.current.date(byAdding: .day, value: offset, to: now) ?? now) }
        let states = [PlaneState(id: "s0", name: "Backlog", group: .backlog), PlaneState(id: "s1", name: "Todo", group: .unstarted),
                      PlaneState(id: "s2", name: "In Progress", group: .started), PlaneState(id: "s3", name: "Done", group: .completed)]
        let projects = [PlaneProject(id: "p-work", identifier: "WRK", name: "Work", states: states), PlaneProject(id: "p-study", identifier: "STU", name: "Study", states: states)]
        func item(_ n: Int, _ project: String, _ title: String, _ state: Int, _ priority: PlanePriority, due: Int?, done: Bool = false) -> PlaneItem {
            let key = (project == "p-work" ? "WRK-" : "STU-") + String(n)
            return PlaneItem(id: key.lowercased(), projectId: project, identifier: key, title: title, state: states[state], priority: priority, due: due.map(day),
                             completedAt: done ? now : nil, link: "https://plane.example.test/synthetic/browse/\(key)/")
        }
        return PlaneModel(preview: [item(1, "p-work", "Draft the workshop outline", 2, .high, due: 0), item(1, "p-study", "Review chapter seven", 1, .urgent, due: 0),
                                    item(2, "p-work", "Plan the accessibility audit", 0, .urgent, due: nil), item(2, "p-study", "Send the reading notes", 1, .none, due: -2),
                                    item(3, "p-work", "Publish the meeting notes", 3, .low, due: 0, done: true)], projects: projects)
    }
    static func screenDay(_ date: Date) -> ScreenDay {
        let start = Calendar.current.startOfDay(for: date).addingTimeInterval(9 * 3600)
        return ScreenDay.local(date: date, spans: [
            ActivitySpan(start: start, end: start.addingTimeInterval(3600), bundleID: "com.apple.dt.Xcode", appName: "Xcode", title: "Calendar.swift"),
            ActivitySpan(start: start.addingTimeInterval(3900), end: start.addingTimeInterval(5700), bundleID: "com.apple.Preview", appName: "Preview", title: "Research.pdf"),
            ActivitySpan(start: start.addingTimeInterval(6000), end: start.addingTimeInterval(6600), bundleID: "com.apple.mail", appName: "Mail")])
    }
}
