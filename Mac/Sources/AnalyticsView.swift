import SwiftUI
import Charts
import BtdKit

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
        VStack(alignment: .leading, spacing: 18) {
            Text("Task snapshots and synced completion events").font(Typo.sn(11)).foregroundStyle(Linear.silver)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 4), spacing: 12) {
                metric("Completion", "\(tasks.isEmpty ? 0 : done.count * 100 / tasks.count)%")
                metric("On time", onTime)
                metric("Time to done", timeToDone)
                metric("Oldest overdue", overdueAge)
            }
            FloatingPanel(title: "Created and done · 14 days") {
                Chart(days) { day in
                    BarMark(x: .value("Day", day.id, unit: .day), y: .value("Tasks", day.created)).foregroundStyle(Linear.silver.opacity(0.55)).position(by: .value("Type", "Created"))
                    BarMark(x: .value("Day", day.id, unit: .day), y: .value("Tasks", day.done)).foregroundStyle(Linear.indigo).position(by: .value("Type", "Done"))
                }.chartForegroundStyleScale(["Created": Linear.silver, "Done": Linear.indigo]).frame(height: 210).padding(20)
            }
            HStack(alignment: .top, spacing: 18) {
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
        VStack(alignment: .leading, spacing: 8) { Text(title).font(Typo.sn(12)).foregroundStyle(Linear.silver); Text(value).font(Typo.sn(24, .medium)).monospacedDigit() }.frame(maxWidth: .infinity, alignment: .leading).padding(16).modifier(FloatingGlass())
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
