import SwiftUI
import BtdKit

/// Settings › Screen time: projects (promoted tags) and the rules that send
/// screen time to them. Changes go to the server; offline, this is view only.
struct ProjectsSettings: View {
    @Bindable var projects: ProjectsModel
    let tags: [String]
    @State private var newTag = ""
    @State private var editing: RuleDraft?
    @State private var demoting: String?
    @State private var renaming: RenameTarget?
    private var today: String { DayKey.string(for: .now) }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let error = projects.error { Text(error).font(Typo.sn(12)).foregroundStyle(.orange) }
            projectsPanel
            if !projects.suggestions.isEmpty && projects.canEdit {
                FloatingPanel(title: "Suggested rules", count: projects.suggestions.count) {
                    VStack(spacing: 6) { ForEach(projects.suggestions) { RuleSuggestionCard(projects: projects, suggestion: $0) } }.padding(10)
                }
            }
            rulesPanel
        }
        .task { await projects.refresh(); await projects.loadSuggestions() }
        .sheet(item: $renaming) { tag in RenameProject(projects: projects, tag: tag) }
        .sheet(item: $editing) { draft in RuleEditor(projects: projects, draft: draft) }
        .confirmationDialog("Make #\(demoting ?? "") a plain tag?", isPresented: Binding(get: { demoting != nil }, set: { if !$0 { demoting = nil } }), titleVisibility: .visible) {
            Button("Make plain tag", role: .destructive) { if let tag = demoting { Task { await projects.demote(tag) } } }
        } message: { Text("Its rules are deleted. The tag stays on its tasks, and time assigned by hand to it stops counting.") }
    }

    // MARK: projects

    private var projectsPanel: some View {
        FloatingPanel(title: "Projects", count: projects.state.projects.count, trailing: {
            if !projects.canEdit { Text("View only · reconnect to change").font(Typo.sn(11)).foregroundStyle(Linear.quiet) }
        }) {
            VStack(spacing: 0) {
                if projects.state.projects.isEmpty {
                    GlassNote("A project is a tag that collects time. Promote one of your tags below; tasks with that tag and matching screen time then count toward it.")
                        .padding(16)
                }
                ForEach(projects.state.projects, id: \.tag) { project in
                    projectRow(project)
                    GlassHairline()
                }
                HStack(spacing: 8) {
                    let candidates = tags.filter { projects.project($0) == nil }
                    Menu("Promote a tag") {
                        ForEach(candidates, id: \.self) { tag in Button("#" + tag) { Task { await projects.promote(tag) } } }
                        if candidates.isEmpty { Text("Every tag is already a project") }
                    }.fixedSize().disabled(!projects.canEdit)
                    TextField("or a new tag", text: $newTag).textFieldStyle(.roundedBorder).frame(width: 160)
                        .onSubmit(promoteNew)
                    Button("Add", action: promoteNew).disabled(!projects.canEdit || newTag.trimmingCharacters(in: .whitespaces).isEmpty)
                    Spacer()
                }.padding(.horizontal, 16).padding(.vertical, 10)
            }
        }
    }
    private func promoteNew() {
        let tag = newTag.trimmingCharacters(in: .whitespaces)
        guard !tag.isEmpty, projects.canEdit else { return }
        newTag = ""
        Task { await projects.promote(tag) }
    }
    private func projectRow(_ project: BtdProject) -> some View {
        HStack(spacing: 10) {
            Menu {
                ForEach(ProjectPalette.colors, id: \.self) { color in
                    Button { Task { await projects.setColor(project.tag, color: color) } } label: {
                        Label(color, systemImage: project.color == color ? "checkmark.circle.fill" : "circle.fill")
                    }
                }
            } label: {
                // Menus draw only images and text in their label.
                Image(systemName: "square.fill").foregroundStyle(Color(projectHex: project.color))
            }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().disabled(!projects.canEdit).help("Color")
            Text("#" + project.tag).font(Typo.sn(13, .medium))
            let count = projects.rules(for: project.tag).count
            Text(count == 1 ? "1 rule" : "\(count) rules").font(Typo.sn(11)).foregroundStyle(Linear.quiet)
            if let archived = project.archivedOn { Text("Archived \(archived)").font(Typo.sn(11)).foregroundStyle(Linear.quiet) }
            Spacer()
            Button("Add rule") { editing = RuleDraft(project: project.tag, from: today) }
                .buttonStyle(.plain).foregroundStyle(Linear.violetText).disabled(!projects.canEdit || project.archivedOn != nil)
            Menu {
                if project.archivedOn == nil {
                    Button("Archive (ends its rules today)") { Task { await projects.archive(project.tag, on: today) } }
                } else {
                    Button("Unarchive") { Task { await projects.unarchive(project.tag) } }
                }
                let others = projects.state.projects.filter { $0.tag != project.tag && $0.archivedOn == nil }
                if !projects.rules(for: project.tag).isEmpty && !others.isEmpty {
                    Menu("Copy rules to") {
                        ForEach(others, id: \.tag) { other in
                            Button("#" + other.tag + ", from today") { Task { await projects.copyRules(from: project.tag, to: other.tag, start: today) } }
                        }
                    }
                }
                Button("Rename…") { renaming = RenameTarget(tag: project.tag) }
                Divider()
                Button("Make plain tag…", role: .destructive) { demoting = project.tag }
            } label: { Image(systemName: "ellipsis.circle").foregroundStyle(Linear.silver) }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().disabled(!projects.canEdit)
        }
        .padding(.horizontal, 16).frame(minHeight: 44)
    }

    // MARK: rules

    private var rulesPanel: some View {
        FloatingPanel(title: "Project rules", count: projects.state.rules.count, trailing: {
            Text("Most specific wins: file path › git repo › site › title › app").font(Typo.sn(11)).foregroundStyle(Linear.quiet)
        }) {
            VStack(alignment: .leading, spacing: 2) {
                if projects.state.rules.isEmpty {
                    GlassNote("Rules send matching screen time to a project, for example Site webwork.jhu.edu → #calc. A running timer or a period assigned by hand always wins.")
                        .padding(16)
                }
                ForEach(projects.state.projects, id: \.tag) { project in
                    let rules = projects.rules(for: project.tag)
                    if !rules.isEmpty {
                        HStack(spacing: 6) {
                            ProjectSwatch(color: Color(projectHex: project.color))
                            Text("#" + project.tag).font(Typo.sn(12, .semibold))
                            Spacer()
                        }.padding(.horizontal, 16).padding(.top, 10)
                        ForEach(rules) { rule in ruleRow(rule) }
                    }
                }
            }.padding(.bottom, 10)
        }
    }
    private func ruleRow(_ rule: ProjectRule) -> some View {
        let on = ProjectsModel.enabled(rule, today: today)
        return HStack(spacing: 10) {
            Toggle("", isOn: Binding(get: { on }, set: { value in Task { await projects.setEnabled(rule, value, today: today) } }))
                .toggleStyle(.switch).controlSize(.mini).labelsHidden().disabled(!projects.canEdit || projects.project(rule.project)?.archivedOn != nil)
                .help(on ? "Turn off from today; past days keep their time" : "Turn on again")
            Text(rule.kind.label).foregroundStyle(Linear.quiet).frame(width: 96, alignment: .leading)
            Text(rule.pattern).lineLimit(1).truncationMode(.middle)
            if rule.countsWhileIdle {
                Text("counts while idle").font(Typo.sn(10)).padding(.horizontal, 6).padding(.vertical, 1).background(.white.opacity(0.07), in: Capsule())
            }
            Spacer()
            Text(dates(rule)).font(Typo.sn(11)).foregroundStyle(Linear.quiet)
            Button { editing = RuleDraft(rule) } label: { Image(systemName: "pencil") }.buttonStyle(.plain).disabled(!projects.canEdit).help("Edit rule")
            Button { Task { await projects.deleteRule(rule.id) } } label: { Image(systemName: "trash") }.buttonStyle(.plain).disabled(!projects.canEdit)
                .help("Delete, including from past days")
        }
        .font(Typo.sn(12)).padding(.horizontal, 16).padding(.vertical, 4).padding(.leading, 16)
        .opacity(on ? 1 : 0.6)
    }
    private func dates(_ rule: ProjectRule) -> String {
        guard let to = rule.to else { return "From \(rule.from)" }
        if to < rule.from { return "Off" }
        return to < today ? "\(rule.from) to \(to) · off" : "\(rule.from) to \(to)"
    }
}

struct RenameTarget: Identifiable { let tag: String; var id: String { tag } }

/// Renames a project and its tag on every task, which sync like any edit.
struct RenameProject: View {
    let projects: ProjectsModel
    let tag: RenameTarget
    @State private var name = ""
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Rename #\(tag.tag)").font(Typo.sn(18, .semibold))
            TextField("New tag", text: $name).textFieldStyle(.roundedBorder).onSubmit(save)
            Text("Every task tagged #\(tag.tag) is retagged, along with its rules and assigned time. Renaming onto an existing tag merges them.")
                .font(Typo.sn(11)).foregroundStyle(Linear.quiet)
            if let error = projects.error { Text(error).font(Typo.sn(12)).foregroundStyle(.orange) }
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Rename", action: save).keyboardShortcut(.defaultAction).disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || projects.busy)
            }
        }.padding(24).frame(width: 420).onAppear { name = tag.tag }
    }
    private func save() { Task { if await projects.rename(tag.tag, to: name) { dismiss() } } }
}

struct RuleDraft: Identifiable {
    var id: String
    var existing: ProjectRule?
    var kind: ProjectRule.Kind = .site
    var pattern = ""
    var project: String
    var from: String
    var to: String?
    var countsWhileIdle = false
    init(project: String, from: String, kind: ProjectRule.Kind = .site, pattern: String = "") {
        id = UUID().uuidString; self.project = project; self.from = from; self.kind = kind; self.pattern = pattern
    }
    init(_ rule: ProjectRule) {
        id = rule.id; existing = rule; kind = rule.kind; pattern = rule.pattern; project = rule.project
        from = rule.from; to = rule.to; countsWhileIdle = rule.countsWhileIdle
    }
}

struct RuleEditor: View {
    @Bindable var projects: ProjectsModel
    @State var draft: RuleDraft
    @Environment(\.dismiss) private var dismiss
    @State private var start = Date.now
    @State private var ends = false
    @State private var end = Date.now

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(draft.existing == nil ? "New rule" : "Edit rule").font(Typo.sn(18, .semibold))
            Picker("Match", selection: $draft.kind) {
                ForEach(ProjectRule.Kind.allCases, id: \.self) { kind in Text(kind.label).tag(kind) }
            }
            TextField("Pattern", text: $draft.pattern).textFieldStyle(.roundedBorder)
            Text(draft.kind.hint).font(Typo.sn(11)).foregroundStyle(Linear.quiet)
            Picker("Project", selection: $draft.project) {
                ForEach(projects.active, id: \.tag) { project in Text("#" + project.tag).tag(project.tag) }
            }
            DatePicker("Applies from", selection: $start, displayedComponents: .date)
            Text("Pick an earlier day to apply the rule to past screen time.").font(Typo.sn(11)).foregroundStyle(Linear.quiet)
            Toggle("Ends on a day", isOn: $ends)
            if ends { DatePicker("Last day", selection: $end, in: start..., displayedComponents: .date) }
            Toggle("Counts while idle", isOn: $draft.countsWhileIdle)
            Text("Keeps idle time in a matching window, for example a homework site you read while working on paper.").font(Typo.sn(11)).foregroundStyle(Linear.quiet)
            if let error = projects.error { Text(error).font(Typo.sn(12)).foregroundStyle(.orange) }
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button(draft.existing == nil ? "Add rule" : "Save") { save() }.keyboardShortcut(.defaultAction)
                    .disabled(draft.pattern.trimmingCharacters(in: .whitespaces).isEmpty || projects.busy || !projects.canEdit)
            }
        }
        .padding(24).frame(width: 460)
        .onAppear {
            start = DayKey.date(from: draft.from) ?? .now
            if let to = draft.to, to >= draft.from { ends = true; end = DayKey.date(from: to) ?? .now }
        }
    }
    private func save() {
        var pattern = draft.pattern.trimmingCharacters(in: .whitespaces)
        // Paths are compared as absolute paths.
        if draft.kind == .path { pattern = (pattern as NSString).expandingTildeInPath }
        let from = DayKey.string(for: start), to = ends ? DayKey.string(for: max(start, end)) : nil
        Task {
            let saved: Bool
            if var rule = draft.existing {
                rule.kind = draft.kind; rule.pattern = pattern; rule.project = draft.project; rule.from = from
                rule.to = ends ? to : (draft.existing?.to.map { $0 < DayKey.string(for: .now) ? $0 : nil } ?? nil)
                rule.countsWhileIdle = draft.countsWhileIdle
                saved = await projects.update(rule: rule)
            } else {
                saved = await projects.addRule(kind: draft.kind, pattern: pattern, project: draft.project, from: from, to: to, countsWhileIdle: draft.countsWhileIdle)
            }
            if saved { dismiss() }
        }
    }
}
