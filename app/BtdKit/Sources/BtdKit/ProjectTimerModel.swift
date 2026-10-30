import Foundation
import Observation

/// One account's native timer controller. Pass TaskClient.accountDirectory, and replace this
/// instance when accounts change. Transport and cache scope cannot change under in-flight work.
/// Cached state is read-only offline; only an explicitly retried uncertain online request is retained.
@Observable @MainActor public final class ProjectTimerModel {
    public private(set) var active: ProjectTimerSession?
    public private(set) var sessions: [ProjectTimerSession] = []
    public private(set) var online = false
    public private(set) var busy = false
    public var error: String?
    public private(set) var completionSession: ProjectTimerSession?
    public private(set) var recoverySession: ProjectTimerSession?
    public private(set) var pendingMutation: ProjectTimerMutation?
    public private(set) var serverOffset: TimeInterval = 0
    public private(set) var heartbeatSeconds: TimeInterval = 10
    public private(set) var leaseSeconds: TimeInterval = 35
    public let deviceId: String
    public let directory: URL
    public var onTasksChanged: (@MainActor () async -> Void)?
    public var hasPendingMutation: Bool { pendingMutation != nil }

    @ObservationIgnored private let transport: (any ProjectTimerTransport)?
    @ObservationIgnored private let now: @MainActor () -> Date
    @ObservationIgnored private let sleep: @Sendable (TimeInterval) async throws -> Void
    @ObservationIgnored private let file: URL
    @ObservationIgnored private let scope: String?
    @ObservationIgnored private var state: ProjectTimerState?
    @ObservationIgnored private var ownedSessionId: String?
    @ObservationIgnored private var suspended = false
    @ObservationIgnored private var requestInFlight = false
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var runner: Task<Void, Never>?

    private struct Cache: Codable {
        var scope: String?
        var deviceId: String
        var state: ProjectTimerState?
        var pending: ProjectTimerMutation?
        var completion: ProjectTimerSession?
        var recovery: ProjectTimerSession?
    }

    public convenience init(directory: URL, api: BtdAPIClient? = nil, deviceId: String? = nil) {
        self.init(directory: directory, transport: api, deviceId: deviceId)
    }

    /// Injectable transport/clock/sleeper for deterministic tests. `scope` further isolates accounts
    /// sharing a directory. A restarted model never adopts an active cached or fetched session.
    public init(directory: URL, transport: (any ProjectTimerTransport)?, deviceId: String? = nil,
                scope: String? = nil, now: @escaping @MainActor () -> Date = { .now },
                sleep: @escaping @Sendable (TimeInterval) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }) {
        self.directory = directory; self.transport = transport; self.scope = scope; self.now = now; self.sleep = sleep
        file = directory.appendingPathComponent("project-timer.json")
        let cached = (try? Data(contentsOf: file)).flatMap { try? BtdJSON.decoder().decode(Cache.self, from: $0) }
        let identityFile = directory.appendingPathComponent("project-timer-device-id")
        let savedId = (try? String(contentsOf: identityFile, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.deviceId = deviceId ?? savedId.flatMap { $0.isEmpty ? nil : $0 } ?? UUID().uuidString.lowercased()
        if let cached, cached.scope == scope, cached.deviceId == self.deviceId {
            state = cached.state; active = cached.state?.active; sessions = cached.state?.sessions ?? []
            pendingMutation = cached.pending; completionSession = cached.completion; recoverySession = cached.recovery
            if let active, active.deviceId == self.deviceId { recoverySession = active }
            heartbeatSeconds = cached.state?.heartbeatSeconds ?? 10; leaseSeconds = cached.state?.leaseSeconds ?? 35
        }
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            try Data(self.deviceId.utf8).write(to: identityFile, options: .atomic)
        } catch { self.error = error.localizedDescription }
    }

    deinit { runner?.cancel() }

    /// Starts GET polling. Heartbeats are sent only for a session explicitly started/resumed/continued
    /// by this instance, and never for a restored session or after suspend/disconnection.
    public func startPolling() {
        guard runner == nil, transport != nil else { return }
        suspended = false
        let epoch = generation, sleep = sleep
        runner = Task { [weak self] in
            while !Task.isCancelled {
                guard self?.generation == epoch else { return }
                await self?.poll()
                let interval = min(5, max(1, (self?.heartbeatSeconds ?? 10) / 2))
                do { try await sleep(interval) } catch { return }
            }
        }
    }

    /// Explicit lifecycle boundary: cancels the runner and invalidates every in-flight reply.
    /// The lease will expire on the server; foregrounding requires recovery, not automatic adoption.
    public func suspend() {
        generation += 1; runner?.cancel(); runner = nil; suspended = true
        online = false; busy = false; requestInFlight = false; ownedSessionId = nil
        if let active, active.deviceId == deviceId { recoverySession = active }
        saveCache()
    }

    public func refresh() async {
        guard !suspended, !requestInFlight, let transport else { return }
        requestInFlight = true
        let epoch = generation
        defer { if epoch == generation { requestInFlight = false } }
        do {
            let value = try await transport.timerState()
            guard epoch == generation, !Task.isCancelled else { return }
            apply(value); error = nil; saveCache()
        } catch {
            guard epoch == generation else { return }
            disconnected(error)
        }
    }

    /// A single polling tick, also useful to hosts with their own scheduler. GET always sweeps stale
    /// leases before a possible heartbeat; a stopped session can never be locally revived.
    public func poll() async {
        let epoch = generation
        await refresh()
        guard epoch == generation, !suspended, online, !requestInFlight, !busy, pendingMutation == nil,
              let active, active.deviceId == deviceId, ownedSessionId == active.id,
              now().addingTimeInterval(serverOffset).timeIntervalSince(active.lastHeartbeatAt) >= heartbeatSeconds else { return }
        _ = await heartbeat(sessionId: active.id, adopting: false)
    }

    public func elapsed(for session: ProjectTimerSession, at date: Date? = nil) -> TimeInterval {
        var at = (date ?? now()).addingTimeInterval(serverOffset)
        if session.status == .running,
           !online || suspended || (session.deviceId == deviceId && ownedSessionId != session.id)
            || at.timeIntervalSince(session.lastHeartbeatAt) >= leaseSeconds {
            at = min(at, session.lastHeartbeatAt)
        }
        return session.elapsed(at: at)
    }
    public func elapsed(at date: Date? = nil) -> TimeInterval { active.map { elapsed(for: $0, at: date) } ?? 0 }
    public func display(for session: ProjectTimerSession, at date: Date? = nil) -> String {
        ProjectTimerSession.display(seconds: elapsed(for: session, at: date))
    }
    public func display(at date: Date? = nil) -> String { ProjectTimerSession.display(seconds: elapsed(at: date)) }

    @discardableResult public func start(task: BtdTask, reopenDone: Bool = false) async -> Bool {
        guard task.isActive else { error = "This task is no longer available."; return false }
        guard task.stage != .done || reopenDone else { error = "Reopen this Done task before starting its timer."; return false }
        guard active == nil else { error = "Stop the current timer before starting another project."; return false }
        return await perform(.init(action: .start, deviceId: deviceId, taskId: task.id, reopenDone: reopenDone))
    }

    @discardableResult public func start(text: String) async -> Bool {
        guard active == nil else { error = "Stop the current timer before starting another project."; return false }
        do {
            // There is no native relation resolver in this controller. Never silently drop an arrow.
            let capture = try TaskGrammar.capture(text, at: now())
            guard capture.arrow == nil else { error = "Choose the related task before starting a timer with a relation."; return false }
            return await perform(.init(action: .start, deviceId: deviceId, createTask: .init(task: capture.task)))
        } catch { self.error = error.localizedDescription; return false }
    }

    @discardableResult public func pause() async -> Bool {
        guard let active, active.status == .running, active.deviceId == deviceId else {
            error = "Only this device can pause its running timer."; return false
        }
        return await perform(.init(action: .pause, deviceId: deviceId, sessionId: active.id))
    }
    @discardableResult public func resume() async -> Bool {
        guard let active, active.status == .paused, active.deviceId == deviceId else {
            error = "Only this device can resume its paused timer."; return false
        }
        return await perform(.init(action: .resume, deviceId: deviceId, sessionId: active.id))
    }
    @discardableResult public func stop() async -> Bool {
        guard let active else { error = "There is no active timer to stop."; return false }
        return await perform(.init(action: .stop, deviceId: deviceId, sessionId: active.id))
    }

    @discardableResult public func edit(session: ProjectTimerSession, taskId: String? = nil,
                                       segments: [ProjectTimerSegment]) async -> Bool {
        guard session.status == .stopped else { error = "Only stopped sessions can be edited."; return false }
        guard taskId == nil || UUID(uuidString: taskId!) != nil, valid(segments: segments) else {
            error = "Check the session's project and start/end times."; return false
        }
        return await perform(.init(action: .edit, sessionId: session.id, expectedRevision: session.revision,
                                   taskId: taskId, segments: segments))
    }
    @discardableResult public func split(session: ProjectTimerSession, at: Date) async -> Bool {
        guard session.status == .stopped, at > session.startedAt, let end = session.endedAt, at < end else {
            error = "Choose a split time within a stopped session."; return false
        }
        return await perform(.init(action: .split, sessionId: session.id, expectedRevision: session.revision, at: at))
    }
    @discardableResult public func delete(session: ProjectTimerSession) async -> Bool {
        guard session.status == .stopped else { error = "Only stopped sessions can be deleted."; return false }
        return await perform(.init(action: .delete, sessionId: session.id, expectedRevision: session.revision))
    }

    /// Explicit recovery choice. Fetch first so expired leases are swept, then continue only if the
    /// exact own-device session is still active. A disconnected stopped session must be corrected/started anew.
    @discardableResult public func continueRecovery() async -> Bool {
        guard let candidate = recoverySession, candidate.deviceId == deviceId else { return false }
        await refresh()
        guard online, let active, active.id == candidate.id, active.status != .stopped else {
            error = "This timer has ended. Correct its end time or start a new session."; return false
        }
        if active.status == .paused { return await resume() }
        guard pendingMutation == nil else { error = "Resolve the uncertain timer request first."; return false }
        return await heartbeat(sessionId: active.id, adopting: true)
    }
    public func clearCompletion() { completionSession = nil; saveCache() }
    /// Dismisses an ended recovery correction. Live recoveries require an explicit continue or stop.
    public func clearRecovery() {
        guard recoverySession?.status == .stopped else { return }
        recoverySession = nil; saveCache()
    }

    /// Never runs automatically, including after reconnect or restart. New actions are blocked while
    /// this request's outcome is uncertain. Its operation ID and body survive restarts unchanged.
    @discardableResult public func retryPendingMutation() async -> Bool {
        guard let pendingMutation else { return false }
        return await perform(pendingMutation, retry: true)
    }

    private func perform(_ mutation: ProjectTimerMutation, retry: Bool = false) async -> Bool {
        guard !suspended, online, let transport else { error = "Timer changes require a connection."; return false }
        guard !requestInFlight, !busy else { error = "Wait for the current timer request."; return false }
        guard pendingMutation == nil || (retry && pendingMutation == mutation) else {
            error = "Retry the uncertain timer request before making another change."; return false
        }
        pendingMutation = mutation
        do { try persist() } catch { self.error = "Could not preserve the timer request: " + error.localizedDescription; return false }
        busy = true; requestInFlight = true
        let epoch = generation
        defer { if epoch == generation { busy = false; requestInFlight = false } }
        do {
            let value = try await transport.timerMutation(mutation)
            guard epoch == generation, !Task.isCancelled else { return false }
            pendingMutation = nil
            // Only an acknowledged explicit start/resume grants this controller heartbeat ownership.
            if !retry, mutation.action == .start || mutation.action == .resume,
               let active = value.active, active.deviceId == deviceId {
                ownedSessionId = active.id; recoverySession = nil
            }
            apply(value)
            if mutation.action == .stop, let stopped = value.sessions.first(where: { $0.id == mutation.sessionId }),
               stopped.status == .stopped, stopped.stopReason == .manual {
                completionSession = stopped
                if recoverySession?.id == stopped.id { recoverySession = nil }
            }
            if let recoverySession, mutation.sessionId == recoverySession.id,
               mutation.action == .edit || mutation.action == .delete || mutation.action == .split {
                self.recoverySession = value.sessions.first { $0.id == recoverySession.id }
            }
            error = nil; saveCache()
            if mutation.action == .start { await onTasksChanged?() }
            return true
        } catch {
            guard epoch == generation else { return false }
            if isDefinitiveRejection(error) {
                pendingMutation = nil; self.error = error.localizedDescription; saveCache()
            } else { disconnected(error) }
            return false
        }
    }

    private func heartbeat(sessionId: String, adopting: Bool) async -> Bool {
        guard !suspended, online, !requestInFlight, let transport else { return false }
        requestInFlight = true
        let epoch = generation
        defer { if epoch == generation { requestInFlight = false } }
        do {
            let value = try await transport.timerHeartbeat(sessionId: sessionId, deviceId: deviceId)
            guard epoch == generation, !Task.isCancelled else { return false }
            if adopting, value.active?.id == sessionId, value.active?.deviceId == deviceId {
                ownedSessionId = sessionId; recoverySession = nil
            }
            apply(value); error = nil; saveCache()
            return value.active?.id == sessionId
        } catch {
            guard epoch == generation else { return false }
            disconnected(error); return false
        }
    }

    private func apply(_ value: ProjectTimerState) {
        let previous = recoverySession ?? (active?.deviceId == deviceId ? active : nil)
        state = value; active = value.active; sessions = Array(value.sessions.prefix(200))
        serverOffset = value.serverNow.timeIntervalSince(now())
        heartbeatSeconds = max(1, value.heartbeatSeconds); leaseSeconds = max(heartbeatSeconds, value.leaseSeconds)
        online = true
        if let active, active.deviceId == deviceId, ownedSessionId != active.id { recoverySession = active }
        else if let previous, let ended = sessions.first(where: { $0.id == previous.id && $0.status == .stopped }),
                previous.id == recoverySession?.id || ended.stopReason == .disconnected {
            recoverySession = ended
        }
        if ownedSessionId != active?.id { ownedSessionId = nil }
    }
    private func disconnected(_ failure: any Error) {
        online = false; ownedSessionId = nil; error = failure.localizedDescription
        if let active, active.deviceId == deviceId { recoverySession = active }
        saveCache()
    }
    private func valid(segments: [ProjectTimerSegment]) -> Bool {
        guard !segments.isEmpty else { return false }
        var end = Date.distantPast
        for segment in segments {
            guard let next = segment.end, segment.start >= end, next > segment.start else { return false }
            end = next
        }
        return true
    }
    private func isDefinitiveRejection(_ error: any Error) -> Bool {
        guard let error = error as? BtdError else { return false }
        switch error {
        case .unauthorized, .forbidden: return true
        case .server(let status): return (400..<500).contains(status) && ![408, 425, 429].contains(status)
        default: return false
        }
    }
    private func persist() throws {
        let cache = Cache(scope: scope, deviceId: deviceId, state: state, pending: pendingMutation,
                          completion: completionSession, recovery: recoverySession)
        try BtdJSON.encoder().encode(cache).write(to: file, options: .atomic)
    }
    private func saveCache() {
        do { try persist() } catch { self.error = "Timer cache: " + error.localizedDescription }
    }
}
