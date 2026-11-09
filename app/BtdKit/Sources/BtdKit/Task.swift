import Foundation

public enum BtdStage: String, Codable, CaseIterable, Sendable, Identifiable {
    case backlog, todo, doing, done
    public var id: Self { self }
    public var title: String {
        switch self { case .backlog: "Backlog"; case .todo: "To do"; case .doing: "Doing"; case .done: "Done" }
    }
    public var mark: String {
        switch self { case .backlog: "?"; case .todo: " "; case .doing: "/"; case .done: "x" }
    }
    public var next: Self {
        switch self { case .backlog: .todo; case .todo: .doing; case .doing: .done; case .done: .todo }
    }
    public init(legacy: TaskStatus) { self = legacy == .open ? .todo : Self(rawValue: legacy.rawValue)! }
}

public struct BtdAttachment: Codable, Hashable, Sendable, Identifiable {
    public var id: Int
    public var name: String
    public var path: String
    public var size: Double
    public var type: String
    public init(id: Int, name: String, path: String, size: Double, type: String) {
        self.id = id; self.name = name; self.path = path; self.size = size; self.type = type
    }
}

public struct BtdTask: Codable, Equatable, Sendable, Identifiable {
    public var id: String { portableId }
    public var serverID: Int?
    public var portableId: String
    public var revision: Int
    public var title: String
    public var notes: String
    public var stage: BtdStage
    public var importance: Int
    public var priorityScore: Int?
    public var priorityCalculatedAt: Date?
    public var lastOpenedAt: Date?
    public var due: String?
    public var `repeat`: String?
    public var tags: [String]
    public var attachments: [BtdAttachment]
    public var parentIds: [String]
    public var recordedAt: Date
    public var finishedAt: Date?
    public var archivedAt: Date?
    public var deletedAt: Date?
    public var calendarEventId: String?
    public var updatedAt: Date

    enum CodingKeys: String, CodingKey {
        case serverID = "id"
        case portableId, revision, title, notes, stage, importance, priorityScore, priorityCalculatedAt, lastOpenedAt, due, `repeat`, tags, attachments, parentIds
        case recordedAt, finishedAt, archivedAt, deletedAt, calendarEventId, updatedAt
    }

    public init(title: String, portableId: String = UUID().uuidString.lowercased(), now: Date = .now) {
        self.portableId = portableId; self.title = title; serverID = nil; revision = 0
        notes = ""; stage = .backlog; importance = 0; tags = []; attachments = []; parentIds = []
        recordedAt = now; updatedAt = now
    }

    public var isActive: Bool { archivedAt == nil && deletedAt == nil }
    public func urgency(at now: Date = .now) -> Int {
        guard stage != .done, let due else { return 0 }
        let today = LineTasks.dateKey(now)
        if due < today { return 3 }
        if due == today { return 2 }
        let limit = Calendar.current.date(byAdding: .day, value: 2, to: now) ?? now
        return due <= LineTasks.dateKey(limit) ? 1 : 0
    }
    public mutating func move(to stage: BtdStage, at now: Date = .now) {
        guard self.stage != stage else { return }
        self.stage = stage; finishedAt = stage == .done ? now : nil; archivedAt = nil; updatedAt = now
    }
    public func shouldArchive(at now: Date) -> Bool {
        stage == .done && archivedAt == nil && deletedAt == nil && finishedAt.map { now.timeIntervalSince($0) >= 3 * 86400 } == true
    }
    public func shouldPurge(at now: Date) -> Bool { deletedAt.map { now.timeIntervalSince($0) >= 30 * 86400 } == true }
    public var markdown: String {
        var tokens = [title]
        if importance > 0 { tokens.append(String(repeating: "!", count: importance)) }
        if let due { tokens.append("due:\(due)") }
        if let rule = self.repeat { tokens.append("every:\(rule)") }
        let line = "- [\(stage.mark)] " + tokens.joined(separator: " ")
        let body = notes.trimmingCharacters(in: .whitespacesAndNewlines)
        return body.isEmpty ? line : line + "\n\n" + body
    }
    public func validated() throws -> Self {
        guard !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !title.contains("\n"), !title.contains("\r"), (0...3).contains(importance),
              UUID(uuidString: portableId) != nil,
              priorityScore == nil || (0...100).contains(priorityScore!),
              due == nil || TaskGrammar.validDay(due!),
              self.repeat == nil || RepeatRule.parse(self.repeat!) != nil
        else { throw BtdError.invalidTask }
        return self
    }
    public func validatedRemote() throws -> Self {
        _ = try validated()
        guard let serverID, serverID > 0, revision > 0,
              parentIds.allSatisfy({ UUID(uuidString: $0) != nil }) else { throw BtdError.invalidResponse }
        return self
    }
}

public enum BtdError: Error, LocalizedError, Equatable, Sendable {
    case invalidTask, cycle, missingTask, unauthorized, forbidden, incompatibleProtocol, insecureServer
    case server(Int), invalidResponse, rejected(String), missingRemote(String)
    public var errorDescription: String? {
        switch self {
        case .invalidTask: "Check the title, date and repeat rule."
        case .cycle: "This subtask link would make a cycle."
        case .missingTask: "This task is no longer available."
        case .unauthorized: "Sign in again. Your offline edits are safe."
        case .forbidden: "This token needs permission to read and write tasks."
        case .incompatibleProtocol: "This server does not support the btd task protocol."
        case .insecureServer: "Use HTTPS, or HTTP on localhost for development."
        case .server(let status): "The server returned HTTP \(status)."
        case .invalidResponse: "The server sent an invalid response."
        case .rejected(let message): message
        case .missingRemote: "A task with offline edits was purged on the server. Its local copy is preserved."
        }
    }
}

public enum BtdJSON {
    public static func encoder() -> JSONEncoder {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .custom { date, encoder in
            var container = encoder.singleValueContainer()
            try container.encode(instant(date))
        }
        encoder.outputFormatting = [.sortedKeys]
        return encoder
    }
    public static func decoder() -> JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let container = try decoder.singleValueContainer()
            let value = try container.decode(String.self)
            guard let date = date(value) else { throw DecodingError.dataCorruptedError(in: container, debugDescription: "Invalid ISO instant") }
            return date
        }
        return decoder
    }
    public static func instant(_ date: Date) -> String {
        // Round once to wire milliseconds. FormatStyle can truncate a floating point
        // fraction and lose another millisecond on each encode/decode round trip.
        let milliseconds = Int64((date.timeIntervalSince1970 * 1000).rounded())
        let seconds = Int64(floor(Double(milliseconds) / 1000))
        let fraction = milliseconds - seconds * 1000
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        let whole = formatter.string(from: Date(timeIntervalSince1970: Double(seconds)))
        return String(whole.dropLast()) + String(format: ".%03dZ", fraction)
    }
    private static let instants = InstantParser()
    public static func date(_ value: String) -> Date? { instants.date(value) }
}

/// Building a formatter costs far more than parsing with one, and the calendar
/// parses every event's dates. Decoding runs on many threads, and Foundation does
/// not promise this formatter may be shared, so the lock serializes its use.
private final class InstantParser: @unchecked Sendable {
    private let lock = NSLock()
    private let fractional = ISO8601DateFormatter()
    private let whole = ISO8601DateFormatter()
    init() {
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        whole.formatOptions = [.withInternetDateTime]
    }
    func date(_ value: String) -> Date? {
        lock.withLock { fractional.date(from: value) ?? whole.date(from: value) }
    }
}

public enum JSONValue: Codable, Equatable, Sendable {
    case string(String), number(Double), bool(Bool), array([JSONValue]), object([String: JSONValue]), null
    public init(from decoder: any Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSONValue].self) { self = .array(a) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }
    public func encode(to encoder: any Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let s): try c.encode(s)
        case .number(let n): try c.encode(n)
        case .bool(let b): try c.encode(b)
        case .array(let a): try c.encode(a)
        case .object(let o): try c.encode(o)
        case .null: try c.encodeNil()
        }
    }
    public static func object<T: Encodable>(_ value: T) throws -> [String: JSONValue] {
        try BtdJSON.decoder().decode([String: JSONValue].self, from: BtdJSON.encoder().encode(value))
    }
}

public enum TaskMerge {
    public static let fields = ["title", "notes", "stage", "importance", "due", "repeat", "tags", "attachments", "calendarEventId", "priorityScore", "priorityCalculatedAt", "lastOpenedAt"]
    public struct Loss: Codable, Equatable, Sendable {
        public var field: String
        public var value: JSONValue
        public var at: Date
    }
    public static func changed(_ base: BtdTask, _ local: BtdTask) throws -> [String: JSONValue] {
        let b = try JSONValue.object(base), l = try JSONValue.object(local)
        return Dictionary(uniqueKeysWithValues: fields.compactMap { key in b[key] != l[key] ? (key, l[key] ?? .null) : nil })
    }
    /// Non-overlapping edits merge. Ties favor the server. Losing fields remain in local history.
    public static func merge(base: BtdTask, local: BtdTask, remote: BtdTask, editedAt: [String: Date]) throws -> (task: BtdTask, losses: [Loss]) {
        let b = try JSONValue.object(base), l = try JSONValue.object(local), r = try JSONValue.object(remote)
        var merged = r, losses: [Loss] = []
        let derived = ["priorityScore", "priorityCalculatedAt", "lastOpenedAt"]
        for field in fields where b[field] != l[field] && !derived.contains(field) {
            let stamp = editedAt[field] ?? local.updatedAt
            if r[field] == b[field] || r[field] == l[field] { merged[field] = l[field] ?? .null }
            else if stamp > remote.updatedAt {
                losses.append(Loss(field: field, value: r[field] ?? .null, at: remote.updatedAt))
                merged[field] = l[field] ?? .null
            } else { losses.append(Loss(field: field, value: l[field] ?? .null, at: stamp)) }
        }
        var result = try BtdJSON.decoder().decode(BtdTask.self, from: BtdJSON.encoder().encode(merged))
        if result.stage != remote.stage { result.moveLifecycle(at: local.updatedAt) }
        result.updatedAt = max(local.updatedAt, remote.updatedAt)
        result.lastOpenedAt = [local.lastOpenedAt, remote.lastOpenedAt].compactMap { $0 }.max()
        if let calculated = [local.priorityCalculatedAt, remote.priorityCalculatedAt].compactMap({ $0 }).max() {
            // Content changes can change the score too. A recalculation must
            // not predate the edits whose stage, due date or importance it uses.
            let at = max(calculated, result.lastOpenedAt ?? calculated, result.updatedAt)
            result.priorityCalculatedAt = at
            result.priorityScore = DashboardFeed.rank([result], at: at).first?.score ?? 0
        }
        return (result, losses)
    }
}

extension BtdTask {
    mutating func moveLifecycle(at date: Date) { finishedAt = stage == .done ? date : nil; archivedAt = nil }
}
