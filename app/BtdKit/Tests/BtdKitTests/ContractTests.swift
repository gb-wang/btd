import Foundation
import Testing
@testable import BtdKit

private func unwrap<T>(_ value: T?) throws -> T { try #require(value) }

@Suite(.serialized) @MainActor struct ContractTests {
    private func fixtures() throws -> [String: Any] {
        let url = try unwrap(Bundle.module.url(forResource: "contract", withExtension: "json", subdirectory: "Fixtures"))
        return try unwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
    }
    private func instant(_ value: Any?) -> Date? { (value as? String).flatMap(BtdJSON.date) }
    @Test func sharedLinesAndContent() throws {
        let data = try fixtures()
        let anchor = try unwrap(LineTasks.date(fromKey: "2026-10-27")).addingTimeInterval(12 * 3600)
        for f in data["lines"] as? [[String: Any]] ?? [] {
            let raw = try unwrap(f["line"] as? String)
            let task = try TaskGrammar.capture(raw, at: anchor).task
            #expect(task.title == f["title"] as? String)
            #expect(task.stage.rawValue == f["stage"] as? String)
            #expect(task.importance == f["importance"] as? Int)
            #expect(task.due == f["due"] as? String)
            #expect(task.repeat == f["repeat"] as? String)
        }
        for f in data["content"] as? [[String: Any]] ?? [] {
            let fields = try unwrap(f["fields"] as? [String: Any])
            var task = BtdTask(title: try unwrap(fields["title"] as? String))
            task.notes = fields["notes"] as? String ?? ""
            task.stage = try unwrap(BtdStage(rawValue: try unwrap(fields["stage"] as? String)))
            task.importance = fields["importance"] as? Int ?? 0
            task.due = fields["due"] as? String; task.repeat = fields["repeat"] as? String
            #expect(task.markdown == f["content"] as? String)
        }
    }
    @Test func sharedArrowsStagesAndCycles() throws {
        let data = try fixtures()
        for f in data["arrows"] as? [[String: Any]] ?? [] {
            let result = TaskGrammar.arrow(try unwrap(f["text"] as? String))
            #expect(result.text == f["title"] as? String)
            #expect(result.arrow?.direction.rawValue == f["direction"] as? String)
            #expect(result.arrow?.query == f["query"] as? String)
        }
        for f in data["stages"] as? [[String: String]] ?? [] {
            let stage = try unwrap(BtdStage(rawValue: try unwrap(f["wire"])))
            #expect(stage.mark == f["mark"])
            #expect(BtdStage(legacy: try unwrap(TaskStatus(rawValue: try unwrap(f["legacy"])))) == stage)
        }
        let cycles = try unwrap(data["cycles"] as? [String: Any])
        let links = (cycles["links"] as? [[String: String]] ?? []).map { (child: $0["childId"]!, parent: $0["parentId"]!) }
        for f in cycles["cases"] as? [[String: Any]] ?? [] {
            #expect(TaskGrammar.wouldCycle(child: try unwrap(f["childId"] as? String), parent: try unwrap(f["parentId"] as? String), links: links) == f["cycle"] as? Bool)
        }
    }
    @Test func sharedLifecycleBoundaries() throws {
        let data = try fixtures()
        func task(_ fields: [String: Any]) throws -> BtdTask {
            var task = BtdTask(title: "Synthetic task")
            task.stage = try unwrap(BtdStage(rawValue: try unwrap(fields["stage"] as? String)))
            task.finishedAt = instant(fields["finishedAt"]); task.archivedAt = instant(fields["archivedAt"]); task.deletedAt = instant(fields["deletedAt"])
            return task
        }
        for f in data["lifecycle"] as? [[String: Any]] ?? [] {
            var value = try task(try unwrap(f["from"] as? [String: Any]))
            let step = try unwrap(f["step"] as? [String: Any]), expected = try task(try unwrap(f["to"] as? [String: Any]))
            value.move(to: try unwrap(BtdStage(rawValue: try unwrap(step["stage"] as? String))), at: try unwrap(instant(step["at"])))
            #expect(value.stage == expected.stage)
            #expect(value.finishedAt == expected.finishedAt)
            #expect(value.archivedAt == expected.archivedAt)
            #expect(value.deletedAt == expected.deletedAt)
        }
        for f in data["autoArchive"] as? [[String: Any]] ?? [] {
            #expect(try task(try unwrap(f["task"] as? [String: Any])).shouldArchive(at: try unwrap(instant(f["now"]))) == f["archive"] as? Bool)
        }
        for f in data["purge"] as? [[String: Any]] ?? [] {
            var value = BtdTask(title: "Synthetic task"); value.deletedAt = instant(f["deletedAt"])
            #expect(value.shouldPurge(at: try unwrap(instant(f["now"]))) == f["purge"] as? Bool)
        }
    }
    @Test func datesValidationUnicodeAndRoundTrip() throws {
        let now = try unwrap(LineTasks.date(fromKey: "2026-10-27"))
        let task = try TaskGrammar.capture("!!买牛奶 👋 due:3d #life\n**Notes**", at: now).task
        #expect(task.title == "买牛奶 👋")
        #expect(task.tags == ["life"])
        #expect(task.due == "2026-10-30")
        #expect(task.notes == "**Notes**")
        #expect(task.stage == .backlog)
        #expect(try BtdJSON.decoder().decode(BtdTask.self, from: BtdJSON.encoder().encode(task)) == task)
        #expect(!TaskGrammar.validDay("2026-02-30"))
        #expect(TaskGrammar.validDay("2028-02-29"))
        #expect(throws: BtdError.invalidTask) { try TaskGrammar.capture("   ") }
        #expect(throws: BtdError.invalidResponse) { try task.validatedRemote() }
        #expect(throws: BtdError.insecureServer) { try BtdSession(server: URL(string: "http://example.com")!, account: "1") }
    }
    @Test func sharedRepeatFixtures() throws {
        let url = try unwrap(Bundle.module.url(forResource: "repeats", withExtension: "json", subdirectory: "Fixtures"))
        let data = try unwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [[String: Any]])
        for fixture in data {
            let parsed = RepeatRule.parse(try unwrap(fixture["input"] as? String))
            #expect(parsed?.token == fixture["canonical"] as? String)
            if let due = fixture["due"] as? String {
                #expect(parsed?.next(after: due) == fixture["next"] as? String)
                #expect(parsed?.advance(after: due)?.rule.token == fixture["advanced"] as? String)
            }
        }
    }
    @Test func repeatedWireEncodingDoesNotDriftDates() throws {
        let original = try #require(BtdJSON.date("2026-10-20T02:14:03.123Z"))
        var value = original
        for _ in 0..<20 {
            #expect(BtdJSON.instant(value) == "2026-10-20T02:14:03.123Z")
            value = try #require(BtdJSON.date(BtdJSON.instant(value)))
        }
        #expect(value == original)
    }

}
