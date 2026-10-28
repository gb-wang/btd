import SwiftUI
import BtdKit

struct CaptureView: View {
    @Bindable var model: AppModel
    var onCaptured: (() -> Void)?
    var autofocus = false
    @State private var text = ""
    @State private var selectedTarget: BtdTask?
    @FocusState private var focused: Bool
    private var arrow: CaptureArrow? { TaskGrammar.arrow(text).arrow }
    private var matches: [BtdTask] {
        guard let arrow else { return [] }
        return Array(model.active.filter { $0.title.localizedCaseInsensitiveContains(arrow.query) }.prefix(6))
    }
    private var preview: BtdTask? { try? TaskGrammar.capture(text, resolveArrow: selectedTarget != nil).task }
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top) {
                TextField("Add a task", text: $text, axis: .vertical).lineLimit(1...4).textFieldStyle(.plain).focused($focused)
                    .onSubmit(submit).accessibilityIdentifier("captureField")
                Button(action: submit) { Image(systemName: "arrow.up").frame(width: 22, height: 22) }
                    .buttonStyle(.glassProminent).tint(Linear.indigo).disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .accessibilityLabel("Add task").keyboardShortcut(.return, modifiers: .command)
            }
            if let arrow {
                if let selectedTarget {
                    HStack {
                        Text("\(arrow.direction == .subtaskOf ? "Subtask of" : "Parent of") \(selectedTarget.title)").foregroundStyle(Linear.silver)
                        Button("Clear") { self.selectedTarget = nil }.buttonStyle(.plain)
                    }.font(Typo.sn(11))
                } else {
                    ForEach(matches) { task in
                        Button { selectedTarget = task } label: { Label(task.title, systemImage: "arrow.turn.down.right").frame(maxWidth: .infinity, alignment: .leading) }.buttonStyle(.plain)
                    }
                    if matches.isEmpty { Text("No matching task. The arrow stays in the title.").foregroundStyle(Linear.silver).font(Typo.sn(11)) }
                }
            }
            HStack(spacing: 10) {
                if let preview {
                    StageRing(stage: preview.stage)
                    Text(preview.stage.title)
                    ImportanceBars(level: preview.importance)
                    if let due = preview.due { Text(LineTasks.dueLabel(due)).foregroundStyle(Priority.urgency(preview.urgency()) ?? Linear.silver) }
                    if let rule = preview.repeat { Label(rule, systemImage: "repeat") }
                    ForEach(preview.tags, id: \.self) { Text("#\($0)") }
                } else { Text("due:fri  ·  every:1w  ·  !!  ·  #tag") }
                Spacer()
                Text("⌘↵").foregroundStyle(Linear.quiet)
            }.font(Typo.sn(11)).foregroundStyle(Linear.silver)
        }.padding(14).modifier(FloatingGlass(radius: 16))
        .task { if autofocus { focused = true } }
        .onReceive(NotificationCenter.default.publisher(for: .btdFocusCapture)) { _ in
            if autofocus {
                focused = false
                Task { await Task.yield(); focused = true }
            }
        }
        .onChange(of: text) { old, new in if TaskGrammar.arrow(old).arrow != TaskGrammar.arrow(new).arrow { selectedTarget = nil } }
    }
    private func submit() {
        if model.capture(text, relatedTo: selectedTarget) { text = ""; selectedTarget = nil; onCaptured?() }
    }
}

struct CapturePanel: View {
    @Bindable var model: AppModel
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Add a task").font(Typo.sn(13, .semibold))
            CaptureView(model: model, onCaptured: { model.native.hideCapture() }, autofocus: true)
        }.padding(20).background { EveningGradient() }.preferredColorScheme(.dark)
            .onExitCommand { model.native.hideCapture() }
    }
}
