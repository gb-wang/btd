import Foundation

/// The history endpoint uses complete REST snapshots, not sparse local Codable snapshots.
struct AuditUpload {
    static let targetBytes = 1_500_000

    static func historyValue(_ entry: TaskHistoryEntry) throws -> JSONValue {
        var value = try JSONValue.object(entry)
        if let snapshot = entry.snapshot {
            var fields = try JSONValue.object(snapshot)
            for key in ["due", "repeat", "finishedAt", "archivedAt", "deletedAt", "calendarEventId"] where fields[key] == nil {
                fields[key] = .null
            }
            value["snapshot"] = .object(fields)
        }
        return .object(value)
    }

    static func body(events: [TaskEvent], history: [TaskHistoryEntry]) throws -> [String: JSONValue] {
        let encodedEvents = try BtdJSON.decoder().decode(JSONValue.self, from: BtdJSON.encoder().encode(events))
        return ["events": encodedEvents, "history": .array(try history.map(historyValue))]
    }
}
