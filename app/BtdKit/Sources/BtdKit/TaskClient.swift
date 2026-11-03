import Foundation
import Observation

/// Portable native session controller. TaskStore and SyncEngine own all task semantics.
@Observable @MainActor public final class TaskClient {
    public private(set) var tasks: [BtdTask] = []
    public private(set) var events: [TaskEvent] = []
    public private(set) var pendingCount = 0
    public private(set) var session: BtdSession?
    public private(set) var accountName: String?
    public private(set) var api: BtdAPIClient?
    public private(set) var sync: SyncEngine?
    public private(set) var store: TaskStore?
    public private(set) var words: WordsModel?
    public var error: String?
    public var signingIn = false
    public var completionCandidate: BtdTask?
    public let demo: Bool
    public let directory: URL
    @ObservationIgnored private let preferences: UserDefaults
    @ObservationIgnored private var runner: Task<Void, Never>?
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var refreshGeneration = 0
    public init(directory: URL, preferences: UserDefaults = .standard, demoTasks: [BtdTask]? = nil) {
        self.directory = directory; self.preferences = preferences; demo = demoTasks != nil
        do {
            if let demoTasks {
                store = try TaskStore(); try store?.seed(demoTasks)
                try store?.refreshPriorityScores()
                accountName = "Demo account"
            } else if let data = preferences.data(forKey: "native.session") {
                let saved = try BtdJSON.decoder().decode(BtdSession.self, from: data)
                session = try BtdSession(server: saved.server, account: saved.account)
                accountName = preferences.string(forKey: "native.name.\(saved.key)")
                try openStore(saved)
            }
            refreshLocal()
        } catch { self.error = error.localizedDescription }
    }
    public var connected: Bool { demo || session != nil }
    public var syncLabel: String { demo ? "Demo · offline" : sync?.label ?? (session == nil ? "Signed out" : "Sign in again · local data available") }
    public var accountDirectory: URL { session.map { directory.appendingPathComponent($0.key) } ?? directory.appendingPathComponent("demo") }
    private func openStore(_ session: BtdSession) throws {
        let folder = directory.appendingPathComponent(session.key)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        store = try TaskStore(path: folder.appendingPathComponent("tasks.sqlite").path)
    }
    public func start() {
        guard runner == nil else { return }
        if !demo, api == nil, let session, let token = TokenKeychain.token(for: session), let store {
            install(store: store, api: BtdAPIClient(configuration: session, token: token))
        } else { sync?.start() }
        guard !demo else { return }
        runner = Task { [weak self] in
            while !Task.isCancelled {
                await self?.refreshPriority()
                do { try await Task.sleep(for: .seconds(60)) } catch { return }
            }
        }
    }
    public func suspend() { runner?.cancel(); runner = nil; sync?.stop() }
    /// Apps sign in with an access token created on the web (Settings → Security & API).
    public func connect(server: String, token: String) async {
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
            _ = try await api.bootstrap()
            try Task.checkCancellation(); guard request == generation else { return }
            try TokenKeychain.save(bearer, for: saved)
            suspend(); try openStore(saved); session = saved; accountName = identity.name
            preferences.set(try BtdJSON.encoder().encode(saved), forKey: "native.session")
            preferences.set(identity.name, forKey: "native.name.\(saved.key)")
            error = nil; refreshLocal()
            if let store { install(store: store, api: api) }
            start()
        } catch { self.error = error.localizedDescription }
    }
    private func install(store: TaskStore, api: BtdAPIClient) {
        self.api = api
        let engine = SyncEngine(store: store, api: api)
        engine.onChange = { [weak self] in Task { await self?.refreshAfterSync() } }
        sync = engine; words = WordsModel(directory: accountDirectory, api: api); engine.start()
    }
    public func signOut() {
        guard !demo else { return }
        generation += 1; refreshGeneration += 1; suspend()
        do { if let session { try TokenKeychain.remove(for: session) } }
        catch { self.error = error.localizedDescription; return }
        preferences.removeObject(forKey: "native.session")
        session = nil; accountName = nil; api = nil; sync = nil; store = nil; words = nil
        tasks = []; events = []; pendingCount = 0
    }
    @concurrent private static func snapshot(_ store: TaskStore, refreshPriority: Bool) async throws -> (tasks: [BtdTask], events: [TaskEvent], pending: Int, changed: Int) {
        let changed = refreshPriority ? try store.refreshPriorityScores() : 0
        var query = TaskQuery(); query.archive = .all
        return (try store.tasks(query), try store.events(), try store.pendingCount, changed)
    }
    private func refreshAfterSync() async {
        guard let store else { return }
        refreshGeneration += 1; let request = refreshGeneration
        do {
            let value = try await Self.snapshot(store, refreshPriority: true)
            guard self.store === store, request == refreshGeneration else { return }
            if tasks != value.tasks { tasks = value.tasks }
            if events != value.events { events = value.events }
            if pendingCount != value.pending { pendingCount = value.pending }
            if value.changed > 0 { await sync?.sync() }
        } catch { self.error = error.localizedDescription }
    }
    private func refreshPriority() async { await refreshAfterSync() }
    public func syncNow() async { await refreshPriority(); await sync?.sync() }
    /// Wait for task-write acknowledgement before switching the server-owned project timer.
    public func flushForProjectTimer() async throws {
        guard let store, let sync, api != nil else { throw BtdError.rejected("Connect to the server before starting a task timer.") }
        try await TaskWriteBarrier.flush(store: store, sync: sync)
        await refreshAfterSync()
    }
    private func refreshLocal() {
        refreshGeneration += 1
        do {
            var query = TaskQuery(); query.archive = .all
            tasks = try store?.tasks(query) ?? []; events = try store?.events() ?? []; pendingCount = try store?.pendingCount ?? 0
        } catch { self.error = error.localizedDescription }
    }
    @discardableResult private func perform(_ work: (TaskStore) throws -> Void) -> Bool {
        guard let store else { error = "Sign in before changing tasks."; return false }
        do {
            try work(store); refreshLocal()
            schedulePriorityAndSync()
            return true
        } catch { self.error = error.localizedDescription; return false }
    }
    private func schedulePriorityAndSync() {
        Task { [weak self] in
            await self?.refreshPriority()
            await self?.sync?.sync()
        }
    }
    @discardableResult public func capture(_ text: String, relatedTo target: BtdTask? = nil) -> Bool {
        guard let store else { error = "Sign in before capturing tasks."; return false }
        do {
            let capture = try TaskGrammar.capture(text, resolveArrow: target != nil)
            var task = capture.task
            task.priorityScore = DashboardFeed.rank([task]).first?.score ?? 0
            task.priorityCalculatedAt = .now
            try store.create(task, parent: capture.arrow?.direction == .subtaskOf ? target?.id : nil,
                             child: capture.arrow?.direction == .parentOf ? target?.id : nil)
            refreshLocal(); schedulePriorityAndSync(); return true
        } catch { self.error = error.localizedDescription; return false }
    }
    public func open(_ task: BtdTask) { perform { try $0.recordTaskOpened(task.id) } }
    @discardableResult public func save(_ task: BtdTask, basedOn base: BtdTask, files: [PendingAttachment] = []) -> Bool {
        let saved = perform { try $0.editDraft(task, basedOn: base, files: files) }
        if saved, let current = tasks.first(where: { $0.id == task.id }), current.stage != task.stage { move(current, to: task.stage) }
        return saved
    }
    public func move(_ task: BtdTask, to stage: BtdStage) {
        if stage == .done, (try? store?.descendants(task.id).contains { $0.stage != .done && $0.isActive }) == true {
            completionCandidate = task; return
        }
        perform { try $0.move(task.id, to: stage) }
    }
    public func finishParent(children: Bool) {
        if let task = completionCandidate { perform { try $0.move(task.id, to: .done, completeChildren: children) } }
        completionCandidate = nil
    }
    public func delete(_ task: BtdTask) { perform { try $0.delete(task.id) } }
    public func restore(_ task: BtdTask) { perform { try $0.restore(task.id) } }
    public func attachmentURL(_ attachment: BtdAttachment) async throws -> URL {
        guard let store else { throw BtdError.missingTask }
        let bytes: Data
        if let local = try store.localFile(attachment) { bytes = local }
        else {
            guard let api else { throw BtdError.unauthorized }
            bytes = try await api.download(attachment); try store.cacheFile(bytes, for: attachment)
        }
        return try await Self.export(bytes, attachment: attachment)
    }
    @concurrent private static func export(_ data: Data, attachment: BtdAttachment) async throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("btd-open-\(attachment.id)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let name = URL(fileURLWithPath: attachment.name).lastPathComponent
        let url = folder.appendingPathComponent(name.isEmpty ? "attachment" : name)
        try data.write(to: url, options: .atomic); return url
    }
}
