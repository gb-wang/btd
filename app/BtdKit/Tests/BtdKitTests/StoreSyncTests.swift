import Foundation
import Testing
@testable import BtdKit

@MainActor final class FixtureTransport: BtdTransport {
    var tasks: [String: BtdTask] = [:]
    var operations: [String: WriteResult] = [:]
    var writes: [PendingMutation] = []
    var epoch = "fixture-1"
    var cursor = 10
    var offline = false
    var unauthorized = false
    var loseResponse = false
    var onSend: (() throws -> Void)?
    var pageSize = 500
    var capabilities = ["clientTimestamps", "taskMetadata", "priorityScores"]
    func bootstrap(afterID: Int) async throws -> BootstrapPage {
        try check()
        let values = tasks.values.filter { ($0.serverID ?? 0) > afterID }.sorted { $0.serverID! < $1.serverID! }
        let page = Array(values.prefix(pageSize))
        var result = BootstrapPage(cursor: afterID == 0 ? cursor : nil, epoch: epoch, tasks: page, nextAfterId: page.last?.serverID ?? afterID, hasMore: values.count > page.count)
        result.capabilities = capabilities
        return result
    }
    func changes(cursor: Int) async throws -> ChangesPage {
        try check(); return ChangesPage(cursor: self.cursor, epoch: epoch, tasks: Array(tasks.values))
    }
    func check() throws {
        if unauthorized { throw BtdError.unauthorized }
        if offline { throw URLError(.notConnectedToInternet) }
    }
    func send(_ mutation: PendingMutation) async throws -> WriteResult {
        try check(); writes.append(mutation)
        if let result = operations[mutation.id] { return result }
        if let onSend { self.onSend = nil; try onSend() }
        var task: BtdTask
        if mutation.kind == .create {
            task = mutation.desired!; task.serverID = (tasks.values.compactMap(\.serverID).max() ?? 0) + 1; task.revision = 1
        } else {
            guard let current = tasks[mutation.taskId] else { throw BtdError.server(404) }
            if let base = mutation.base, mutation.kind != .link && mutation.kind != .unlink, current.revision != base.revision { return WriteResult(conflict: current) }
            task = current
            switch mutation.kind {
            case .update:
                var object = try JSONValue.object(current)
                for (key, value) in try TaskMerge.changed(mutation.base!, mutation.desired!) { object[key] = value }
                task = try BtdJSON.decoder().decode(BtdTask.self, from: BtdJSON.encoder().encode(object))
                if task.stage != current.stage { task.moveLifecycle(at: mutation.desired!.updatedAt) }
            case .delete: task.deletedAt = .now
            case .restore: task.deletedAt = nil
            case .link: task.parentIds = Array(Set(task.parentIds + [mutation.parentId!]))
            case .unlink: task.parentIds.removeAll { $0 == mutation.parentId }
            case .create: break
            }
            task.revision += 1
        }
        task.updatedAt = .now
        tasks[task.id] = task; cursor += 1
        let result = WriteResult(task: task); operations[mutation.id] = result
        if loseResponse { loseResponse = false; throw URLError(.networkConnectionLost) }
        return result
    }
}

@Suite(.serialized) @MainActor struct StoreSyncTests {
    func remote(_ title: String = "Synthetic task", id: Int = 1) -> BtdTask {
        var task = BtdTask(title: title, now: Date(timeIntervalSince1970: 100))
        task.serverID = id; task.revision = 1
        return task
    }
    @Test(arguments: [false, true])
    func cachedPriorityReplyRecoversAfterServerSupportIsConfirmed(missingFields: Bool) async throws {
        let store = try TaskStore(), api = FixtureTransport()
        let calculated = Date(timeIntervalSince1970: 1_793_000_000)
        var task = remote("Cached priority reply fixture")
        task.priorityScore = 60; task.priorityCalculatedAt = calculated
        api.tasks[task.id] = task
        try store.apply([task], cursor: api.cursor, epoch: api.epoch)
        try store.move(task.id, to: .done, at: calculated.addingTimeInterval(10))
        let pending = try store.pending()
        var legacy = try #require(pending.first)
        legacy.desired?.priorityScore = 0
        legacy.desired?.priorityCalculatedAt = missingFields ? calculated.addingTimeInterval(20) : calculated
        let sent = try store.markSent(legacy)
        var accepted = try #require(sent.desired)
        accepted.revision = 2
        accepted.priorityScore = missingFields ? nil : 60
        accepted.priorityCalculatedAt = missingFields ? nil : calculated
        api.tasks[task.id] = accepted
        api.operations[sent.id] = WriteResult(task: accepted)
        api.capabilities = []
        let engine = SyncEngine(store: store, api: api)
        await engine.sync()
        if case .blocked = engine.state {} else { Issue.record("An unsupported server must preserve the queue") }
        #expect(try store.pending().first?.id == sent.id)
        #expect(try store.pendingCount == 1)
        let blockedSnapshot = try store.task(task.id)
        var laterEdit = try #require(blockedSnapshot)
        laterEdit.notes = "Edited while the first request was blocked"
        try store.edit(laterEdit)
        api.capabilities = ["clientTimestamps", "taskMetadata", "priorityScores"]
        await engine.sync()
        #expect(engine.state == .synced, "A compatible server remained blocked: \(engine.label)")
        #expect(try store.pendingCount == 0)
        #expect(try store.task(task.id)?.stage == .done)
        #expect(try store.task(task.id)?.priorityScore == 0)
        #expect(try store.task(task.id)?.notes == laterEdit.notes)
        #expect(api.tasks[task.id]?.notes == laterEdit.notes)
        #expect(api.writes.last?.id != sent.id)
        #expect(api.tasks.count == 1)
    }
    @Test func cachedCreateReplyRepairsPriorityWithoutDuplicatingTheTask() async throws {
        let store = try TaskStore(), api = FixtureTransport()
        var task = BtdTask(title: "Cached create priority recovery")
        task.importance = 2
        task.lastOpenedAt = Date(timeIntervalSince1970: 1_793_000_000)
        task.priorityCalculatedAt = task.lastOpenedAt
        task.priorityScore = DashboardFeed.rank([task], at: task.lastOpenedAt!).first?.score ?? 0
        try store.create(task)
        let pending = try store.pending()
        let sent = try store.markSent(#require(pending.first))
        var accepted = task
        accepted.serverID = 1; accepted.revision = 1
        accepted.priorityScore = nil; accepted.priorityCalculatedAt = nil; accepted.lastOpenedAt = nil
        api.tasks[task.id] = accepted
        api.operations[sent.id] = WriteResult(task: accepted)
        let engine = SyncEngine(store: store, api: api)
        await engine.sync()
        #expect(engine.state == .synced)
        #expect(try store.pendingCount == 0)
        #expect(api.tasks.count == 1)
        #expect(api.tasks[task.id]?.lastOpenedAt == task.lastOpenedAt)
        #expect(api.tasks[task.id]?.priorityScore != nil)
        #expect(api.writes.map(\.kind) == [.create, .update])
    }
    @Test func largeSyncKeepsMainActorResponsiveAndCoalescesNotifications() async throws {
        let store = try TaskStore(), api = FixtureTransport()
        for index in 1...1500 {
            let task = remote("Synthetic sync stress \(index)", id: index)
            api.tasks[task.id] = task
        }
        let engine = SyncEngine(store: store, api: api)
        var notifications = 0
        engine.onChange = { notifications += 1 }
        let syncing = Task { await engine.sync() }
        let clock = ContinuousClock(), start = ContinuousClock.now
        var previous = clock.now, longestGap = Duration.zero, heartbeats = 0
        repeat {
            try await Task.sleep(for: .milliseconds(5))
            let now = clock.now
            longestGap = max(longestGap, previous.duration(to: now)); previous = now
            heartbeats += 1
        } while engine.state != .synced && start.duration(to: clock.now) < .seconds(10)
        await syncing.value
        #expect(engine.state == .synced)
        #expect(try store.tasks().count == 1500)
        #expect(notifications == 1)
        #expect(heartbeats > 1)
        #expect(longestGap < .milliseconds(100), "Main actor stalled during background sync: \(longestGap)")
    }
    @Test func persistenceAndCoalescing() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let path = folder.appendingPathComponent("tasks.sqlite").path
        let task = BtdTask(title: "Offline capture")
        do {
            let store = try TaskStore(path: path)
            try store.create(task)
            var edited = task; edited.notes = "Survives restart"; edited.tags = ["study"]
            try store.edit(edited)
            #expect(try store.pendingCount == 1)
        }
        let reopened = try TaskStore(path: path)
        #expect(try reopened.task(task.id)?.notes == "Survives restart")
        #expect(try reopened.pending().first?.desired?.tags == ["study"])
    }
    @Test func offlineReplayAndLostResponseKeepIdentity() async throws {
        let store = try TaskStore(), api = FixtureTransport()
        let task = BtdTask(title: "Captured offline")
        try store.create(task)
        let engine = SyncEngine(store: store, api: api)
        api.offline = true; await engine.sync()
        #expect(engine.state == .offline)
        #expect(try store.pendingCount == 1)
        api.offline = false; api.loseResponse = true; await engine.sync()
        let operation = try #require(store.pending().first?.id)
        #expect(try store.pending().first?.sent == true)
        await engine.sync()
        #expect(engine.state == .synced)
        #expect(api.tasks.count == 1)
        #expect(api.writes.map(\.id).allSatisfy { $0 == operation })
        #expect(try store.pendingCount == 0)
        #expect(try store.task(task.id)?.revision == 1)
    }
    @Test func editWhileRequestIsInFlightSurvivesAcknowledgement() async throws {
        let store = try TaskStore(), api = FixtureTransport()
        let task = remote(); api.tasks[task.id] = task
        try store.apply([task], cursor: 10, epoch: api.epoch)
        var first = task; first.title = "First edit"; try store.edit(first)
        api.onSend = {
            let saved = try store.task(task.id)
            var second = try #require(saved); second.notes = "Typed while uploading"
            try store.edit(second)
        }
        let engine = SyncEngine(store: store, api: api); await engine.sync()
        #expect(engine.state == .synced)
        #expect(api.tasks[task.id]?.title == "First edit")
        #expect(api.tasks[task.id]?.notes == "Typed while uploading")
        #expect(api.writes.count == 2)
        #expect(try store.pendingCount == 0)
    }
    @Test func disjointMergeAndBothConflictWinnersPreserveLoser() throws {
        let base = remote()
        var local = base; local.notes = "Local notes"; local.title = "Local title"; local.updatedAt = Date(timeIntervalSince1970: 300)
        var server = base; server.title = "Server title"; server.importance = 3; server.updatedAt = Date(timeIntervalSince1970: 200)
        let merged = try TaskMerge.merge(base: base, local: local, remote: server, editedAt: [:])
        #expect(merged.task.title == "Local title")
        #expect(merged.task.notes == "Local notes")
        #expect(merged.task.importance == 3)
        #expect(merged.losses.first?.value == .string("Server title"))
        server.updatedAt = Date(timeIntervalSince1970: 400)
        let later = try TaskMerge.merge(base: base, local: local, remote: server, editedAt: [:])
        #expect(later.task.title == "Server title")
        #expect(later.losses.first?.value == .string("Local title"))
    }
    @Test func conflictRetryUsesNewOperationAndServerRevision() async throws {
        let store = try TaskStore(), api = FixtureTransport(), task = remote()
        api.tasks[task.id] = task; try store.apply([task], cursor: 10, epoch: api.epoch)
        var local = task; local.notes = "Local notes"; try store.edit(local)
        api.onSend = {
            var changed = task; changed.title = "Changed on phone"; changed.revision = 2; changed.updatedAt = .now
            api.tasks[task.id] = changed
        }
        let engine = SyncEngine(store: store, api: api); await engine.sync()
        #expect(engine.state == .synced)
        #expect(api.writes.count == 2)
        #expect(api.writes[0].id != api.writes[1].id)
        #expect(api.writes[1].base?.revision == 2)
        #expect(api.tasks[task.id]?.title == "Changed on phone")
        #expect(api.tasks[task.id]?.notes == "Local notes")
    }
    @Test func linksRefuseCyclesAndDeletedTasksRestore() throws {
        let store = try TaskStore(), parent = remote("Parent"), child = remote("Child", id: 2)
        try store.seed([parent, child]); try store.link(child: child.id, parent: parent.id)
        #expect(try store.task(child.id)?.parentIds == [parent.id])
        #expect(throws: BtdError.cycle) { try store.link(child: parent.id, parent: child.id) }
        #expect(try store.descendants(parent.id).count == 1)
        try store.delete(child.id)
        var query = TaskQuery(); query.archive = .deleted
        #expect(try store.tasks(query).count == 1)
        try store.restore(child.id)
        #expect(try store.tasks().count == 2)
    }
    @Test func repeatCompletionCreatesSeparateStableSuccessor() throws {
        let store = try TaskStore(); var task = remote(); task.repeat = "1w-thu/3"; task.due = "2026-10-29"
        try store.seed([task]); try store.move(task.id, to: .done)
        let tasks = try store.tasks()
        #expect(tasks.count == 2)
        #expect(tasks.first(where: { $0.id == task.id })?.repeat == nil)
        let next = try #require(tasks.first { $0.id != task.id })
        #expect(next.stage == .todo && next.due == "2026-11-05" && next.repeat == "1w-thu/2")
        try store.move(task.id, to: .done)
        #expect(try store.tasks().count == 2)
    }
    @Test func bootstrapPagesAndEpochResetPreserveDrafts() async throws {
        let store = try TaskStore(), api = FixtureTransport()
        let first = remote("One"), second = remote("Two", id: 2)
        api.tasks = [first.id: first, second.id: second]; api.pageSize = 1
        let engine = SyncEngine(store: store, api: api); await engine.sync()
        #expect(try store.tasks().count == 2)
        #expect(try store.metadata("cursor") == "10")
        api.tasks = [first.id: first]; api.epoch = "fixture-2"; api.cursor = 1
        let draft = BtdTask(title: "Local draft"); try store.create(draft)
        await engine.sync()
        #expect(try store.task(second.id) == nil)
        #expect(try store.task(draft.id)?.title == "Local draft")
        #expect(try store.metadata("epoch") == "fixture-2")
    }
    @Test func purgeCannotErasePendingEditsAndUnauthorizedStopsSync() async throws {
        let store = try TaskStore(), api = FixtureTransport(), task = remote()
        try store.apply([task], cursor: 10, epoch: api.epoch)
        var edited = task; edited.title = "Still needed"; try store.edit(edited)
        try store.apply([], removedIDs: [1], cursor: 11)
        #expect(try store.task(task.id)?.title == "Still needed")
        #expect(try store.history(for: task.id).count == 1)
        api.unauthorized = true
        let engine = SyncEngine(store: store, api: api); await engine.sync()
        #expect(engine.state == .needsReauthentication)
        #expect(try store.pendingCount == 1)
    }
    @Test func arrowCaptureRollsBackWhenItsTargetDisappears() throws {
        let store = try TaskStore(), task = BtdTask(title: "Child")
        #expect(throws: BtdError.missingTask) { try store.create(task, parent: UUID().uuidString.lowercased()) }
        #expect(try store.task(task.id) == nil)
        #expect(try store.pendingCount == 0)
    }
    @Test func editorKeepsRemoteFieldsChangedWhileOpen() throws {
        let store = try TaskStore(), original = remote()
        try store.seed([original])
        var server = original; server.title = "Remote title"; server.revision = 2
        try store.apply([server])
        var editor = original; editor.notes = "Local notes"
        try store.edit(editor, basedOn: original)
        #expect(try store.task(original.id)?.title == "Remote title")
        #expect(try store.task(original.id)?.notes == "Local notes")
    }
    @Test func storeViewQueriesAndExplicitPurgeRecovery() throws {
        let store = try TaskStore()
        var task = remote(); task.stage = .doing; task.importance = 3; task.due = "2026-10-27"; task.tags = ["study"]
        try store.seed([task])
        var query = TaskQuery(); query.stage = .doing; query.tag = "study"; query.quadrant = 0
        let now = try #require(LineTasks.date(fromKey: "2026-10-27"))
        #expect(try store.tasks(query, at: now).count == 1)
        query.tag = "other"; #expect(try store.tasks(query, at: now).isEmpty)
        query = TaskQuery(); query.recordedFrom = Date(timeIntervalSince1970: 200)
        #expect(try store.tasks(query, at: now).isEmpty)
        var edited = task; edited.notes = "Keep this"; try store.edit(edited)
        try store.apply([], removedIDs: [1]); try store.recoverMissingTask()
        #expect(try store.task(task.id) == nil)
        #expect(try store.tasks().first?.notes == "Keep this")
        #expect(try store.pending().first?.kind == .create)
        #expect(try store.metadata("missingRemote") == nil)
        #expect(try store.history(for: task.id).count == 2)
    }
    @Test func editorDraftLinksCommitAtomicallyAndPreserveConcurrentParents() throws {
        let store = try TaskStore(), child = remote("Child"), parent = remote("Parent", id: 2), another = remote("Another", id: 3)
        try store.seed([child,parent,another])
        var draft = child; draft.title = "Draft title"; draft.parentIds = [parent.id]
        // A changed draft has not changed the store until Save.
        #expect(try store.task(child.id)?.parentIds == [])
        try store.link(child: child.id, parent: another.id)
        try store.editDraft(draft, basedOn: child)
        #expect(Set(try store.task(child.id)?.parentIds ?? []) == Set([parent.id,another.id]))
        #expect(try store.task(child.id)?.title == "Draft title")
        let current = try store.task(parent.id)
        var cycle = try #require(current); cycle.title = "Must roll back"; cycle.parentIds = [child.id]
        #expect(throws: BtdError.cycle) { try store.editDraft(cycle, basedOn: parent) }
        #expect(try store.task(parent.id)?.title == "Parent")
    }
    @Test func attachmentQueueSurvivesRestartAndRewritesQueuedMetadata() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let path = folder.appendingPathComponent("files.sqlite").path
        let task = remote("File task")
        let file = try PendingAttachment(taskId: task.id, name: "test.txt", contentType: "text/plain", data: Data("synthetic".utf8))
        do {
            let store = try TaskStore(path: path); try store.seed([task])
            var draft = task; draft.attachments = [file.attachment]
            try store.editDraft(draft, basedOn: task, files: [file])
        }
        let reopened = try TaskStore(path: path)
        #expect(try reopened.pendingFiles().first?.data == file.data)
        let remote = BtdAttachment(id: 42, name: file.attachment.name, path: "/api/v1/btd/files/42", size: Double(file.data.count), type: "text/plain")
        try reopened.completeUpload(file, remote: remote)
        #expect(try reopened.pendingFiles().isEmpty)
        #expect(try reopened.task(task.id)?.attachments == [remote])
        #expect(try reopened.pending().first?.desired?.attachments == [remote])
        #expect(try reopened.localFile(remote) == file.data)
    }

    @Test func taskOpensPersistAndQueueOnlyPriorityMetadata() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let path = folder.appendingPathComponent("attention.sqlite").path
        let task = remote("Synthetic attention task")
        let opened = Date(timeIntervalSinceReferenceDate: 814924800.1234567)
        do {
            let store = try TaskStore(path: path)
            try store.seed([task])
            let events = try store.events(), history = try store.history().count
            try store.recordTaskOpened(task.id, at: opened)
            let snapshot = try store.task(task.id)
            let saved = try #require(snapshot)
            #expect(saved.title == task.title && saved.notes == task.notes && saved.stage == task.stage)
            #expect(saved.importance == task.importance && saved.due == task.due && saved.updatedAt == task.updatedAt)
            #expect(saved.priorityScore != nil && saved.lastOpenedAt != nil)
            #expect(try store.pendingCount == 1)
            #expect(try store.pendingAudit().events.isEmpty)
            #expect(try store.events() == events)
            #expect(try store.history().count == history)
        }
        let reopened = try TaskStore(path: path)
        #expect(try reopened.taskOpenDates()[task.id] == opened)
        let other = try TaskStore()
        #expect(try other.taskOpenDates().isEmpty)
    }

}
