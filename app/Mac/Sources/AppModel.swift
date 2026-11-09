import SwiftUI
import BtdKit
import Observation

enum Page: String, CaseIterable, Identifiable {
    case dashboard = "Dashboard", tasks = "Tasks", calendar = "Calendar", screenTime = "Screen time", analytics = "Analytics"
    var id: Self { self }
    var symbol: String {
        switch self { case .dashboard: "square.grid.2x2"; case .tasks: "checklist"; case .calendar: "calendar"; case .screenTime: "chart.bar.xaxis"; case .analytics: "chart.xyaxis.line" }
    }
    var shortcut: KeyEquivalent {
        switch self { case .dashboard: "1"; case .tasks: "2"; case .calendar: "3"; case .screenTime: "4"; case .analytics: "5" }
    }
}

@Observable @MainActor final class AppModel {
    var tasks: [BtdTask] = []
    var taskEvents: [TaskEvent] = []
    var taskOpenedAt: [String: Date] = [:]
    var page: Page = .dashboard
    #if DEBUG
    var taskView = DevelopmentChecks.tasksView
    #else
    var taskView = "List"
    #endif
    var screenDate = Date.now
    var screenRange = 1
    var screenCategory: String?
    var tag: String?
    var search = ""
    var selected: BtdTask?
    var notice: String?
    var error: String?
    var session: BtdSession?
    var accountName: String?
    @ObservationIgnored private(set) var api: BtdAPIClient?
    var sync: SyncEngine?
    var screenTime: ScreenTimeModel?
    var words: WordsModel?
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
    var pendingCount = 0
    var completionCandidate: BtdTask?
    var confirmation: GlassConfirmation?
    let demo: Bool
    @ObservationIgnored var store: TaskStore?
    @ObservationIgnored let native = NativeServices()
    @ObservationIgnored private var syncTask: Task<Void, Never>?
    @ObservationIgnored private var timerTask: Task<Void, Never>?
    @ObservationIgnored private var started = false
    @ObservationIgnored private var sessionGeneration = 0
    @ObservationIgnored private var refreshGeneration = 0
    @ObservationIgnored private var priorityTask: Task<Void, Never>?
    @ObservationIgnored private var lastPriorityRefresh = Date.distantPast
    @ObservationIgnored private let preferences: UserDefaults
    @ObservationIgnored private let directory: URL
    @ObservationIgnored private var projectsTask: Task<Void, Never>?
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
                store = try TaskStore(); try store?.seed(Self.demoTasks())
                notice = "Demo · changes stay in memory"
            } else if let saved = preferences.data(forKey: "session") {
                let savedSession = try BtdJSON.decoder().decode(BtdSession.self, from: saved)
                session = try BtdSession(server: savedSession.server, account: savedSession.account)
                accountName = preferences.string(forKey: "accountName.\(savedSession.key)")
                try openStore(for: savedSession)
                recorderKey = savedSession.key
                let timerDirectory = directory.appendingPathComponent(savedSession.key).appendingPathComponent("project-timer")
                projectTimer = ProjectTimerModel(directory: timerDirectory, api: nil)
                timerAway = ProjectTimerAwayReview(directory: timerDirectory)
                projects = ProjectsModel(directory: directory.appendingPathComponent(savedSession.key).appendingPathComponent("projects"), transport: nil)
            }
            refresh()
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
    var allTags: [String] { Set(tasks.filter { $0.deletedAt == nil }.flatMap(\.tags)).sorted() }
    var active: [BtdTask] { tasks.filter(\.isActive) }
    var filtered: [BtdTask] {
        tasks.filter { task in
            (tag == nil || task.tags.contains(tag!)) && (search.isEmpty || (task.title + " " + task.notes).localizedCaseInsensitiveContains(search))
        }
    }
    var connected: Bool { demo || session != nil }
    var syncLabel: String { demo ? "Demo · offline" : sync?.label ?? (session == nil ? "Sign in to begin" : "Sign in again") }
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
        native.captureContent = { [weak self] in
            guard let self else { return AnyView(EmptyView()) }
            return AnyView(CapturePanel(model: self))
        }
        native.registerShortcut(choice: preferences.integer(forKey: "captureShortcut"))
        if !demo, let session, let store {
            if let token = TokenKeychain.token(for: session) {
                let api = BtdAPIClient(configuration: session, token: token)
                installSync(store: store, api: api)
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
    private func openStore(for session: BtdSession) throws {
        let folder = directory.appendingPathComponent(session.key)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        store = try TaskStore(path: folder.appendingPathComponent("tasks.sqlite").path)
        taskOpenedAt = try store?.taskOpenDates() ?? [:]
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
        // A different server means a different account and a different local
        // store. Show an empty, signed out app and keep the saved session.
        session = nil; accountName = nil; api = nil; store = nil; sync?.stop(); syncTask?.cancel(); sync = nil; calendar = nil
        pendingCount = 0
        tasks = []; taskEvents = []; taskOpenedAt = [:]; selected = nil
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
            _ = try await api.bootstrap()
            try Task.checkCancellation()
            guard generation == sessionGeneration else { return }
            try TokenKeychain.save(bearer, for: configuration)
            projectTimer?.suspend(); projectTimer = nil; timerAway = nil
            sync?.stop(); syncTask?.cancel()
            try openStore(for: configuration)
            accountName = identity.name
            preferences.set(identity.name, forKey: "accountName.\(configuration.key)")
            session = configuration; preferences.set(try BtdJSON.encoder().encode(configuration), forKey: "session")
            recorderKey = configuration.key
            tag = nil; search = ""; selected = nil; self.error = nil
            refresh()
            if let store { installSync(store: store, api: api) }
            settingsPresented = false
        } catch { self.error = error.localizedDescription }
    }
    func signOut() {
        guard !demo else { return }
        sessionGeneration += 1
        do {
            if let session { try TokenKeychain.remove(for: session) }
            projectTimer?.suspend(); projectTimer = nil; timerAway = nil; timerPresented = false; projects = nil; projectsTask?.cancel()
            screenTime?.stop(); screenTime = nil; words = nil; calendar = nil
            sync?.stop(); syncTask?.cancel(); sync = nil; store = nil; session = nil; accountName = nil; api = nil
            preferences.removeObject(forKey: "session")
            tasks = []; taskOpenedAt = [:]; selected = nil; pendingCount = 0
            // The recorder keeps its folder, so the recorded activity of the
            // account that just left stays on this Mac.
            recorderKey = nil
            notice = "Signed out · offline data stays on this Mac"
        } catch { self.error = error.localizedDescription }
    }
    private func installSync(store: TaskStore, api: BtdAPIClient) {
        self.api = api
        if accountName == nil {
            Task { [weak self] in
                guard let identity = try? await api.account(), let self, self.session == api.configuration else { return }
                self.accountName = identity.name
                self.preferences.set(identity.name, forKey: "accountName.\(api.configuration.key)")
            }
        }
        let engine = SyncEngine(store: store, api: api)
        engine.onChange = { [weak self] in
            Task { [weak self] in
                await self?.refreshAfterSync()
                await self?.words?.prefetch()
            }
        }
        sync = engine; engine.start()
        calendar = CalendarModel(api: api, directory: directory.appendingPathComponent(api.configuration.key).appendingPathComponent("calendar"))
        projectTimer?.suspend()
        let timer = ProjectTimerModel(directory: directory.appendingPathComponent(api.configuration.key).appendingPathComponent("project-timer"), api: api)
        timer.onTasksChanged = { [weak self, weak engine] in
            await engine?.sync()
            await self?.refreshAfterSync()
        }
        projectTimer = timer
        timerAway = ProjectTimerAwayReview(directory: directory.appendingPathComponent(api.configuration.key).appendingPathComponent("project-timer"))
        timer.startPolling()
        let projects = ProjectsModel(directory: directory.appendingPathComponent(api.configuration.key).appendingPathComponent("projects"), transport: api)
        self.projects = projects
        projectsTask?.cancel()
        // Week totals feed the tag chips; suggestions appear in Screen time and Settings.
        projectsTask = Task { [weak projects] in
            while !Task.isCancelled, let projects {
                await projects.refresh()
                await projects.loadTotals()
                await projects.loadSuggestions()
                do { try await Task.sleep(for: .seconds(600)) } catch { return }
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
        words = WordsModel(directory: folder, api: api)
    }
    func syncNow() {
        guard syncTask == nil, let engine = sync else { return }
        syncTask = Task { [weak self] in
            await engine.sync()
            self?.syncTask = nil
        }
    }
    /// Open tasks grouped by the project their time goes to, for "Add to a task".
    var projectTaskGroups: [ProjectTaskGroup] {
        guard let projects else { return [] }
        let open = tasks.filter { $0.deletedAt == nil && $0.stage != .done }.sorted { $0.updatedAt > $1.updatedAt }
        let grouped = Dictionary(grouping: open) { projects.taskProject($0) }
        return projects.active.compactMap { project in grouped[project.tag].map { ProjectTaskGroup(project: project.tag, tasks: Array($0.prefix(12))) } }
            + (grouped[nil].map { [ProjectTaskGroup(project: nil, tasks: Array($0.prefix(12)))] } ?? [])
    }
    /// Records the ranges as work on a task, around any time another session already holds.
    func addToTask(_ ranges: [ProjectRange], task: BtdTask) async -> Bool {
        guard let timer = projectTimer else { error = "Connect to the server before adding time to a task."; return false }
        let segments = ProjectFreeTime.segments(in: ranges, taken: timer.allSessions, now: Date.now.addingTimeInterval(timer.serverOffset))
        guard !segments.isEmpty else { error = "That time is already on a task."; return false }
        return await timer.log(taskId: task.id, segments: segments)
    }
    func flushTimerTaskChanges() async -> Bool {
        guard let store, let sync else { projectTimer?.error = "Connect to the server before starting a task timer."; return false }
        do {
            try await TaskWriteBarrier.flush(store: store, sync: sync)
            await refreshAfterSync()
            return true
        } catch { projectTimer?.error = error.localizedDescription; return false }
    }
    @concurrent nonisolated private static func snapshot(_ store: TaskStore) async throws -> (tasks: [BtdTask], pending: Int, events: [TaskEvent]) {
        var query = TaskQuery(); query.archive = .all
        return (try store.tasks(query), try store.pendingCount, try store.events())
    }
    private func refreshAfterSync() async {
        guard let store else { return }
        refreshGeneration += 1; let generation = refreshGeneration
        do {
            let value = try await Self.snapshot(store)
            guard generation == refreshGeneration, self.store === store else { return }
            if tasks != value.tasks { tasks = value.tasks }
            if pendingCount != value.pending { pendingCount = value.pending }
            if taskEvents != value.events { taskEvents = value.events }
        } catch { self.error = error.localizedDescription }
    }
    func refresh() {
        refreshGeneration += 1
        do {
            var query = TaskQuery(); query.archive = .all
            let snapshot = try store?.tasks(query) ?? []
            if tasks != snapshot { tasks = snapshot }
            let count = try store?.pendingCount ?? 0
            if pendingCount != count { pendingCount = count }
            let events = try store?.events() ?? []
            if taskEvents != events { taskEvents = events }
        } catch { self.error = error.localizedDescription }
    }
    func noteTaskOpened(_ task: BtdTask, at date: Date = .now) {
        guard let store else { return }
        do {
            try store.recordTaskOpened(task.id, at: date)
            taskOpenedAt[task.id] = date
            refresh(); syncNow()
        } catch { self.error = error.localizedDescription }
    }
    @concurrent nonisolated private static func persistPriority(_ store: TaskStore) async throws -> Int {
        try store.refreshPriorityScores()
    }
    private func refreshPriority(force: Bool = false) {
        guard priorityTask == nil, let store, force || Date.now.timeIntervalSince(lastPriorityRefresh) >= 60 else { return }
        lastPriorityRefresh = .now
        priorityTask = Task { [weak self] in
            defer { self?.priorityTask = nil }
            do {
                let changed = try await Self.persistPriority(store)
                guard let self, self.store === store else { return }
                if changed > 0 { await self.refreshAfterSync(); self.syncNow() }
            } catch { self?.error = error.localizedDescription }
        }
    }
    func perform(_ action: () throws -> Void) {
        do { try action(); refresh(); refreshPriority(force: true); syncNow() } catch { self.error = error.localizedDescription }
    }
    @discardableResult func capture(_ text: String, relatedTo target: BtdTask? = nil) -> Bool {
        guard let store else { error = "Sign in before capturing tasks."; return false }
        do {
            // Arrow text remains literal unless an existing task was explicitly selected.
            let capture = try TaskGrammar.capture(text, resolveArrow: target != nil)
            var task = capture.task
            if let tag, !task.tags.contains(tag) { task.tags.append(tag) }
            let parent = capture.arrow?.direction == .subtaskOf ? target?.id : nil
            let child = capture.arrow?.direction == .parentOf ? target?.id : nil
            try store.create(task, parent: parent, child: child)
            refresh(); refreshPriority(force: true); syncNow(); notice = "Added to \(task.stage.title)"; return true
        } catch { self.error = error.localizedDescription; return false }
    }
    func move(_ task: BtdTask, to stage: BtdStage) {
        if stage == .done, (try? store?.descendants(task.id).contains { $0.stage != .done && $0.isActive }) == true {
            completionCandidate = task; return
        }
        perform { try store?.move(task.id, to: stage) }
    }
    func finishParent(children: Bool) {
        if let task = completionCandidate { perform { try store?.move(task.id, to: .done, completeChildren: children) } }
        completionCandidate = nil
    }
    func delete(_ task: BtdTask) { perform { try store?.delete(task.id) } }
    func restore(_ task: BtdTask) { perform { try store?.restore(task.id) } }
    func save(_ task: BtdTask) { perform { try store?.edit(task) } }
    func openStagedAttachment(_ file: PendingAttachment) {
        do { try revealAttachment(file.attachment, data: file.data) } catch { self.error = error.localizedDescription }
    }
    private func revealAttachment(_ attachment: BtdAttachment, data: Data) throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("btd-files").appendingPathComponent(String(attachment.id))
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let name = URL(fileURLWithPath: attachment.name).lastPathComponent
        let url = folder.appendingPathComponent(name.isEmpty ? "attachment" : name)
        try data.write(to: url, options: .atomic)
        NSWorkspace.shared.open(url)
    }
    func openAttachment(_ attachment: BtdAttachment) async {
        do {
            guard let store else { throw BtdError.missingTask }
            let data: Data
            if let cached = try store.localFile(attachment) { data = cached }
            else {
                guard let session, let token = TokenKeychain.token(for: session) else { throw BtdError.unauthorized }
                data = try await BtdAPIClient(configuration: session, token: token).download(attachment)
                try store.cacheFile(data, for: attachment)
            }
            try revealAttachment(attachment, data: data)
        } catch { self.error = error.localizedDescription }
    }
    func tick() {
        refreshPriority()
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
    static func demoTasks() -> [BtdTask] {
        let yesterday = Calendar.current.date(byAdding: .day, value: -1, to: .now) ?? .now
        let weekAgo = Calendar.current.date(byAdding: .day, value: -7, to: .now) ?? .now
        let lines = [
            "- [/] Outline the essay !! due:today #study",
            "- [ ] Review chapter 7 !!! due:today #study",
            "- [?] Book a dentist appointment ! #life",
            "- [ ] Water the plants due:tmr every:3d #home",
            "- [ ] Submit the lab report due:fri #study",
            "- [x] Renew the library books #life",
            "- [ ] Send the workshop outline !! due:\(DayKey.string(for: yesterday)) #work",
            "- [?] Plan the accessibility audit !!! #work",
            "- [ ] Compare course options !! #study",
            "- [?] Organize the reference folder #life",
            "- [ ] Review the project checklist #work",
            "- [?] Sketch next month's reading plan #study",
            "- [ ] Review the archived research outline ! due:\(DayKey.string(for: weekAgo)) #study",
        ]
        return lines.enumerated().compactMap { index, line in
            guard var task = try? TaskGrammar.capture(line).task else { return nil }
            task.serverID = index + 1; task.revision = 1
            task.recordedAt = index >= 9 ? (Calendar.current.date(byAdding: .day, value: -35, to: .now) ?? .now) : Date.now.addingTimeInterval(Double(-index * 3600))
            return task
        }
    }
}
