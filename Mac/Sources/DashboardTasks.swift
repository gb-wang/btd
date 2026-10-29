import SwiftUI
import BtdKit

struct DashboardTasks: View {
    @Bindable var model: AppModel
    @Binding var figureFilter: String?
    let now: Date
    @State private var panel = "Feed"
    @State private var expanded = false
    @State private var explaining = false

    var body: some View {
        let source = model.filtered
        let feed = DashboardFeed.make(source, openedAt: model.taskOpenedAt, at: max(now, .now))
        let entries = selectedEntries(feed)
        let done = completed(source)
        let showingDone = figureFilter == "Done this week" || (figureFilter == nil && panel == "Done")
        let displayed = showingDone ? done.count : entries.count
        return FloatingPanel(title: figureFilter ?? "My tasks", count: displayed, trailing: {
            HStack(spacing: 8) {
                if figureFilter != nil {
                    Button("Clear") { figureFilter = nil; expanded = false }
                        .buttonStyle(.plain).accessibilityIdentifier("dashboard.clearFilter")
                }
                GlassSwitchBar(title: "Tasks", selection: Binding(get: { panel }, set: {
                    panel = $0; figureFilter = nil; expanded = false
                }), labels: ["Feed", "Doing", "All", "Done"])
            }
        }) {
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Text(showingDone ? "Completed tasks" : figureFilter == nil && panel == "Feed" ? "Active work, all overdue tasks, and a few good next moves" : "Sorted by priority")
                        .font(Typo.sn(11)).foregroundStyle(Linear.quiet)
                    Spacer(minLength: 8)
                    if !showingDone {
                        Button { explaining.toggle() } label: {
                            Label("Feed", systemImage: "info.circle").font(Typo.sn(11))
                        }.buttonStyle(.plain).foregroundStyle(Linear.silver)
                            .accessibilityLabel("How the task feed works")
                            .popover(isPresented: $explaining) { explanation }
                    }
                }.padding(.horizontal, 16).padding(.vertical, 10)
                GlassHairline()
                if showingDone {
                    if done.isEmpty { EmptyTasks().frame(minHeight: 180) }
                    else {
                        LazyVStack(spacing: 0) {
                            ForEach(expanded ? done : Array(done.prefix(24))) { task in
                                TaskRow(model: model, task: task)
                                GlassHairline()
                            }
                        }
                        if !expanded && done.count > 24 {
                            Button("Show all \(done.count) completed tasks") { expanded = true }.buttonStyle(.plain).padding(12)
                        }
                    }
                } else if entries.isEmpty {
                    VStack(spacing: 10) {
                        EmptyTasks().frame(minHeight: 150)
                        if panel == "Feed" && !feed.ranked.isEmpty {
                            Button("View scheduled tasks") { panel = "All" }.buttonStyle(.plain)
                        }
                    }
                } else {
                    LazyVStack(spacing: 0, pinnedViews: []) {
                        ForEach(DashboardFeed.sections(entries)) { section in
                            sectionHeader(section)
                            ForEach(section.entries) { entry in
                                TaskRow(model: model, task: entry.task)
                                    // Relevance can change while the underlying task is unchanged.
                                    .id("\(entry.id)|\(entry.group.rawValue)|\(entry.score)|\(entry.explanation)")
                                GlassHairline()
                            }
                        }
                    }
                }
                if figureFilter == nil && panel == "Feed" && !feed.remaining.isEmpty {
                    Button(expanded ? "Show fewer recommendations" : "Show \(feed.remaining.count) more recommendations") { expanded.toggle() }
                        .buttonStyle(.plain).font(Typo.sn(12)).padding(12)
                        .accessibilityIdentifier("dashboard.moreRecommendations")
                }
                HStack {
                    if figureFilter == nil && panel == "Feed" {
                        Text("\(feed.ranked.count) open tasks").foregroundStyle(Linear.quiet)
                    }
                    Spacer()
                    Button("All tasks") { model.page = .tasks }
                        .foregroundStyle(Linear.silver).accessibilityIdentifier("dashboard.allTasks")
                }.font(Typo.sn(11)).buttonStyle(.plain).padding(.horizontal, 16).padding(.vertical, 10)
            }
        }.onChange(of: figureFilter) { _, _ in expanded = false }
    }
    private func selectedEntries(_ feed: DashboardFeed.Result) -> [DashboardFeed.Entry] {
        if let figureFilter {
            return feed.ranked.filter { entry in
                switch figureFilter {
                case "Overdue": entry.group == .overdue || entry.group == .olderOverdue
                case "Due today": entry.task.due == DayKey.string(for: now)
                case "Doing": entry.task.stage == .doing
                default: false
                }
            }
        }
        switch panel {
        case "Doing": return feed.ranked.filter { $0.task.stage == .doing }
        case "All": return feed.ranked
        case "Done": return []
        default: return expanded ? feed.entries + feed.remaining : feed.entries
        }
    }
    private func completed(_ tasks: [BtdTask]) -> [BtdTask] {
        let week = Calendar.current.dateInterval(of: .weekOfYear, for: now)?.start ?? now
        return tasks.filter {
            $0.deletedAt == nil && $0.stage == .done && (figureFilter != "Done this week" || ($0.finishedAt ?? .distantPast) >= week)
        }.sorted {
            if $0.finishedAt != $1.finishedAt { return ($0.finishedAt ?? .distantPast) > ($1.finishedAt ?? .distantPast) }
            return $0.id < $1.id
        }
    }
    private func sectionHeader(_ section: DashboardFeed.Section) -> some View {
        HStack(spacing: 8) {
            Text(section.group.rawValue).font(Typo.sn(12, .medium)).foregroundStyle(groupColor(section.group))
            Text("\(section.entries.count)").font(Typo.sn(11)).foregroundStyle(Linear.quiet).monospacedDigit()
            Spacer()
            if section.group == .important { Text("To do & Backlog").font(Typo.sn(11)).foregroundStyle(Linear.quiet) }
        }.padding(.horizontal, 16).frame(height: 30).background(Linear.wash)
            .accessibilityElement(children: .combine).accessibilityIdentifier("dashboard.group.\(section.group.id)")
    }
    private func groupColor(_ group: DashboardFeed.Group) -> Color {
        switch group {
        case .overdue: Priority.urgency(3) ?? Linear.silver
        case .doing: Linear.doing
        case .today: Priority.urgency(2) ?? Linear.silver
        case .upcoming: Priority.urgency(1) ?? Linear.silver
        default: Linear.silver
        }
    }
    private var explanation: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("How tasks are picked").font(Typo.sn(15, .semibold))
            Text("Every overdue, Doing and due today task is included, even when there are many.")
            Text("Then 12 recommendations: up to 6 due in the next week, 4 important tasks and 2 undated tasks. Spare places go to the next ranked tasks.")
            Text("Overdue work gradually moves down the feed without attention. Opening a task restores its priority. Older overdue tasks stay visible in their own group. Groups follow their highest priority task; equal priority undated tasks rotate daily.")
            Text("Each task appears once. All shows every open task, including later deadlines.")
                .foregroundStyle(Linear.silver)
        }.font(Typo.sn(12)).padding(20).frame(width: 360)
    }
}
