import Foundation
import Testing
@testable import BtdKit

@MainActor private final class TimerTestClock {
    var date = Date(timeIntervalSince1970: 1_800_000_000)
    func advance(_ seconds: TimeInterval) { date.addTimeInterval(seconds) }
}

/// Synthetic authoritative server: sweeps leases, deduplicates operation IDs, and can lose replies
/// AFTER applying writes. No network, production data, real sleeps, or task store is involved.
@MainActor private final class TimerTestTransport: ProjectTimerTransport {
    let clock: TimerTestClock
    var offset: TimeInterval = 0
    var state: ProjectTimerState
    var reads = 0
    var heartbeats: [(String, String)] = []
    var mutations: [ProjectTimerMutation] = []
    var applied = Set<String>()
    var readFailure: (any Error)?
    var heartbeatFailure: (any Error)?
    var mutationRejection: (any Error)?
    var loseMutationReply = false
    var heldRead: CheckedContinuation<ProjectTimerState, any Error>?
    var holdRead = false
    var created: ProjectTimerCreateTask?
    var taskStage: BtdStage = .backlog
    var time: Date { clock.date.addingTimeInterval(offset) }
    init(clock: TimerTestClock) { self.clock = clock; state = .init(serverNow: clock.date) }
    func timerState() async throws -> ProjectTimerState {
        reads += 1
        if holdRead { return try await withCheckedThrowingContinuation { heldRead = $0 } }
        if let readFailure { throw readFailure }
        sweep(); return snapshot()
    }
    func timerMutation(_ mutation: ProjectTimerMutation) async throws -> ProjectTimerState {
        mutations.append(mutation)
        if let mutationRejection { throw mutationRejection }
        sweep()
        if applied.insert(mutation.operationId).inserted {
            switch mutation.action {
            case .start:
                guard state.active == nil else { throw BtdError.server(409) }
                created = mutation.createTask; taskStage = .doing
                let session = ProjectTimerSession(id: UUID().uuidString, taskId: mutation.taskId ?? UUID().uuidString,
                    taskTitle: mutation.createTask?.title ?? "Existing project", deviceId: mutation.deviceId!,
                    startedAt: time, lastHeartbeatAt: time, segments: [.init(start: time)], revision: 1)
                state.active = session; state.sessions.insert(session, at: 0)
            case .pause:
                update { session in
                    session.status = .paused; session.lastHeartbeatAt = time
                    session.segments[session.segments.count - 1].end = time
                }
            case .resume:
                update { session in
                    session.status = .running; session.lastHeartbeatAt = time
                    session.segments.append(.init(start: time))
                }
            case .stop: end(at: time, reason: .manual)
            case .edit:
                guard let index = state.sessions.firstIndex(where: { $0.id == mutation.sessionId }),
                      state.sessions[index].revision == mutation.expectedRevision else { throw BtdError.server(409) }
                state.sessions[index].segments = mutation.segments!
                state.sessions[index].startedAt = mutation.segments!.first!.start
                state.sessions[index].endedAt = mutation.segments!.last!.end
                if let taskId = mutation.taskId { state.sessions[index].taskId = taskId }
                state.sessions[index].revision += 1
            case .split: break
            case .delete: state.sessions.removeAll { $0.id == mutation.sessionId }
            }
        }
        if loseMutationReply { loseMutationReply = false; throw URLError(.networkConnectionLost) }
        return snapshot()
    }
    func timerHeartbeat(sessionId: String, deviceId: String) async throws -> ProjectTimerState {
        heartbeats.append((sessionId, deviceId))
        if let heartbeatFailure { throw heartbeatFailure }
        sweep()
        if state.active?.id == sessionId, state.active?.deviceId == deviceId {
            update { $0.lastHeartbeatAt = time }
        }
        return snapshot()
    }
    func snapshot() -> ProjectTimerState { state.serverNow = time; return state }
    func sweep() {
        if let active = state.active, time.timeIntervalSince(active.lastHeartbeatAt) >= 35 {
            end(at: active.lastHeartbeatAt, reason: .disconnected)
        }
    }
    func update(_ change: (inout ProjectTimerSession) -> Void) {
        guard var active = state.active else { return }
        change(&active); active.revision += 1; state.active = active
        if let index = state.sessions.firstIndex(where: { $0.id == active.id }) { state.sessions[index] = active }
    }
    func end(at date: Date, reason: ProjectTimerSession.StopReason) {
        update { session in
            session.status = .stopped; session.endedAt = date; session.stopReason = reason
            if session.segments.last?.end == nil { session.segments[session.segments.count - 1].end = date }
        }
        state.active = nil
    }
}

@MainActor private struct TimerFixture {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let clock = TimerTestClock()
    let server: TimerTestTransport
    let model: ProjectTimerModel
    init(device: String = "device-a") {
        server = TimerTestTransport(clock: clock)
        let clock = clock
        model = ProjectTimerModel(directory: folder, transport: server, deviceId: device, now: { clock.date })
    }
    func remove() { try? FileManager.default.removeItem(at: folder) }
}

@Suite @MainActor struct ProjectTimerTests {
    @Test func grammarCreatesDoingAtomicallyWithoutSendingCaptureStage() async throws {
        let f = TimerFixture(); defer { f.remove() }
        var changed = 0
        f.model.onTasksChanged = { changed += 1 }
        await f.model.refresh()
        #expect(await f.model.start(text: "- [x] Ship project #work !! due:2030-02-10 every:weekly\nDetails"))
        let request = try #require(f.server.mutations.last)
        #expect(request.taskId == nil)
        #expect(request.createTask?.title == "Ship project")
        #expect(request.createTask?.notes == "Details")
        #expect(request.createTask?.tags == ["work"])
        #expect(request.createTask?.importance == 2)
        #expect(request.createTask?.due == "2030-02-10")
        #expect(request.createTask?.repeat == "weekly")
        let fields = try #require(try request.body()["createTask"])
        if case .object(let object) = fields { #expect(object["stage"] == nil) }
        else { Issue.record("Expected a createTask object") }
        #expect(f.server.taskStage == .doing)
        #expect(changed == 1)
        #expect(f.model.active?.status == .running)
    }

    @Test func doneRequiresExplicitReopenAndSingleGlobalSlot() async {
        let f = TimerFixture(); defer { f.remove() }
        await f.model.refresh()
        var task = BtdTask(title: "Done project"); task.stage = .done
        #expect(await !f.model.start(task: task))
        #expect(f.server.mutations.isEmpty)
        #expect(await f.model.start(task: task, reopenDone: true))
        #expect(f.server.mutations.last?.reopenDone == true)
        #expect(await !f.model.start(text: "Another project"))
        #expect(f.server.mutations.count == 1)
        #expect(await f.model.pause())
        #expect(await !f.model.start(text: "Paused still occupies slot"))
    }

    @Test func elapsedExcludesPausesAndUsesServerClockAndCompletionIsSeparate() async throws {
        let f = TimerFixture(); defer { f.remove() }
        f.server.offset = 3600
        await f.model.refresh()
        #expect(f.model.serverOffset == 3600)
        #expect(await f.model.start(text: "Project"))
        f.clock.advance(12)
        #expect(f.model.elapsed() == 12)
        #expect(await f.model.pause())
        f.clock.advance(20)
        #expect(f.model.elapsed() == 12)
        #expect(await f.model.resume())
        f.clock.advance(8)
        #expect(f.model.display() == "00:00:20")
        #expect(await f.model.stop())
        let stopped = try #require(f.model.completionSession)
        #expect(stopped.elapsed(at: f.server.time) == 20)
        #expect(stopped.segments.count == 2)
        #expect(stopped.stopReason == .manual)
        #expect(f.model.active == nil)
        #expect(f.server.taskStage == .doing)
        f.model.clearCompletion()
        #expect(f.model.completionSession == nil)
        #expect(f.model.sessions.first?.id == stopped.id)
    }

    @Test func heartbeatFailureFreezesThenReconnectSweepsWithoutResuming() async throws {
        let f = TimerFixture(); defer { f.remove() }
        await f.model.refresh(); #expect(await f.model.start(text: "Project"))
        f.clock.advance(10); await f.model.poll()
        #expect(f.server.heartbeats.count == 1)
        #expect(f.model.active?.lastHeartbeatAt == f.clock.date)
        f.clock.advance(10); f.server.heartbeatFailure = URLError(.notConnectedToInternet)
        await f.model.poll()
        #expect(!f.model.online)
        #expect(f.model.elapsed() == 10)
        f.clock.advance(100)
        #expect(f.model.elapsed() == 10)
        f.server.heartbeatFailure = nil
        await f.model.poll()
        #expect(f.model.online)
        #expect(f.model.active == nil)
        let recovery = try #require(f.model.recoverySession)
        #expect(recovery.status == .stopped)
        #expect(recovery.stopReason == .disconnected)
        #expect(recovery.elapsed(at: f.server.time) == 10)
        #expect(f.server.heartbeats.count == 2)
        #expect(await !f.model.continueRecovery())
        #expect(f.server.heartbeats.count == 2)
        #expect(f.model.completionSession == nil)
        f.model.clearRecovery(); #expect(f.model.recoverySession == nil)
    }

    @Test func reconnectBeforeLeaseRequiresExplicitContinue() async {
        let f = TimerFixture(); defer { f.remove() }
        await f.model.refresh(); #expect(await f.model.start(text: "Project"))
        f.clock.advance(10); f.server.readFailure = URLError(.networkConnectionLost)
        await f.model.poll()
        f.server.readFailure = nil; f.clock.advance(2)
        await f.model.poll()
        #expect(f.model.online)
        #expect(f.model.recoverySession?.status == .running)
        #expect(f.model.elapsed() == 0)
        #expect(f.server.heartbeats.isEmpty)
        #expect(await f.model.continueRecovery())
        #expect(f.server.heartbeats.count == 1)
        #expect(f.model.recoverySession == nil)
        #expect(f.model.elapsed() == 12)
        f.clock.advance(10); await f.model.poll()
        #expect(f.server.heartbeats.count == 2)
    }

    @Test func restartAndCachedOfflineStateNeverAdoptAndDirectoryIsScoped() async throws {
        let f = TimerFixture(); defer { f.remove() }
        await f.model.refresh(); #expect(await f.model.start(text: "Project"))
        f.clock.advance(10); await f.model.poll()
        let offline = ProjectTimerModel(directory: f.folder, api: nil)
        #expect(offline.deviceId == "device-a")
        #expect(!offline.online)
        #expect(offline.active?.id == f.model.active?.id)
        #expect(offline.elapsed(at: f.clock.date) == 10)
        let original = try Data(contentsOf: f.folder.appendingPathComponent("project-timer.json"))
        #expect(await !offline.stop())
        #expect(try Data(contentsOf: f.folder.appendingPathComponent("project-timer.json")) == original)
        let clock = f.clock
        let restarted = ProjectTimerModel(directory: f.folder, transport: f.server, now: { clock.date })
        f.clock.advance(10); await restarted.poll()
        #expect(restarted.recoverySession?.id == f.model.active?.id)
        #expect(f.server.heartbeats.count == 1)
        #expect(await restarted.continueRecovery())
        #expect(f.server.heartbeats.count == 2)
        let otherDirectory = f.folder.appendingPathComponent("other-account")
        let other = ProjectTimerModel(directory: otherDirectory)
        #expect(other.active == nil && other.sessions.isEmpty)
        #expect(other.deviceId != offline.deviceId)
        let anotherDevice = ProjectTimerModel(directory: f.folder, transport: f.server, deviceId: "other-device")
        #expect(anotherDevice.active == nil)
    }

    @Test func lostStartReplyIsPersistedAndOnlyIdenticalExplicitRetryIsAllowed() async throws {
        let f = TimerFixture(); defer { f.remove() }
        await f.model.refresh(); f.server.loseMutationReply = true
        #expect(await !f.model.start(text: "Only one project"))
        let uncertain = try #require(f.model.pendingMutation)
        #expect(!f.model.online)
        #expect(f.server.state.sessions.count == 1)
        await f.model.refresh()
        #expect(await !f.model.stop())
        #expect(f.server.mutations.count == 1)
        let clock = f.clock
        let restarted = ProjectTimerModel(directory: f.folder, transport: f.server, now: { clock.date })
        #expect(restarted.pendingMutation == uncertain)
        await restarted.refresh()
        #expect(f.server.mutations.count == 1) // reconnect/restart never automatically replays
        #expect(await restarted.retryPendingMutation())
        #expect(f.server.mutations.count == 2)
        #expect(f.server.mutations[0] == f.server.mutations[1])
        #expect(try f.server.mutations[0].body() == f.server.mutations[1].body())
        #expect(f.server.state.sessions.count == 1)
        #expect(!restarted.hasPendingMutation)
        #expect(restarted.recoverySession?.status == .running) // retry does not silently adopt
        #expect(f.server.heartbeats.isEmpty)
    }

    @Test func lostStopReplyPromptsOnlyAfterAcknowledgedRetry() async throws {
        let f = TimerFixture(); defer { f.remove() }
        await f.model.refresh(); #expect(await f.model.start(text: "Project"))
        f.clock.advance(5); f.server.loseMutationReply = true
        #expect(await !f.model.stop())
        #expect(f.model.completionSession == nil)
        let pending = try #require(f.model.pendingMutation)
        await f.model.refresh()
        #expect(await f.model.retryPendingMutation())
        #expect(f.server.mutations.last == pending)
        #expect(f.model.completionSession?.elapsed(at: f.server.time) == 5)
        #expect(f.server.taskStage == .doing)
    }

    @Test func editsUseExpectedRevisionAndDefinitiveConflictsAllowNewOperation() async throws {
        let f = TimerFixture(); defer { f.remove() }
        await f.model.refresh(); #expect(await f.model.start(text: "Project"))
        let running = try #require(f.model.active)
        #expect(await !f.model.delete(session: running))
        f.clock.advance(10); #expect(await f.model.stop())
        let stopped = try #require(f.model.sessions.first)
        let segments = [ProjectTimerSegment(start: stopped.startedAt, end: stopped.startedAt.addingTimeInterval(20))]
        f.server.mutationRejection = BtdError.server(409)
        #expect(await !f.model.edit(session: stopped, segments: segments))
        let rejected = try #require(f.server.mutations.last)
        #expect(rejected.expectedRevision == stopped.revision)
        #expect(!f.model.hasPendingMutation)
        f.server.mutationRejection = nil
        let newTaskId = UUID().uuidString
        #expect(await f.model.edit(session: stopped, taskId: newTaskId, segments: segments))
        #expect(f.server.mutations.last?.operationId != rejected.operationId)
        let edited = try #require(f.model.sessions.first)
        #expect(edited.taskId == newTaskId)
        #expect(edited.elapsed(at: f.server.time.addingTimeInterval(100)) == 20)
        #expect(await f.model.split(session: edited, at: edited.startedAt.addingTimeInterval(5)))
        #expect(f.server.mutations.last?.expectedRevision == edited.revision)
        #expect(await f.model.delete(session: edited))
        #expect(f.model.sessions.isEmpty)
    }

    @Test func otherDeviceCanBeStoppedButNeverHeartbeatedPausedOrResumed() async {
        let f = TimerFixture(); defer { f.remove() }
        await f.model.refresh(); #expect(await f.model.start(text: "Project"))
        let clock = f.clock
        let other = ProjectTimerModel(directory: f.folder.appendingPathComponent("device-b"), transport: f.server,
                                      deviceId: "device-b", now: { clock.date })
        f.clock.advance(10); await other.poll()
        #expect(other.recoverySession == nil)
        #expect(await !other.pause())
        #expect(await !other.resume())
        #expect(f.server.heartbeats.isEmpty)
        #expect(await other.stop())
        #expect(other.completionSession?.deviceId == "device-a")
        #expect(f.server.mutations.last?.deviceId == "device-b")
    }

    @Test func suspensionInvalidatesLateReplyAndNeverHeartbeatsInBackground() async throws {
        let f = TimerFixture(); defer { f.remove() }
        await f.model.refresh(); #expect(await f.model.start(text: "Project"))
        f.server.holdRead = true
        let request = Task { await f.model.refresh() }
        for _ in 0..<100 where f.server.heldRead == nil { await Task.yield() }
        let held = try #require(f.server.heldRead)
        f.model.suspend()
        f.server.end(at: f.server.time, reason: .manual)
        held.resume(returning: f.server.snapshot())
        await request.value
        #expect(!f.model.online)
        #expect(f.model.active != nil) // cancelled generation's stopped reply was ignored
        let reads = f.server.reads
        f.clock.advance(10); await f.model.poll()
        #expect(f.server.reads == reads)
        #expect(f.server.heartbeats.isEmpty)
        #expect(f.model.elapsed() == 0)
    }

    @Test func runnerCanRestartButDoesNotAdoptAfterSuspension() async throws {
        let f = TimerFixture(); defer { f.remove() }
        await f.model.refresh(); #expect(await f.model.start(text: "Project"))
        f.model.startPolling()
        for _ in 0..<100 where f.server.reads < 2 { await Task.yield() }
        #expect(f.server.reads >= 2)
        f.model.suspend()
        f.clock.advance(10)
        let previous = f.server.reads
        f.model.startPolling()
        for _ in 0..<100 where f.server.reads == previous { await Task.yield() }
        #expect(f.server.reads > previous)
        #expect(f.model.recoverySession != nil)
        #expect(f.server.heartbeats.isEmpty)
        f.model.suspend()
    }

    @Test func invalidCaptureAndStoppedSegmentValidationDoNotSendRequests() async throws {
        let f = TimerFixture(); defer { f.remove() }
        await f.model.refresh()
        #expect(await !f.model.start(text: ""))
        #expect(await !f.model.start(text: "Child -> unresolved parent"))
        #expect(f.server.mutations.isEmpty)
        #expect(await f.model.start(text: "Project"))
        f.clock.advance(10); #expect(await f.model.stop())
        let stopped = try #require(f.model.sessions.first)
        let count = f.server.mutations.count
        #expect(await !f.model.edit(session: stopped, segments: [.init(start: f.clock.date)]))
        #expect(await !f.model.edit(session: stopped, segments: [.init(start: f.clock.date, end: f.clock.date)]))
        #expect(await !f.model.edit(session: stopped, taskId: "not-a-uuid", segments: stopped.segments))
        #expect(await !f.model.split(session: stopped, at: stopped.startedAt))
        #expect(f.server.mutations.count == count)
    }
}
