import SwiftUI
import UniformTypeIdentifiers
import QuickLook
import BtdKit

struct MobileCapture: View {
    @Bindable var client: TaskClient
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var related: BtdTask?
    @FocusState private var focused: Bool
    private var matches: [BtdTask] {
        guard let arrow = TaskGrammar.arrow(text).arrow else { return [] }
        return Array(client.tasks.filter { $0.deletedAt == nil && (arrow.query.isEmpty || $0.title.localizedCaseInsensitiveContains(arrow.query)) }.prefix(8))
    }
    /// What the grammar recognized so far. An empty field shows guidance in a
    /// sentence, never sample tokens that read like the task's own metadata.
    private var recognized: String {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, let task = try? TaskGrammar.capture(text).task else {
            return "Write dates in words, like tomorrow or next fri. Add ! to !!! for importance and #tags."
        }
        var parts = [task.stage.title]
        if let due = task.due { parts.append("Due " + LineTasks.dueLabel(due)) }
        if task.importance > 0 { parts.append(String(repeating: "!", count: task.importance)) }
        if let rule = task.repeat { parts.append("Repeats " + rule) }
        parts += task.tags.map { "#" + $0 }
        return parts.joined(separator: "  ·  ")
    }
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Add a task", text: $text, axis: .vertical).lineLimit(3...7).focused($focused).accessibilityIdentifier("captureField")
                } footer: { Text(recognized) }
                if let related {
                    Section("Related task") { HStack { Text(related.title); Spacer(); Button("Clear") { self.related = nil } } }
                } else if !matches.isEmpty {
                    Section("Choose the related task") { ForEach(matches) { task in Button(task.title) { related = task } } }
                }
                if let error = client.error { Section { Text(error).foregroundStyle(.orange) } }
            }.navigationTitle("Add a task").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button("Add") { if client.capture(text, relatedTo: related) { dismiss() } }.disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty).accessibilityIdentifier("capture.save") }
                }
                .onAppear { focused = true }
                .onChange(of: text) { _, _ in related = nil }
        }
    }
}

struct MobileTaskEditor: View {
    @Bindable var client: TaskClient
    @State var task: BtdTask
    @Environment(\.dismiss) private var dismiss
    @State private var baseline: BtdTask?
    @State private var tags = ""
    @State private var parent = ""
    @State private var importFiles = false
    @State private var staged: [PendingAttachment] = []
    @State private var preview: URL?
    @State private var history: [TaskHistoryEntry] = []
    @State private var validation: String?
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Title", text: $task.title, axis: .vertical).accessibilityIdentifier("editTitle")
                    Picker("Stage", selection: $task.stage) { ForEach(BtdStage.allCases) { Text($0.title).tag($0) } }
                    Picker("Importance", selection: $task.importance) { ForEach(0..<4) { Text($0 == 0 ? "None" : String(repeating: "!", count: $0)).tag($0) } }
                    TextField("Due: today, fri, or YYYY-MM-DD", text: Binding(get: { task.due ?? "" }, set: { task.due = $0.isEmpty ? nil : $0 })).autocorrectionDisabled()
                    TextField("Repeat: 1w-thu/20", text: Binding(get: { task.repeat ?? "" }, set: { task.repeat = $0.isEmpty ? nil : $0 })).autocorrectionDisabled()
                    TextField("Tags", text: $tags).autocorrectionDisabled()
                }
                Section("Notes") { TextEditor(text: $task.notes).frame(minHeight: 130).accessibilityIdentifier("editNotes") }
                Section("Parents") {
                    ForEach(task.parentIds, id: \.self) { id in
                        HStack {
                            Text(client.tasks.first { $0.id == id }?.title ?? "Linked task")
                            Spacer(); Button("Unlink") { task.parentIds.removeAll { $0 == id } }.tint(.red)
                        }
                    }
                    Picker("Link a parent", selection: $parent) {
                        Text("Choose a task").tag("")
                        ForEach(client.tasks.filter { $0.id != task.id && $0.deletedAt == nil && !task.parentIds.contains($0.id) }) { Text($0.title).tag($0.id) }
                    }.onChange(of: parent) { _, value in if !value.isEmpty { task.parentIds.append(value); parent = "" } }
                }
                let children = client.tasks.filter { $0.parentIds.contains(task.id) && $0.deletedAt == nil }
                if !children.isEmpty {
                    Section("Subtasks") {
                        ForEach(children) { child in
                            HStack { Text(child.title); Spacer(); Text(child.stage.title).foregroundStyle(.secondary) }
                        }
                    }
                }
                Section("Attachments") {
                    ForEach(task.attachments) { file in
                        HStack {
                            Button(file.name) { Task { await open(file) } }.lineLimit(1)
                            Spacer()
                            Button { task.attachments.removeAll { $0.id == file.id }; staged.removeAll { $0.attachment.id == file.id } } label: { Image(systemName: "xmark.circle") }.accessibilityLabel("Remove \(file.name)").tint(.secondary)
                        }
                    }
                    Button("Add attachment") { importFiles = true }
                }
                Section("History") {
                    LabeledContent("Captured", value: task.recordedAt.formatted(date: .abbreviated, time: .shortened))
                    if history.isEmpty { Text("No earlier versions").foregroundStyle(.secondary) }
                    ForEach(history) { entry in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(entry.reason).font(.subheadline)
                            Text(entry.at.formatted(date: .abbreviated, time: .shortened)).font(.caption).foregroundStyle(.secondary)
                            if let snapshot = entry.snapshot { Text(snapshot.title).font(.caption) }
                        }
                    }
                }
                if let validation { Section { Text(validation).foregroundStyle(.orange) } }
            }.navigationTitle("Task").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button("Save", action: save).accessibilityIdentifier("edit.save") }
                }
                .onAppear {
                    if baseline == nil {
                        baseline = task; tags = task.tags.map { "#" + $0 }.joined(separator: " ")
                        history = (try? client.store?.history(for: task.id)) ?? []
                    }
                }
                .fileImporter(isPresented: $importFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                    Task {
                        do {
                            for url in try result.get() {
                                let file = try await ImportedFile.read(url, taskID: task.id)
                                staged.append(file); task.attachments.append(file.attachment)
                            }
                        } catch { validation = error.localizedDescription }
                    }
                }
                .quickLookPreview($preview)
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
            guard let baseline else { throw BtdError.missingTask }
            if client.save(task, basedOn: baseline, files: staged) { dismiss() }
            else { validation = client.error }
        } catch { validation = error.localizedDescription }
    }
    private func open(_ file: BtdAttachment) async {
        do {
            if let local = staged.first(where: { $0.attachment.id == file.id }) { preview = try await ImportedFile.preview(local) }
            else { preview = try await client.attachmentURL(file) }
        } catch { validation = error.localizedDescription }
    }
}
nonisolated private enum ImportedFile {
    @concurrent static func read(_ url: URL, taskID: String) async throws -> PendingAttachment {
        let access = url.startAccessingSecurityScopedResource(); defer { if access { url.stopAccessingSecurityScopedResource() } }
        let info = try url.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey])
        guard let count = info.fileSize, count <= 25 * 1024 * 1024 else { throw BtdError.rejected("Choose an attachment smaller than 25 MB.") }
        return try PendingAttachment(taskId: taskID, name: url.lastPathComponent, contentType: info.contentType?.preferredMIMEType ?? "application/octet-stream", data: Data(contentsOf: url))
    }
    @concurrent static func preview(_ file: PendingAttachment) async throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(file.id)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appendingPathComponent(URL(fileURLWithPath: file.attachment.name).lastPathComponent)
        try file.data.write(to: url, options: .atomic); return url
    }
}
