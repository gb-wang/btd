import ActivityKit
import SwiftUI
import BtdKit

/// Mirrors the account's active timer session onto the Lock Screen. Activities can only start
/// while btd is in the foreground; an existing one is updated as the session pauses or resumes,
/// and ended when the session stops. Nothing here changes the session itself.
@MainActor final class TimerActivityController {
    func update(_ timer: ProjectTimerModel?) async {
        guard let timer, let session = timer.active, session.status != .stopped else { await Self.apply(nil, nil, request: false); return }
        let content = ActivityContent(state: Self.state(session, timer: timer), staleDate: nil)
        await Self.apply(session.id, content, request: ActivityAuthorizationInfo().areActivitiesEnabled)
    }

    /// Updates this session's activity, ends any other, and starts one if needed. Activities are
    /// looked up afresh each time, so none is held across actors.
    nonisolated private static func apply(_ sessionId: String?, _ content: ActivityContent<TimerActivityAttributes.ContentState>?,
                                          request: Bool) async {
        var updated = false
        for running in Activity<TimerActivityAttributes>.activities {
            if let sessionId, let content, !updated, running.attributes.sessionId == sessionId, running.activityState == .active {
                await running.update(content); updated = true
            } else { await running.end(nil, dismissalPolicy: .immediate) }
        }
        if !updated, request, let sessionId, let content {
            _ = try? Activity.request(attributes: TimerActivityAttributes(sessionId: sessionId), content: content)
        }
    }

    static func state(_ session: ProjectTimerSession, timer: ProjectTimerModel) -> TimerActivityAttributes.ContentState {
        // Session times are server time; the activity counts on this device's clock.
        let closed = session.segments.reduce(0.0) { total, segment in
            guard let end = segment.end else { return total }
            return total + max(0, end.timeIntervalSince(segment.start))
        }
        let open = session.status == .running ? session.segments.last.flatMap { $0.end == nil ? $0.start : nil } : nil
        return .init(title: session.taskTitle, running: open != nil, elapsed: closed,
                     runningSince: open?.addingTimeInterval(-timer.serverOffset), away: session.pauseReason == .away,
                     onThisDevice: session.deviceId == timer.deviceId)
    }
}

/// Keeps the Live Activity in step with the session and handles its `btd://timer` links.
struct TimerActivitySync: ViewModifier {
    let timer: ProjectTimerModel?
    let activities: TimerActivityController
    /// True while a link's action runs, so no timer sheet opens on a stale state.
    @Binding var handling: Bool
    let openTimer: () -> Void
    let present: () -> Void
    private var key: String {
        guard let session = timer?.active else { return "none" }
        return "\(session.id)|\(session.status.rawValue)|\(session.revision)|\(session.segments.count)|\(session.taskTitle)"
    }
    func body(content: Content) -> some View {
        content
            .task(id: key) { await activities.update(timer) }
            .onOpenURL { url in
                // Tapping the activity itself is an ordinary return to the app.
                guard url.scheme == "btd", url.host == "timer", ["/resume", "/stop"].contains(url.path), let timer else { return }
                timer.cancelReturnFromAway(); handling = true
                Task { await handle(url.path, timer: timer); handling = false; present() }
            }
    }
    private func handle(_ path: String, timer: ProjectTimerModel) async {
        // A link can arrive before polling resumes; wait briefly for a connection.
        for _ in 0..<20 where !timer.online {
            await timer.refresh()
            if !timer.online { try? await Task.sleep(for: .milliseconds(250)) }
        }
        switch path {
        case "/resume":
            // Returning to the app may already have resumed a recent away pause.
            guard let session = timer.active, session.status != .running else { return }
            if session.status == .paused, session.deviceId == timer.deviceId {
                if await !timer.resume(), timer.active?.status == .running { timer.error = nil }
            } else { openTimer() } // Another device's pause: show the choices.
        default:
            // The completion question appears once the stop is saved.
            if timer.active != nil { await timer.stop() }
        }
    }
}
