import ActivityKit
import Foundation

/// The project timer's Lock Screen and Dynamic Island state. Compiled into both the app,
/// which starts and updates the activity, and the widget extension, which draws it.
nonisolated struct TimerActivityAttributes: ActivityAttributes {
    nonisolated struct ContentState: Codable, Hashable {
        var title: String
        var running: Bool
        /// Work already counted, in seconds, before `runningSince`.
        var elapsed: TimeInterval
        /// Local start of the open interval while running.
        var runningSince: Date?
        /// Paused by leaving the app or a lost connection, not by the owner.
        var away: Bool
        var onThisDevice: Bool
        /// The moment a count-up timer started from zero would show `elapsed` at `runningSince`.
        var countFrom: Date? { runningSince?.addingTimeInterval(-elapsed) }
    }
    var sessionId: String
}

/// Live Activity buttons open btd, which performs the action and asks any follow-up question.
nonisolated enum TimerActivityLink {
    static let open = URL(string: "btd://timer")!
    static let resume = URL(string: "btd://timer/resume")!
    static let stop = URL(string: "btd://timer/stop")!
}
