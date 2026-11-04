import SwiftUI
import Charts
import BtdKit

/// Project time this week and over 30 days, each second once, with the top tasks.
struct ProjectAnalyticsPanel: View {
    let projects: ProjectsModel
    let tasks: [BtdTask]
    @State private var span = "week"
    var body: some View {
        let totals = span == "week" ? projects.week : projects.month
        FloatingPanel(title: "Projects", trailing: {
            GlassSwitchBar(title: "Period", selection: $span, options: [GlassSwitchOption(value: "week", label: "This week"), GlassSwitchOption(value: "month", label: "30 days")])
        }) {
            VStack(alignment: .leading, spacing: 12) {
                if let totals {
                    if totals.projects.isEmpty { Text("No project time in this period.").foregroundStyle(Linear.silver) }
                    ForEach(totals.projects, id: \.project) { row in
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 8) {
                                ProjectSwatch(color: Color(projectHex: projects.project(row.project)?.color ?? ""))
                                Text("#" + row.project).font(Typo.sn(13, .medium))
                                Spacer()
                                Text("timer \(ScreenPalette.duration(row.timer)) · rules \(ScreenPalette.duration(row.rule)) · by hand \(ScreenPalette.duration(row.manual))")
                                    .font(Typo.sn(11)).foregroundStyle(Linear.quiet)
                                Text(ScreenPalette.duration(row.seconds)).monospacedDigit().frame(minWidth: 64, alignment: .trailing)
                            }
                            GeometryReader { geometry in
                                Capsule().fill(Color(projectHex: projects.project(row.project)?.color ?? "").opacity(0.7))
                                    .frame(width: geometry.size.width * row.seconds / max(1, totals.projects.first?.seconds ?? 1))
                            }.frame(height: 4)
                            ForEach(totals.tasks.filter { $0.project == row.project }.prefix(3), id: \.taskId) { task in
                                HStack {
                                    Text(tasks.first { $0.id == task.taskId }?.title ?? "A task").lineLimit(1)
                                    Spacer()
                                    Text(ScreenPalette.duration(task.seconds)).monospacedDigit()
                                }.font(Typo.sn(12)).foregroundStyle(Linear.silver).padding(.leading, 18)
                            }
                        }
                    }
                    let unassigned = totals.unassigned.map(\.seconds).reduce(0, +)
                    if unassigned > 0 { Text("\(ScreenPalette.duration(unassigned)) of screen time had no project.").font(Typo.sn(11)).foregroundStyle(Linear.quiet) }
                } else {
                    Text(projects.online ? "Loading project time…" : "Project time comes from your server. Connect to see it.").foregroundStyle(Linear.silver)
                }
            }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
        }
        .task { if projects.week == nil { await projects.loadTotals() } }
    }
}

struct AnalyticsView: View {
    @Bindable var model: AppModel
    private var tasks: [BtdTask] { model.filtered.filter { $0.deletedAt == nil } }
    private var done: [BtdTask] { tasks.filter { $0.stage == .done } }
    private var completions: [TaskEvent] {
        let ids = Set(tasks.map(\.id))
        return model.taskEvents.filter { ids.contains($0.taskId) && $0.to == .done }
    }
    private struct Day: Identifiable { var id: Date; var created: Int; var done: Int }
    private var days: [Day] {
        let calendar = Calendar.current
        return (-13...0).compactMap { offset in
            guard let day = calendar.date(byAdding: .day, value: offset, to: calendar.startOfDay(for: .now)) else { return nil }
            return Day(id: day, created: tasks.filter { calendar.isDate($0.recordedAt, inSameDayAs: day) }.count,
                       done: completions.filter { calendar.isDate($0.at, inSameDayAs: day) }.count)
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Task snapshots and synced completion events").font(Typo.sn(11)).foregroundStyle(Linear.silver)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 4), spacing: 12) {
                metric("Completion", "\(tasks.isEmpty ? 0 : done.count * 100 / tasks.count)%")
                metric("On time", onTime)
                metric("Time to done", timeToDone)
                metric("Oldest overdue", overdueAge)
            }
            if let projects = model.projects, !projects.state.projects.isEmpty {
                ProjectAnalyticsPanel(projects: projects, tasks: model.tasks)
            }
            FloatingPanel(title: "Created and done · 14 days") {
                Chart(days) { day in
                    BarMark(x: .value("Day", day.id, unit: .day), y: .value("Tasks", day.created)).foregroundStyle(Linear.silver.opacity(0.55)).position(by: .value("Type", "Created"))
                    BarMark(x: .value("Day", day.id, unit: .day), y: .value("Tasks", day.done)).foregroundStyle(Linear.indigo).position(by: .value("Type", "Done"))
                }.chartForegroundStyleScale(["Created": Linear.silver, "Done": Linear.indigo]).frame(height: 210).padding(20)
            }
            HStack(alignment: .top, spacing: 16) {
                FloatingPanel(title: "By tag") {
                    VStack(alignment: .leading, spacing: 12) {
                        ForEach(Array(Set(tasks.flatMap(\.tags))).sorted(), id: \.self) { tag in
                            HStack { Text("#\(tag)"); Spacer(); Text("\(done.filter { $0.tags.contains(tag) }.count) / \(tasks.filter { $0.tags.contains(tag) }.count)").foregroundStyle(Linear.silver) }
                        }
                        if tasks.flatMap(\.tags).isEmpty { Text("No tags yet").foregroundStyle(Linear.silver) }
                    }.padding(16)
                }
                FloatingPanel(title: "Open tasks by quadrant") {
                    VStack(spacing: 12) {
                        ForEach(0..<4) { value in
                            HStack {
                                Text(["Urgent · important", "Important", "Urgent", "Neither"][value]); Spacer()
                                Text("\(tasks.filter { task in task.isActive && task.stage != .done && (task.urgency() > 0 ? (task.importance > 0 ? 0 : 2) : (task.importance > 0 ? 1 : 3)) == value }.count)")
                            }
                        }
                    }.padding(16)
                }
            }
            FloatingPanel(title: "Completion heatmap") {
                HStack(spacing: 8) {
                    ForEach(days) { day in
                        VStack { RoundedRectangle(cornerRadius: 5).fill(Linear.indigo.opacity(day.done == 0 ? 0.08 : min(1, 0.2 + Double(day.done) * 0.15))).frame(height: 26); Text(day.id.formatted(.dateTime.day())).font(Typo.sn(11)) }.help("\(day.id.formatted(date: .abbreviated, time: .omitted)): \(day.done) done")
                    }
                }.padding(16)
            }
            WordsView(model: model)
        }
    }
    private func metric(_ title: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 8) { Text(title).font(Typo.sn(12)).foregroundStyle(Linear.silver); Text(value).font(Typo.sn(24, .medium)).monospacedDigit() }.frame(maxWidth: .infinity, alignment: .leading).padding(16).modifier(Surface())
    }
    private var onTime: String {
        let dated = done.filter { $0.due != nil && $0.finishedAt != nil }
        guard !dated.isEmpty else { return "—" }
        return "\(dated.filter { LineTasks.dateKey($0.finishedAt!) <= $0.due! }.count * 100 / dated.count)%"
    }
    private var timeToDone: String {
        let times = done.compactMap { task in task.finishedAt.map { max(0, $0.timeIntervalSince(task.recordedAt)) } }
        return times.isEmpty ? "—" : "\(Int(times.reduce(0, +) / Double(times.count) / 3600))h"
    }
    private var overdueAge: String {
        let oldest = tasks.filter { $0.isActive && $0.urgency() == 3 }.compactMap { $0.due.flatMap(LineTasks.date(fromKey:)) }.min()
        return oldest.map { "\(max(0, Calendar.current.dateComponents([.day], from: $0, to: .now).day ?? 0))d" } ?? "0d"
    }

}
