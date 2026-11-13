import SwiftUI
import BtdKit

/// Shows intentional work beside the captured activity for the same interval, never as an additive total.
struct ProjectWorkTimeline: View {
    @Bindable var timer: ProjectTimerModel
    let projects: [BtdProject]
    let date: Date
    let day: ScreenDay
    @State private var editing: ProjectTimerSession?
    private var bounds: DateInterval {
        var calendar = Calendar.current
        if let name = day.timeZone, let zone = TimeZone(identifier: name) { calendar.timeZone = zone }
        if let start = day.dayStart, let end = day.dayEnd { return DateInterval(start: Date(timeIntervalSince1970: start), end: Date(timeIntervalSince1970: end)) }
        return calendar.dateInterval(of: .day, for: date) ?? DateInterval(start: date, duration: 86400)
    }
    private var visible: [ProjectTimerSession] {
        timer.allSessions.filter { session in session.segments.contains { interval in
            interval.start < bounds.end && (interval.end ?? timer.serverDate()) > bounds.start
        } }.sorted { $0.startedAt < $1.startedAt }
    }
    var body: some View {
        FloatingPanel(title: "Project time", count: visible.count, trailing: {
            Text("Separate from screen time").font(Typo.sn(11)).foregroundStyle(Linear.silver)
        }) {
            if visible.isEmpty {
                Text("No timer sessions cached for this day.").font(Typo.sn(12)).foregroundStyle(Linear.silver).padding(16)
            } else {
                VStack(spacing: 0) {
                    ForEach(visible) { session in
                        let work = clipped(session)
                        let screen = work.reduce(0.0) { result, interval in
                            result + (day.breakdown(from: interval.start.timeIntervalSince1970, to: (interval.end ?? interval.start).timeIntervalSince1970)?.total ?? 0)
                        }
                        let elapsed = work.reduce(0.0) { $0 + ($1.end ?? $1.start).timeIntervalSince($1.start) }
                        HStack(spacing: 12) {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(session.label(projects.first { ProjectAttribution.key($0.tag) == ProjectAttribution.key(session.project ?? "") })).lineLimit(1)
                                Text("\(ScreenPalette.clock(max(session.startedAt, bounds.start).timeIntervalSince1970, zone: day.timeZone))–\(ScreenPalette.clock(min(session.endedAt ?? timer.serverDate(), bounds.end).timeIntervalSince1970, zone: day.timeZone))")
                                    .font(Typo.sn(11)).foregroundStyle(Linear.silver)
                            }
                            Spacer()
                            VStack(alignment: .trailing, spacing: 4) {
                                Text("\(ScreenPalette.duration(elapsed)) task time").monospacedDigit()
                                Text("\(ScreenPalette.duration(screen)) screen activity in these intervals").font(Typo.sn(11)).foregroundStyle(Linear.silver)
                            }
                            if session.status == .stopped {
                                Button { editing = session } label: { Image(systemName: "pencil") }.buttonStyle(.plain).accessibilityLabel("Edit session for \(session.label())")
                            }
                        }.padding(16)
                        GlassHairline()
                    }
                }
            }
        }
        .sheet(item: $editing) { session in ProjectSessionEditor(timer: timer, session: session, projects: projects.filter { $0.archivedOn == nil }, day: day) }
    }
    private func clipped(_ session: ProjectTimerSession) -> [ProjectTimerSegment] {
        let closed = session.segments.reduce(0.0) { $0 + max(0, ($1.end ?? $1.start).timeIntervalSince($1.start)) }
        let openDuration = max(0, timer.elapsed(for: session) - closed)
        return session.segments.compactMap { interval in
            let start = max(bounds.start, interval.start)
            let end = min(bounds.end, interval.end ?? interval.start.addingTimeInterval(openDuration))
            return end > start ? .init(start: start, end: end) : nil
        }
    }
}

private extension ProjectTimerModel {
    func serverDate() -> Date { Date.now.addingTimeInterval(serverOffset) }
}
