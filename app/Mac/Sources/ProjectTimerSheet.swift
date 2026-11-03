import SwiftUI
import BtdKit

struct ProjectTimerSheet: View {
    @Bindable var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var choosing = false
    @State private var nextTask: BtdTask?
    @State private var nextName: String?
    @State private var reopen: BtdTask?
    @State private var finishChildren: BtdTask?
    @State private var editing: ProjectTimerSession?
    @State private var transitioning = false
    @State private var excludedCompletion: ProjectTimerSession?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Label("Project timer", systemImage: "timer").font(Typo.sn(18, .semibold))
                Spacer()
                Button("Close") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.glass).disabled(transitioning || model.projectTimer?.busy == true)
            }
            if let timer = model.projectTimer {
                timerContent(timer)
            } else {
                ContentUnavailableView("Connect to your server", systemImage: "network", description: Text("Cached tasks are viewable offline. Starting a timer requires the server."))
            }
        }
        .padding(24).frame(width: 620).frame(minHeight: 380, maxHeight: 760)
        .font(Typo.sn(13)).foregroundStyle(Linear.ink).tint(Linear.indigo).background { Ground() }
        .interactiveDismissDisabled(transitioning || model.projectTimer?.busy == true)
        .sheet(item: $editing) { session in
            if let timer = model.projectTimer { ProjectSessionEditor(timer: timer, session: session, tasks: model.tasks, day: model.screenTime?.day) }
        }
        .confirmationDialog("Reopen this task and start timing?", isPresented: Binding(get: { reopen != nil }, set: { if !$0 { reopen = nil } }), titleVisibility: .visible) {
            Button("Reopen as Doing") {
                if let task = reopen { reopen = nil; requestStart(task: task, reopenDone: true) }
            }
            Button("Cancel", role: .cancel) { reopen = nil }
        }
        .confirmationDialog("Finish this task and its open subtasks?", isPresented: Binding(get: { finishChildren != nil }, set: { if !$0 { finishChildren = nil } }), titleVisibility: .visible) {
            Button("Finish all") { completeTask(children: true) }
            Button("Finish parent only") { completeTask(children: false) }
            Button("Cancel", role: .cancel) { finishChildren = nil }
        }
    }

    @ViewBuilder private func timerContent(_ timer: ProjectTimerModel) -> some View {
        if let error = timer.error {
            Text(error).foregroundStyle(.orange).textSelection(.enabled)
        }
        HStack {
            Text(timer.online ? "Server connected" : "Offline · cached sessions only").foregroundStyle(Linear.silver)
            Spacer()
            Button("Refresh") { Task { await timer.refresh() } }.buttonStyle(.glass).disabled(timer.busy)
        }.font(Typo.sn(11))
        if timer.hasPendingMutation {
            HStack {
                Text("A timer request has an uncertain result. Retry the same request before making another change.").font(Typo.sn(12))
                Button("Retry request") { Task { await timer.retryPendingMutation() } }.buttonStyle(.glass)
                    .disabled(!timer.online || timer.busy)
            }
        }
        if let away = model.timerAway?.candidate {
            VStack(alignment: .leading, spacing: 12) {
                Text("Keep the time you were away?").font(Typo.sn(18, .semibold))
                Text("\(away.start.formatted(date: .omitted, time: .shortened))–\(away.end.formatted(date: .omitted, time: .shortened)) · You may have been working off screen.").foregroundStyle(Linear.silver)
                HStack {
                    Button("Keep time") { _ = model.timerAway?.resolve(exclude: false) }.buttonStyle(.glassProminent)
                    Button("Exclude from task time") {
                        if model.timerAway?.resolve(exclude: true) == false { timer.error = "Could not save the away-time choice. Please try again." }
                    }.buttonStyle(.glass)
                }
            }.padding(16).modifier(Surface())
        } else if let stopped = timer.completionSession ?? excludedCompletion {
            completion(stopped, timer: timer)
        } else if let recovery = timer.recoverySession {
            recoveryContent(recovery, timer: timer)
        } else if let changed = timer.taskChangedSession {
            taskChangedContent(changed, timer: timer)
        } else {
            if let active = timer.active {
                VStack(alignment: .leading, spacing: 12) {
                    Text(model.tasks.first(where: { $0.id == active.taskId })?.title ?? active.taskTitle).font(Typo.sn(18, .medium)).lineLimit(2)
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        Text(timer.display(at: context.date)).font(Typo.sn(32, .medium)).monospacedDigit().accessibilityIdentifier("projectTimer.elapsed")
                    }
                    Text(active.deviceId == timer.deviceId ? (active.status == .paused ? "Paused on this device" : "Doing · This device") : "Active on another device")
                        .font(Typo.sn(12)).foregroundStyle(Linear.silver)
                    HStack {
                        if active.deviceId == timer.deviceId {
                            Button(active.status == .paused ? "Resume" : "Pause") {
                                Task { if active.status == .paused { await timer.resume() } else { await timer.pause() } }
                            }.buttonStyle(.glass)
                        }
                        Button("Stop") { Task { await stopAndReview(timer) } }.buttonStyle(.glassProminent)
                            .accessibilityIdentifier("projectTimer.stop")
                        Button(choosing ? "Hide tasks" : "Switch task") { choosing.toggle() }.buttonStyle(.glass)
                    }.disabled(timer.busy || !timer.online)
                }.padding(16).modifier(Surface())
            }
            if timer.active == nil || choosing { taskPicker(timer) }
            if timer.active == nil, nextTask != nil || nextName != nil {
                Button("Retry selected task") { requestStart(task: nextTask, text: nextName) }.buttonStyle(.glass)
                    .disabled(!timer.online || timer.busy)
            }
            sessions(timer)
        }
    }

    private func taskPicker(_ timer: ProjectTimerModel) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            TextField("Search tasks or type a new name", text: $query).textFieldStyle(.roundedBorder)
                .accessibilityIdentifier("projectTimer.taskInput")
            Text("New tasks support #tags, due: and importance; they start Doing.").font(Typo.sn(11)).foregroundStyle(Linear.silver)
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(matches) { task in
                        Button {
                            if task.stage == .done { reopen = task } else { requestStart(task: task) }
                        } label: {
                            HStack {
                                Text(task.title).lineLimit(2)
                                Spacer(minLength: 8)
                                Text(task.stage.title).font(Typo.sn(11)).foregroundStyle(Linear.silver)
                                Image(systemName: "play.fill").font(Typo.sn(11))
                            }.padding(.vertical, 10).padding(.horizontal, 8).contentShape(Rectangle())
                        }.buttonStyle(.plain)
                        Divider()
                    }
                }
            }.frame(maxHeight: 180)
            if !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Button("Create new task and start") { requestStart(text: query) }.buttonStyle(.glassProminent)
                    .accessibilityIdentifier("projectTimer.create")
            }
        }.disabled(timer.busy || !timer.online || transitioning)
    }

    private var matches: [BtdTask] {
        Array(model.tasks.filter { $0.deletedAt == nil && (query.isEmpty ? $0.isActive : $0.title.localizedCaseInsensitiveContains(query)) }
            .sorted { left, right in
                if (left.stage == .doing) != (right.stage == .doing) { return left.stage == .doing }
                return left.updatedAt > right.updatedAt
            }.prefix(30))
    }

    private func completion(_ session: ProjectTimerSession, timer: ProjectTimerModel) -> some View {
        let saved = timer.allSessions.first(where: { $0.id == session.id }) ?? session
        return VStack(alignment: .leading, spacing: 16) {
            Text("Is this task done?").font(Typo.sn(18, .semibold))
            Text(session.taskTitle)
            Text("\(saved.display()) saved · Timer stopped").foregroundStyle(Linear.silver)
            HStack {
                Button("Not yet") { resolveCompletion() }.buttonStyle(.glass)
                Button("Done") {
                    if let task = model.tasks.first(where: { $0.id == session.taskId && $0.deletedAt == nil }) {
                        if (try? model.store?.descendants(task.id).contains { $0.stage != .done && $0.isActive }) == true {
                            finishChildren = task
                        } else {
                            model.move(task, to: .done)
                            resolveCompletion()
                        }
                    } else { resolveCompletion() }
                }.buttonStyle(.glassProminent).disabled(!timer.online || timer.busy)
            }
            Text("Not yet or closing this panel leaves the task Doing.").font(Typo.sn(11)).foregroundStyle(Linear.silver)
        }.padding(16).modifier(Surface())
    }

    private func completeTask(children: Bool) {
        if let task = finishChildren {
            model.completionCandidate = task
            model.finishParent(children: children)
        }
        finishChildren = nil
        resolveCompletion()
    }

    private func recoveryContent(_ session: ProjectTimerSession, timer: ProjectTimerModel) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Review interrupted timer").font(Typo.sn(18, .semibold))
            Text(session.taskTitle)
            Text(session.status == .stopped
                 ? "Timing stopped where the pause began. Correct the end if you kept working."
                 : "Paused while you were away, at the last confirmed connection. Resume or stop it.")
                .foregroundStyle(Linear.silver)
            HStack {
                if session.status == .stopped {
                    Button("Keep recorded time") { timer.clearRecovery() }.buttonStyle(.glass)
                    Button("Edit end time") { editing = session }.buttonStyle(.glassProminent).disabled(!timer.online)
                } else {
                    Button(session.status == .paused ? "Resume" : "Continue timing") { Task { await timer.continueRecovery() } }.buttonStyle(.glass).disabled(!timer.online || timer.busy)
                    Button("Stop and review") { Task { await stopAndReview(timer); timer.clearCompletion() } }
                        .buttonStyle(.glassProminent).disabled(!timer.online || timer.busy)
                }
            }
        }.padding(16).modifier(Surface())
    }

    private func taskChangedContent(_ session: ProjectTimerSession, timer: ProjectTimerModel) -> some View {
        let task = model.tasks.first { $0.id == session.taskId && $0.deletedAt == nil }
        return VStack(alignment: .leading, spacing: 12) {
            Text(task == nil ? "This task was deleted" : "This task was marked Done").font(Typo.sn(18, .semibold))
            Text(task?.title ?? session.taskTitle)
            Text(task == nil ? "The timer stopped when btd saw the deletion. \(session.display()) of recorded time is kept; move it to another task or keep it under the old title."
                 : "The timer stopped when the task was marked Done. \(session.display()) is saved.")
                .foregroundStyle(Linear.silver)
            HStack {
                if task == nil {
                    Button("Keep as is") { timer.clearTaskChanged() }.buttonStyle(.glass)
                    Button("Reassign time") { editing = session }.buttonStyle(.glassProminent).disabled(!timer.online)
                } else {
                    Button("OK") { timer.clearTaskChanged() }.buttonStyle(.glassProminent)
                }
            }
        }.padding(16).modifier(Surface())
    }

    private func sessions(_ timer: ProjectTimerModel) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Sessions").font(Typo.sn(13, .semibold))
            if timer.allSessions.filter({ $0.status == .stopped }).isEmpty {
                Text("Saved task time will appear here. Screen activity is counted separately.").font(Typo.sn(12)).foregroundStyle(Linear.silver)
            } else {
                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(timer.allSessions.filter { $0.status == .stopped }) { session in
                            Button { editing = session } label: {
                                HStack {
                                    VStack(alignment: .leading, spacing: 4) {
                                        Text(model.tasks.first(where: { $0.id == session.taskId })?.title ?? session.taskTitle).lineLimit(1)
                                        Text(session.startedAt.formatted(date: .abbreviated, time: .shortened)).font(Typo.sn(11)).foregroundStyle(Linear.silver)
                                    }
                                    Spacer()
                                    Text(session.display()).monospacedDigit()
                                    Image(systemName: "pencil").foregroundStyle(Linear.silver)
                                }.padding(.vertical, 10).contentShape(Rectangle())
                            }.buttonStyle(.plain)
                            Divider()
                        }
                    }
                }.frame(maxHeight: 180)
            }
            if !timer.historyLoaded || timer.hasMoreHistory {
                Button(timer.historyLoading ? "Loading history…" : timer.historyLoaded ? "Load older sessions" : "Browse session history") {
                    Task { await timer.loadHistory() }
                }.buttonStyle(.glass).disabled(!timer.online || timer.historyLoading)
            }
        }
    }

    private func requestStart(task: BtdTask? = nil, text: String? = nil, reopenDone: Bool = false) {
        guard let timer = model.projectTimer, !transitioning else { return }
        if timer.active != nil {
            nextTask = task; nextName = text
            Task { await stopAndReview(timer) }
        } else {
            nextTask = task; nextName = text
            transitioning = true
            Task {
                defer { transitioning = false }
                guard await model.flushTimerTaskChanges() else { return }
                let success: Bool
                if let task {
                    guard let current = model.tasks.first(where: { $0.id == task.id && $0.deletedAt == nil }) else {
                        timer.error = "This task is no longer available. Choose another task."; return
                    }
                    if current.stage == .done && !reopenDone { reopen = current; return }
                    success = await timer.start(task: current, reopenDone: reopenDone)
                } else if let text { success = await timer.start(text: text) }
                else { return }
                if success { query = ""; choosing = false; nextTask = nil; nextName = nil }
            }
        }
    }

    private func stopAndReview(_ timer: ProjectTimerModel) async {
        guard await timer.stop(), let stopped = timer.completionSession, let away = model.timerAway else { return }
        let adjusted = away.adjusted(stopped)
        guard adjusted != stopped.segments else { return }
        let saved: Bool
        if adjusted.isEmpty { saved = await timer.delete(session: stopped) }
        else { saved = await timer.edit(session: stopped, segments: adjusted) }
        if saved {
            if adjusted.isEmpty {
                var excluded = stopped; excluded.segments = []
                excludedCompletion = excluded
            }
            do { try away.clear(sessionId: stopped.id) }
            catch { timer.error = "Time was corrected, but the local away choice could not be cleared." }
        }
    }

    private func resolveCompletion() {
        model.projectTimer?.clearCompletion()
        excludedCompletion = nil
        let task = nextTask, name = nextName
        if let task { requestStart(task: task) }
        else if let name { requestStart(text: name) }
    }
}
