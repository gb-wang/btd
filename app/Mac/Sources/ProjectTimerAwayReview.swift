import Foundation
import Observation
import BtdKit

/// Away-time choices affect intentional work sessions, never the automatic recorder.
@Observable @MainActor final class ProjectTimerAwayReview {
    struct Interval: Codable, Identifiable {
        var id: String = UUID().uuidString
        var sessionId: String
        var start: Date
        var end: Date
    }
    var candidate: Interval?
    private(set) var exclusions: [Interval] = []
    @ObservationIgnored private var awayStart: Date?
    @ObservationIgnored private var awaySession: String?
    @ObservationIgnored private let file: URL

    init(directory: URL) {
        file = directory.appendingPathComponent("away-review.json")
        if let data = try? Data(contentsOf: file), let saved = try? BtdJSON.decoder().decode([Interval].self, from: data) { exclusions = saved }
    }
    func begin(session: ProjectTimerSession?, at: Date = .now) {
        guard let session, session.status == .running else { return }
        if awaySession != session.id { awayStart = nil }
        awaySession = session.id
        awayStart = min(awayStart ?? at, at)
    }
    func sample(session: ProjectTimerSession?, deviceId: String?, idleFor: TimeInterval, at now: Date = .now) {
        guard let session, session.deviceId == deviceId, session.status == .running else { return }
        // Matches the recorder's 15 minute idle default. Lock and sleep pause instead.
        if idleFor >= 900 {
            begin(session: session, at: max(session.segments.last?.start ?? session.startedAt, now.addingTimeInterval(-idleFor)))
        } else if candidate == nil, let start = awayStart, awaySession == session.id, now > start {
            candidate = Interval(sessionId: session.id, start: start, end: now)
            awayStart = nil; awaySession = nil
        }
    }
    @discardableResult func resolve(exclude: Bool) -> Bool {
        guard let candidate else { return true }
        if exclude {
            var updated = exclusions
            updated.append(candidate)
            do { try persist(updated); exclusions = updated }
            catch { return false }
        }
        self.candidate = nil
        return true
    }
    func adjusted(_ session: ProjectTimerSession) -> [ProjectTimerSegment] {
        session.excluding(exclusions.filter { $0.sessionId == session.id }.map { .init(start: $0.start, end: $0.end) })
    }
    func clear(sessionId: String) throws {
        let updated = exclusions.filter { $0.sessionId != sessionId }
        try persist(updated); exclusions = updated
    }
    private func persist(_ intervals: [Interval]) throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try BtdJSON.encoder().encode(intervals).write(to: file, options: .atomic)
    }
}
