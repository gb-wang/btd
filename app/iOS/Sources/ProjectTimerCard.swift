import SwiftUI
import BtdKit

/// Work sessions are independent of the Mac screen-activity recording.
struct MobileProjectTimerCard: View {
    @Bindable var timer: ProjectTimerModel
    @Bindable var client: TaskClient
    let chooseTask: () -> Void

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Label("Project timer", systemImage: "timer")
                    Spacer()
                    Text(timer.online ? "Server connected" : "Offline · view only")
                        .font(.caption).foregroundStyle(.secondary)
                }
                if let session = timer.active {
                    Text(title(for: session)).font(.headline)
                    Text(timer.display(for: session, at: context.date)).font(.largeTitle.monospacedDigit())
                        .accessibilityIdentifier("projectTimer.time")
                    Text(session.status == .paused ? "Paused · breaks are excluded" : session.deviceId == timer.deviceId ? "Running on this device" : "Running on another device")
                        .font(.caption).foregroundStyle(.secondary)
                    ViewThatFits(in: .horizontal) {
                        HStack { controls(session); Spacer() }
                        VStack(alignment: .leading) { controls(session) }
                    }
                } else {
                    Text("Choose a task, or create one, to start tracking work. Its project tags group the time.")
                        .foregroundStyle(.secondary)
                    Button("Start a project timer", action: chooseTask).buttonStyle(.borderedProminent)
                        .disabled(!timer.online || timer.busy || timer.hasPendingMutation)
                }
                if !timer.online {
                    Text("Timer changes require a server connection. A disconnected device pauses at its last confirmed heartbeat; reconnect to resume or stop.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                if timer.recoverySession != nil {
                    Button(timer.recoverySession?.status == .paused ? "Resume paused session" : "Review interrupted session", action: chooseTask)
                        .disabled(!timer.online || timer.busy)
                }
                if timer.hasPendingMutation {
                    Text("Your last timer request is unconfirmed. Retry it before making another change.").font(.caption).foregroundStyle(.secondary)
                    Button("Retry last timer change") { Task { await timer.retryPendingMutation() } }
                        .disabled(!timer.online || timer.busy)
                }
                if let error = timer.error { Text(error).font(.caption).foregroundStyle(.red) }
                NavigationLink(value: MobileTimerDestination.sessions) { Label("Work sessions", systemImage: "clock.arrow.circlepath") }
            }.padding(.vertical, 4)
        }
    }

    @ViewBuilder private func controls(_ session: ProjectTimerSession) -> some View {
        Button(session.status == .paused ? "Resume" : "Pause") {
            Task { if session.status == .paused { await timer.resume() } else { await timer.pause() } }
        }.buttonStyle(.bordered).disabled(!timer.online || timer.busy || timer.hasPendingMutation || session.deviceId != timer.deviceId || timer.recoverySession?.id == session.id)
        Button("Stop") { Task { await timer.stop() } }.buttonStyle(.borderedProminent)
            .disabled(!timer.online || timer.busy || timer.hasPendingMutation)
        Button("Switch task", action: chooseTask).disabled(!timer.online || timer.busy || timer.hasPendingMutation)
    }

    private func title(for session: ProjectTimerSession) -> String {
        client.tasks.first { $0.id == session.taskId }?.title ?? session.taskTitle
    }
}

enum MobileTimerDestination: Hashable { case sessions }

enum MobileTimerRoute: Identifiable {
    case choose
    case completion(ProjectTimerSession)
    case recovery(ProjectTimerSession)
    case taskChanged(ProjectTimerSession)
    var id: String {
        switch self {
        case .choose: "choose"
        case .completion(let session): "completion-\(session.id)"
        case .recovery(let session): "recovery-\(session.id)"
        case .taskChanged(let session): "task-changed-\(session.id)"
        }
    }
}
