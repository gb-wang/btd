import SwiftUI
import BtdKit

struct MobileProjectSessions: View {
    @Bindable var timer: ProjectTimerModel
    var projects: ProjectsModel?

    var body: some View {
        List {
            Section {
                Text("Work sessions track time spent on projects. Mac screen activity is a separate recording, not work time.")
                    .font(.caption).foregroundStyle(.secondary)
                if !timer.online { Label("Offline · cached sessions are view only", systemImage: "wifi.slash").font(.caption).foregroundStyle(.secondary) }
            }
            Section("Work sessions") {
                ForEach(timer.allSessions.sorted { $0.startedAt > $1.startedAt }) { session in
                    NavigationLink(value: session.id) {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(session.label(projects?.project(session.project))).font(.headline)
                            HStack {
                                Text(session.startedAt, format: .dateTime.month().day().hour().minute())
                                Spacer()
                                Text(timer.display(for: session)).monospacedDigit()
                            }.font(.caption).foregroundStyle(.secondary)
                            Text(session.status == .stopped ? (session.stopReason == .disconnected ? "Disconnected · review end time" : "Saved") : session.status.rawValue.capitalized)
                                .font(.caption).foregroundStyle(.secondary)
                        }.padding(.vertical, 3)
                    }
                }
                if timer.allSessions.isEmpty { ContentUnavailableView("No work sessions yet", systemImage: "timer", description: Text("Start a project timer from Calendar.")) }
            }
            if !timer.historyLoaded || timer.hasMoreHistory {
                Section {
                    Button(timer.historyLoading ? "Loading history…" : timer.historyLoaded ? "Load older sessions" : "Browse session history") {
                        Task { await timer.loadHistory() }
                    }.disabled(!timer.online || timer.historyLoading)
                }
            }
            if let error = timer.error { Section { Text(error).font(.caption).foregroundStyle(.red) } }
        }
        .navigationTitle("Work sessions")
        .navigationDestination(for: String.self) { id in
            if let session = timer.allSessions.first(where: { $0.id == id }) {
                MobileProjectSessionPage(timer: timer, session: session, projects: projects?.active ?? [])
            } else { ContentUnavailableView("Session unavailable", systemImage: "clock") }
        }
        .refreshable { await timer.refresh(); await timer.loadHistory(reset: true) }
    }
}

private struct MobileProjectSessionPage: View {
    @Bindable var timer: ProjectTimerModel
    let session: ProjectTimerSession
    let projects: [BtdProject]
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        Form {
            MobileProjectSessionEditor(timer: timer, session: session, projects: projects) { dismiss() }
            if let error = timer.error { Section { Text(error).font(.caption).foregroundStyle(.red) } }
        }.navigationTitle("Edit work session")
    }
}
