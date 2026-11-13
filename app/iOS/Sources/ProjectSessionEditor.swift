import SwiftUI
import BtdKit

/// Editing work intervals never alters the raw Mac activity recording.
struct MobileProjectSessionEditor: View {
    @Bindable var timer: ProjectTimerModel
    let session: ProjectTimerSession
    /// Open projects the session may be moved to.
    let projects: [BtdProject]
    var embedded = false
    let saved: () -> Void
    @State private var project: String
    @State private var intervals: [WorkInterval]
    @State private var splitAt: Date
    @State private var confirmDelete = false
    @State private var working = false

    private struct WorkInterval: Identifiable {
        let id = UUID()
        var start: Date
        var end: Date
    }

    init(timer: ProjectTimerModel, session: ProjectTimerSession, projects: [BtdProject], embedded: Bool = false, saved: @escaping () -> Void) {
        self.timer = timer; self.session = session; self.projects = projects; self.embedded = embedded; self.saved = saved
        _project = State(initialValue: session.project ?? "")
        _intervals = State(initialValue: session.segments.map { WorkInterval(start: $0.start, end: $0.end ?? session.endedAt ?? session.lastHeartbeatAt) })
        _splitAt = State(initialValue: session.startedAt.addingTimeInterval((session.endedAt ?? session.lastHeartbeatAt).timeIntervalSince(session.startedAt) / 2))
    }

    private var canChange: Bool { timer.online && !timer.busy && !timer.hasPendingMutation && !working && session.status == .stopped }
    private var valid: Bool {
        guard !intervals.isEmpty, conflict == nil else { return false }
        let ordered = intervals.sorted { $0.start < $1.start }
        for (index, interval) in ordered.enumerated() {
            if interval.end <= interval.start || interval.end > Date.now { return false }
            if index > 0 && interval.start < ordered[index - 1].end { return false }
        }
        return true
    }
    /// Work time never overlaps another session, of any project; the server enforces it too.
    private var conflict: String? {
        let now = Date.now.addingTimeInterval(timer.serverOffset)
        for other in timer.allSessions where other.id != session.id {
            for segment in other.segments {
                let end = segment.end ?? now
                guard intervals.contains(where: { $0.start < end && segment.start < $0.end }) else { continue }
                let title = other.label()
                return "Overlaps \(title), \(segment.start.formatted(date: .omitted, time: .shortened))–\(end.formatted(date: .omitted, time: .shortened))."
            }
        }
        return nil
    }
    private var splitValid: Bool {
        intervals.contains { splitAt > $0.start && splitAt < $0.end }
    }

    var body: some View {
        Group {
            Section("Project") {
                if !session.title.isEmpty { Text(session.title).font(.headline) }
                Picker("Project", selection: $project) {
                    // A session keeps showing its own project even when that one is archived, removed or was never set.
                    if !projects.contains(where: { ProjectAttribution.key($0.tag) == ProjectAttribution.key(session.project ?? "") }) {
                        Text(session.project.map { "#\($0) (not an open project)" } ?? "No project").tag(session.project ?? "")
                    }
                    ForEach(projects, id: \.tag) { value in Text(value.title).tag(value.tag) }
                }.disabled(!canChange)
                LabeledContent("Status", value: session.status.rawValue.capitalized)
                if session.status != .stopped { Text("Stop the timer before editing this session.").font(.caption).foregroundStyle(.secondary) }
                if !timer.online { Text("Offline · sessions are view only. Reconnect to save changes.").font(.caption).foregroundStyle(.secondary) }
            }
            Section {
                ForEach($intervals) { $interval in
                    VStack(alignment: .leading, spacing: 8) {
                        DatePicker("Start", selection: $interval.start, in: ...Date.now, displayedComponents: [.date, .hourAndMinute])
                        DatePicker("End", selection: $interval.end, in: ...Date.now, displayedComponents: [.date, .hourAndMinute])
                        Button("Remove interval", role: .destructive) { intervals.removeAll { $0.id == interval.id } }
                    }.disabled(!canChange)
                }
                Button("Add work interval") {
                    let start = intervals.map(\.end).max() ?? session.startedAt
                    intervals.append(WorkInterval(start: start, end: max(start, .now)))
                }.disabled(!canChange)
            } header: { Text("Work intervals") } footer: {
                Text("Edit the first start and final end to correct the session bounds. Gaps between intervals are excluded breaks. Intervals must be positive, not in the future, and must not overlap each other or another task's session. Screen activity is unchanged.")
            }
            if timer.hasPendingMutation {
                Section("Unconfirmed request") {
                    Text("Retry the last timer change to confirm its saved result before editing again.").font(.caption).foregroundStyle(.secondary)
                    Button("Retry last timer change") {
                        Task { if await timer.retryPendingMutation() { saved() } }
                    }.disabled(!timer.online || timer.busy || working)
                }
            }
            Section {
                Button("Save changes") {
                    Task {
                        working = true
                        let segments = intervals.sorted { $0.start < $1.start }.map { ProjectTimerSegment(start: $0.start, end: $0.end) }
                        let success = await timer.edit(session: session, project: project == (session.project ?? "") ? nil : project, segments: segments)
                        working = false
                        if success { saved() }
                    }
                }.disabled(!canChange || !valid)
                if let conflict { Text(conflict + " Another session already has this time.").font(.caption).foregroundStyle(.orange) }
                else if !valid { Text("Check interval order and end times before saving.").font(.caption).foregroundStyle(.secondary) }
            }
            if !embedded {
                Section {
                    DatePicker("Split at", selection: $splitAt, in: ...Date.now, displayedComponents: [.date, .hourAndMinute])
                    Button("Split saved session") {
                        Task {
                            working = true
                            let success = await timer.split(session: session, at: splitAt)
                            working = false
                            if success { saved() }
                        }
                    }.disabled(!canChange || !splitValid)
                } header: { Text("Split") } footer: { Text("Splits the saved session into two sessions at a point inside a work interval. Save any interval edits before splitting.") }
                Section {
                    Button("Delete session", role: .destructive) { confirmDelete = true }.disabled(!canChange)
                        .confirmationDialog("Delete this work session?", isPresented: $confirmDelete, titleVisibility: .visible) {
                            Button("Delete session", role: .destructive) {
                                Task {
                                    working = true
                                    let success = await timer.delete(session: session)
                                    working = false
                                    if success { saved() }
                                }
                            }
                        } message: { Text("This does not delete the task or its screen activity.") }
                }
            }
        }
    }
}
