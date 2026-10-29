import Foundation
import Observation

@Observable @MainActor public final class SyncEngine {
    public enum State: Equatable { case idle, syncing, synced, offline, needsReauthentication, blocked(String) }
    public private(set) var state: State = .idle
    public private(set) var lastSyncedAt: Date?
    public private(set) var nextRetryAt: Date?
    public private(set) var epochAvailable = false
    public var onChange: (@MainActor () -> Void)?
    @ObservationIgnored private let worker: SyncWorker
    @ObservationIgnored private let api: any BtdTransport
    @ObservationIgnored private var runner: Task<Void, Never>?
    @ObservationIgnored private var events: Task<Void, Never>?
    @ObservationIgnored private var busy = false
    @ObservationIgnored private var nudged = false
    @ObservationIgnored private var failures = 0
    @ObservationIgnored private var stopped = false
    public init(store: TaskStore, api: any BtdTransport) { self.worker = SyncWorker(store: store, api: api); self.api = api }
    public var label: String {
        switch state {
        case .idle: "Ready"
        case .syncing: "Syncing"
        case .synced: "Up to date"
        case .offline: "Offline · edits saved"
        case .needsReauthentication: "Sign in again"
        case .blocked(let message): message
        }
    }
    public func start() {
        guard runner == nil else { return }
        stopped = false
        runner = Task { [weak self] in
            await self?.worker.resume()
            while !Task.isCancelled {
                guard let self else { return }
                if self.state != .needsReauthentication { await self.sync() }
                let delay = self.nextRetryAt.map { max(1, $0.timeIntervalSinceNow) } ?? 30
                do { try await Task.sleep(for: .seconds(delay)) } catch { return }
            }
        }
        if let client = api as? BtdAPIClient {
            events = Task { [weak self] in
                while !Task.isCancelled {
                    guard let self else { return }
                    do { for try await _ in client.dirtyEvents() { await self.sync() } }
                    catch BtdError.unauthorized { self.state = .needsReauthentication; return }
                    catch { if Task.isCancelled { return } }
                    do { try await Task.sleep(for: .seconds(10)) } catch { return }
                }
            }
        }
    }
    public func stop() { stopped = true; Task { await worker.stop() }; runner?.cancel(); events?.cancel(); runner = nil; events = nil }
    public func sync() async {
        guard !stopped else { return }
        guard !busy else { nudged = true; return }
        busy = true; state = .syncing
        defer { busy = false; if !stopped { onChange?() } }
        do {
            repeat {
                nudged = false
                epochAvailable = try await worker.run()
                try Task.checkCancellation()
                guard !stopped else { return }
            } while nudged
            state = .synced; lastSyncedAt = .now; failures = 0; nextRetryAt = nil
        } catch is CancellationError { if !stopped { state = .idle } }
        catch BtdError.unauthorized { if !stopped { state = .needsReauthentication; nextRetryAt = nil } }
        catch let error as BtdError {
            guard !stopped else { return }
            if case .server(let status) = error, status >= 500 { offline() }
            else { state = .blocked(error.localizedDescription); nextRetryAt = Date.now.addingTimeInterval(60) }
        } catch { if !stopped { offline() } }
    }
    private func offline() {
        state = .offline; failures += 1
        nextRetryAt = Date.now.addingTimeInterval(min(300, pow(2, Double(min(failures, 8)))))
    }
}

/// Network reconciliation, JSON merging and SQLite transactions never occupy the UI actor.
private actor SyncWorker {
    private let store: TaskStore
    private let api: any BtdTransport
    private var stopped = false
    private var epochAvailable = false
    init(store: TaskStore, api: any BtdTransport) { self.store = store; self.api = api }
    func stop() { stopped = true }
    func resume() { stopped = false }
    func run() async throws -> Bool {
        guard !stopped else { throw CancellationError() }
        try Task.checkCancellation()
        if try store.metadata("cursor") == nil { try await bootstrap() }
        else { try await pull() }
        if let missing = try store.metadata("missingRemote") { throw BtdError.missingRemote(missing) }
        if let client = api as? BtdAPIClient {
            for file in try store.pendingFiles() {
                let attachment = try await client.upload(data: file.data, name: file.attachment.name, contentType: file.attachment.type, operationId: file.id)
                try Task.checkCancellation(); guard !stopped else { throw CancellationError() }
                try store.completeUpload(file, remote: attachment)
            }
        }
        var conflictAttempts: [String: Int] = [:]
        while let queued = try store.pending().first {
            try Task.checkCancellation()
            let mutation = try store.markSent(queued)
            let result = try await api.send(mutation)
            try Task.checkCancellation()
            if stopped { throw CancellationError() }
            guard result.protocol == 1 else { throw BtdError.incompatibleProtocol }
            if result.ok, let remote = result.task {
                guard remote.id == mutation.taskId else { throw BtdError.invalidResponse }
                _ = try remote.validatedRemote()
                // A server that discards unsupported relationship fields must not erase local edits.
                if let desired = mutation.desired, mutation.kind == .create || mutation.kind == .update {
                    let changed = try mutation.base.map { try TaskMerge.changed($0, desired) }
                    let priorityFields = ["priorityScore", "priorityCalculatedAt", "lastOpenedAt"]
                    var priorityMismatch: String?
                    for key in ["tags", "attachments", "calendarEventId"] + priorityFields where mutation.kind == .create || changed?[key] != nil {
                        let a = try JSONValue.object(desired)[key] ?? (key == "priorityScore" ? .number(0) : .null)
                        let b = try JSONValue.object(remote)[key] ?? (key == "priorityScore" ? .number(0) : .null)
                        if a != b {
                            if priorityFields.contains(key) { priorityMismatch = priorityMismatch ?? key }
                            else { throw BtdError.rejected("The server cannot yet save \(key). Your offline edit remains queued.") }
                        }
                    }
                    if let key = priorityMismatch {
                        // A newer server calculation or cached successful reply
                        // is not proof that this server lacks priority support.
                        // Check the current capability before repairing under a
                        // fresh operation id; never alter a sent request's body.
                        let capabilities = try await api.bootstrap(afterID: 0).capabilities
                        try Task.checkCancellation(); guard !stopped else { throw CancellationError() }
                        guard capabilities?.contains("priorityScores") == true else {
                            throw BtdError.rejected("The server cannot yet save \(key). Your offline edit remains queued.")
                        }
                        conflictAttempts[mutation.taskId, default: 0] += 1
                        guard conflictAttempts[mutation.taskId, default: 0] <= 5 else {
                            throw BtdError.rejected("The server did not retain task priority metadata after several retries. Your offline edit remains queued.")
                        }
                        try store.resolve(mutation, conflict: remote, recalculatePriorityAt: .now)
                        continue
                    }
                }
                try store.acknowledge(mutation, task: remote)
            } else if let conflict = result.conflict {
                _ = try conflict.validatedRemote()
                guard conflict.id == mutation.taskId else { throw BtdError.invalidResponse }
                conflictAttempts[mutation.taskId, default: 0] += 1
                guard conflictAttempts[mutation.taskId, default: 0] <= 5 else { throw BtdError.rejected("This task keeps changing. Retry sync in a moment.") }
                try store.resolve(mutation, conflict: conflict)
            } else { throw BtdError.invalidResponse }
        }
        try await pull()
        try await syncAudit()
        return epochAvailable
    }
    private func syncAudit() async throws {
        // Fixture transports deliberately omit history; the HTTP adapter owns this real seam.
        guard api is BtdAPIClient else { return }
        while true {
            let batch = try store.pendingAudit()
            if batch.events.isEmpty && batch.history.isEmpty { break }
            try await api.pushAudit(events: batch.events, history: batch.history)
            try Task.checkCancellation(); guard !stopped else { throw CancellationError() }
            try store.acknowledgeAudit(events: batch.events, history: batch.history)
        }
        var cursor = try store.metadata("auditCursor").flatMap(Int.init) ?? 0
        while let page = try await api.audit(cursor: cursor) {
            try Task.checkCancellation(); guard !stopped else { throw CancellationError() }
            guard page.epoch == (try store.metadata("epoch")), !page.hasMore || page.cursor > cursor else { throw BtdError.invalidResponse }
            try store.applyAudit(page); cursor = page.cursor
            if !page.hasMore { break }
        }
    }
    private func bootstrap() async throws {
        var after = 0, tasks: [BtdTask] = [], cursor: Int?, epoch: String?
        var first = true
        repeat {
            let page = try await api.bootstrap(afterID: after)
            try Task.checkCancellation()
            if stopped { throw CancellationError() }
            guard page.protocol == 1 else { throw BtdError.incompatibleProtocol }
            if first { cursor = page.cursor; epoch = page.epoch; first = false }
            else if let epoch, page.epoch != epoch { throw BtdError.rejected("The database changed during sync. Retry to take a fresh snapshot.") }
            for task in page.tasks { _ = try task.validatedRemote() }
            tasks += page.tasks
            if !page.hasMore { break }
            guard page.nextAfterId > after else { throw BtdError.invalidResponse }
            after = page.nextAfterId
        } while true
        guard let cursor, cursor >= 0 else { throw BtdError.invalidResponse }
        guard Set(tasks.map(\.id)).count == tasks.count else { throw BtdError.invalidResponse }
        if epoch != (try store.metadata("epoch")) { try store.setMetadata("auditCursor", nil) }
        try store.apply(tasks, cursor: cursor, epoch: epoch, bootstrap: true)
        epochAvailable = epoch != nil
    }
    private func pull() async throws {
        guard var cursor = try store.metadata("cursor").flatMap(Int.init) else { return try await bootstrap() }
        repeat {
            let page = try await api.changes(cursor: cursor)
            try Task.checkCancellation()
            if stopped { throw CancellationError() }
            guard page.protocol == 1 else { throw BtdError.incompatibleProtocol }
            let savedEpoch = try store.metadata("epoch")
            if page.epoch != savedEpoch || page.cursor < cursor {
                try await bootstrap(); return
            }
            guard !page.hasMore || page.cursor > cursor else { throw BtdError.invalidResponse }
            for task in page.tasks { _ = try task.validatedRemote() }
            try store.apply(page.tasks, removedIDs: page.removedIds, cursor: page.cursor, epoch: page.epoch)
            cursor = page.cursor; epochAvailable = page.epoch != nil
            if !page.hasMore { break }
        } while true
    }
}
