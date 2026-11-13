import SwiftUI
import BtdKit

/// Edits a stopped session on a timeline: drag an interval's edges or body, drag across empty
/// time to add one, click to select. Recorded screen activity is drawn behind for reference.
/// Other sessions' intervals and the present are walls: work time never overlaps another session.
struct ProjectSessionEditor: View {
    typealias Save = ([ProjectTimerSegment], _ project: String?) async -> Bool
    @Bindable var timer: ProjectTimerModel
    let session: ProjectTimerSession
    /// Open projects the session may be moved to.
    let projects: [BtdProject]
    var day: ScreenDay? = nil
    /// Replaces the server edit, for the synthetic demo.
    var save: Save? = nil
    @Environment(\.dismiss) private var dismiss
    @State private var segments: [ProjectTimerSegment]
    @State private var project: String
    @State private var selected: Int?
    @State private var drag: Drag?
    @State private var hover: Date?
    @State private var deleting = false
    /// Rebuilds the time fields after a clamped edit, which they would otherwise keep showing.
    @State private var fieldRevision = 0
    private let range: DateInterval
    private let blockers: [Blocker]

    private enum Handle { case start, end, move, create }
    private struct Drag { var index: Int?; var handle: Handle; var origin: ProjectTimerSegment?; var anchor: Date; var low: Date; var high: Date; var moved = false }
    private struct Blocker: Identifiable { let id: String; let start: Date; let end: Date; let title: String }

    /// `others` defaults to every cached session of the account.
    init(timer: ProjectTimerModel, session: ProjectTimerSession, projects: [BtdProject], day: ScreenDay? = nil,
         others: [ProjectTimerSession]? = nil, save: Save? = nil) {
        self.timer = timer; self.session = session; self.projects = projects; self.day = day; self.save = save
        let now = Date.now.addingTimeInterval(timer.serverOffset)
        blockers = (others ?? timer.allSessions).filter { $0.id != session.id }.flatMap { other in
            other.segments.enumerated().compactMap { index, segment in
                let end = segment.end ?? now
                guard end > segment.start else { return nil }
                let title = other.label(projects.first { ProjectAttribution.key($0.tag) == ProjectAttribution.key(other.project ?? "") })
                return Blocker(id: "\(other.id)-\(index)", start: segment.start, end: end, title: title)
            }
        }
        let closed = session.segments.map { ProjectTimerSegment(start: $0.start, end: $0.end ?? session.endedAt ?? session.lastHeartbeatAt) }
        _segments = State(initialValue: closed)
        _project = State(initialValue: session.project ?? "")
        _selected = State(initialValue: closed.isEmpty ? nil : closed.count - 1)
        let quarter = 900.0
        let first = closed.map(\.start).min() ?? session.startedAt, last = closed.compactMap(\.end).max() ?? first
        // Room to grow either side; walls stop an interval long before the edge.
        let start = floor((first.timeIntervalSince1970 - 2700) / quarter) * quarter
        let end = max(start + 3600, ceil((last.timeIntervalSince1970 + 2700) / quarter) * quarter)
        range = DateInterval(start: Date(timeIntervalSince1970: start), end: Date(timeIntervalSince1970: end))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text("Edit recorded time").font(Typo.sn(18, .semibold))
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction).buttonStyle(.glass)
            }
            if let error = timer.error { Text(error).foregroundStyle(.orange).textSelection(.enabled) }
            if !session.title.isEmpty { Text(session.title).font(Typo.sn(13, .medium)).lineLimit(2) }
            Picker("Project", selection: $project) {
                // A session keeps showing its own project even when that one is archived, removed or was never set.
                if !projects.contains(where: { ProjectAttribution.key($0.tag) == ProjectAttribution.key(session.project ?? "") }) {
                    Text(session.project.map { "#\($0) (not an open project)" } ?? "No project").tag(session.project ?? "")
                }
                ForEach(projects, id: \.tag) { value in Text(value.title).tag(value.tag) }
            }
            HStack {
                Text("\(segments.count) \(segments.count == 1 ? "interval" : "intervals") · \(ScreenPalette.duration(total)) tracked")
                    .font(Typo.sn(13, .medium))
                Spacer()
                Text(hoverText).font(Typo.sn(11)).foregroundStyle(Linear.silver).monospacedDigit()
            }
            lane.frame(height: 104)
            selection
            Divider()
            HStack {
                Button("Delete session", role: .destructive) { deleting = true }.buttonStyle(.glass).disabled(save != nil || !timer.online || timer.busy)
                if let selected, selected > 0 {
                    Button("Split before this interval") {
                        Task { if await timer.split(session: session, at: segments[selected].start) { dismiss() } }
                    }.buttonStyle(.glass).disabled(save != nil || !timer.online || timer.busy || isDirty)
                        .help(isDirty ? "Save your changes before splitting." : "Moves this and later intervals into a new session.")
                }
                Spacer()
                if save == nil && !timer.online {
                    Text("Saving needs a connection to your server.").font(Typo.sn(11)).foregroundStyle(Linear.silver)
                }
                Button("Save") {
                    Task {
                        let task = project == (session.project ?? "") ? nil : project
                        if let save {
                            if await save(segments, task) { dismiss() }
                        } else if await timer.edit(session: session, project: task, segments: segments) {
                            if timer.recoverySession?.id == session.id { timer.clearRecovery() }
                            dismiss()
                        }
                    }
                }.buttonStyle(.glassProminent).keyboardShortcut(.defaultAction)
                    .disabled(!valid || !isDirty || (save == nil && (!timer.online || timer.busy)))
            }
        }
        .padding(24).frame(width: 680).font(Typo.sn(13)).foregroundStyle(Linear.ink).tint(Linear.indigo).background { Ground() }
        .onDeleteCommand { removeSelected() }
        .confirmationDialog("Delete this recorded session?", isPresented: $deleting, titleVisibility: .visible) {
            Button("Delete session", role: .destructive) { Task { if await timer.delete(session: session) { dismiss() } } }
        }
    }

    // MARK: lane

    private var lane: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            ZStack(alignment: .topLeading) {
                ForEach(ticks, id: \.self) { tick in
                    let x = position(tick, width)
                    Rectangle().fill(.white.opacity(Calendar.current.component(.minute, from: tick) == 0 ? 0.14 : 0.05)).frame(width: 1, height: 84).offset(x: x, y: 20)
                    if Calendar.current.component(.minute, from: tick) == 0 {
                        Text(clock(tick)).font(Typo.sn(10)).foregroundStyle(Linear.quiet).fixedSize().offset(x: x + 3, y: 0)
                    }
                }
                if let day {
                    Canvas { context, size in
                        for span in day.spans where span.end > range.start.timeIntervalSince1970 && span.start < range.end.timeIntervalSince1970 {
                            let x = position(Date(timeIntervalSince1970: span.start), size.width), end = position(Date(timeIntervalSince1970: span.end), size.width)
                            context.fill(Path(CGRect(x: x, y: 0, width: max(1, end - x), height: 10)), with: .color(ScreenPalette.color(ScreenClassifier.category(span)).opacity(0.8)))
                        }
                    }.frame(height: 10).offset(y: 22).help("Recorded screen activity")
                }
                ForEach(blockers.filter { $0.end > range.start && $0.start < range.end }) { blocker in
                    let x = max(0, position(blocker.start, width)), end = min(width, position(blocker.end, width))
                    RoundedRectangle(cornerRadius: 6).fill(.white.opacity(0.05))
                        .overlay { RoundedRectangle(cornerRadius: 6).strokeBorder(.white.opacity(0.18), style: StrokeStyle(lineWidth: 1, dash: [3, 3])) }
                        .overlay(alignment: .leading) {
                            Text(blocker.title).font(Typo.sn(10)).foregroundStyle(Linear.quiet).lineLimit(1).padding(.horizontal, 6)
                        }
                        .clipped()
                        .frame(width: max(2, end - x), height: 40).offset(x: x, y: 44)
                        .accessibilityElement().accessibilityLabel("\(blocker.title), already recorded, \(clock(blocker.start)) to \(clock(blocker.end))")
                }
                ForEach(segments.indices, id: \.self) { index in
                    let segment = segments[index], x = position(segment.start, width)
                    let barWidth = max(4, position(segment.end ?? segment.start, width) - x)
                    let isSelected = selected == index
                    RoundedRectangle(cornerRadius: 6).fill(Linear.indigo.opacity(isSelected ? 0.75 : 0.5))
                        .overlay { RoundedRectangle(cornerRadius: 6).strokeBorder(isSelected ? Linear.ink.opacity(0.9) : Linear.indigo) }
                        .overlay(alignment: .leading) { handle.opacity(isSelected ? 1 : 0) }
                        .overlay(alignment: .trailing) { handle.opacity(isSelected ? 1 : 0) }
                        .overlay {
                            if barWidth > 70 {
                                Text(ScreenPalette.duration((segment.end ?? segment.start).timeIntervalSince(segment.start))).font(Typo.sn(11, .medium)).monospacedDigit()
                            }
                        }
                        .frame(width: barWidth, height: 40).offset(x: x, y: 44)
                        .accessibilityElement().accessibilityLabel("Interval \(index + 1), \(clock(segment.start)) to \(clock(segment.end ?? segment.start))")
                        .accessibilityAddTraits(isSelected ? .isSelected : [])
                }
            }
            .frame(width: width, height: 104, alignment: .topLeading)
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0).onChanged { value in changed(value, width) }.onEnded { value in ended(value, width) })
            .onContinuousHover { phase in
                if case .active(let point) = phase { hover = time(point.x, width) } else { hover = nil }
            }
        }
        .padding(.vertical, 4).padding(.horizontal, 8)
        .background(Linear.panel, in: RoundedRectangle(cornerRadius: 10))
        .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Linear.hairline) }
    }
    private var handle: some View { Capsule().fill(Linear.ink).frame(width: 3, height: 18).padding(.horizontal, 3) }

    @ViewBuilder private var selection: some View {
        if let selected, segments.indices.contains(selected) {
            HStack(spacing: 12) {
                Text("Interval \(selected + 1)").font(Typo.sn(12, .medium))
                DatePicker("Start", selection: Binding(get: { segments[selected].start }, set: { set(selected, start: $0) }), displayedComponents: .hourAndMinute)
                    .labelsHidden()
                Text("to").foregroundStyle(Linear.silver)
                DatePicker("End", selection: Binding(get: { segments[selected].end ?? segments[selected].start }, set: { set(selected, end: $0) }), displayedComponents: .hourAndMinute)
                    .labelsHidden()
                Spacer()
                Button("Remove interval", role: .destructive) { removeSelected() }.buttonStyle(.plain).disabled(segments.count < 2)
            }.font(Typo.sn(12)).id(fieldRevision)
        } else {
            Text("Drag across empty time to add an interval. Drag an interval's edges to adjust it.").font(Typo.sn(11)).foregroundStyle(Linear.silver)
        }
    }

    // MARK: geometry and edits

    private var ticks: [Date] {
        stride(from: range.start.timeIntervalSince1970, through: range.end.timeIntervalSince1970, by: 900).map { Date(timeIntervalSince1970: $0) }
    }
    private func position(_ date: Date, _ width: CGFloat) -> CGFloat {
        CGFloat(date.timeIntervalSince(range.start) / range.duration) * width
    }
    private func time(_ x: CGFloat, _ width: CGFloat) -> Date {
        let raw = range.start.addingTimeInterval(Double(min(max(0, x), width) / max(1, width)) * range.duration)
        return Date(timeIntervalSince1970: (raw.timeIntervalSince1970 / 60).rounded() * 60)
    }
    private var latest: Date { min(range.end, Date.now.addingTimeInterval(timer.serverOffset)) }
    /// The free time around `interval`: this session's neighbours, other sessions and the present.
    private func limits(_ index: Int?, around interval: ProjectTimerSegment) -> (low: Date, high: Date) {
        let start = interval.start, end = interval.end ?? interval.start
        var low = range.start, high = latest
        for (other, segment) in segments.enumerated() where other != index {
            if let segmentEnd = segment.end, segmentEnd <= start { low = max(low, segmentEnd) }
            if segment.start >= end { high = min(high, segment.start) }
        }
        for blocker in blockers {
            if blocker.end <= start { low = max(low, blocker.end) }
            if blocker.start >= end { high = min(high, blocker.start) }
        }
        return (low, high)
    }
    private func blocked(_ date: Date) -> Blocker? { blockers.first { $0.start <= date && date < $0.end } }
    private var hoverText: String {
        guard let hover else { return "Breaks are not counted · other sessions' time is a wall" }
        if let blocker = blocked(hover) { return "\(clock(hover)) · \(blocker.title) already has this time" }
        return clock(hover)
    }

    private func changed(_ value: DragGesture.Value, _ width: CGFloat) {
        let at = time(value.location.x, width)
        if drag == nil {
            let start = time(value.startLocation.x, width), edge = Double(8 / max(1, width)) * range.duration
            if let index = segments.firstIndex(where: { abs($0.start.timeIntervalSince(start)) <= edge }) {
                let origin = segments[index]
                drag = Drag(index: index, handle: .start, origin: origin, anchor: start,
                            low: limits(index, around: origin).low, high: (origin.end ?? origin.start).addingTimeInterval(-60))
            } else if let index = segments.firstIndex(where: { abs(($0.end ?? $0.start).timeIntervalSince(start)) <= edge }) {
                let origin = segments[index]
                drag = Drag(index: index, handle: .end, origin: origin, anchor: start,
                            low: origin.start.addingTimeInterval(60), high: limits(index, around: origin).high)
            } else if let index = segments.firstIndex(where: { $0.start <= start && start <= ($0.end ?? $0.start) }) {
                let origin = segments[index], bounds = limits(index, around: origin)
                drag = Drag(index: index, handle: .move, origin: origin, anchor: start, low: bounds.low, high: bounds.high)
            } else if blocked(start) == nil {
                let bounds = limits(nil, around: .init(start: start, end: start))
                drag = Drag(index: nil, handle: .create, origin: nil, anchor: start, low: bounds.low, high: bounds.high)
            } else { return } // Another task's time cannot be claimed here.
        }
        guard var state = drag, abs(value.translation.width) > 3 || state.moved else { return }
        state.moved = true
        switch state.handle {
        case .start: if let index = state.index { segments[index].start = min(max(state.low, at), state.high); selected = index }
        case .end: if let index = state.index { segments[index].end = max(min(state.high, at), state.low); selected = index }
        case .move:
            guard let index = state.index, let origin = state.origin, let end = origin.end else { break }
            let length = end.timeIntervalSince(origin.start)
            let low = state.low.timeIntervalSince1970, high = state.high.timeIntervalSince1970 - length
            let start = min(max(low, origin.start.timeIntervalSince1970 + at.timeIntervalSince(state.anchor)), max(low, high))
            segments[index] = .init(start: Date(timeIntervalSince1970: start), end: Date(timeIntervalSince1970: start + length))
            selected = index
        case .create:
            if state.index == nil {
                // Insert into the gap containing the anchor, never overlapping a neighbour.
                guard state.high.timeIntervalSince(state.low) >= 60 else { drag = nil; return }
                let index = segments.firstIndex { $0.start > state.anchor } ?? segments.count
                segments.insert(.init(start: state.anchor, end: min(state.high, state.anchor.addingTimeInterval(60))), at: index)
                state.index = index
            }
            if let index = state.index {
                let a = min(max(state.low, min(state.anchor, at)), state.high), b = min(max(state.low, max(state.anchor, at)), state.high)
                segments[index] = .init(start: min(a, b.addingTimeInterval(-60)), end: max(b, a.addingTimeInterval(60)))
                selected = index
            }
        }
        drag = state
    }
    private func ended(_ value: DragGesture.Value, _ width: CGFloat) {
        defer { drag = nil }
        guard let state = drag, !state.moved else { return }
        // A click selects the interval under the pointer, or clears the selection.
        let at = time(value.location.x, width)
        selected = segments.firstIndex { $0.start <= at && at <= ($0.end ?? $0.start) }
    }
    private func set(_ index: Int, start: Date? = nil, end: Date? = nil) {
        guard segments.indices.contains(index), let current = segments[index].end else { return }
        let bounds = limits(index, around: segments[index])
        if let start { segments[index].start = min(max(bounds.low, start), current.addingTimeInterval(-60)) }
        if let end { segments[index].end = max(min(bounds.high, end), segments[index].start.addingTimeInterval(60)) }
        if segments[index].start != start ?? segments[index].start || segments[index].end != end ?? segments[index].end { fieldRevision += 1 }
    }
    private func removeSelected() {
        guard let index = selected, segments.count > 1, segments.indices.contains(index) else { return }
        segments.remove(at: index)
        selected = segments.isEmpty ? nil : min(index, segments.count - 1)
    }

    private var total: TimeInterval { segments.reduce(0) { $0 + max(0, ($1.end ?? $1.start).timeIntervalSince($1.start)) } }
    private var isDirty: Bool { segments != session.segments || project != (session.project ?? "") }
    private var valid: Bool {
        guard !segments.isEmpty else { return false }
        let now = Date.now.addingTimeInterval(timer.serverOffset)
        for (index, segment) in segments.enumerated() {
            guard let end = segment.end, end > segment.start, end <= now else { return false }
            if index > 0, let previous = segments[index - 1].end, segment.start < previous { return false }
            if blockers.contains(where: { $0.start < end && segment.start < $0.end }) { return false }
        }
        return true
    }
    private func clock(_ date: Date) -> String { ScreenPalette.clock(date.timeIntervalSince1970, zone: day?.timeZone) }
}
