import SwiftUI
import BtdKit

/// One shell-owned sheet serializes switching, completion, parent confirmation and recovery.
struct MobileProjectTimerFlow: View {
    @Bindable var client: TaskClient
    @Bindable var timer: ProjectTimerModel
    let route: MobileTimerRoute
    @Environment(\.dismiss) private var dismiss
    @State private var step = Step.choose
    @State private var text = ""
    @State private var target: BtdTask?
    @State private var createText: String?
    @State private var reopenDone = false
    @State private var stopped: ProjectTimerSession?
    @State private var working = false

    private enum Step { case choose, reopen, switchTask, completion, parent, recovery, taskChanged }
    private var available: Bool { timer.online && !timer.busy && !working && !timer.hasPendingMutation }
    private var suggestions: [BtdTask] {
        client.tasks.filter {
            $0.deletedAt == nil && (text.isEmpty ? $0.archivedAt == nil : $0.title.localizedCaseInsensitiveContains(text))
                && $0.id != timer.active?.taskId
        }.sorted { lhs, rhs in
            if (lhs.stage == .done) != (rhs.stage == .done) { return lhs.stage != .done }
            if (lhs.stage == .doing) != (rhs.stage == .doing) { return lhs.stage == .doing }
            return lhs.title.localizedStandardCompare(rhs.title) == .orderedAscending
        }
    }

    var body: some View {
        NavigationStack {
            List {
                if !timer.online { Section { Text("Reconnect to change the server timer. Nothing is queued offline.").foregroundStyle(.secondary) } }
                switch step {
                case .choose: chooser
                case .reopen:
                    Section {
                        Text("“\(target?.title ?? "Task")” is Done. Reopen it in Doing and start a timer?")
                        Button("Reopen and continue") { reopenDone = true; continueSelection() }.disabled(!available)
                        Button("Choose another task") { target = nil; step = .choose }
                    }
                case .switchTask:
                    Section {
                        Text("Stop the current timer first? Its work will be saved, then you can decide whether the task is Done before starting the next one.")
                        Button("Stop and switch") {
                            Task {
                                working = true
                                await timer.stop()
                                working = false
                                if let saved = timer.completionSession { stopped = saved; step = .completion }
                            }
                        }.disabled(!available)
                        Button("Choose another task") { target = nil; createText = nil; step = .choose }
                    }
                case .completion: completion
                case .parent:
                    Section("Finish this task and its open subtasks?") {
                        Button("Finish all") { finishParent(children: true) }.disabled(!available)
                        Button("Finish parent only") { finishParent(children: false) }.disabled(!available)
                        Button("Not yet") { client.completionCandidate = nil; finishFlow() }.disabled(working)
                    }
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
                            MobileProjectSessionEditor(client: client, timer: timer, session: session, embedded: true) { dismiss() }
                                .id("\(session.id)|\(session.revision)")
                        }
                    }
                case .taskChanged:
                    if let session = timer.taskChangedSession ?? stopped {
                        let task = client.tasks.first { $0.id == session.taskId && $0.deletedAt == nil }
                        Section(task == nil ? "Task deleted" : "Task marked Done") {
                            Text(task?.title ?? session.taskTitle).font(.headline)
                            Text(task == nil ? "The timer stopped when btd saw the deletion. \(session.display()) of recorded time is kept. Choose another task below to move it there, or keep it under the old title."
                                 : "The timer stopped when the task was marked Done. \(session.display()) is saved.")
                                .foregroundStyle(.secondary)
                            Button(task == nil ? "Keep as is" : "OK") { dismiss() }
                        }
                        if task == nil, session.status == .stopped {
                            MobileProjectSessionEditor(client: client, timer: timer, session: session, embedded: true) { dismiss() }
                                .id("\(session.id)|\(session.revision)")
                        }
                    }
                }
                if step == .choose, target != nil || createText != nil {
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
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() }.disabled(working || step == .parent) } }
            // A switch cannot skip the saved-session question by swiping away.
            .interactiveDismissDisabled(working || target != nil || createText != nil || step == .parent)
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
        case .reopen: "Reopen task?"
        case .switchTask: "Switch project?"
        case .completion, .parent: "Work saved"
        case .recovery, .taskChanged: "Review work session"
        }
    }

    private var chooser: some View {
        Group {
            Section {
                TextField("Task name or capture grammar", text: $text).accessibilityIdentifier("projectTimer.task")
                if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Button("Create task and start") {
                        createText = text; target = nil; reopenDone = false; continueSelection()
                    }.disabled(!available)
                }
            } footer: { Text("Create explicitly, or choose an existing task below. New tasks use the same tags, due dates and importance grammar as capture. Starting moves the task to Doing.") }
            Section("Existing tasks") {
                ForEach(suggestions.prefix(30)) { task in
                    Button {
                        target = task; createText = nil; reopenDone = false
                        if task.stage == .done { step = .reopen } else { continueSelection() }
                    } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(task.title).foregroundStyle(.primary)
                            Text(([task.stage.title] + task.tags.map { "#\($0)" }).joined(separator: " · "))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }.disabled(!available)
                }
                if suggestions.isEmpty { Text("No matching tasks. Create a task using the name above.").foregroundStyle(.secondary) }
            }
        }
    }

    private var completion: some View {
        Section {
            Text("The timer is stopped and this work session is saved.").foregroundStyle(.secondary)
            if let session = stopped {
                Text(client.tasks.first { $0.id == session.taskId }?.title ?? session.taskTitle).font(.headline)
                Text(session.display()).monospacedDigit()
                if let task = client.tasks.first(where: { $0.id == session.taskId }), task.deletedAt == nil, task.stage != .done {
                    Button("Done") {
                        guard available else { return }
                        client.move(task, to: .done)
                        if client.completionCandidate != nil { step = .parent } else { finishFlow() }
                    }.disabled(!available)
                }
            }
            Button(target != nil || createText != nil ? "Not yet · start next project" : "Not yet") { finishFlow() }.disabled(working)
            Text("Not yet or closing this sheet leaves the task in Doing. Completing a repeating task uses the usual repeat and subtask flow.")
                .font(.caption).foregroundStyle(.secondary)
        }
    }

    private func continueSelection() {
        if timer.active != nil { step = .switchTask } else { startSelection() }
    }
    private func startSelection() {
        Task {
            working = true
            defer { working = false }
            do { try await client.flushForProjectTimer() }
            catch { timer.error = error.localizedDescription; step = .choose; return }
            let started: Bool
            if let target {
                guard let current = client.tasks.first(where: { $0.id == target.id && $0.deletedAt == nil }) else {
                    timer.error = "This task is no longer available. Choose another project."; step = .choose; return
                }
                self.target = current
                if current.stage == .done && !reopenDone { step = .reopen; return }
                started = await timer.start(task: current, reopenDone: reopenDone)
            }
            else if let createText { started = await timer.start(text: createText) }
            else { started = false }
            if started { dismiss() } else { step = .choose }
        }
    }
    private func finishParent(children: Bool) {
        client.finishParent(children: children)
        finishFlow()
    }
    private func finishFlow() {
        timer.clearCompletion()
        guard target != nil || createText != nil else { dismiss(); return }
        startSelection()
    }
}
