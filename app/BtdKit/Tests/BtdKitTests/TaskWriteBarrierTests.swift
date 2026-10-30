import Foundation
import Testing
@testable import BtdKit

@MainActor private final class HeldTaskTransport: BtdTransport {
    let base = FixtureTransport()
    var holding = true
    var beganWrite = false
    var continuation: CheckedContinuation<Void, Never>?
    func bootstrap(afterID: Int) async throws -> BootstrapPage { try await base.bootstrap(afterID: afterID) }
    func changes(cursor: Int) async throws -> ChangesPage { try await base.changes(cursor: cursor) }
    func send(_ mutation: PendingMutation) async throws -> WriteResult {
        beganWrite = true
        if holding { await withCheckedContinuation { continuation = $0 } }
        return try await base.send(mutation)
    }
    func release() { holding = false; continuation?.resume(); continuation = nil }
}

@Suite(.serialized) @MainActor struct TaskWriteBarrierTests {
    @Test func waitsForBusySyncRatherThanTreatingNudgeAsAcknowledgement() async throws {
        let store = try TaskStore()
        let task = BtdTask(title: "Synthetic pending task")
        try store.create(task)
        let api = HeldTaskTransport()
        let engine = SyncEngine(store: store, api: api)
        let running = Task { await engine.sync() }
        for _ in 0..<1000 {
            if api.beganWrite { break }
            await Task.yield()
        }
        #expect(api.beganWrite)
        var acknowledged = false
        let barrier = Task { try await TaskWriteBarrier.flush(store: store, sync: engine); acknowledged = true }
        for _ in 0..<20 { await Task.yield() }
        #expect(!acknowledged)
        #expect(try store.pendingCount > 0)
        api.release()
        await running.value
        try await barrier.value
        #expect(acknowledged)
        #expect(try store.pendingCount == 0)
        #expect(api.base.tasks[task.id]?.title == task.title)
    }

    @Test func connectionFailurePreservesTaskChangesAndRejectsTimerTransition() async throws {
        let store = try TaskStore()
        try store.create(BtdTask(title: "Synthetic offline change"))
        let api = FixtureTransport(); api.offline = true
        let engine = SyncEngine(store: store, api: api)
        await #expect(throws: (any Error).self) { try await TaskWriteBarrier.flush(store: store, sync: engine) }
        #expect(try store.pendingCount > 0)
        #expect(api.writes.isEmpty)
    }

    @Test func parentCompletionIsAcknowledgedBeforeResolvingNextTask() async throws {
        let store = try TaskStore()
        let parent = BtdTask(title: "Synthetic parent")
        let child = BtdTask(title: "Synthetic next project")
        try store.create(parent)
        try store.create(child, parent: parent.id)
        let api = FixtureTransport()
        let engine = SyncEngine(store: store, api: api)
        try await TaskWriteBarrier.flush(store: store, sync: engine)
        try store.move(parent.id, to: .done, completeChildren: true)
        try await TaskWriteBarrier.flush(store: store, sync: engine)
        #expect(api.tasks[child.id]?.stage == .done)
        #expect(try store.pendingCount == 0)
    }
}
