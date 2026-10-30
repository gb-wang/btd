import SwiftUI
import BtdKit

struct ProjectSessionEditor: View {
    @Bindable var timer: ProjectTimerModel
    let session: ProjectTimerSession
    let tasks: [BtdTask]
    @Environment(\.dismiss) private var dismiss
    @State private var segments: [ProjectTimerSegment]
    @State private var taskId: String
    @State private var splitAt: Date
    @State private var deleting = false

    init(timer: ProjectTimerModel, session: ProjectTimerSession, tasks: [BtdTask]) {
        self.timer = timer; self.session = session; self.tasks = tasks
        _segments = State(initialValue: session.segments)
        _taskId = State(initialValue: session.taskId)
        _splitAt = State(initialValue: session.startedAt.addingTimeInterval((session.endedAt ?? session.startedAt).timeIntervalSince(session.startedAt) / 2))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text("Edit recorded time").font(Typo.sn(18, .semibold))
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.glass)
            }
            Text("Changing task time does not change captured screen activity.").foregroundStyle(Linear.silver)
            if let error = timer.error { Text(error).foregroundStyle(.orange).textSelection(.enabled) }
            Picker("Task", selection: $taskId) {
                if !tasks.contains(where: { $0.id == session.taskId && $0.deletedAt == nil }) { Text(session.taskTitle + " (removed)").tag(session.taskId) }
                ForEach(tasks.filter { $0.deletedAt == nil }) { task in Text(task.title).tag(task.id) }
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(segments.indices, id: \.self) { index in
                        VStack(alignment: .leading, spacing: 8) {
                            DatePicker("Start", selection: $segments[index].start)
                            DatePicker("End", selection: Binding(get: { segments[index].end ?? session.endedAt ?? .now }, set: { segments[index].end = $0 }))
                            if segments.count > 1 {
                                Button("Remove interval", role: .destructive) { segments.remove(at: index) }.buttonStyle(.plain)
                            }
                        }.padding(12).modifier(Surface())
                    }
                }
            }.frame(maxHeight: 300)
            HStack {
                Text("Breaks between intervals are not counted.").font(Typo.sn(11)).foregroundStyle(Linear.silver)
                Spacer()
                Button("Save") {
                    Task {
                        if await timer.edit(session: session, taskId: taskId == session.taskId ? nil : taskId, segments: segments) {
                            if timer.recoverySession?.id == session.id { timer.clearRecovery() }
                            dismiss()
                        }
                    }
                }.buttonStyle(.glassProminent).disabled(!valid || !timer.online || timer.busy)
            }
            Divider()
            DatePicker("Split session at", selection: $splitAt)
            HStack {
                Button("Split into two sessions") {
                    Task { if await timer.split(session: session, at: splitAt) { dismiss() } }
                }.buttonStyle(.glass).disabled(!timer.online || timer.busy || splitAt <= session.startedAt || splitAt >= (session.endedAt ?? session.startedAt))
                Spacer()
                Button("Delete session", role: .destructive) { deleting = true }.buttonStyle(.glass).disabled(!timer.online || timer.busy)
            }
            Text("Split uses the saved intervals. Save your changes first.").font(Typo.sn(11)).foregroundStyle(Linear.silver)
        }.padding(24).frame(width: 560).font(Typo.sn(13)).foregroundStyle(Linear.ink).tint(Linear.indigo).background { Ground() }
            .confirmationDialog("Delete this recorded session?", isPresented: $deleting, titleVisibility: .visible) {
                Button("Delete session", role: .destructive) { Task { if await timer.delete(session: session) { dismiss() } } }
            }
    }

    private var valid: Bool {
        guard !segments.isEmpty else { return false }
        for (index, segment) in segments.enumerated() {
            guard let end = segment.end, end > segment.start else { return false }
            if index > 0, let previous = segments[index - 1].end, segment.start < previous { return false }
        }
        return true
    }
}
