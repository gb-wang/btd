import SwiftUI
import BtdKit

struct CaptureView: View {
    @Bindable var model: AppModel
    var onCaptured: (() -> Void)?
    var autofocus = false
    @State private var text = ""
    @State private var selectedTarget: BtdTask?
    @State private var focusRequest = 0
    @State private var showingSyntax = false
    @State private var editorActions = CaptureEditorActions()
    private func draftArrow(_ source: String) -> CaptureArrow? {
        TaskGrammar.arrow(source.components(separatedBy: "\n").first ?? "").arrow
    }
    private var arrow: CaptureArrow? { draftArrow(text) }
    private var matches: [BtdTask] {
        guard let arrow else { return [] }
        return Array(model.active.filter { $0.title.localizedCaseInsensitiveContains(arrow.query) }.prefix(6))
    }
    private var preview: BtdTask? { try? TaskGrammar.capture(text, resolveArrow: selectedTarget != nil).task }
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top) {
                CaptureTokenEditor(text: $text, focusRequest: focusRequest, onSubmit: submit, actions: editorActions)
                    // Compact and stable; multiline notes scroll inside the editor.
                    .frame(height: 36)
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
                } else {
                    StageRing(stage: .backlog)
                    Text("Backlog")
                }
                Spacer()
                Button { showingSyntax.toggle() } label: {
                    Image(systemName: "questionmark.circle")
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Capture syntax help")
                .popover(isPresented: $showingSyntax) {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Capture syntax").font(Typo.sn(13, .semibold))
                        Text("Dates: today, tomorrow, next Friday, due:2026-11-06")
                        Text("Importance: !, !!, !!!")
                        Text("Stage: #back, #todo, #doing, #done")
                        Text("Tags: #tag · Repeat: every:1w")
                        Text("Link a task: Task -> parent or Task <- child")
                        Text("Space or leave the field to recognize a date or importance. Delete a block to replace it.")
                        Text("Return to add · Option-Return for a new line")
                    }
                    .font(Typo.sn(12)).foregroundStyle(Linear.silver)
                    .padding(16).frame(width: 350, alignment: .leading)
                }
                Text("⌘↵").foregroundStyle(Linear.quiet)
            }.font(Typo.sn(11)).foregroundStyle(Linear.silver)
        }.padding(12).modifier(FloatingGlass(radius: 16))
        .task { if autofocus { focusRequest += 1 } }
        .onReceive(NotificationCenter.default.publisher(for: .btdFocusCapture)) { _ in
            if autofocus {
                focusRequest += 1
            }
        }
        // Identity belongs to the chosen arrow query, not the changing left-hand
        // title/canonical source (nor literal notes on subsequent lines).
        .onChange(of: text) { old, new in
            if draftArrow(old) != draftArrow(new) { selectedTarget = nil }
        }
    }
    private func submit() {
        guard editorActions.commit() else { return }
        if model.capture(text, relatedTo: selectedTarget) { text = ""; selectedTarget = nil; onCaptured?() }
    }
}

struct CapturePanel: View {
    @Bindable var model: AppModel
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Add a task").font(Typo.sn(13, .semibold))
            CaptureView(model: model, onCaptured: { model.native.hideCapture() }, autofocus: true)
        }.padding(20).background { Ground() }.preferredColorScheme(.dark)
            .onExitCommand { model.native.hideCapture() }
    }
}
