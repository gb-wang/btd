import SwiftUI
import BtdKit
import BtdUI

/// The flat, dense surface that holds task content.
struct TableSurface: ViewModifier {
    @Environment(\.accessibilityReduceTransparency) private var opaque
    @Environment(\.colorSchemeContrast) private var contrast
    var radius: CGFloat = 12

    func body(content: Content) -> some View {
        let solid = opaque || contrast == .increased
        content.background(solid ? Linear.elevated : Interfere.container, in: RoundedRectangle(cornerRadius: radius))
            .overlay(RoundedRectangle(cornerRadius: radius).strokeBorder(solid ? Color.white.opacity(0.12) : Interfere.border, lineWidth: 0.5))
    }
}

struct TableLine: View {
    var body: some View { Rectangle().fill(Interfere.border).frame(height: 0.5) }
}

private struct TagBadge: View {
    let text: String
    var body: some View {
        Text(text).font(Interfere.ui(12, .medium)).foregroundStyle(Interfere.secondary).lineLimit(1)
            .padding(.horizontal, 6).frame(height: 20)
            .background(Interfere.component, in: RoundedRectangle(cornerRadius: 4))
    }
}

/// A flat segmented control for switching content inside a table.
struct TableTabs: View {
    let title: String
    let options: [String]
    @Binding var selection: String
    @Namespace private var space
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        HStack(spacing: 0) {
            ForEach(options, id: \.self) { option in
                Button { selection = option } label: {
                    Text(option).font(Interfere.ui(13, .medium))
                        .foregroundStyle(selection == option ? Interfere.primary : Interfere.secondary)
                        .padding(.horizontal, 10).frame(height: 28)
                        .background {
                            if selection == option {
                                RoundedRectangle(cornerRadius: 6).fill(Interfere.component)
                                    .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Interfere.activeEdge, lineWidth: 1))
                                    .matchedGeometryEffect(id: "tab", in: space)
                            }
                        }.contentShape(Rectangle())
                }.buttonStyle(PressStyle())
                    .accessibilityAddTraits(selection == option ? .isSelected : [])
                    .accessibilityIdentifier(title + "." + option)
            }
        }.animation(reduce ? nil : Motion.enter, value: selection)
            .background(Interfere.component, in: RoundedRectangle(cornerRadius: 6))
            .fixedSize()
    }
}

/// The actions every task offers, in its row menu and its context menu.
struct TaskActions: View {
    @Bindable var model: AppModel
    let task: BtdTask

    var body: some View {
        ForEach(BtdStage.allCases) { stage in Button("Move to \(stage.title)") { model.move(task, to: stage) } }
        Divider()
        Button("Edit") { model.selected = task }
        if task.deletedAt != nil { Button("Restore") { model.restore(task) } }
        else { Button("Delete", role: .destructive) { model.requestDelete(task) } }
    }
}

struct TaskTableGroup: Identifiable {
    struct Row: Identifiable {
        let id: String
        let task: BtdTask
        var depth = 0
    }
    var id: String { title }
    let title: String
    var color: Color = Interfere.secondary
    var note: String?
    var identifier: String?
    let rows: [Row]
}

struct TaskTableRow: View {
    @Bindable var model: AppModel
    let task: BtdTask
    var depth = 0
    var progress: String?
    var selected = false
    var onOpen: () -> Void
    @State private var hovering = false
    @FocusState private var focused: Bool
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver

    var body: some View {
        HStack(spacing: 8) {
            Button { withAnimation(Motion.curve(reduce: reduce)) { model.move(task, to: task.stage.next) } } label: {
                StageRing(stage: task.stage, urgency: task.urgency()).frame(width: 24, height: 24).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel("\(task.stage.title): \(task.title)")
                .accessibilityHint("Move to \(task.stage.next.title)")
            Button(action: onOpen) {
                HStack(spacing: 6) {
                    Text(task.title).font(Interfere.ui(13, .medium)).strikethrough(task.stage == .done)
                        .foregroundStyle(task.stage == .done ? Interfere.tertiary : Interfere.primary).lineLimit(1)
                    if task.repeat != nil {
                        Image(systemName: "repeat").font(Interfere.ui(11)).foregroundStyle(Interfere.tertiary)
                            .accessibilityLabel("Repeating task")
                    }
                    if let progress {
                        Text(progress).font(Interfere.ui(12)).monospacedDigit().foregroundStyle(Interfere.tertiary)
                    }
                    Spacer(minLength: 0)
                }.contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel(task.title)
                .accessibilityValue([task.due.map { LineTasks.dueLabel($0) }, task.tags.first.map { "#" + $0 }].compactMap { $0 }.joined(separator: ", "))
            ImportanceBars(level: task.importance).frame(width: 16)
            Group { if let tag = task.tags.first { TagBadge(text: tag) } }.frame(width: 84, alignment: .leading)
            Text(task.due.map { LineTasks.dueLabel($0) } ?? "")
                .font(Interfere.ui(12)).monospacedDigit().lineLimit(1)
                .foregroundStyle(Priority.urgency(task.urgency()) ?? Interfere.secondary)
                .frame(width: 72, alignment: .trailing)
            // A Menu is an AppKit control, so rows only mount one when it can be reached.
            ZStack {
                Color.clear
                if hovering || selected || focused || voiceOver {
                    Menu { TaskActions(model: model, task: task) } label: { Image(systemName: "ellipsis") }
                        .menuStyle(.borderlessButton).menuIndicator(.hidden)
                        .accessibilityLabel("Task actions")
                }
            }.frame(width: 20, height: 20)
        }
        .padding(.leading, CGFloat(8 + depth * 18)).padding(.trailing, 12).frame(height: 32)
        .background(selected ? Interfere.hover : hovering || focused ? Interfere.component : .clear)
        .contentShape(Rectangle()).onHover { hovering = $0 }
        .contextMenu { TaskActions(model: model, task: task) }
        .focusable().focused($focused).focusEffectDisabled()
        .onKeyPress { press in
            guard let number = Int(press.characters), (1...4).contains(number) else { return .ignored }
            model.move(task, to: BtdStage.allCases[number - 1]); return .handled
        }
    }
}

/// Grouped task rows with shared Tag and Due columns.
struct TaskTable: View {
    @Bindable var model: AppModel
    let groups: [TaskTableGroup]
    var selectedID: String?
    var onOpen: ((BtdTask) -> Void)?

    var body: some View {
        let progress = subtaskProgress
        LazyVStack(spacing: 0) {
            HStack(spacing: 8) {
                Text("Task").frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 32)
                Text("Tag").frame(width: 84, alignment: .leading).padding(.leading, 24)
                Text("Due").frame(width: 72, alignment: .trailing).padding(.trailing, 28)
            }.font(Interfere.ui(12, .medium)).foregroundStyle(Interfere.tertiary).padding(.horizontal, 8).frame(height: 28)
            ForEach(groups) { group in
                TableLine()
                header(group)
                ForEach(group.rows) { row in
                    TableLine()
                    TaskTableRow(model: model, task: row.task, depth: row.depth, progress: progress[row.task.id],
                                 selected: selectedID == row.task.id) {
                        if let onOpen { onOpen(row.task) } else { model.selected = row.task }
                    }
                }
            }
        }
    }

    private func header(_ group: TaskTableGroup) -> some View {
        HStack(spacing: 6) {
            Text(group.title).font(Interfere.ui(12, .medium)).foregroundStyle(group.color)
            Text("\(group.rows.count)").font(Interfere.ui(12)).monospacedDigit().foregroundStyle(Interfere.tertiary)
            Spacer()
            if let note = group.note { Text(note).font(Interfere.ui(12)).foregroundStyle(Interfere.tertiary) }
        }.padding(.horizontal, 12).frame(height: 28).background(Interfere.groupWash)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier(group.identifier ?? "tasks.group.\(group.title)")
    }

    private var subtaskProgress: [String: String] {
        var total: [String: Int] = [:], done: [String: Int] = [:]
        for task in model.tasks where task.deletedAt == nil {
            for parent in task.parentIds {
                total[parent, default: 0] += 1
                if task.stage == .done { done[parent, default: 0] += 1 }
            }
        }
        return total.reduce(into: [:]) { $0[$1.key] = "\(done[$1.key] ?? 0)/\($1.value)" }
    }
}
