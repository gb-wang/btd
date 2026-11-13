import SwiftUI
import BtdKit

struct ProjectTimerSheet: View {
    @Bindable var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var choosing = false
    /// What to start once the running timer has stopped: a project, optionally for one work item or with a note.
    @State private var next: Choice?
    private struct Choice { var project: String; var item: PlaneItem?; var note: String? }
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
                ContentUnavailableView("Connect to your server", systemImage: "network", description: Text("Starting a timer needs the server, so every device sees the same one."))
            }
        }
        .padding(24).frame(width: 620).frame(minHeight: 380, maxHeight: 760)
        .font(Typo.sn(13)).foregroundStyle(Linear.ink).tint(Linear.indigo).background { Ground() }
        .interactiveDismissDisabled(transitioning || model.projectTimer?.busy == true)
        .sheet(item: $editing) { session in
            if let timer = model.projectTimer { ProjectSessionEditor(timer: timer, session: session, projects: model.projects?.active ?? [], day: model.screenTime?.day) }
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
                    Button("Exclude from project time") {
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
                    Text(active.label(model.projects?.project(active.project))).font(Typo.sn(18, .medium)).lineLimit(2)
                    if !active.title.isEmpty, let project = model.projects?.project(active.project) { Text(project.title).font(Typo.sn(12)).foregroundStyle(Linear.silver) }
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        Text(timer.display(at: context.date)).font(Typo.sn(32, .medium)).monospacedDigit().accessibilityIdentifier("projectTimer.elapsed")
                    }
                    Text(active.deviceId == timer.deviceId ? (active.status == .paused ? "Paused on this device" : "Running on this device") : "Active on another device")
                        .font(Typo.sn(12)).foregroundStyle(Linear.silver)
                    HStack {
                        if active.deviceId == timer.deviceId {
                            Button(active.status == .paused ? "Resume" : "Pause") {
                                Task { if active.status == .paused { await timer.resume() } else { await timer.pause() } }
                            }.buttonStyle(.glass)
                        }
                        Button("Stop") { Task { await stopAndReview(timer) } }.buttonStyle(.glassProminent)
                            .accessibilityIdentifier("projectTimer.stop")
                        Button(choosing ? "Hide projects" : "Switch project") { choosing.toggle() }.buttonStyle(.glass)
                    }.disabled(timer.busy || !timer.online)
                }.padding(16).modifier(Surface())
            }
            if timer.active == nil || choosing { taskPicker(timer) }
            if timer.active == nil, let next {
                Button("Retry \(next.item?.title ?? next.project)") { requestStart(next) }.buttonStyle(.glass)
                    .disabled(!timer.online || timer.busy)
            }
            sessions(timer)
        }
    }

    /// Projects to time, each with the open work items of its Plane project. Typing narrows
    /// both; with nothing matching, the text becomes a note on the chosen project.
    private func taskPicker(_ timer: ProjectTimerModel) -> some View {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let projects = model.projects?.active ?? []
        return VStack(alignment: .leading, spacing: 10) {
            TextField("Search projects and work items, or type a note", text: $query).textFieldStyle(.roundedBorder)
                .accessibilityIdentifier("projectTimer.taskInput")
            if projects.isEmpty {
                Text("No projects yet. Plane projects appear here once Plane is connected on the web; others are added in Settings › Screen time.")
                    .font(Typo.sn(12)).foregroundStyle(Linear.silver)
            }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(projects, id: \.tag) { project in
                        let items = matches(project, text)
                        let named = text.isEmpty || project.title.localizedCaseInsensitiveContains(text) || project.tag.localizedCaseInsensitiveContains(text)
                        if named || !items.isEmpty || matchesNothing(text, projects) {
                            Button { requestStart(Choice(project: project.tag, note: named || text.isEmpty ? nil : text)) } label: {
                                HStack(spacing: 8) {
                                    ProjectSwatch(color: Color(projectHex: project.color))
                                    Text(project.title).font(Typo.sn(13, .medium)).lineLimit(1)
                                    if !named, !text.isEmpty, items.isEmpty { Text("· “\(text)”").foregroundStyle(Linear.silver).lineLimit(1) }
                                    Spacer(minLength: 8)
                                    Image(systemName: "play.fill").font(Typo.sn(11))
                                }.padding(.vertical, 9).padding(.horizontal, 8).contentShape(Rectangle())
                            }.buttonStyle(.plain).accessibilityLabel("Start timer on \(project.title)")
                            ForEach(items) { item in
                                Button { requestStart(Choice(project: project.tag, item: item)) } label: {
                                    HStack(spacing: 8) {
                                        StageRing(stage: item.stage, urgency: item.urgency(), size: 10)
                                        Text(item.title).lineLimit(1)
                                        Spacer(minLength: 8)
                                        Text(item.identifier).font(Typo.sn(11)).foregroundStyle(Linear.silver)
                                    }.padding(.vertical, 6).padding(.leading, 28).padding(.trailing, 8).contentShape(Rectangle())
                                }.buttonStyle(.plain).accessibilityLabel("Start timer on \(item.title), \(project.title)")
                            }
                            Divider()
                        }
                    }
                }
            }.frame(maxHeight: 260)
        }.disabled(timer.busy || !timer.online || transitioning)
    }
    /// A project's open work items: the most pressing few, or those matching the search.
    private func matches(_ project: BtdProject, _ text: String) -> [PlaneItem] {
        guard let planeId = project.planeId else { return [] }
        let items = (model.plane?.items ?? []).filter { $0.projectId == planeId && (text.isEmpty || ($0.identifier + " " + $0.title).localizedCaseInsensitiveContains(text)) }
        return Array(items.sorted { PlaneAgenda.order($0, $1) }.prefix(text.isEmpty ? 4 : 12))
    }
    /// Text that names no project and no work item is a note, offered on every project.
    private func matchesNothing(_ text: String, _ projects: [BtdProject]) -> Bool {
        !text.isEmpty && !projects.contains { $0.title.localizedCaseInsensitiveContains(text) || $0.tag.localizedCaseInsensitiveContains(text) || !matches($0, text).isEmpty }
    }

    private func completion(_ session: ProjectTimerSession, timer: ProjectTimerModel) -> some View {
        let saved = timer.allSessions.first(where: { $0.id == session.id }) ?? session
        // Only a session that named a work item still open in Plane asks whether it is done.
        let item = session.itemId.flatMap { model.plane?.item($0) }.flatMap { $0.isOpen ? $0 : nil }
        return VStack(alignment: .leading, spacing: 16) {
            Text(item == nil ? "Time saved" : "Is this work item done?").font(Typo.sn(18, .semibold))
            Text(session.label(model.projects?.project(session.project)))
            Text("\(saved.display()) saved · Timer stopped").foregroundStyle(Linear.silver)
            HStack {
                if let item {
                    Button("Not yet") { resolveCompletion() }.buttonStyle(.glass)
                    Button("Done") { model.toggle(item); resolveCompletion() }.buttonStyle(.glassProminent).disabled(!timer.online || timer.busy)
                } else {
                    Button("OK") { resolveCompletion() }.buttonStyle(.glassProminent)
                }
            }
            if item != nil { Text("Not yet or closing this panel leaves it as it is in Plane.").font(Typo.sn(11)).foregroundStyle(Linear.silver) }
        }.padding(16).modifier(Surface())
    }

    private func recoveryContent(_ session: ProjectTimerSession, timer: ProjectTimerModel) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Review interrupted timer").font(Typo.sn(18, .semibold))
            Text(session.label(model.projects?.project(session.project)))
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

    /// Only sessions from before tasks moved to Plane can have ended this way.
    private func taskChangedContent(_ session: ProjectTimerSession, timer: ProjectTimerModel) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("This timer was stopped").font(Typo.sn(18, .semibold))
            Text(session.label(model.projects?.project(session.project)))
            Text("\(session.display()) of recorded time is kept. Move it to another project if it belongs elsewhere.").foregroundStyle(Linear.silver)
            HStack {
                Button("Keep as is") { timer.clearTaskChanged() }.buttonStyle(.glass)
                Button("Move time") { editing = session }.buttonStyle(.glassProminent).disabled(!timer.online)
            }
        }.padding(16).modifier(Surface())
    }

    private func sessions(_ timer: ProjectTimerModel) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Sessions").font(Typo.sn(13, .semibold))
            if timer.allSessions.filter({ $0.status == .stopped }).isEmpty {
                Text("Saved project time will appear here. Screen activity is counted separately.").font(Typo.sn(12)).foregroundStyle(Linear.silver)
            } else {
                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(timer.allSessions.filter { $0.status == .stopped }) { session in
                            Button { editing = session } label: {
                                HStack {
                                    VStack(alignment: .leading, spacing: 4) {
                                        Text(session.label(model.projects?.project(session.project))).lineLimit(1)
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

    /// Starting while a timer runs stops that one first; its review then starts this choice.
    private func requestStart(_ choice: Choice) {
        guard let timer = model.projectTimer, !transitioning else { return }
        next = choice
        if timer.active != nil {
            Task { await stopAndReview(timer) }
        } else {
            transitioning = true
            Task {
                defer { transitioning = false }
                if await timer.start(project: choice.project, item: choice.item, note: choice.note) { query = ""; choosing = false; next = nil }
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
        if let next { requestStart(next) }
    }
}
