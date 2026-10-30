import Foundation
import Testing
@testable import BtdKit

/// Applies the real HTTP request, then simulates losing its response on this device.
@MainActor private final class LostTimerHTTPReply: ProjectTimerTransport {
    let api: BtdAPIClient
    var loseNextReply = false
    var mutations: [ProjectTimerMutation] = []
    init(api: BtdAPIClient) { self.api = api }
    func timerState() async throws -> ProjectTimerState { try await api.timerState() }
    func timerHistory(cursor: String?) async throws -> ProjectTimerHistoryPage { try await api.timerHistory(cursor: cursor) }
    func timerSession(id: String) async throws -> ProjectTimerSession { try await api.timerSession(id: id) }
    func timerHeartbeat(sessionId: String, deviceId: String) async throws -> ProjectTimerState {
        try await api.timerHeartbeat(sessionId: sessionId, deviceId: deviceId)
    }
    func timerMutation(_ mutation: ProjectTimerMutation) async throws -> ProjectTimerState {
        mutations.append(mutation)
        let result = try await api.timerMutation(mutation)
        if loseNextReply { loseNextReply = false; throw URLError(.networkConnectionLost) }
        return result
    }
}

@Suite(.serialized, .enabled(if: ProcessInfo.processInfo.environment["BTD_TEST_SERVER"] != nil))
@MainActor struct ProjectTimerHTTPTests {
    @Test func actualHTTPGrammarLostRepliesFullSegmentCorrectionsAndArchivedReopen() async throws {
        let endpoint = try #require(URL(string: ProcessInfo.processInfo.environment["BTD_TEST_SERVER"] ?? ""))
        guard endpoint.scheme == "http", ["localhost", "127.0.0.1", "::1"].contains(endpoint.host ?? "") else { throw BtdError.insecureServer }
        let api = BtdAPIClient(configuration: try BtdSession(server: endpoint, account: "1"), token: "sk-demo-phase2")
        let transport = LostTimerHTTPReply(api: api)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let model = ProjectTimerModel(directory: folder, transport: transport, deviceId: "synthetic-timer-http")
        await model.refresh()
        #expect(model.active == nil)
        #expect(model.heartbeatSeconds == 10 && model.leaseSeconds == 35)
        transport.loseNextReply = true
        #expect(await !model.start(text: "HTTP timer project #synthetic !! due:2030-02-10 every:weekly\nCaptured notes"))
        let pending = try #require(model.pendingMutation)
        #expect(!model.online)
        let restarted = ProjectTimerModel(directory: folder, transport: transport)
        #expect(restarted.pendingMutation == pending)
        await restarted.poll()
        #expect(transport.mutations.count == 1) // no automatic replay or heartbeat ownership
        #expect(restarted.recoverySession?.status == .running)
        #expect(await restarted.retryPendingMutation())
        #expect(transport.mutations == [pending, pending])
        #expect(restarted.recoverySession != nil)
        #expect(await restarted.continueRecovery())
        let running = try #require(restarted.active)
        let tasks = try await api.bootstrap().tasks
        let created = try #require(tasks.first { $0.id == running.taskId })
        #expect(created.stage == .doing)
        #expect(created.title == "HTTP timer project" && created.notes == "Captured notes")
        #expect(created.tags == ["synthetic"] && created.importance == 2)
        #expect(created.due == "2030-02-10" && created.repeat == "weekly")
        #expect(await restarted.pause())
        #expect(restarted.active?.segments.last?.end != nil)
        #expect(await restarted.resume())
        #expect(restarted.active?.segments.count == 2)
        transport.loseNextReply = true
        #expect(await !restarted.stop())
        #expect(restarted.completionSession == nil)
        await restarted.refresh()
        #expect(await restarted.retryPendingMutation())
        let stopped = try #require(restarted.completionSession)
        #expect(stopped.status == .stopped && stopped.stopReason == .manual)
        #expect(stopped.segments.count == 2)
        #expect(try await api.bootstrap().tasks.first { $0.id == created.id }?.stage == .doing)
        #expect(ProjectTimerModel(directory: folder).completionSession == stopped)
        restarted.clearCompletion()
        #expect(ProjectTimerModel(directory: folder).completionSession == nil)

        // Replace the entire ledger, retaining a real pause gap rather than flattening duration.
        let base = try #require(BtdJSON.date(BtdJSON.instant(Date.now.addingTimeInterval(-200))))
        let segments = [ProjectTimerSegment(start: base, end: base.addingTimeInterval(20)),
                        ProjectTimerSegment(start: base.addingTimeInterval(40), end: base.addingTimeInterval(60))]
        #expect(await restarted.edit(session: stopped, segments: segments))
        let edited = try #require(restarted.sessions.first { $0.id == stopped.id })
        #expect(edited.segments == segments)
        #expect(edited.elapsed() == 40)
        #expect(await !restarted.edit(session: stopped, segments: segments)) // stale revision returns HTTP 409
        #expect(!restarted.hasPendingMutation && restarted.online)
        #expect(await restarted.split(session: edited, at: base.addingTimeInterval(30)))
        let pieces = restarted.sessions.filter { $0.taskId == created.id }
        #expect(pieces.count == 2)
        #expect(pieces.reduce(0) { $0 + $1.elapsed() } == 40)
        for piece in pieces { #expect(await restarted.delete(session: piece)) }
        #expect(!restarted.sessions.contains { $0.taskId == created.id })

        var archived = BtdTask(title: "Archived Done HTTP timer fixture", now: .now.addingTimeInterval(-400_000))
        archived.stage = .done; archived.finishedAt = archived.recordedAt; archived.archivedAt = archived.recordedAt
        let saved = try await api.send(PendingMutation(kind: .create, task: archived))
        var done = try #require(saved.task)
        #expect(done.stage == .done)
        // Simulate the native archive cache; server archive maintenance runs hourly, not on create.
        // The timer must accept an explicitly reopened archived snapshot, not reject isActive=false.
        done.archivedAt = archived.recordedAt
        #expect(await !restarted.start(task: done))
        #expect(await restarted.start(task: done, reopenDone: true))
        let reopened = try #require(try await api.bootstrap().tasks.first { $0.id == done.id })
        #expect(reopened.stage == .doing && reopened.archivedAt == nil && reopened.finishedAt == nil)
        #expect(await restarted.stop())
        let final = try #require(restarted.completionSession)
        #expect(await restarted.delete(session: final))
        #expect(try await api.timerState().active == nil)
    }

    @Test func historyBeyondRecentWindowRetainsLostStopAndSupportsOldCorrections() async throws {
        let endpoint = try #require(URL(string: ProcessInfo.processInfo.environment["BTD_TEST_SERVER"] ?? ""))
        guard endpoint.scheme == "http", ["localhost", "127.0.0.1", "::1"].contains(endpoint.host ?? "") else { throw BtdError.insecureServer }
        let api = BtdAPIClient(configuration: try BtdSession(server: endpoint, account: "1"), token: "sk-demo-phase2")
        let transport = LostTimerHTTPReply(api: api)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let model = ProjectTimerModel(directory: folder, transport: transport, deviceId: "synthetic-history-http")
        await model.refresh()
        #expect(await model.start(text: "Paginated timer HTTP fixture"))
        let original = try #require(model.active)
        transport.loseNextReply = true
        #expect(await !model.stop())
        // Fill the bounded polling window without creating hundreds of unrelated tasks.
        for _ in 0..<201 {
            let started = try await api.timerMutation(.init(action: .start, deviceId: "synthetic-history-peer", taskId: original.taskId))
            let active = try #require(started.active)
            _ = try await api.timerMutation(.init(action: .stop, deviceId: "synthetic-history-peer", sessionId: active.id))
        }
        await model.refresh()
        #expect(model.sessions.count == 200)
        #expect(!model.sessions.contains { $0.id == original.id })
        #expect(model.recoverySession?.id == original.id && model.recoverySession?.status == .stopped)
        #expect(await model.retryPendingMutation())
        let completed = try #require(model.completionSession)
        #expect(completed.id == original.id && completed.stopReason == .manual)
        #expect(model.recoverySession == nil)
        #expect(await model.loadHistory())
        #expect(model.historyCursor != nil)
        #expect(await model.loadHistory())
        #expect(!model.hasMoreHistory)
        #expect(model.allSessions.contains { $0.id == original.id })
        #expect(try await api.timerSession(id: original.id) == completed)
        let base = try #require(BtdJSON.date(BtdJSON.instant(Date.now.addingTimeInterval(-1000))))
        let segments = [ProjectTimerSegment(start: base, end: base.addingTimeInterval(60))]
        #expect(await model.edit(session: completed, segments: segments))
        let edited = try #require(model.allSessions.first { $0.id == original.id })
        #expect(edited.segments == segments)
        #expect(await model.split(session: edited, at: base.addingTimeInterval(30)))
        let pieces = model.allSessions.filter { $0.taskId == original.taskId && $0.startedAt < base.addingTimeInterval(60) }
        #expect(pieces.count == 2)
        for piece in pieces { #expect(await model.delete(session: piece)) }
        #expect(!model.allSessions.contains { $0.id == original.id })
        #expect(ProjectTimerModel(directory: folder).allSessions == model.allSessions)
        #expect(try await api.timerState().sessions.count == 200)
    }

}
