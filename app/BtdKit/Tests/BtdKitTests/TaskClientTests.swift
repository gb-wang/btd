import Foundation
import Testing
@testable import BtdKit

@MainActor @Suite struct TaskClientTests {
    @Test func offlineControllerPersistsEditsScoresAndAccountIsolationAcrossRelaunch() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let suite = "btd.synthetic.client.\(UUID())"
        let preferences = UserDefaults(suiteName: suite)!
        defer { preferences.removePersistentDomain(forName: suite); try? FileManager.default.removeItem(at: folder) }
        let session = try BtdSession(server: URL(string: "http://127.0.0.1:9")!, account: "synthetic")
        preferences.set(try BtdJSON.encoder().encode(session), forKey: "native.session")
        let first = TaskClient(directory: folder, preferences: preferences)
        #expect(first.connected && first.api == nil)
        #expect(first.capture("Offline phone fixture !! due:today"))
        let captured = try #require(first.tasks.first)
        var draft = captured; draft.notes = "Survives relaunch without a server"; draft.stage = .doing
        #expect(first.save(draft, basedOn: captured))
        let expected = try #require(DashboardFeed.rank([draft]).first?.score)
        for _ in 0..<100 where first.tasks.first?.priorityScore != expected {
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(first.tasks.first?.priorityScore == expected)
        #expect(first.pendingCount == 1)
        let pendingID = try first.store?.pending().first?.id
        first.suspend()
        let reopened = TaskClient(directory: folder, preferences: preferences)
        let saved = try #require(reopened.tasks.first)
        #expect(saved.notes == draft.notes && saved.stage == .doing && saved.priorityScore != nil)
        #expect(reopened.pendingCount == 1 && reopened.api == nil)
        reopened.open(saved)
        #expect(reopened.tasks.first?.lastOpenedAt != nil)
        #expect(try reopened.store?.pending().first?.id == pendingID)
        let other = try BtdSession(server: session.server, account: "other-synthetic-account")
        preferences.set(try BtdJSON.encoder().encode(other), forKey: "native.session")
        let isolated = TaskClient(directory: folder, preferences: preferences)
        #expect(isolated.tasks.isEmpty && isolated.pendingCount == 0)
    }
    @Test func legacyTaskSnapshotsDecodeWithoutPriorityProperties() throws {
        var object = try JSONValue.object(BtdTask(title: "Legacy fixture"))
        object.removeValue(forKey: "priorityScore"); object.removeValue(forKey: "priorityCalculatedAt"); object.removeValue(forKey: "lastOpenedAt")
        let decoded = try BtdJSON.decoder().decode(BtdTask.self, from: BtdJSON.encoder().encode(object))
        #expect(decoded.priorityScore == nil && decoded.lastOpenedAt == nil)
        let store = try TaskStore(); try store.seed([decoded]); try store.refreshPriorityScores()
        #expect(try store.task(decoded.id)?.priorityScore != nil)
    }
}
