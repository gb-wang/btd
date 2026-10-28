import SwiftUI
import BtdKit

struct DashboardView: View {
    @Bindable var model: AppModel
    @State private var panel = "Due"
    @State private var figureFilter: String?
    @State private var expanded = false
    private var shown: [BtdTask] {
        let tasks = model.filtered.filter(\.isActive)
        if let figureFilter {
            switch figureFilter {
            case "Overdue": return tasks.filter { $0.urgency() == 3 }
            case "Due today": return tasks.filter { $0.urgency() == 2 }
            case "Doing": return tasks.filter { $0.stage == .doing }
            case "Done this week":
                let start = Calendar.current.dateInterval(of: .weekOfYear, for: .now)?.start ?? .now
                return tasks.filter { $0.stage == .done && ($0.finishedAt ?? .distantPast) >= start }
            default: break
            }
        }
        switch panel {
        case "Doing": return tasks.filter { $0.stage == .doing }
        case "Done": return tasks.filter { $0.stage == .done }
        case "All": return tasks.filter { $0.stage != .done }
        default: return tasks.filter { $0.urgency() >= 2 }
        }
    }
    var body: some View {
        VStack(spacing: 18) {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(minimum: 130), spacing: 12), count: 5), spacing: 12) {
                figure("Overdue", value: "\(model.active.filter { $0.urgency() == 3 }.count)", detail: "Needs attention", color: Priority.urgency(3))
                figure("Due today", value: "\(model.active.filter { $0.urgency() == 2 }.count)", detail: Date.now.formatted(.dateTime.weekday(.wide)))
                figure("Doing", value: "\(model.active.filter { $0.stage == .doing }.count)", detail: "In progress")
                figure("Done this week", value: "\(doneThisWeek)", detail: "Tasks completed")
                figure("Screen time", value: "\(Int(model.screenTime?.todaySeconds ?? 0)/3600)h \(Int(model.screenTime?.todaySeconds ?? 0)%3600/60)m", detail: model.screenTime?.enabled == true ? "Recording on this Mac" : "Recording is off")
            }
            CaptureView(model: model)
            HStack(alignment: .top, spacing: 18) {
                FloatingPanel(title: figureFilter ?? "My tasks", count: shown.count, trailing: {
                    Picker("Tasks", selection: Binding(get: { panel }, set: { panel = $0; figureFilter = nil; expanded = false })) { ForEach(["Due", "Doing", "All", "Done"], id: \.self) { Text($0) } }.pickerStyle(.segmented).labelsHidden().frame(width: 240)
                }) {
                    if shown.isEmpty { EmptyTasks().frame(minHeight: 200) }
                    else { LazyVStack(spacing: 0) { ForEach(expanded ? shown : Array(shown.prefix(20))) { task in TaskRow(model: model, task: task); Divider().opacity(0.25) } } }
                    if !expanded && shown.count > 20 { Button("Show all \(shown.count) tasks") { expanded = true }.padding(12) }
                }
                VStack(spacing: 18) {
                    PomodoroView(model: model)
                    FloatingPanel(title: "Today’s screen time") {
                        VStack(alignment: .leading, spacing: 8) {
                            Text(model.screenTime?.enabled == true ? "Recording on this Mac" : "Recording is off").font(Typo.sn(12, .medium))
                            Text("Manage recording in Settings. Open Screen time for the full day.").foregroundStyle(Linear.silver).font(Typo.sn(11))
                        }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
                    }
                }.frame(width: 290)
            }
        }
    }
    private var doneThisWeek: Int {
        let start = Calendar.current.dateInterval(of: .weekOfYear, for: .now)?.start ?? .now
        return model.tasks.filter { $0.deletedAt == nil && $0.stage == .done && ($0.finishedAt ?? .distantPast) >= start }.count
    }
    private func figure(_ title: String, value: String, detail: String, color: Color? = nil) -> some View {
        Button { if title == "Screen time" { model.page = .screenTime } else { figureFilter = title; expanded = false } } label: {
            VStack(alignment: .leading, spacing: 8) {
                Text(title).font(Typo.sn(12, .medium)).foregroundStyle(Linear.silver)
                Text(value).font(Typo.sn(24, .semibold)).monospacedDigit().foregroundStyle(color ?? Linear.ink)
                Text(detail).font(Typo.sn(11)).foregroundStyle(Linear.quiet)
            }.frame(maxWidth: .infinity, alignment: .leading).padding(16).modifier(FloatingGlass())
        }.buttonStyle(.plain)
    }
}

struct PomodoroView: View {
    @Bindable var model: AppModel
    var compact = false
    private var buttonTitle: String { model.clock.completed ? "Next session" : model.clock.running ? "Pause" : "Start" }
    var body: some View {
        VStack(spacing: compact ? 8 : 14) {
            HStack { Label("Pomodoro", systemImage: "timer").font(Typo.sn(12, .medium)); Spacer(); if compact { Text(model.clock.phase.rawValue).font(Typo.sn(11)).foregroundStyle(Linear.silver) } }
            if !compact {
                Picker("Mode", selection: Binding(get: { model.clock.phase }, set: { model.clock.select($0); model.persistClock() })) {
                    ForEach(PomodoroClock.Phase.allCases) { Text($0.rawValue).tag($0) }
                }.pickerStyle(.segmented).labelsHidden()
            }
            HStack {
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    Text(model.clock.display(at: context.date)).font(Typo.sn(compact ? 24 : 32, .medium)).monospacedDigit().accessibilityIdentifier("pomodoroTime")
                }
                if compact { Spacer() }
                Button(action: toggle) {
                    if compact { Image(systemName: model.clock.running ? "pause.fill" : "play.fill") }
                    else { Text(buttonTitle) }
                }.buttonStyle(.glassProminent).tint(Linear.indigo).accessibilityLabel("\(buttonTitle) timer")
                if !compact {
                    Button { model.clock.reset(); model.persistClock() } label: { Image(systemName: "arrow.counterclockwise") }.buttonStyle(.glass).accessibilityLabel("Reset timer")
                }
            }
            if !compact { Text("\(model.clock.focusSessions) focus sessions completed").font(Typo.sn(11)).foregroundStyle(Linear.silver) }
        }.padding(16).modifier(FloatingGlass(airy: compact))
    }
    private func toggle() {
        if model.clock.completed { model.clock.startNext(at: .now) } else { model.clock.toggle(at: .now) }
        model.persistClock()
    }
}
