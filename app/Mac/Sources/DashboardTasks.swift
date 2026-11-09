import SwiftUI
import BtdKit

/// The dashboard's task table. Selecting a row fills the glass inspector.
struct DashboardTasks: View {
    @Bindable var model: AppModel
    let source: [BtdTask]
    let feed: DashboardFeed.Result
    let now: Date
    let selectedID: String?
    let onSelect: (BtdTask) -> Void
    @State private var panel = "Feed"
    @State private var figureFilter: String?
    @State private var expanded = false
    @State private var explaining = false

    private var showingDone: Bool { figureFilter == "Done this week" || (figureFilter == nil && panel == "Done") }

    var body: some View {
        let entries = selectedEntries
        let done = completed
        VStack(spacing: 0) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { figures; Spacer(minLength: 12); controls }
                VStack(alignment: .leading, spacing: 8) { figures; HStack(spacing: 8) { Spacer(minLength: 0); controls } }
                    .padding(.vertical, 8)
            }.padding(.horizontal, 12).frame(minHeight: 44)
            TableLine()
            content(entries: entries, done: done)
                .modifier(ContentSwap(value: panel + (figureFilter ?? "")))
                .clipped()
            TableLine()
            footer
        }.clipShape(RoundedRectangle(cornerRadius: 12)).modifier(TableSurface())
            .onChange(of: figureFilter) { _, _ in expanded = false }
    }

    private var figures: some View {
        HStack(spacing: 6) {
            figure("Overdue", count { $0.urgency() == 3 }, Priority.urgency(3))
            figure("Due today", count { $0.urgency() == 2 }, Priority.urgency(2))
            figure("Doing", count { $0.stage == .doing }, nil)
            figure("Done this week", doneThisWeek, nil)
        }.fixedSize()
    }

    private var controls: some View {
        HStack(spacing: 8) {
            if figureFilter != nil {
                Button("Clear") { figureFilter = nil }.buttonStyle(.plain)
                    .font(Interfere.ui(12, .medium)).foregroundStyle(Interfere.secondary)
                    .accessibilityIdentifier("dashboard.clearFilter")
            }
            if !showingDone {
                Button { explaining.toggle() } label: {
                    Image(systemName: "info.circle").foregroundStyle(Interfere.secondary)
                        .frame(width: 20, height: 20).contentShape(Rectangle())
                }.buttonStyle(PressStyle())
                    .accessibilityLabel("How the task feed works")
                    .popover(isPresented: $explaining) { explanation }
            }
            TableTabs(title: "Tasks", options: ["Feed", "Doing", "All", "Done"], selection: Binding(get: { panel }, set: {
                panel = $0; figureFilter = nil; expanded = false
            }))
        }
    }

    private func figure(_ title: String, _ value: Int, _ color: Color?) -> some View {
        let active = figureFilter == title
        return Button { figureFilter = active ? nil : title } label: {
            HStack(spacing: 5) {
                Text(title).foregroundStyle(Interfere.secondary)
                Text("\(value)").foregroundStyle(value > 0 ? (color ?? Interfere.primary) : Interfere.tertiary).monospacedDigit()
            }.font(Interfere.ui(12, .medium)).lineLimit(1)
                .padding(.horizontal, 6).frame(height: 24)
                .background(active ? Interfere.hover : .clear, in: RoundedRectangle(cornerRadius: 6))
                .contentShape(Rectangle())
        }.buttonStyle(PressStyle())
            .accessibilityAddTraits(active ? .isSelected : [])
            .accessibilityIdentifier("dashboard.figure.\(title)")
    }

    @ViewBuilder private func content(entries: [DashboardFeed.Entry], done: [BtdTask]) -> some View {
        if showingDone {
            if done.isEmpty { EmptyTasks().frame(minHeight: 180) }
            else {
                VStack(spacing: 0) {
                    table([TaskTableGroup(title: "Done", rows: (expanded ? done : Array(done.prefix(24))).map { .init(id: $0.id, task: $0) })])
                    if !expanded && done.count > 24 {
                        TableLine()
                        Button("Show all \(done.count) completed tasks") { expanded = true }
                            .buttonStyle(.plain).font(Interfere.ui(12)).padding(12)
                    }
                }
            }
        } else if entries.isEmpty {
            VStack(spacing: 10) {
                EmptyTasks().frame(minHeight: 150)
                if panel == "Feed" && !feed.ranked.isEmpty {
                    Button("View scheduled tasks") { panel = "All" }.buttonStyle(.plain).padding(.bottom, 12)
                }
            }
        } else {
            table(DashboardFeed.sections(entries).map { section in
                TaskTableGroup(title: section.group.rawValue, color: color(section.group),
                               note: section.group == .important ? "To do & Backlog" : nil,
                               identifier: "dashboard.group.\(section.group.id)",
                               rows: section.entries.map { .init(id: $0.task.id, task: $0.task) })
            })
        }
    }

    private func table(_ groups: [TaskTableGroup]) -> some View {
        TaskTable(model: model, groups: groups, selectedID: selectedID, onOpen: onSelect)
    }

    private var footer: some View {
        HStack(spacing: 12) {
            if figureFilter == nil && panel == "Feed" {
                Text("\(feed.ranked.count) open tasks").foregroundStyle(Interfere.tertiary)
                if !feed.remaining.isEmpty {
                    Button(expanded ? "Show fewer recommendations" : "Show \(feed.remaining.count) more recommendations") { expanded.toggle() }
                        .foregroundStyle(Interfere.secondary).accessibilityIdentifier("dashboard.moreRecommendations")
                }
            }
            Spacer(minLength: 8)
            Button("All tasks") { model.page = .tasks }
                .foregroundStyle(Interfere.secondary).accessibilityIdentifier("dashboard.allTasks")
        }.font(Interfere.ui(12)).buttonStyle(.plain).padding(.horizontal, 12).frame(height: 36)
    }

    private func count(_ test: (BtdTask) -> Bool) -> Int { source.filter { $0.isActive && test($0) }.count }

    private var doneThisWeek: Int {
        let start = Calendar.current.dateInterval(of: .weekOfYear, for: now)?.start ?? now
        return source.filter { $0.deletedAt == nil && $0.stage == .done && ($0.finishedAt ?? .distantPast) >= start }.count
    }

    private var selectedEntries: [DashboardFeed.Entry] {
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

    private var completed: [BtdTask] {
        let week = Calendar.current.dateInterval(of: .weekOfYear, for: now)?.start ?? now
        return source.filter {
            $0.deletedAt == nil && $0.stage == .done && (figureFilter != "Done this week" || ($0.finishedAt ?? .distantPast) >= week)
        }.sorted {
            if $0.finishedAt != $1.finishedAt { return ($0.finishedAt ?? .distantPast) > ($1.finishedAt ?? .distantPast) }
            return $0.id < $1.id
        }
    }

    private func color(_ group: DashboardFeed.Group) -> Color {
        switch group {
        case .overdue: Priority.urgency(3) ?? Interfere.secondary
        case .doing: Linear.doing
        case .today: Priority.urgency(2) ?? Interfere.secondary
        case .upcoming: Priority.urgency(1) ?? Interfere.secondary
        default: Interfere.secondary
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
