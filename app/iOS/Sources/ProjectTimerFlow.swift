import SwiftUI
import BtdKit

/// One shell-owned sheet serializes switching, the done question and recovery.
struct MobileProjectTimerFlow: View {
    @Bindable var client: MobileClient
    @Bindable var timer: ProjectTimerModel
    var projects: ProjectsModel?
    let route: MobileTimerRoute
    @Environment(\.dismiss) private var dismiss
    @State private var step = Step.choose
    @State private var text = ""
    /// What to start: a project, optionally for one work item or with a note.
    @State private var next: Choice?
    @State private var stopped: ProjectTimerSession?
    @State private var working = false
    private struct Choice { var project: String; var item: PlaneItem?; var note: String? }

    private enum Step { case choose, switchProject, completion, recovery, taskChanged }
    private var available: Bool { timer.online && !timer.busy && !working && !timer.hasPendingMutation }
    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    private func label(_ session: ProjectTimerSession) -> String { session.label(projects?.project(session.project)) }
    /// A project's open work items: the most pressing few, or those matching the search.
    private func items(_ project: BtdProject) -> [PlaneItem] {
        guard let planeId = project.planeId else { return [] }
        let all = (client.plane?.items ?? []).filter { $0.projectId == planeId && (trimmed.isEmpty || ($0.identifier + " " + $0.title).localizedCaseInsensitiveContains(trimmed)) }
        return Array(all.sorted { PlaneAgenda.order($0, $1) }.prefix(trimmed.isEmpty ? 4 : 12))
    }
    private func named(_ project: BtdProject) -> Bool {
        trimmed.isEmpty || project.title.localizedCaseInsensitiveContains(trimmed) || project.tag.localizedCaseInsensitiveContains(trimmed)
    }

    var body: some View {
        NavigationStack {
            List {
                if !timer.online { Section { Text("Reconnect to change the server timer. Nothing is queued offline.").foregroundStyle(.secondary) } }
                switch step {
                case .choose: chooser
                case .switchProject:
                    Section {
                        Text("Stop the current timer first? Its work will be saved before the next one starts.")
                        Button("Stop and switch") {
                            Task {
                                working = true
                                await timer.stop()
                                working = false
                                if let saved = timer.completionSession { stopped = saved; step = .completion }
                            }
                        }.disabled(!available)
                        Button("Choose another project") { next = nil; step = .choose }
                    }
                case .completion: completion
                case .recovery:
                    if let session = timer.recoverySession ?? stopped {
                        Section(session.status == .paused ? "Paused while you were away" : "Connection interrupted") {
                            Text(session.status == .stopped
                                 ? "This session stopped where its pause began. Time away was not counted; correct the end if you kept working."
                                 : session.status == .paused
                                 ? "The timer paused at its last confirmed heartbeat. Returning within 30 minutes resumes it; after longer, choose whether to resume or stop."
                                 : "This device stopped sending heartbeats. The session may still be within its server lease. Choose whether to continue or stop.")
                            LabeledContent("Last confirmed", value: session.lastHeartbeatAt.formatted(date: .abbreviated, time: .standard))
                            if session.status != .stopped {
                                Button(session.status == .paused ? "Resume" : "Continue confirmed session") {
                                    Task {
                                        working = true
                                        let continued = await timer.continueRecovery()
                                        working = false
                                        if continued { dismiss() }
                                    }
                                }.disabled(!available)
                                Button("Stop and save") {
                                    Task {
                                        working = true
                                        await timer.stop()
                                        working = false
                                        if let saved = timer.completionSession { stopped = saved; step = .completion }
                                    }
                                }.disabled(!available)
                            } else {
                                Text("Review the end of the final work segment if you worked longer, or shorten it to exclude time away. Starting again always requires an explicit action.")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        if session.status == .stopped {
                            MobileProjectSessionEditor(timer: timer, session: session, projects: projects?.active ?? [], embedded: true) { dismiss() }
                                .id("\(session.id)|\(session.revision)")
                        }
                    }
                case .taskChanged:
                    if let session = timer.taskChangedSession ?? stopped {
                        // Only sessions from before tasks moved to Plane can have ended this way.
                        Section("This timer was stopped") {
                            Text(label(session)).font(.headline)
                            Text("\(session.display()) of recorded time is kept. Move it to another project below if it belongs elsewhere.")
                                .foregroundStyle(.secondary)
                            Button("Keep as is") { dismiss() }
                        }
                        if session.status == .stopped {
                            MobileProjectSessionEditor(timer: timer, session: session, projects: projects?.active ?? [], embedded: true) { dismiss() }
                                .id("\(session.id)|\(session.revision)")
                        }
                    }
                }
                if step == .choose, next != nil {
                    Section {
                        Button("Retry selected project") { startSelection() }.disabled(!available)
                    }
                }
                if timer.hasPendingMutation {
                    Section("Unconfirmed request") {
                        Text("The server may have saved your last timer change. Retry the same request to confirm its result before making another change.")
                            .font(.caption).foregroundStyle(.secondary)
                        Button("Retry last timer change") {
                            Task {
                                let confirmed = await timer.retryPendingMutation()
                                if confirmed, let session = timer.completionSession { stopped = session; step = .completion }
                            }
                        }.disabled(!timer.online || timer.busy || working)
                    }
                }
                if let error = timer.error { Section { Text(error).foregroundStyle(.red) } }
            }
            .navigationTitle(title)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() }.disabled(working) } }
            // A switch cannot skip the saved-session question by swiping away.
            .interactiveDismissDisabled(working || next != nil)
        }
        .onAppear {
            switch route {
            case .choose: step = .choose
            case .completion(let session): stopped = session; step = .completion
            case .recovery(let session): stopped = session; step = .recovery
            case .taskChanged(let session): stopped = session; step = .taskChanged
            }
        }
    }

    private var title: String {
        switch step {
        case .choose: "Choose a project"
        case .switchProject: "Switch project?"
        case .completion: "Work saved"
        case .recovery, .taskChanged: "Review work session"
        }
    }

    private var chooser: some View {
        let open = projects?.active ?? []
        let nothing = !trimmed.isEmpty && !open.contains { named($0) || !items($0).isEmpty }
        return Group {
            Section {
                TextField("Search, or type a note", text: $text).accessibilityIdentifier("projectTimer.task")
            } footer: { Text("Starting a timer changes nothing in Plane. Text that matches nothing becomes a note on the project you pick.") }
            if open.isEmpty { Section { Text("No projects yet. Plane projects appear once Plane is connected on the web.").foregroundStyle(.secondary) } }
            ForEach(open, id: \.tag) { project in
                let matches = items(project)
                if named(project) || !matches.isEmpty || nothing {
                    Section(project.title) {
                        Button { begin(Choice(project: project.tag, note: nothing ? trimmed : nil)) } label: {
                            Label(nothing ? "Start with this note" : "Start on \(project.title)", systemImage: "play.fill")
                        }.disabled(!available)
                        ForEach(matches) { item in
                            Button { begin(Choice(project: project.tag, item: item)) } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(item.title).foregroundStyle(.primary)
                                    Text([item.identifier, item.state?.name].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
                                }
                            }.disabled(!available)
                        }
                    }
                }
            }
        }
    }

    private var completion: some View {
        // Only a session that named a work item still open in Plane asks whether it is done.
        let item = stopped?.itemId.flatMap { client.plane?.item($0) }.flatMap { $0.isOpen ? $0 : nil }
        return Section {
            Text("The timer is stopped and this work session is saved.").foregroundStyle(.secondary)
            if let session = stopped {
                Text(label(session)).font(.headline)
                Text(session.display()).monospacedDigit()
                if let item {
                    Button("Done") { client.toggle(item); finishFlow() }.disabled(!available)
                }
            }
            Button(next != nil ? "\(item == nil ? "Continue" : "Not yet") · start next project" : item == nil ? "OK" : "Not yet") { finishFlow() }.disabled(working)
            if item != nil { Text("Not yet or closing this sheet leaves it as it is in Plane.").font(.caption).foregroundStyle(.secondary) }
        }
    }

    private func begin(_ choice: Choice) {
        next = choice
        if timer.active != nil { step = .switchProject } else { startSelection() }
    }
    private func startSelection() {
        guard let next else { return }
        Task {
            working = true
            defer { working = false }
            if await timer.start(project: next.project, item: next.item, note: next.note) { self.next = nil; dismiss() } else { step = .choose }
        }
    }
    private func finishFlow() {
        timer.clearCompletion()
        guard next != nil else { dismiss(); return }
        startSelection()
    }
}
