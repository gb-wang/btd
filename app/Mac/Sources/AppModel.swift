import SwiftUI
import BtdKit
import Observation

enum Page: String, CaseIterable, Identifiable {
    case calendar = "Calendar", screenTime = "Screen time"
    var id: Self { self }
    var symbol: String {
        switch self { case .calendar: "calendar"; case .screenTime: "chart.bar.xaxis" }
    }
    var shortcut: KeyEquivalent {
        switch self { case .calendar: "1"; case .screenTime: "2" }
    }
}

/// The Mac app's state. Tasks are Plane work items, read and written through the btd
/// server (`PlaneModel`); the calendar, the project timer, projects and the recorder
/// sit beside them. Nothing here keeps its own copy of a task.
@Observable @MainActor final class AppModel {
    var page: Page = .calendar
    /// The day selected in the calendar, shared by the grid and the sidebar, and the date the grid is turned to.
    var calendarDay = Date.now
    var calendarAnchor = Date.now
    var screenDate = Date.now
    var screenRange = 1
    var screenCategory: String?
    /// The Plane project picked in the sidebar, or nil for every item.
    var projectFilter: String?
    var search = ""
    var notice: String?
    var error: String?
    var session: BtdSession?
    var accountName: String?
    @ObservationIgnored private(set) var api: BtdAPIClient?
    /// Open work items and the ones around the calendar's range.
    var plane: PlaneModel?
    var screenTime: ScreenTimeModel?
    var calendar: CalendarModel?
    @ObservationIgnored private var menuFeed: (page: CalendarModel, menu: CalendarModel)?
    /// The menu bar calendar browses its own month, so it never competes with the
    /// Calendar page over one model's visible range. Follows the signed-in account.
    var menuCalendar: CalendarModel? {
        guard let calendar else { return nil }
        if menuFeed?.page !== calendar { menuFeed = (calendar, calendar.sibling()) }
        return menuFeed?.menu
    }
    var projectTimer: ProjectTimerModel?
    /// Projects, rules and hand-assigned periods (docs/PROJECTS.md).
    var projects: ProjectsModel?
    var timerAway: ProjectTimerAwayReview?
    var timerPresented = false
    var settingsPresented = false
    /// Opens Settings at Calendar the next time it appears.
    var settingsOpensCalendar = false
    let demo: Bool
    @ObservationIgnored let native = NativeServices()
    @ObservationIgnored private var timerTask: Task<Void, Never>?
    @ObservationIgnored private var started = false
    @ObservationIgnored private var sessionGeneration = 0
    @ObservationIgnored private let preferences: UserDefaults
    @ObservationIgnored private let directory: URL
    @ObservationIgnored private var projectsTask: Task<Void, Never>?
    @ObservationIgnored private var eventsTask: Task<Void, Never>?
    @ObservationIgnored private let launch = LaunchOptions.parse()
    /// The account folder the recorder writes to.
    ///
    /// This follows the account that is actually signed in, and does not
    /// change when `--url` names a different server. Recording continues into
    /// the same place while waiting to sign in, and the activity stays under
    /// the account it belongs to.
    @ObservationIgnored private var recorderKey: String?

    init(demoOverride: Bool? = nil) {
        #if DEBUG
        demo = demoOverride ?? ((CommandLine.arguments.contains("--demo") || CommandLine.arguments.contains("--self-test")) || DevelopmentChecks.launchCheckPath != nil || Bundle.main.bundleIdentifier == "me.gbwang.btd.preview")
        #else
        demo = false
        #endif
        preferences = demo ? UserDefaults(suiteName: "me.gbwang.btd.demo")! : .standard
        if !demo && AppPreferences.isProduction, let legacy = UserDefaults(suiteName: "me.gbwang.btd.local") {
            AppPreferences.migrate(into: preferences, from: legacy)
        }
        directory = ProcessInfo.processInfo.environment["BTD_DATA_DIRECTORY"].map { URL(fileURLWithPath: $0) }
            ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("me.gbwang.btd")
        do {
            if demo {
                plane = Self.demoPlane()
                notice = "Demo · nothing is saved"
            } else if let saved = preferences.data(forKey: "session") {
                let savedSession = try BtdJSON.decoder().decode(BtdSession.self, from: saved)
                session = try BtdSession(server: savedSession.server, account: savedSession.account)
                accountName = preferences.string(forKey: "accountName.\(savedSession.key)")
                plane = PlaneModel(transport: nil, directory: directory.appendingPathComponent(savedSession.key).appendingPathComponent("plane"))
                recorderKey = savedSession.key
                let timerDirectory = directory.appendingPathComponent(savedSession.key).appendingPathComponent("project-timer")
                projectTimer = ProjectTimerModel(directory: timerDirectory, api: nil)
                timerAway = ProjectTimerAwayReview(directory: timerDirectory)
                projects = ProjectsModel(directory: directory.appendingPathComponent(savedSession.key).appendingPathComponent("projects"), transport: nil)
            }
            if demo { screenTime = ScreenTimeModel(directory: FileManager.default.temporaryDirectory, api: nil, demo: true) }
            #if DEBUG
            if demo { calendar = CalendarPreview.model(); projects = ProjectsPreview.model() }
            #endif
            #if DEBUG
            if let requested = DevelopmentChecks.page { page = requested }
            #endif
            applyLaunchServer()
        } catch { self.error = error.localizedDescription }
    }
    /// Open items after the sidebar's project filter and the search field.
    var filtered: [PlaneItem] {
        (plane?.items ?? []).filter { item in
            (projectFilter == nil || item.projectId == projectFilter)
                && (search.isEmpty || (item.identifier + " " + item.title).localizedCaseInsensitiveContains(search))
        }
    }
    var connected: Bool { demo || session != nil }
    /// One line under the sidebar: where the work items stand.
    var syncLabel: String {
        if demo { return "Demo · offline" }
        guard session != nil, let plane else { return "Sign in to begin" }
        if let error = plane.error { return error }
        guard let at = plane.syncedAt else { return plane.loading ? "Loading work items…" : "Waiting for the server" }
        return "Work items · refreshed " + at.formatted(date: .omitted, time: .shortened)
    }
    var planeHealthy: Bool { demo || (plane?.connected == true && plane?.error == nil) }
    /// The server named on the command line, if any. Settings offers it as the
    /// address to sign in to.
    var launchServer: String? { launch.server.map(ServerAddress.canonical) }

    func start() {
        guard !started else { return }
        started = true
        native.openSettings = { [weak self] in self?.native.openMain?(); self?.settingsPresented = true }
        native.toggleTimer = { [weak self] in
            self?.native.openMain?()
            self?.timerPresented = true
        }
        native.menuBarContent = { [weak self] panel in
            guard let self else { return AnyView(EmptyView()) }
            return AnyView(MenuBarPanelView(model: self, panel: panel))
        }
        native.createMenuBar()
        timerTask = Task { [weak self] in
            while !Task.isCancelled {
                self?.tick()
                do { try await Task.sleep(for: .seconds(1)) } catch { return }
            }
        }
        native.showCalendar = { [weak self] in self?.settingsPresented = false; self?.page = .calendar }
        native.registerShortcut(choice: preferences.integer(forKey: "captureShortcut"))
        if !demo, let session {
            if let token = TokenKeychain.token(for: session) {
                install(api: BtdAPIClient(configuration: session, token: token))
            } else {
                // Local activity and permission checks must remain available if
                // a rebuilt binary needs sign in before it can read its token.
                installRecorder(api: nil)
            }
        } else if !demo, screenTime == nil {
            // No session yet, for example a first launch with `--url`. The
            // recorder still starts, so recording is not silently lost while
            // waiting to sign in.
            installRecorder(api: nil)
        }
    }
    /// Applies `--url` from the command line.
    ///
    /// The flag chooses which server the app talks to. It does not sign in, and
    /// it does not delete anything: the saved session, its Keychain token and
    /// the recorded activity stay where they are, so the recorder keeps its
    /// history and its permission state.
    ///
    /// The saved session is left on disk untouched. Signing back in to it needs
    /// no re-entry, and the recorded activity stays under its own account.
    private func applyLaunchServer() {
        guard !demo else { return }
        if let invalid = launch.invalidServer {
            error = "That server address cannot be used: \(invalid). Use HTTPS, or HTTP on localhost."
            return
        }
        guard let server = launch.server else { return }
        if let session, launch.matches(session) { return }
        // A different server means a different account. Show an empty, signed out app and keep the saved session.
        session = nil; accountName = nil; api = nil; eventsTask?.cancel(); plane = nil; calendar = nil
        notice = "Using \(ServerAddress.canonical(server)). Sign in to connect."
        error = nil
    }
    /// The Mac signs in with an access token made on the web; passwords only work in the browser.
    func connect(server: String, token: String) async {
        guard !demo else { error = "Demo mode does not connect to a server."; return }
        sessionGeneration += 1
        let generation = sessionGeneration
        do {
            let url = try ServerAddress.normalize(server)
            guard !AppPreferences.isProduction || ServerAddress.canonical(url) == AppPreferences.productionServer else {
                throw BtdError.rejected("This production app connects to https://btd.gbwang.me.")
            }
            let bearer = token.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !bearer.isEmpty else { throw BtdError.unauthorized }
            let temporary = try BtdSession(server: url, account: "verifying")
            let identity = try await BtdAPIClient(configuration: temporary, token: bearer).account()
            let configuration = try BtdSession(server: url, account: String(identity.id))
            let api = BtdAPIClient(configuration: configuration, token: bearer)
            // The token must at least read work items; a narrower one is refused here, not later.
            _ = try await api.planeItems()
            try Task.checkCancellation()
            guard generation == sessionGeneration else { return }
            try TokenKeychain.save(bearer, for: configuration)
            projectTimer?.suspend(); projectTimer = nil; timerAway = nil
            accountName = identity.name
            preferences.set(identity.name, forKey: "accountName.\(configuration.key)")
            session = configuration; preferences.set(try BtdJSON.encoder().encode(configuration), forKey: "session")
            recorderKey = configuration.key
            projectFilter = nil; search = ""; self.error = nil
            install(api: api)
            settingsPresented = false
        } catch { self.error = error.localizedDescription }
    }
    func signOut() {
        guard !demo else { return }
        sessionGeneration += 1
        do {
            if let session { try TokenKeychain.remove(for: session) }
            projectTimer?.suspend(); projectTimer = nil; timerAway = nil; timerPresented = false; projects = nil; projectsTask?.cancel()
            screenTime?.stop(); screenTime = nil; calendar = nil
            eventsTask?.cancel(); plane = nil; session = nil; accountName = nil; api = nil
            preferences.removeObject(forKey: "session")
            projectFilter = nil
            // The recorder keeps its folder, so the recorded activity of the
            // account that just left stays on this Mac.
            recorderKey = nil
            notice = "Signed out · recorded activity stays on this Mac"
        } catch { self.error = error.localizedDescription }
    }
    /// Everything that needs the server: work items, the change signal, the calendar,
    /// the timer, projects and the recorder's uploads.
    private func install(api: BtdAPIClient) {
        self.api = api
        let folder = directory.appendingPathComponent(api.configuration.key)
        if accountName == nil {
            Task { [weak self] in
                guard let identity = try? await api.account(), let self, self.session == api.configuration else { return }
                self.accountName = identity.name
                self.preferences.set(identity.name, forKey: "accountName.\(api.configuration.key)")
            }
        }
        let plane = PlaneModel(transport: api, directory: folder.appendingPathComponent("plane"))
        self.plane = plane
        calendar = CalendarModel(api: api, directory: folder.appendingPathComponent("calendar"))
        projectTimer?.suspend()
        let timer = ProjectTimerModel(directory: folder.appendingPathComponent("project-timer"), api: api)
        projectTimer = timer
        timerAway = ProjectTimerAwayReview(directory: folder.appendingPathComponent("project-timer"))
        timer.startPolling()
        let projects = ProjectsModel(directory: folder.appendingPathComponent("projects"), transport: api)
        self.projects = projects
        projectsTask?.cancel()
        // Week totals feed the project chips; suggestions appear in Screen time and Settings.
        projectsTask = Task { [weak projects] in
            while !Task.isCancelled, let projects {
                await projects.refresh()
                await projects.loadTotals()
                await projects.loadSuggestions()
                do { try await Task.sleep(for: .seconds(600)) } catch { return }
            }
        }
        // The server says when something changed (Plane's webhook, another device); until
        // then a refresh every five minutes matches the server's own. A dropped stream
        // reconnects after a pause that grows to a minute.
        eventsTask?.cancel()
        eventsTask = Task { [weak plane, weak projects] in
            var wait = 2.0
            while !Task.isCancelled {
                await plane?.refresh()
                let refresher = Task { [weak plane] in
                    while !Task.isCancelled {
                        do { try await Task.sleep(for: .seconds(300)) } catch { return }
                        await plane?.refresh()
                    }
                }
                do {
                    for try await _ in api.dirtyEvents() {
                        wait = 2
                        await plane?.refresh()
                        await projects?.refresh()
                    }
                } catch {}
                refresher.cancel()
                do { try await Task.sleep(for: .seconds(wait)) } catch { return }
                wait = min(wait * 2, 60)
            }
        }
        installRecorder(api: api)
    }
    private func installRecorder(api: BtdAPIClient?) {
        screenTime?.stop()
        // The recorder follows the account, not the server named on the command
        // line. When no account is signed in yet it writes to a local folder,
        // and it keeps writing there until one is.
        let folder = directory.appendingPathComponent(recorderKey ?? "local")
        let screen = ScreenTimeModel(directory: folder, api: api, demo: demo)
        screenTime = screen; screen.start()
    }
    /// Refreshes work items now, for the header button and ⌥⌘R.
    func syncNow() { Task { await plane?.refresh() } }

    // MARK: work items

    /// Adds a work item. A failure is shown and the caller keeps its draft.
    @discardableResult func add(_ title: String, projectId: String?, due: String? = nil) async -> Bool {
        guard let plane else { error = "Sign in before adding work items."; return false }
        guard let project = projectId ?? projectFilter ?? defaultProject else {
            error = "There is no project yet. Add one on the web in Settings › Projects."
            return false
        }
        guard let item = await plane.create(projectId: project, title: title, due: due) else { error = plane.error; return false }
        preferences.set(project, forKey: "addProject")
        notice = "Added \(item.identifier) to \(plane.project(project)?.name ?? "the project")"
        return true
    }
    /// Where a new item goes when nothing was chosen: the last project used, else the first.
    var defaultProject: String? {
        let projects = plane?.projects ?? []
        return projects.first { $0.id == preferences.string(forKey: "addProject") }?.id ?? projects.first?.id
    }
    /// The ring: an open item is marked done in Plane, a finished one reopened.
    func toggle(_ item: PlaneItem) {
        Task {
            guard let plane else { return }
            if await plane.toggle(item) == nil { error = plane.error }
        }
    }
    func setDue(_ item: PlaneItem, to due: String?) {
        Task {
            guard let plane else { return }
            if await plane.update(item, PlaneItemPatch(due: .some(due))) == nil { error = plane.error }
        }
    }
    func open(_ item: PlaneItem) {
        guard let url = item.url else { error = "This work item has no link to Plane."; return }
        NSWorkspace.shared.open(url)
    }
    /// The btd project a work item's time goes to: the one tied to its Plane project.
    func project(for item: PlaneItem) -> BtdProject? { projects?.project(planeId: item.projectId) }

    // MARK: project time

    /// Open work items by the btd project their time goes to, for "Add to a work item".
    var projectTaskGroups: [ProjectTaskGroup] {
        guard let projects, let plane else { return [] }
        return projects.active.compactMap { project in
            guard let planeId = project.planeId else { return nil }
            let items = plane.items.filter { $0.projectId == planeId }.sorted { PlaneAgenda.order($0, $1) }
            return items.isEmpty ? nil : ProjectTaskGroup(project: project.tag, title: project.title, tasks: Array(items.prefix(12)))
        }
    }

    /// Records the ranges as work on a project, around any time another session already holds.
    func addTime(_ ranges: [ProjectRange], project: String, item: PlaneItem? = nil) async -> Bool {
        guard let timer = projectTimer else { error = "Connect to the server before adding time to a project."; return false }
        let segments = ProjectFreeTime.segments(in: ranges, taken: timer.allSessions, now: Date.now.addingTimeInterval(timer.serverOffset))
        guard !segments.isEmpty else { error = "That time is already on a timer session."; return false }
        return await timer.log(project: project, item: item, segments: segments)
    }
    func tick() {
        screenTime?.updateTotal()
        let active = projectTimer?.active
        if !demo, let timer = projectTimer {
            let idle = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!)
            timerAway?.sample(session: active, deviceId: timer.deviceId, idleFor: idle)
            if timerAway?.candidate != nil { timerPresented = true }
        }
        native.setMenuBarTimer(running: active != nil)
    }
    func setShortcut(_ choice: Int) { preferences.set(choice, forKey: "captureShortcut"); native.registerShortcut(choice: choice) }
    var shortcut: Int { preferences.integer(forKey: "captureShortcut") }

    /// Synthetic work items for demo mode and screenshots.
    static func demoPlane(now: Date = .now) -> PlaneModel {
        let calendar = Calendar.current
        func day(_ offset: Int) -> String { DayKey.string(for: calendar.date(byAdding: .day, value: offset, to: now) ?? now) }
        let states = [PlaneState(id: "s0", name: "Backlog", group: .backlog), PlaneState(id: "s1", name: "Todo", group: .unstarted),
                      PlaneState(id: "s2", name: "In Progress", group: .started, color: "#f59e0b"), PlaneState(id: "s3", name: "Done", group: .completed, color: "#16a34a")]
        let projects = [PlaneProject(id: "p-study", identifier: "STU", name: "Study", states: states), PlaneProject(id: "p-work", identifier: "WRK", name: "Work", states: states),
                        PlaneProject(id: "p-home", identifier: "HOME", name: "Home", states: states)]
        let rows: [(String, String, Int, PlanePriority, Int?, Double?)] = [
            ("p-study", "Outline the essay", 2, .high, 0, nil), ("p-study", "Review chapter 7", 1, .urgent, 0, nil), ("p-home", "Book a dentist appointment", 0, .medium, nil, nil),
            ("p-home", "Water the plants", 1, .none, 1, nil), ("p-study", "Submit the lab report", 1, .none, 4, nil), ("p-home", "Renew the library books", 3, .none, -1, -20),
            ("p-work", "Send the workshop outline", 1, .high, -1, nil), ("p-work", "Plan the accessibility audit", 0, .urgent, nil, nil), ("p-study", "Compare course options", 1, .high, 9, nil),
            ("p-work", "Review the project checklist", 2, .none, 2, nil), ("p-study", "Sketch next month's reading plan", 0, .none, nil, nil), ("p-work", "Publish the meeting notes", 3, .low, 0, 0),
        ]
        var counts: [String: Int] = [:]
        let items = rows.map { row -> PlaneItem in
            counts[row.0, default: 0] += 1
            let key = (projects.first { $0.id == row.0 }?.identifier ?? "SYN") + "-\(counts[row.0]!)"
            return PlaneItem(id: key.lowercased(), projectId: row.0, identifier: key, title: row.1, state: states[row.2], priority: row.3, due: row.4.map(day),
                             completedAt: row.5.map { now.addingTimeInterval($0 * 3600) }, link: "https://plane.example.test/synthetic/browse/\(key)/")
        }
        return PlaneModel(preview: items, projects: projects)
    }
}
