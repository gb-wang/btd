import Foundation

public struct ProjectTimerSegment: Codable, Equatable, Sendable {
    public var start: Date
    public var end: Date?
    public init(start: Date, end: Date? = nil) { self.start = start; self.end = end }
}

public struct ProjectTimerSession: Codable, Equatable, Sendable, Identifiable {
    public enum Status: String, Codable, Sendable { case running, paused, stopped }
    public enum StopReason: String, Codable, Sendable { case manual, disconnected, taskChanged }
    /// `away` covers sleep, lock and a lapsed lease; the owner may resume it on return.
    public enum PauseReason: String, Codable, Sendable { case manual, away }
    public var id: String
    public var taskId: String
    public var taskTitle: String
    public var deviceId: String
    public var startedAt: Date
    public var endedAt: Date?
    public var status: Status
    public var lastHeartbeatAt: Date
    public var stopReason: StopReason?
    public var pauseReason: PauseReason?
    public var segments: [ProjectTimerSegment]
    public var revision: Int

    public init(id: String, taskId: String, taskTitle: String, deviceId: String, startedAt: Date,
                endedAt: Date? = nil, status: Status = .running, lastHeartbeatAt: Date,
                stopReason: StopReason? = nil, pauseReason: PauseReason? = nil, segments: [ProjectTimerSegment], revision: Int) {
        self.id = id; self.taskId = taskId; self.taskTitle = taskTitle; self.deviceId = deviceId
        self.startedAt = startedAt; self.endedAt = endedAt; self.status = status
        self.lastHeartbeatAt = lastHeartbeatAt; self.stopReason = stopReason; self.pauseReason = pauseReason
        self.segments = segments; self.revision = revision
    }
    /// When the current pause began, for a paused session.
    public var pausedAt: Date? { status == .paused ? segments.last?.end ?? lastHeartbeatAt : nil }

    /// `at` is server time. Use the model's helper for clock offset and offline/recovery freezing.
    public func elapsed(at: Date = .now) -> TimeInterval {
        let cutoff = status == .running ? at : min(at, endedAt ?? lastHeartbeatAt)
        return segments.reduce(0) { $0 + max(0, min($1.end ?? cutoff, at).timeIntervalSince($1.start)) }
    }
    public func display(at: Date = .now) -> String { Self.display(seconds: elapsed(at: at)) }
    public static func display(seconds: TimeInterval) -> String {
        let total = Int(max(0, seconds).rounded(.down))
        return String(format: "%02d:%02d:%02d", total / 3600, (total / 60) % 60, total % 60)
    }
}

public struct ProjectTimerState: Codable, Equatable, Sendable {
    public var serverNow: Date
    public var heartbeatSeconds: TimeInterval
    public var leaseSeconds: TimeInterval
    public var active: ProjectTimerSession?
    public var sessions: [ProjectTimerSession]
    /// Current records touched by a mutation, including records outside the bounded recent window.
    public var affectedSessions: [ProjectTimerSession]?
    public init(serverNow: Date, heartbeatSeconds: TimeInterval = 10, leaseSeconds: TimeInterval = 35,
                active: ProjectTimerSession? = nil, sessions: [ProjectTimerSession] = [],
                affectedSessions: [ProjectTimerSession]? = nil) {
        self.serverNow = serverNow; self.heartbeatSeconds = heartbeatSeconds; self.leaseSeconds = leaseSeconds
        self.active = active; self.sessions = sessions; self.affectedSessions = affectedSessions
    }
}

public struct ProjectTimerHistoryPage: Codable, Equatable, Sendable {
    public var sessions: [ProjectTimerSession]
    public var nextCursor: String?
    public init(sessions: [ProjectTimerSession], nextCursor: String? = nil) {
        self.sessions = sessions; self.nextCursor = nextCursor
    }
}

/// Capture grammar is resolved natively; the server atomically creates this task in Doing.
public struct ProjectTimerCreateTask: Codable, Equatable, Sendable {
    public var title: String
    public var notes: String?
    public var tags: [String]?
    public var due: String?
    public var `repeat`: String?
    public var importance: Int?
    public var parentIds: [String]?
    public var childIds: [String]?
    public init(title: String, notes: String? = nil, tags: [String]? = nil, due: String? = nil,
                repeat: String? = nil, importance: Int? = nil, parentIds: [String]? = nil, childIds: [String]? = nil) {
        self.title = title; self.notes = notes; self.tags = tags; self.due = due; self.repeat = `repeat`
        self.importance = importance; self.parentIds = parentIds; self.childIds = childIds
    }
    public init(task: BtdTask) {
        self.init(title: task.title, notes: task.notes, tags: task.tags, due: task.due, repeat: task.repeat,
                  importance: task.importance, parentIds: task.parentIds)
    }
}

/// An immutable, persistable online request. Retrying MUST reuse this entire value, not just its action.
/// `action` selects the route and is not included in the wire body.
public struct ProjectTimerMutation: Codable, Equatable, Sendable {
    public enum Action: String, Codable, Sendable { case start, pause, resume, stop, edit, split, delete, log }
    public let action: Action
    public let operationId: String
    public let deviceId: String?
    public let sessionId: String?
    public let expectedRevision: Int?
    public let taskId: String?
    public let createTask: ProjectTimerCreateTask?
    public let reopenDone: Bool?
    public let segments: [ProjectTimerSegment]?
    public let at: Date?
    /// Pause only: "away" for sleep or lock.
    public let reason: String?
    /// Start only: lets the server continue the task's session from the same local day.
    public let timeZone: String?
    public init(action: Action, operationId: String = UUID().uuidString.lowercased(), deviceId: String? = nil,
                sessionId: String? = nil, expectedRevision: Int? = nil, taskId: String? = nil,
                createTask: ProjectTimerCreateTask? = nil, reopenDone: Bool? = nil,
                segments: [ProjectTimerSegment]? = nil, at: Date? = nil, reason: String? = nil, timeZone: String? = nil) {
        self.action = action; self.operationId = operationId; self.deviceId = deviceId
        self.sessionId = sessionId; self.expectedRevision = expectedRevision; self.taskId = taskId
        self.createTask = createTask; self.reopenDone = reopenDone; self.segments = segments; self.at = at
        self.reason = reason; self.timeZone = timeZone
    }
    public func body() throws -> [String: JSONValue] {
        var value = try JSONValue.object(self)
        value.removeValue(forKey: "action")
        return value
    }
}

@MainActor public protocol ProjectTimerTransport: Sendable {
    func timerState() async throws -> ProjectTimerState
    func timerHistory(cursor: String?) async throws -> ProjectTimerHistoryPage
    func timerSession(id: String) async throws -> ProjectTimerSession
    func timerMutation(_ mutation: ProjectTimerMutation) async throws -> ProjectTimerState
    func timerHeartbeat(sessionId: String, deviceId: String) async throws -> ProjectTimerState
}

public extension ProjectTimerTransport {
    func timerHistory(cursor: String?) async throws -> ProjectTimerHistoryPage {
        throw BtdError.rejected("This transport does not support timer history.")
    }
    func timerSession(id: String) async throws -> ProjectTimerSession {
        throw BtdError.rejected("This transport does not support timer session lookup.")
    }
}
