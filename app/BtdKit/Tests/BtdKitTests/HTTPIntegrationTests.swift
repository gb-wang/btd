import Foundation
import Testing
@testable import BtdKit

@Suite(.serialized, .enabled(if: ProcessInfo.processInfo.environment["BTD_TEST_SERVER"] != nil))
@MainActor struct HTTPIntegrationTests {
    private func localServer() throws -> URL {
        let value = try #require(ProcessInfo.processInfo.environment["BTD_TEST_SERVER"])
        let url = try #require(URL(string: value))
        guard url.scheme == "http", ["localhost", "127.0.0.1", "::1"].contains(url.host ?? "") else { throw BtdError.insecureServer }
        return url
    }
    @Test func nullableConflictSnapshotDoesNotBlockHistorySync() async throws {
        let api = BtdAPIClient(configuration: try BtdSession(server: try localServer(), account: "1"), token: "sk-demo-phase2")
        let store = try TaskStore(), engine = SyncEngine(store: store, api: api)
        let task = BtdTask(title: "Nullable conflict history fixture")
        try store.create(task); await engine.sync()
        #expect(engine.state == .synced)
        let initial = try store.task(task.id)
        let base = try #require(initial)
        var first = base; first.title = "First synthetic edit"
        try store.edit(first, at: base.updatedAt.addingTimeInterval(1))
        var second = base; second.title = "Second synthetic edit"
        try store.edit(second, basedOn: base, at: base.updatedAt.addingTimeInterval(2))
        let pending = try store.pendingAudit()
        let entry = try #require(pending.history.first)
        #expect(entry.snapshot?.title == first.title)
        #expect(entry.snapshot?.due == nil && entry.snapshot?.repeat == nil)
        #expect(!entry.losses.isEmpty)
        await engine.sync()
        #expect(engine.state == .synced, "History upload blocked sync: \(engine.label)")
        #expect(try store.pendingCount == 0)
        #expect(try store.pendingAudit().history.isEmpty)
        #expect(try store.pendingAudit().events.isEmpty)
        let peer = try TaskStore(), peerEngine = SyncEngine(store: peer, api: api)
        await peerEngine.sync()
        let received = try peer.history(for: task.id).first { $0.id == entry.id }
        #expect(received?.snapshot?.title == first.title)
        #expect(received?.snapshot?.repeat == nil && received?.snapshot?.deletedAt == nil)
        #expect(received?.losses == entry.losses)
        #expect(try peer.task(task.id)?.title == second.title)
    }
    @Test func largeConflictHistoryIsBatchedByEncodedBytesAndFullyDrains() async throws {
        let api = BtdAPIClient(configuration: try BtdSession(server: try localServer(), account: "1"), token: "sk-demo-phase2")
        let store = try TaskStore(), engine = SyncEngine(store: store, api: api)
        var task = BtdTask(title: "Synthetic large audit fixture")
        task.notes = String(repeating: "x ", count: 450_000)
        try store.create(task); await engine.sync()
        let saved = try store.task(task.id)
        let base = try #require(saved)
        for index in 1...4 {
            var edit = base; edit.title = "Synthetic conflict \(index)"
            if index == 4 { edit.notes = "Final synthetic notes" }
            try store.edit(edit, basedOn: base, at: base.updatedAt.addingTimeInterval(Double(index)))
        }
        let expectedHistory = Set(try store.history(for: task.id).map(\.id))
        #expect(expectedHistory.count == 3)
        let pending = try store.pendingAudit()
        #expect(pending.history.count == 1)
        let body = try BtdJSON.encoder().encode(AuditUpload.body(events: pending.events, history: pending.history))
        #expect(body.count <= AuditUpload.targetBytes)
        await engine.sync()
        #expect(engine.state == .synced, "Large audit batch blocked sync: \(engine.label)")
        #expect(try store.pendingAudit().history.isEmpty)
        let peer = try TaskStore(), other = SyncEngine(store: peer, api: api)
        await other.sync()
        #expect(other.state == .synced)
        let receivedIDs = Set(try peer.history(for: task.id).map(\.id))
        #expect(expectedHistory.isSubset(of: receivedIDs))
        #expect(try peer.task(task.id)?.title == "Synthetic conflict 4")
    }
    @Test func historyUploadPreservesPopulatedAndAbsentSnapshots() async throws {
        let api = BtdAPIClient(configuration: try BtdSession(server: try localServer(), account: "1"), token: "sk-demo-phase2")
        let store = try TaskStore(), engine = SyncEngine(store: store, api: api)
        let task = BtdTask(title: "Populated history snapshot fixture")
        try store.create(task); await engine.sync()
        let stored = try store.task(task.id)
        var snapshot = try #require(stored)
        let instant = try #require(BtdJSON.date("2026-10-20T02:14:03.123Z"))
        snapshot.due = "2026-10-20"; snapshot.repeat = "daily"
        snapshot.stage = .done; snapshot.finishedAt = instant
        snapshot.archivedAt = instant; snapshot.deletedAt = instant
        snapshot.calendarEventId = "synthetic-calendar-event"
        let populated = TaskHistoryEntry(taskId: task.id, at: instant, reason: "Synthetic populated snapshot", snapshot: snapshot, losses: [])
        let absent = TaskHistoryEntry(taskId: task.id, at: instant, reason: "Synthetic absent snapshot", snapshot: nil, losses: [])
        try await api.pushAudit(events: [], history: [populated, absent])
        let peer = try TaskStore(), peerEngine = SyncEngine(store: peer, api: api)
        await peerEngine.sync()
        #expect(peerEngine.state == .synced)
        let history = try peer.history(for: task.id)
        #expect(history.first { $0.id == populated.id }?.snapshot == snapshot)
        let receivedAbsent = try #require(history.first { $0.id == absent.id })
        #expect(receivedAbsent.snapshot == nil)
    }
    @Test func completingRankedTaskDoesNotBlockTheQueueOnTheCurrentServer() async throws {
        let api = BtdAPIClient(configuration: try BtdSession(server: try localServer(), account: "1"), token: "sk-demo-phase2")
        let store = try TaskStore(), engine = SyncEngine(store: store, api: api)
        var task = BtdTask(title: "Ranked completion sync regression")
        task.importance = 2; task.due = DayKey.string(for: .now)
        try store.create(task); try store.refreshPriorityScores()
        await engine.sync()
        #expect(engine.state == .synced)
        let snapshot = try store.task(task.id)
        let base = try #require(snapshot)
        try store.move(task.id, to: .done)
        let following = BtdTask(title: "Queued after ranked completion")
        try store.create(following)
        var otherDevice = base; otherDevice.notes = "Independent edit from another device"
        _ = try await api.send(PendingMutation(kind: .update, task: otherDevice, base: base))
        await engine.sync()
        #expect(engine.state == .synced, "Sync blocked on the current server: \(engine.label)")
        #expect(try store.pendingCount == 0)
        #expect(try store.task(task.id)?.stage == .done)
        #expect(try store.task(task.id)?.priorityScore == 0)
        #expect(try store.task(following.id)?.serverID != nil)
        await engine.sync()
        #expect(engine.state == .synced && engine.nextRetryAt == nil)
    }
    @Test func cachedSuccessfulPriorityReplyDoesNotKeepHTTPQueueBlocked() async throws {
        let api = BtdAPIClient(configuration: try BtdSession(server: try localServer(), account: "1"), token: "sk-demo-phase2")
        let store = try TaskStore(), engine = SyncEngine(store: store, api: api)
        var task = BtdTask(title: "Cached HTTP priority recovery")
        task.importance = 2; task.due = DayKey.string(for: .now)
        try store.create(task); try store.refreshPriorityScores()
        await engine.sync()
        #expect(engine.state == .synced)
        let snapshot = try store.task(task.id)
        let base = try #require(snapshot)
        try store.move(task.id, to: .done)
        let pending = try store.pending()
        var legacy = try #require(pending.first)
        legacy.desired?.priorityScore = 0
        legacy.desired?.priorityCalculatedAt = base.priorityCalculatedAt
        let sent = try store.markSent(legacy)
        let accepted = try await api.send(sent)
        #expect(accepted.ok && accepted.task?.priorityScore == base.priorityScore)
        let replayed = try await api.send(sent)
        #expect(replayed.replayed == true)
        await engine.sync()
        #expect(engine.state == .synced, "Cached HTTP acknowledgement blocked recovery: \(engine.label)")
        #expect(try store.pendingCount == 0)
        #expect(try store.task(task.id)?.priorityScore == 0)
        #expect(try store.task(task.id)?.stage == .done)
    }
    @Test(arguments: [false, true])
    func sameFieldHTTPConflictsKeepNewestEditAndSyncTheLosingValue(newerUploadsFirst: Bool) async throws {
        let api = BtdAPIClient(configuration: try BtdSession(server: try localServer(), account: "1"), token: "sk-demo-phase2")
        let older = try TaskStore(), newer = try TaskStore()
        let a = SyncEngine(store: older, api: api), b = SyncEngine(store: newer, api: api)
        let task = BtdTask(title: "Synthetic same-field base")
        try older.create(task); await a.sync(); await b.sync()
        let saved = try older.task(task.id)
        let base = try #require(saved)
        var left = base; left.title = "Synthetic older title"
        var right = base; right.title = "Synthetic newer title"
        try older.edit(left, at: base.updatedAt.addingTimeInterval(1))
        try newer.edit(right, at: base.updatedAt.addingTimeInterval(2))
        if newerUploadsFirst { await b.sync(); await a.sync() }
        else { await a.sync(); await b.sync() }
        await a.sync(); await b.sync()
        #expect(a.state == .synced && b.state == .synced)
        #expect(try older.pendingCount == 0 && newer.pendingCount == 0)
        #expect(try older.task(task.id)?.title == right.title)
        #expect(try newer.task(task.id)?.title == right.title)
        let losses = try older.history(for: task.id).flatMap(\.losses)
        #expect(losses.contains { $0.field == "title" && $0.value == .string(left.title) })
        let peerLosses = try newer.history(for: task.id).flatMap(\.losses)
        #expect(peerLosses.contains { $0.field == "title" && $0.value == .string(left.title) })
    }
    @Test func priorityAndAttentionRoundTripAcrossTwoNativeStores() async throws {
        let configuration = try BtdSession(server: try localServer(), account: "1")
        let api = BtdAPIClient(configuration: configuration, token: "sk-demo-phase2")
        let a = try TaskStore(), b = try TaskStore()
        let first = SyncEngine(store: a, api: api), second = SyncEngine(store: b, api: api)
        let start = Calendar.current.date(byAdding: .day, value: -30, to: .now)!
        var task = BtdTask(title: "Synced hidden priority fixture", now: start)
        task.importance = 2
        task.due = DayKey.string(for: Calendar.current.date(byAdding: .day, value: -14, to: .now)!)
        try a.create(task); try a.refreshPriorityScores()
        let oldSnapshot = try a.task(task.id)
        let old = try #require(oldSnapshot)
        await first.sync(); await second.sync()
        #expect(first.state == .synced && second.state == .synced)
        #expect(try b.task(task.id)?.priorityScore == old.priorityScore)
        try b.recordTaskOpened(task.id)
        await second.sync(); await first.sync()
        let afterSnapshot = try a.task(task.id)
        let after = try #require(afterSnapshot)
        #expect(after.priorityScore == 94 && after.lastOpenedAt != nil)
        #expect(after.title == task.title && BtdJSON.instant(after.updatedAt) == BtdJSON.instant(old.updatedAt))
        #expect(DashboardFeed.rank([after]).first?.group == .overdue)
        #expect(try a.pendingCount == 0 && b.pendingCount == 0)
    }
    @Test func actualHTTPContractSyncAndServerSentEvents() async throws {
        let url = try localServer()
        let config = try BtdSession(server: url, account: "1")
        let api = BtdAPIClient(configuration: config, token: "sk-demo-phase2")
        #expect(try await api.account().id == 1)
        let store = try TaskStore(), sync = SyncEngine(store: store, api: api)
        let task = try TaskGrammar.capture("HTTP fixture task !! due:2026-10-30 #synthetic").task
        try store.create(task)
        await sync.sync()
        #expect(sync.state == .synced)
        #expect(try store.pendingCount == 0)
        let stored = try store.task(task.id)
        let initial = try #require(stored)
        var saved = initial
        #expect(saved.revision > 0 && saved.tags == ["synthetic"])
        saved.notes = "Edit over HTTP"; try store.edit(saved); await sync.sync()
        #expect((try store.task(task.id)?.revision ?? 0) > initial.revision)
        let events = Task { @MainActor in
            for try await _ in api.dirtyEvents() { return true }
            return false
        }
        try await Task.sleep(for: .milliseconds(200))
        try store.delete(task.id); await sync.sync()
        let received = try await withThrowingTaskGroup(of: Bool.self) { group in
            group.addTask { try await events.value }
            group.addTask { try await Task.sleep(for: .seconds(3)); return false }
            let first = try await group.next() ?? false
            events.cancel(); group.cancelAll(); return first
        }
        #expect(received)
        #expect(try store.task(task.id)?.deletedAt != nil)
        try store.restore(task.id); await sync.sync()
        #expect(try store.task(task.id)?.deletedAt == nil)
        let stale = try PendingMutation(kind: .update, task: saved, base: initial)
        let conflict = try await api.send(stale)
        #expect(!conflict.ok && conflict.conflict?.id == task.id)
        let unauthorized = BtdAPIClient(configuration: config, token: "sk-demo-invalid")
        do { _ = try await unauthorized.bootstrap(); Issue.record("Invalid credentials were accepted") }
        catch { #expect(error as? BtdError == .unauthorized) }
    }
    @Test func accessTokenAuthenticationAndFileRoundTrip() async throws {
        let url = try localServer()
        // Apps never send passwords: the server refuses password sign-in from a native platform.
        var refused = URLRequest(url: url.appendingPathComponent("api/v1/user/login"))
        refused.httpMethod = "POST"; refused.setValue("application/json", forHTTPHeaderField: "Content-Type"); refused.setValue("macos", forHTTPHeaderField: "X-Btd-Platform")
        refused.httpBody = Data(#"{"name":"synthetic-owner","password":"synthetic-password"}"#.utf8)
        let (_, response) = try await URLSession.shared.data(for: refused)
        #expect((response as? HTTPURLResponse)?.statusCode == 403)
        // A named token made with the synthetic demo token signs this client in.
        let demo = BtdAPIClient(configuration: try BtdSession(server: url, account: "1"), token: "sk-demo-phase2")
        let created = try await demo.createToken(name: "Synthetic Mac", days: 30)
        #expect(created.name == "Synthetic Mac" && created.expiresAt != nil)
        let config = try BtdSession(server: url, account: "1")
        let api = BtdAPIClient(configuration: config, token: created.token)
        #expect(try await api.account().id == 1)
        #expect(try await api.tokens().contains { $0.name == "Synthetic Mac" && $0.current })
        let bytes = Data("Synthetic attachment contents".utf8)
        let attachment = try await api.upload(data: bytes, name: "test attachment.txt", contentType: "text/plain")
        #expect(try await api.download(attachment) == bytes)
        let store = try TaskStore(), engine = SyncEngine(store: store, api: api)
        var task = BtdTask(title: "Attachment HTTP fixture"); task.attachments = [attachment]; task.calendarEventId = "synthetic-calendar-event"
        try store.create(task); await engine.sync()
        #expect(engine.state == .synced)
        #expect(try store.task(task.id)?.attachments == [attachment])
        #expect(try store.task(task.id)?.calendarEventId == task.calendarEventId)
        let other = try TaskStore(), second = SyncEngine(store: other, api: api); await second.sync()
        #expect(try other.task(task.id)?.attachments == [attachment])
        let id = try #require(try await api.tokens().first { $0.current }?.id)
        try await demo.revokeToken(id)
        do { _ = try await api.bootstrap(); Issue.record("A revoked token was accepted") }
        catch { #expect(error as? BtdError == .unauthorized) }
    }
    @Test func twoDevicesPreserveDatesMergeFieldsAndSyncHistory() async throws {
        let url = try localServer()
        let config = try BtdSession(server: url, account: "1")
        let api = BtdAPIClient(configuration: config, token: "sk-demo-phase2")
        let first = try TaskStore(), second = try TaskStore()
        let a = SyncEngine(store: first, api: api), b = SyncEngine(store: second, api: api)
        let recorded = try #require(BtdJSON.date("2026-10-20T02:14:03.123Z"))
        var task = BtdTask(title: "Two device HTTP fixture", now: recorded); task.tags = ["synthetic"]
        try first.create(task); await a.sync(); await b.sync()
        #expect(a.state == .synced && b.state == .synced)
        #expect(try second.task(task.id)?.recordedAt == recorded)
        let leftSnapshot = try first.task(task.id)
        var left = try #require(leftSnapshot); left.title = "Title from first device"; try first.edit(left)
        let rightSnapshot = try second.task(task.id)
        var right = try #require(rightSnapshot); right.notes = "Notes from second device"; try second.edit(right)
        await a.sync(); await b.sync(); await a.sync()
        #expect(a.state == .synced && b.state == .synced)
        #expect(try first.task(task.id)?.notes == right.notes)
        #expect(try second.task(task.id)?.title == left.title)
        let finished = try #require(BtdJSON.date("2026-10-22T03:16:05.456Z"))
        try first.move(task.id, to: .done, at: finished); await a.sync(); await b.sync()
        #expect(try second.task(task.id)?.finishedAt == finished)
        #expect(try second.events().contains { $0.taskId == task.id && $0.to == .done && $0.at == finished })
        #expect(try second.history(for: task.id).isEmpty == false)
    }
    @Test func repeatingSuccessorIsNotDuplicatedOverHTTP() async throws {
        let url = try localServer()
        let api = BtdAPIClient(configuration: try BtdSession(server: url, account: "1"), token: "sk-demo-phase2")
        let store = try TaskStore(), sync = SyncEngine(store: store, api: api)
        let title = "Repeat HTTP \(UUID().uuidString)"
        var task = BtdTask(title: title); task.due = "2026-10-29"; task.repeat = "1w-thu/3"
        try store.create(task); await sync.sync(); try store.move(task.id, to: .done); await sync.sync(); await sync.sync()
        #expect(sync.state == .synced)
        let remote = try await api.bootstrap()
        #expect(remote.tasks.filter { $0.title == title }.count == 2)
        #expect(remote.tasks.first { $0.title == title && $0.stage == .todo }?.due == "2026-11-05")
    }
    @Test func offlineAttachmentUploadsBeforeTaskWrite() async throws {
        let url = try localServer()
        let api = BtdAPIClient(configuration: try BtdSession(server: url, account: "1"), token: "sk-demo-phase2")
        let store = try TaskStore(), sync = SyncEngine(store: store, api: api)
        let task = BtdTask(title: "Offline attachment fixture"); try store.create(task)
        let file = try PendingAttachment(taskId: task.id, name: "offline.txt", contentType: "text/plain", data: Data("Offline bytes".utf8))
        var draft = task; draft.attachments = [file.attachment]
        try store.editDraft(draft, basedOn: task, files: [file])
        await sync.sync()
        #expect(sync.state == .synced)
        #expect(try store.pendingFiles().isEmpty)
        let snapshot = try store.task(task.id)
        let saved = try #require(snapshot)
        #expect(saved.attachments.first?.id ?? 0 > 0)
        if let attachment = saved.attachments.first { #expect(try await api.download(attachment) == file.data) }
    }

    @Test func screenTimeUploadReplacementAndReadback() async throws {
        let url = try localServer()
        let api = BtdAPIClient(configuration: try BtdSession(server: url, account: "1"), token: "sk-demo-phase2")
        var calendar = Calendar(identifier: .gregorian); calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let start = try #require(BtdJSON.date("2026-10-27T00:00:00Z"))
        let span = ActivitySpan(start: start.addingTimeInterval(3600), end: start.addingTimeInterval(7200), bundleID: "com.apple.dt.Xcode", appName: "Xcode", title: "Synthetic.swift")
        let upload = ScreenUpload(deviceId: "synthetic-http-mac", deviceName: "Synthetic Mac", date: start, spans: [span], calendar: calendar)
        try await api.uploadScreenTime(upload); try await api.uploadScreenTime(upload)
        let day = try await api.screenTimeDay("2026-10-27")
        #expect(day.summary?.total ?? 0 >= 3600)
        #expect(day.blocks.contains { $0.activeSeconds >= 3600 })
        let range = try await api.screenTimeOverview(from: "2026-10-01", to: "2026-10-31")
        #expect(range.days.contains { $0.date == "2026-10-27" })
    }

    @Test func rankedWordsAndSettingsOverHTTP() async throws {
        let url = try localServer()
        let api = BtdAPIClient(configuration: try BtdSession(server: url, account: "1"), token: "sk-demo-phase2")
        let store = try TaskStore(), sync = SyncEngine(store: store, api: api)
        let term = "syntheticword" + UUID().uuidString.prefix(8).lowercased().filter { $0.isLetter }
        let task = BtdTask(title: "Review " + term); try store.create(task); await sync.sync()
        let words = try await api.words(range: "all", scope: "all")
        #expect(words.terms.contains { $0.term == term })
        _ = try await api.updateWordSettings(["action":.string("hide"),"from":.string(term)])
        let hidden = try await api.words(range: "all", scope: "all")
        #expect(!hidden.terms.contains { $0.term == term })
        _ = try await api.updateWordSettings(["action":.string("unhide"),"from":.string(term)])
    }
    @Test func fileUploadRetryUsesStableIdentity() async throws {
        let url = try localServer()
        let api = BtdAPIClient(configuration: try BtdSession(server: url, account: "1"), token: "sk-demo-phase2")
        let id = UUID().uuidString.lowercased(), data = Data("Retry fixture".utf8)
        let first = try await api.upload(data:data,name:"retry.txt",contentType:"text/plain",operationId:id)
        let second = try await api.upload(data:data,name:"retry.txt",contentType:"text/plain",operationId:id)
        #expect(first == second)
    }
    @Test(.enabled(if: ProcessInfo.processInfo.environment["BTD_TEST_KEYCHAIN"] == "1"))
    func syntheticKeychainCredentialRoundTrip() throws {
        let config = try BtdSession(server: try localServer(), account: "synthetic-keychain-" + UUID().uuidString)
        defer { try? TokenKeychain.remove(for:config) }
        try TokenKeychain.save("sk-demo-keychain",for:config)
        #expect(TokenKeychain.token(for:config) == "sk-demo-keychain")
        try TokenKeychain.remove(for:config)
        #expect(TokenKeychain.token(for:config) == nil)
    }

}
