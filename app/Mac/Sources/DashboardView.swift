import SwiftUI
import BtdKit
import BtdUI

struct DashboardView: View {
    @Bindable var model: AppModel
    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { context in
            DashboardFeedLoader(model: model, now: context.date)
        }
    }
}

/// Ranks the feed here, so selecting a row or a tab never recomputes it.
private struct DashboardFeedLoader: View {
    @Bindable var model: AppModel
    let now: Date
    var body: some View {
        let source = model.filtered
        DashboardContent(model: model, source: source, now: now,
                         feed: DashboardFeed.make(source, openedAt: model.taskOpenedAt, at: max(now, .now)))
    }
}

private struct DashboardContent: View {
    @Bindable var model: AppModel
    let source: [BtdTask]
    let now: Date
    let feed: DashboardFeed.Result
    @State private var focused: BtdTask?
    @Environment(\.accessibilityReduceMotion) private var reduce

    private var liveFocus: BtdTask? {
        guard let focused else { return nil }
        return model.tasks.first { $0.id == focused.id && $0.isActive }
    }
    private var inspected: BtdTask? { liveFocus ?? feed.entries.first?.task }

    var body: some View {
        HStack(alignment: .top, spacing: 16) {
            VStack(spacing: 16) {
                CaptureView(model: model)
                DashboardTasks(model: model, source: source, feed: feed, now: now, selectedID: inspected?.id) { task in
                    withAnimation(reduce ? Motion.reduced : Motion.quick) { focused = task }
                }
            }
            VStack(spacing: 12) {
                inspector
                agendaPanel
                screenPanel
            }.frame(width: 300)
        }
    }

    private var inspector: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(liveFocus == nil ? "Next up" : "Selected").font(Typo.sn(12, .medium)).foregroundStyle(Linear.silver)
            if let task = inspected {
                VStack(alignment: .leading, spacing: 12) {
                    Text(task.title).font(Typo.sn(18, .semibold)).lineLimit(3)
                    HStack(spacing: 8) {
                        StageRing(stage: task.stage, urgency: task.urgency())
                        Text(task.stage.title)
                        ImportanceBars(level: task.importance)
                        if let due = task.due {
                            Text(LineTasks.dueLabel(due)).foregroundStyle(Priority.urgency(task.urgency()) ?? Linear.silver)
                        }
                    }.font(Typo.sn(12))
                    if !task.notes.isEmpty {
                        Text(task.notes).font(Typo.sn(12)).foregroundStyle(Linear.silver).lineLimit(4)
                    }
                    Button { model.timerPresented = true } label: {
                        Text(model.projectTimer?.active == nil ? "Start timer" : "Open timer").frame(maxWidth: .infinity)
                    }.buttonStyle(.glassProminent).tint(Linear.indigo).controlSize(.large)
                    HStack(spacing: 8) {
                        Button { withAnimation(Motion.curve(reduce: reduce)) { model.move(task, to: .done) } } label: {
                            Text("Mark done").foregroundStyle(Linear.ink).frame(maxWidth: .infinity)
                        }.disabled(task.stage == .done)
                        Button { model.selected = task } label: {
                            Text("Open").foregroundStyle(Linear.ink).frame(maxWidth: .infinity)
                        }.accessibilityIdentifier("dashboard.inspector.open")
                    }.buttonStyle(.glass).tint(.white.opacity(0.1)).controlSize(.large)
                }.id(task.id).transition(.opacity)
            } else {
                Text("Nothing waiting.").font(Typo.sn(12)).foregroundStyle(Linear.silver)
            }
        }.padding(16).frame(maxWidth: .infinity, alignment: .leading).modifier(FloatingGlass())
            .accessibilityElement(children: .contain).accessibilityIdentifier("dashboard.inspector")
    }

    private func railHeader(_ title: String, _ page: Page) -> some View {
        Button { withAnimation(Motion.curve(reduce: reduce)) { model.page = page } } label: {
            HStack {
                Text(title).font(Interfere.ui(13, .semibold)).foregroundStyle(Interfere.primary)
                Spacer()
                Image(systemName: "chevron.right").font(Interfere.ui(11, .semibold)).foregroundStyle(Interfere.tertiary)
            }.contentShape(Rectangle())
        }.buttonStyle(PressStyle()).accessibilityLabel("Open \(title.lowercased())")
    }

    private var agendaPanel: some View {
        let events = (model.calendar?.events ?? []).filter { $0.occurs(on: now) }
            .sorted { ($0.startDate ?? .distantPast) < ($1.startDate ?? .distantPast) }
        return VStack(alignment: .leading, spacing: 10) {
            railHeader("Today’s calendar", .calendar)
            if events.isEmpty {
                Text("Nothing scheduled").font(Interfere.ui(12)).foregroundStyle(Interfere.tertiary)
            }
            ForEach(events.prefix(4)) { event in
                HStack(spacing: 8) {
                    Circle().fill(CalendarStyle.color(model.calendar?.color(of: event) ?? "#8a8f98")).frame(width: 6, height: 6)
                    Text(event.title).foregroundStyle(Interfere.primary).lineLimit(1)
                    Spacer(minLength: 4)
                    Text(event.allDay ? "All day" : event.startDate?.formatted(date: .omitted, time: .shortened) ?? "")
                        .foregroundStyle(Interfere.secondary).monospacedDigit()
                }.font(Interfere.ui(12, .medium))
            }
        }.padding(12).frame(maxWidth: .infinity, alignment: .leading).modifier(TableSurface())
    }

    private var screenPanel: some View {
        let summary = model.screenTime?.today?.summary
        let total = ScreenPalette.duration(summary?.total ?? model.screenTime?.todaySeconds ?? 0)
        return VStack(alignment: .leading, spacing: 10) {
            railHeader("Today’s screen time", .screenTime)
            Text(total).font(Interfere.ui(20, .semibold)).monospacedDigit().foregroundStyle(Interfere.primary)
                .accessibilityElement(children: .ignore).accessibilityLabel("Today’s recorded time")
                .accessibilityValue(total).accessibilityIdentifier("dashboard.screenTotal")
            if let summary, summary.total > 0 {
                ForEach(Array(summary.apps.prefix(3))) { app in
                    HStack(spacing: 8) {
                        Circle().fill(ScreenPalette.color(app.category)).frame(width: 6, height: 6)
                        Text(app.label).foregroundStyle(Interfere.primary).lineLimit(1)
                        Spacer(minLength: 4)
                        Text(ScreenPalette.duration(app.seconds)).foregroundStyle(Interfere.secondary).monospacedDigit()
                    }.font(Interfere.ui(12, .medium))
                        .accessibilityElement(children: .ignore).accessibilityLabel(app.label)
                        .accessibilityValue(ScreenPalette.duration(app.seconds))
                        .accessibilityIdentifier("dashboard.screenApp.\(app.bundleId)")
                }
            } else {
                Text(model.screenTime?.enabled == true ? "Recorded activity will appear here as you use your Mac." : "Turn on recording in Settings to see your activity.")
                    .font(Interfere.ui(12)).foregroundStyle(Interfere.tertiary)
            }
        }.padding(12).frame(maxWidth: .infinity, alignment: .leading).modifier(TableSurface())
            .accessibilityElement(children: .contain).accessibilityIdentifier("dashboard.screenTime")
    }
}

/// The sidebar's timer. Idle it is a quiet way in, because the dashboard's inspector owns Start.
struct ProjectTimerView: View {
    @Bindable var model: AppModel
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        Group {
            if let active = model.projectTimer?.active {
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Label("Project timer", systemImage: "timer").font(Typo.sn(12, .medium))
                        Spacer()
                        Button { model.timerPresented = true } label: { Image(systemName: "ellipsis") }
                            .buttonStyle(.plain).accessibilityLabel("Manage project timer")
                    }
                    Text(active.taskTitle).font(Typo.sn(12)).lineLimit(1)
                    HStack {
                        TimelineView(.periodic(from: .now, by: 1)) { context in
                            Text(model.projectTimer?.display(at: context.date) ?? "00:00:00").font(Typo.sn(24, .medium)).monospacedDigit()
                                .accessibilityIdentifier("projectTimer.time")
                        }
                        Spacer(minLength: 0)
                        Button("Open") { model.timerPresented = true }.buttonStyle(.glassProminent).tint(Linear.indigo)
                    }
                    Text(model.projectTimer?.online == true ? "Synced with server" : "Disconnected · end at last contact")
                        .font(Typo.sn(11)).foregroundStyle(Linear.silver)
                }.padding(16).modifier(FloatingGlass(airy: true)).transition(.opacity)
            } else {
                Button { model.timerPresented = true } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "timer").foregroundStyle(Linear.silver)
                        Text("No timer running").font(Typo.sn(12, .medium)).foregroundStyle(Linear.silver)
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Linear.quiet)
                    }.padding(.horizontal, 12).frame(height: 40).contentShape(Rectangle())
                }.buttonStyle(PressStyle()).modifier(FloatingGlass(radius: 12, airy: true))
                    .accessibilityLabel("Manage project timer").accessibilityValue("No timer running")
                    .transition(.opacity)
            }
        }.animation(Motion.curve(reduce: reduce), value: model.projectTimer?.active == nil)
    }
}
