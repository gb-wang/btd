import SwiftUI
import BtdKit
import UniformTypeIdentifiers

struct TaskRow: View {
    @Bindable var model: AppModel
    let task: BtdTask
    var indent: Int = 0
    private var children: [BtdTask] { model.tasks.filter { $0.parentIds.contains(task.id) && $0.deletedAt == nil } }
    var body: some View {
        HStack(spacing: 10) {
            Button { model.move(task, to: task.stage.next) } label: { StageRing(stage: task.stage, urgency: task.urgency()).padding(5) }
                .buttonStyle(.plain).accessibilityLabel("\(task.stage.title): \(task.title)")
            Button { model.selected = task } label: {
                Text(task.title).strikethrough(task.stage == .done).foregroundStyle(task.stage == .done ? Linear.quiet : Linear.ink)
                    .lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
            }.buttonStyle(.plain)
            if !children.isEmpty { Text("\(children.filter { $0.stage == .done }.count)/\(children.count)").foregroundStyle(Linear.silver) }
            ImportanceBars(level: task.importance)
            if let due = task.due {
                Text(LineTasks.dueLabel(due)).foregroundStyle(Priority.urgency(task.urgency()) ?? Linear.silver).lineLimit(1)
            }
            if task.repeat != nil { Image(systemName: "repeat").foregroundStyle(Linear.silver).accessibilityLabel("Repeating task") }
            if let tag = task.tags.first { Text("#\(tag)").foregroundStyle(Linear.quiet).lineLimit(1) }
            Menu { actions } label: { Image(systemName: "ellipsis") }.menuStyle(.borderlessButton).frame(width: 20).accessibilityLabel("Task actions")
        }.font(Typo.sn(12)).padding(.leading, CGFloat(indent * 18)).padding(.horizontal, 14).frame(minHeight: 40)
            .contentShape(Rectangle()).contextMenu { actions }.focusable()
            .onKeyPress { press in
                guard let number = Int(press.characters), (1...4).contains(number) else { return .ignored }
                model.move(task, to: BtdStage.allCases[number - 1]); return .handled
            }
    }
    @ViewBuilder private var actions: some View {
        ForEach(BtdStage.allCases) { stage in Button("Move to \(stage.title)") { model.move(task, to: stage) } }
        Divider()
        Button("Edit") { model.selected = task }
        if task.deletedAt != nil { Button("Restore") { model.restore(task) } }
        else { Button("Delete", role: .destructive) { model.delete(task) } }
    }
}

struct TasksView: View {
    @Bindable var model: AppModel
    #if DEBUG
    @State private var view = DevelopmentChecks.tasksView
    #else
    @State private var view = "List"
    #endif
    @State private var archive = "Done"
    @State private var useRecordedFilter = false
    @State private var recordedFrom = Date.now
    @State private var recordedTo = Date.now
    private var tasks: [BtdTask] {
        model.filtered.filter { task in
            let visible = view == "Archive" ? (archive == "Deleted" ? task.deletedAt != nil : task.archivedAt != nil && task.deletedAt == nil) : task.isActive
            let from = Calendar.current.startOfDay(for: recordedFrom)
            let to = Calendar.current.date(byAdding: .day, value: 1, to: Calendar.current.startOfDay(for: recordedTo)) ?? recordedTo
            return visible && (!useRecordedFilter || task.recordedAt >= from && task.recordedAt < to)
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Picker("Task view", selection: $view) {
                ForEach(["List", "Matrix", "Board", "Calendar", "Archive"], id: \.self) { Text($0) }
            }.pickerStyle(.segmented).labelsHidden().frame(maxWidth: 570).accessibilityIdentifier("taskViewPicker")
            HStack(spacing: 12) {
                Toggle("Recorded date", isOn: $useRecordedFilter).toggleStyle(.checkbox)
                if useRecordedFilter {
                    DatePicker("From", selection: $recordedFrom, displayedComponents: .date)
                    DatePicker("Through", selection: $recordedTo, in: recordedFrom..., displayedComponents: .date)
                }
                Spacer()
                if view == "Archive" { Picker("Archive", selection: $archive) { Text("Done").tag("Done"); Text("Deleted").tag("Deleted") }.pickerStyle(.segmented).frame(width: 180) }
            }.font(Typo.sn(12))
            if view != "Archive" && view != "Calendar" { CaptureView(model: model) }
            if view == "Calendar" { CalendarPage(model: model, sourceTasks: tasks) }
            else if tasks.isEmpty { EmptyTasks() }
            else if view == "Board" { board }
            else if view == "Matrix" { matrix }
            else if view == "Archive" {
                FloatingPanel(title: archive, count: tasks.count) { rows(tasks) }
            } else { list }
        }
    }
    private var list: some View {
        VStack(spacing: 18) {
            ForEach(["Overdue", "Today", "Upcoming", "No date", "Done"], id: \.self) { group in
                let items = tasks.filter { section($0) == group }
                if !items.isEmpty { FloatingPanel(title: group, count: items.count) { rows(items) } }
            }
        }
    }
    private func section(_ task: BtdTask) -> String {
        if task.stage == .done { return "Done" }
        guard let due = task.due else { return "No date" }
        let today = LineTasks.dateKey()
        return due < today ? "Overdue" : due == today ? "Today" : "Upcoming"
    }
    private struct TreeRow: Identifiable { var id: String; var task: BtdTask; var depth: Int }
    private func flattened(_ items: [BtdTask]) -> [TreeRow] {
        let ids = Set(items.map(\.id))
        let roots = items.filter { $0.parentIds.allSatisfy { !ids.contains($0) } }
        var result: [TreeRow] = []
        func append(_ task: BtdTask, depth: Int, path: Set<String>) {
            guard !path.contains(task.id), depth < 16 else { return }
            result.append(TreeRow(id: path.sorted().joined() + task.id, task: task, depth: depth))
            for child in items where child.parentIds.contains(task.id) { append(child, depth: depth + 1, path: path.union([task.id])) }
        }
        for task in roots { append(task, depth: 0, path: []) }
        return result
    }
    private func rows(_ items: [BtdTask]) -> some View {
        LazyVStack(spacing: 0) {
            ForEach(flattened(items)) { row in
                TaskRow(model: model, task: row.task, indent: row.depth)
                Rectangle().fill(.white.opacity(0.06)).frame(height: 1)
            }
        }
    }
    private var board: some View {
        HStack(alignment: .top, spacing: 14) {
            ForEach(BtdStage.allCases) { stage in
                VStack(alignment: .leading, spacing: 10) {
                    HStack { StageRing(stage: stage); Text(stage.title); Spacer(); Text("\(tasks.filter { $0.stage == stage }.count)").foregroundStyle(Linear.silver) }.padding(4)
                    ForEach(tasks.filter { $0.stage == stage }) { task in
                        VStack(alignment: .leading, spacing: 8) {
                            Button(task.title) { model.selected = task }.buttonStyle(.plain).lineLimit(3)
                            HStack { ImportanceBars(level: task.importance); Spacer(); if let due = task.due { Text(LineTasks.dueLabel(due)).foregroundStyle(Priority.urgency(task.urgency()) ?? Linear.silver) } }
                            Menu("Move to…") { ForEach(BtdStage.allCases) { stage in Button(stage.title) { model.move(task, to: stage) } } }.font(Typo.sn(11))
                        }.padding(12).frame(maxWidth: .infinity, alignment: .leading).modifier(FloatingGlass(radius: 14))
                            .draggable(task.id)
                    }
                    Spacer(minLength: 30)
                }.padding(10).frame(maxWidth: .infinity).background(.white.opacity(0.02), in: RoundedRectangle(cornerRadius: 20))
                    .dropDestination(for: String.self) { ids, _ in
                        for id in ids { if let task = model.tasks.first(where: { $0.id == id }) { model.move(task, to: stage) } }
                        return !ids.isEmpty
                    }
            }
        }
    }
    private var matrix: some View {
        LazyVGrid(columns: [.init(.flexible()), .init(.flexible())], spacing: 18) {
            ForEach(0..<4) { quadrant in
                let title = ["Urgent · important", "Important", "Urgent", "Neither"][quadrant]
                let items = tasks.filter { task in
                    guard task.stage != .done else { return false }
                    let value = task.urgency() > 0 ? (task.importance > 0 ? 0 : 2) : (task.importance > 0 ? 1 : 3)
                    return value == quadrant
                }
                FloatingPanel(title: title, count: items.count) {
                    VStack(spacing: 0) { if items.isEmpty { Text("Clear").foregroundStyle(Linear.quiet).padding(30) } else { rows(items) } }.frame(minHeight: 140, alignment: .top)
                }
            }
        }
    }
}

struct EmptyTasks: View {
    var body: some View { ContentUnavailableView("No tasks here", systemImage: "checkmark.circle", description: Text("Capture a task or change the filters.")) }
}

struct TaskEditor: View {
    @Bindable var model: AppModel
    @State var task: BtdTask
    @Environment(\.dismiss) private var dismiss
    @State private var tags = ""
    @State private var newParent = ""
    @State private var validation: String?
    @State private var history: [TaskHistoryEntry] = []
    @State private var baseline: BtdTask?
    @State private var importingFiles = false
    @State private var stagedFiles: [PendingAttachment] = []
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack { Text("Task").font(.headline); Spacer(); Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction); Button("Save", action: save).buttonStyle(.glassProminent).keyboardShortcut(.defaultAction) }
            TextField("Title", text: $task.title).font(Typo.sn(18, .medium)).accessibilityIdentifier("editTitle")
            HStack {
                Picker("Stage", selection: $task.stage) { ForEach(BtdStage.allCases) { Text($0.title).tag($0) } }
                Picker("Importance", selection: $task.importance) { ForEach(0..<4) { Text($0 == 0 ? "None" : String(repeating: "!", count: $0)).tag($0) } }
            }
            HStack {
                TextField("Due: today, fri, 3d, or YYYY-MM-DD", text: Binding(get: { task.due ?? "" }, set: { task.due = $0.isEmpty ? nil : $0 }))
                TextField("Repeat: 1w-thu/20", text: Binding(get: { task.repeat ?? "" }, set: { task.repeat = $0.isEmpty ? nil : $0 }))
            }
            TextField("Tags separated by spaces", text: $tags)
            Text("Notes · Markdown").foregroundStyle(Linear.silver)
            TextEditor(text: $task.notes).font(Typo.sn(13)).frame(minHeight: 140).scrollContentBackground(.hidden).padding(8).background(.white.opacity(0.04), in: RoundedRectangle(cornerRadius: 10))
            if !task.attachments.isEmpty {
                ForEach(task.attachments) { attachment in
                    HStack {
                        Label("\(attachment.name) · \(Int(attachment.size)) bytes", systemImage: "paperclip").foregroundStyle(Linear.silver)
                        Spacer()
                        Button("Open") {
                            if let staged = stagedFiles.first(where: { $0.attachment.id == attachment.id }) { model.openStagedAttachment(staged) }
                            else { Task { await model.openAttachment(attachment) } }
                        }
                        Button("Remove") { task.attachments.removeAll { $0.id == attachment.id }; stagedFiles.removeAll { $0.attachment.id == attachment.id } }
                    }
                }
            }
            Button("Add attachment") { importingFiles = true }
            parentLinks
            HStack { Text("Recorded \(task.recordedAt.formatted(date: .abbreviated, time: .standard))"); Spacer(); if let date = task.finishedAt { Text("Finished \(date.formatted(date: .abbreviated, time: .standard))") } }.font(Typo.sn(11)).foregroundStyle(Linear.silver)
            if !history.isEmpty {
                DisclosureGroup("History · \(history.count)") {
                    ScrollView {
                        ForEach(history) { entry in
                            VStack(alignment: .leading) {
                                Text(entry.reason + " · " + entry.at.formatted())
                                if let snapshot = entry.snapshot { Text(snapshot.title).foregroundStyle(Linear.silver) }
                                ForEach(Array(entry.losses.enumerated()), id: \.offset) { _, loss in
                                    Text("\(loss.field): \(String(data: (try? BtdJSON.encoder().encode(loss.value)) ?? Data(), encoding: .utf8) ?? "")").textSelection(.enabled)
                                }
                            }.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 4)
                        }
                    }.frame(maxHeight: 120)
                }
            }
            if let validation { Text(validation).foregroundStyle(.orange) }
        }.padding(24).frame(width: 680).font(Typo.sn(13)).preferredColorScheme(.dark)
        .fileImporter(isPresented: $importingFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            do {
                for url in try result.get() {
                    let access = url.startAccessingSecurityScopedResource()
                    defer { if access { url.stopAccessingSecurityScopedResource() } }
                    let values = try url.resourceValues(forKeys: [.fileSizeKey])
                    guard (values.fileSize ?? 0) <= 25 * 1024 * 1024 else { throw BtdError.rejected("Attachments must be at most 25 MB.") }
                    let file = try PendingAttachment(taskId: task.id, name: url.lastPathComponent,
                        contentType: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream", data: Data(contentsOf: url))
                    stagedFiles.append(file); task.attachments.append(file.attachment)
                }
            } catch { validation = error.localizedDescription }
        }
        .onAppear { baseline = task; tags = task.tags.map { "#" + $0 }.joined(separator: " "); history = (try? model.store?.history(for: task.id)) ?? [] }
    }
    private var parentLinks: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(task.parentIds, id: \.self) { parent in
                HStack {
                    Label(model.tasks.first { $0.id == parent }?.title ?? "Parent task", systemImage: "arrow.turn.up.right")
                    Spacer()
                    Button("Unlink") {
                        task.parentIds.removeAll { $0 == parent }
                    }
                }
            }
            HStack {
                Picker("Parent", selection: $newParent) {
                    Text("Choose a parent").tag("")
                    ForEach(model.active.filter { $0.id != task.id && !task.parentIds.contains($0.id) }) { Text($0.title).tag($0.id) }
                }
                Button("Link") {
                    task.parentIds.append(newParent)
                    newParent = ""
                }.disabled(newParent.isEmpty)
            }
        }
    }
    private func save() {
        do {
            if let due = task.due {
                guard let resolved = LineTasks.resolveTaskDate(due) else { throw BtdError.invalidTask }
                task.due = resolved
            }
            task.tags = Array(Set(tags.split(whereSeparator: { $0.isWhitespace || $0 == "," }).map { String($0).trimmingCharacters(in: CharacterSet(charactersIn: "#")) }.filter { !$0.isEmpty })).sorted()
            _ = try task.validated()
            guard let store = model.store else { throw BtdError.missingTask }
            // Keep the freshest lifecycle/revision, and ask before cascading completion.
            let stage = task.stage
            if let current = try store.task(task.id) { task.stage = current.stage }
            guard let baseline else { throw BtdError.missingTask }
            try store.editDraft(task, basedOn: baseline, files: stagedFiles); model.refresh()
            if stage != task.stage, let current = model.tasks.first(where: { $0.id == task.id }) { model.move(current, to: stage) }
            model.syncNow(); dismiss()
        } catch { validation = error.localizedDescription }
    }
}
