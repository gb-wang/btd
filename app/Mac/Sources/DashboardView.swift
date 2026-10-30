import SwiftUI
import BtdKit

struct DashboardView: View {
    @Bindable var model: AppModel
    @State private var figureFilter: String?
    var body: some View {
        VStack(spacing: 18) {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(minimum: 130), spacing: 12), count: 5), spacing: 12) {
                figure("Overdue", value: "\(model.filtered.filter { $0.isActive && $0.urgency() == 3 }.count)", detail: "Needs attention", color: Priority.urgency(3))
                figure("Due today", value: "\(model.filtered.filter { $0.isActive && $0.urgency() == 2 }.count)", detail: Date.now.formatted(.dateTime.weekday(.wide)))
                figure("Doing", value: "\(model.filtered.filter { $0.isActive && $0.stage == .doing }.count)", detail: "In progress")
                figure("Done this week", value: "\(doneThisWeek)", detail: "Tasks completed")
                figure("Screen time", value: "\(Int(model.screenTime?.todaySeconds ?? 0)/3600)h \(Int(model.screenTime?.todaySeconds ?? 0)%3600/60)m", detail: model.screenTime?.enabled == true ? "Recording on this Mac" : "Recording is off")
            }
            CaptureView(model: model)
            HStack(alignment: .top, spacing: 18) {
                TimelineView(.periodic(from: .now, by: 60)) { context in
                    DashboardTasks(model: model, figureFilter: $figureFilter, now: context.date)
                }
                VStack(spacing: 18) {
                    ProjectTimerView(model: model)
                    todayScreenTime
                }.frame(width: 290)
            }
        }
    }
    private var todayScreenTime: some View {
        FloatingPanel(title: "Today’s screen time") {
            VStack(alignment: .leading, spacing: 12) {
                let summary = model.screenTime?.today?.summary
                Text(ScreenPalette.duration(summary?.total ?? model.screenTime?.todaySeconds ?? 0))
                    .font(Typo.sn(24, .semibold)).monospacedDigit()
                    .accessibilityElement(children: .ignore).accessibilityLabel("Today’s recorded time")
                    .accessibilityValue(ScreenPalette.duration(summary?.total ?? model.screenTime?.todaySeconds ?? 0))
                    .accessibilityIdentifier("dashboard.screenTotal")
                if let summary, summary.total > 0 {
                    GeometryReader { geometry in
                        HStack(spacing: 2) {
                            ForEach(ScreenPalette.keys(summary.categories), id: \.self) { category in
                                RoundedRectangle(cornerRadius: 2).fill(ScreenPalette.color(category))
                                    .frame(width: max(0, (geometry.size.width - CGFloat(max(0, summary.categories.count - 1) * 2)) * (summary.categories[category] ?? 0) / summary.total))
                            }
                        }
                    }.frame(height: 8).accessibilityLabel("Today’s activity by category")
                    ForEach(Array(summary.apps.prefix(3))) { app in
                        HStack(spacing: 8) {
                            Circle().fill(ScreenPalette.color(app.category)).frame(width: 6, height: 6)
                            Text(app.label).lineLimit(1)
                            Spacer(minLength: 4)
                            Text(ScreenPalette.duration(app.seconds)).foregroundStyle(Linear.silver).monospacedDigit()
                        }.font(Typo.sn(12))
                            .accessibilityElement(children: .ignore).accessibilityLabel(app.label)
                            .accessibilityValue(ScreenPalette.duration(app.seconds))
                            .accessibilityIdentifier("dashboard.screenApp.\(app.bundleId)")
                    }
                } else {
                    Text(model.screenTime?.enabled == true ? "Recorded activity will appear here as you use your Mac." : "Turn on recording in Settings to see your activity.")
                        .font(Typo.sn(11)).foregroundStyle(Linear.silver)
                }
                HStack {
                    Text(model.screenTime?.enabled == true ? "Recording on this Mac" : "Recording is off").foregroundStyle(Linear.quiet).font(Typo.sn(11))
                    Spacer()
                    Button("Open") { model.page = .screenTime }.buttonStyle(.plain).accessibilityLabel("Open today’s screen time")
                }
            }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
        }.accessibilityElement(children: .contain).accessibilityIdentifier("dashboard.screenTime")
    }
    private var doneThisWeek: Int {
        let start = Calendar.current.dateInterval(of: .weekOfYear, for: .now)?.start ?? .now
        return model.filtered.filter { $0.deletedAt == nil && $0.stage == .done && ($0.finishedAt ?? .distantPast) >= start }.count
    }
    private func figure(_ title: String, value: String, detail: String, color: Color? = nil) -> some View {
        Button { if title == "Screen time" { model.page = .screenTime } else { figureFilter = title } } label: {
            VStack(alignment: .leading, spacing: 8) {
                Text(title).font(Typo.sn(12, .medium)).foregroundStyle(Linear.silver)
                Text(value).font(Typo.sn(24, .semibold)).monospacedDigit().foregroundStyle(color ?? Linear.ink)
                Text(detail).font(Typo.sn(11)).foregroundStyle(Linear.quiet)
            }.frame(maxWidth: .infinity, alignment: .leading).padding(16).modifier(Surface())
        }.buttonStyle(.plain).accessibilityIdentifier("dashboard.figure.\(title)")
    }
}

struct ProjectTimerView: View {
    @Bindable var model: AppModel
    var compact = false
    var body: some View {
        VStack(alignment: .leading, spacing: compact ? 8 : 12) {
            HStack {
                Label("Project timer", systemImage: "timer").font(Typo.sn(12, .medium))
                Spacer()
                Button { model.timerPresented = true } label: { Image(systemName: "ellipsis") }
                    .buttonStyle(.plain).accessibilityLabel("Manage project timer")
            }
            if let active = model.projectTimer?.active {
                Text(active.taskTitle).font(Typo.sn(12)).lineLimit(compact ? 1 : 2)
                HStack {
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        Text(model.projectTimer?.display(at: context.date) ?? "00:00:00").font(Typo.sn(compact ? 24 : 32, .medium)).monospacedDigit()
                            .accessibilityIdentifier("projectTimer.time")
                    }
                    Spacer(minLength: 0)
                    Button("Open") { model.timerPresented = true }.buttonStyle(.glassProminent).tint(Linear.indigo)
                }
                Text(model.projectTimer?.online == true ? "Synced with server" : "Disconnected · end at last contact")
                    .font(Typo.sn(11)).foregroundStyle(Linear.silver)
            } else {
                if !compact { Text("Choose a task or name a new one.").font(Typo.sn(12)).foregroundStyle(Linear.silver) }
                HStack {
                    Text("00:00:00").font(Typo.sn(compact ? 24 : 32, .medium)).monospacedDigit()
                    Spacer(minLength: 0)
                    Button("Start") { model.timerPresented = true }.buttonStyle(.glassProminent).tint(Linear.indigo)
                }
                if !compact { Text("Server required · One timer across devices").font(Typo.sn(11)).foregroundStyle(Linear.silver) }
            }
        }.padding(16).modifier(FloatingGlass(airy: compact))
    }
}
