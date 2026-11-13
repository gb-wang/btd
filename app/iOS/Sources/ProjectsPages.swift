import SwiftUI
import BtdKit

enum MobileProjectsDestination: Hashable { case list }

extension Color {
    /// "#RRGGBB" project colors; anything else falls back to gray.
    init(projectHex value: String) {
        let digits = value.hasPrefix("#") ? String(value.dropFirst()) : value
        let hex = digits.count == 6 ? UInt32(digits, radix: 16) ?? 0x62666D : 0x62666D
        self.init(red: Double((hex >> 16) & 255) / 255, green: Double((hex >> 8) & 255) / 255, blue: Double(hex & 255) / 255)
    }
}

func projectDuration(_ seconds: Double) -> String {
    let minutes = Int(seconds / 60)
    return minutes >= 60 ? "\(minutes / 60)h \(minutes % 60)m" : "\(minutes)m"
}

/// Projects and their rules, read only on iPhone; they are edited on the Mac or the web.
struct MobileProjectsPage: View {
    @Bindable var projects: ProjectsModel
    private var today: String { DayKey.string(for: .now) }
    var body: some View {
        List {
            if projects.state.projects.isEmpty {
                Text("No projects yet. Promote a tag to a project on the Mac or the web.").foregroundStyle(.secondary)
            }
            ForEach(projects.state.projects, id: \.tag) { project in
                Section {
                    HStack {
                        Circle().fill(Color(projectHex: project.color)).frame(width: 10, height: 10)
                        Text("#" + project.tag).font(.headline)
                        Spacer()
                        if let seconds = projects.weekSeconds(project.tag) { Text(projectDuration(seconds) + " this week").foregroundStyle(.secondary).monospacedDigit() }
                    }
                    if let archived = project.archivedOn { LabeledContent("Archived", value: archived) }
                    let rules = projects.rules(for: project.tag)
                    if rules.isEmpty { Text("No rules").foregroundStyle(.secondary) }
                    ForEach(rules) { rule in
                        VStack(alignment: .leading, spacing: 2) {
                            HStack {
                                Text(rule.kind.label).foregroundStyle(.secondary)
                                Text(rule.pattern).lineLimit(1).truncationMode(.middle)
                                Spacer()
                                Text(ProjectsModel.enabled(rule, today: today) ? "On" : "Off").foregroundStyle(ProjectsModel.enabled(rule, today: today) ? .primary : .secondary)
                            }
                            Text(rule.to.map { $0 < rule.from ? "Off" : "\(rule.from) to \($0)" } ?? "From \(rule.from)")
                                .font(.caption).foregroundStyle(.secondary)
                            if rule.countsWhileIdle { Text("Counts while idle").font(.caption).foregroundStyle(.secondary) }
                        }
                    }
                }
            }
            Section {
                Text("Edit projects and rules in Settings › Screen time on the Mac, or Settings › Projects & rules on the web. The most specific rule wins: file path, git repo, site, title, then app.")
                    .font(.caption).foregroundStyle(.secondary)
                if let error = projects.error { Text(error).font(.caption).foregroundStyle(.secondary) }
            }
        }
        .navigationTitle("Projects")
        .refreshable { await projects.refresh(); await projects.loadTotals() }
        .task { await projects.refresh(); await projects.loadTotals() }
    }
}
