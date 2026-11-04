import SwiftUI
import Charts
import BtdKit

// Project mode of the Screen time page (docs/PROJECTS.md, Mac presentation):
// a summary with an Unassigned filter, an hour chart, a two-lane timeline and
// tabbed lists, each with an Assign menu.

/// One attributed day as the Mac draws it: the shared `ProjectDayLens` plus colors,
/// the projects model and the timer's sessions.
struct ProjectLens {
    let day: ScreenDay
    let core: ProjectDayLens
    let projects: ProjectsModel
    let sessions: [ProjectTimerSession]
    init(day: ScreenDay, attribution: DayAttribution, projects: ProjectsModel, tasks: [BtdTask], sessions: [ProjectTimerSession]) {
        self.day = day; self.projects = projects; self.sessions = sessions
        core = ProjectDayLens(day: day, attribution: attribution, state: projects.state, tasks: tasks, sessions: sessions)
    }

    var attribution: DayAttribution { core.attribution }
    var pieces: [AttributedPiece] { core.pieces }
    func span(_ piece: AttributedPiece) -> ScreenSpan? { core.span(piece) }
    func key(_ piece: AttributedPiece) -> String { core.key(piece) }
    static func isUnassigned(_ key: String) -> Bool { ProjectDayLens.isUnassigned(key) }
    static func keyMatches(_ focus: String?, _ key: String) -> Bool { ProjectDayLens.keyMatches(focus, key) }
    func matches(_ focus: String?, _ piece: AttributedPiece) -> Bool { core.matches(focus, piece) }
    var totals: [(key: String, seconds: Double)] { core.totals }
    var unassignedSeconds: Double { core.unassignedSeconds }
    func taskTitle(_ id: String?) -> String? { core.taskTitle(id) }
    func session(_ id: String?) -> ProjectTimerSession? { id.flatMap { id in sessions.first { $0.id == id } } }
    func reason(_ piece: AttributedPiece) -> String { core.reason(piece) }
    func appName(_ piece: AttributedPiece) -> String { core.appName(piece) }
    func windowTitle(_ piece: AttributedPiece) -> String? { core.windowTitle(piece) }
    func detail(_ piece: AttributedPiece) -> String? { core.detail(piece) }
    func color(_ key: String) -> Color {
        if let project = core.project(key) { return Color(projectHex: project.color) }
        if let category = ProjectDayLens.category(of: key) { return ScreenPalette.color(category).opacity(0.45) }
        return Linear.silver
    }
    func label(_ key: String) -> String {
        if let project = core.project(key) { return "#" + project.tag }
        if key == "unassigned" { return "Unassigned" }
        if let category = ProjectDayLens.category(of: key) { return ScreenPalette.label(category) }
        return key
    }
}

typealias ProjectRun = ProjectDayLens.Run

/// Recomputes attribution only when its inputs change, not on every timer tick.
@MainActor final class ProjectLensCache {
    private var key = ""
    private var value: DayAttribution?
    func attribution(day: ScreenDay, projects: ProjectsModel, sessions: [ProjectTimerSession], tasks: [BtdTask], now: Date) -> DayAttribution {
        let minute = Int(now.timeIntervalSince1970 / 60)
        var hasher = Hasher()
        hasher.combine(projects.state)
        for period in projects.periods.values.sorted(by: { $0.id < $1.id }) { hasher.combine(period) }
        for session in sessions { hasher.combine(session.id); hasher.combine(session.revision); hasher.combine(session.status.rawValue) }
        for task in tasks { hasher.combine(task.id); hasher.combine(task.tags) }
        let key = "\(day.date)|\(day.spans.count)|\(day.spans.last?.end ?? 0)|\(minute)|\(hasher.finalize())"
        if key == self.key, let value { return value }
        let result = projects.attribute(day: day, sessions: sessions, tasks: tasks, now: now)
        self.key = key; value = result
        return result
    }
}

// MARK: summary

struct ProjectSummaryPanel: View {
    let lens: ProjectLens
    @Binding var focus: String?
    var body: some View {
        let totals = lens.totals
        let all = totals.map(\.seconds).reduce(0, +)
        let assigned = all - lens.unassignedSeconds
        FloatingPanel(title: "Projects", trailing: {
            if focus != nil { Button("Show all") { focus = nil }.buttonStyle(.plain) }
        }) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 24) {
                    figure("Counted", ScreenPalette.duration(all))
                    figure("In projects", "\(ScreenPalette.duration(assigned)) · \(Int(assigned / max(1, all) * 100))%")
                    figure("Leisure during timers", ScreenPalette.duration(lens.attribution.leftOut.leisure))
                    figure("Idle, not counted", ScreenPalette.duration(lens.attribution.leftOut.idle))
                }
                if totals.isEmpty { Text("Nothing recorded or timed on this day.").foregroundStyle(Linear.silver) }
                else {
                    GeometryReader { geometry in
                        HStack(spacing: 1) {
                            ForEach(totals, id: \.key) { item in
                                Button { focus = focus == item.key ? nil : item.key } label: {
                                    Group {
                                        if ProjectLens.isUnassigned(item.key) { Hatch(color: lens.color(item.key)).background(Color.white.opacity(0.04)) }
                                        else { lens.color(item.key) }
                                    }.opacity(ProjectLens.keyMatches(focus, item.key) ? 1 : 0.25)
                                }.buttonStyle(.plain)
                                    .frame(width: max(0, (geometry.size.width - Double(max(0, totals.count - 1))) * item.seconds / max(1, all)))
                                    .help("\(lens.label(item.key)) · \(ScreenPalette.duration(item.seconds))")
                            }
                        }.clipShape(Capsule())
                    }.frame(height: 16)
                    // One row, the same height as the category legend; every unassigned
                    // category folds into one chip, which is also the quick filter.
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 4) {
                            ForEach(totals.filter { !ProjectLens.isUnassigned($0.key) }, id: \.key) { item in
                                chip(item.key, label: lens.label(item.key), seconds: item.seconds, color: lens.color(item.key), hatched: false)
                            }
                            Rectangle().fill(.white.opacity(0.1)).frame(width: 1, height: 16).padding(.horizontal, 4)
                            chip("unassigned", label: "Unassigned", seconds: lens.unassignedSeconds, color: Linear.silver, hatched: true)
                                .accessibilityIdentifier("screen.projects.unassigned")
                        }
                    }.frame(height: 28)
                    HStack(spacing: 14) {
                        legend("Timer or by hand", .timer)
                        legend("Rule", .rule)
                        legend("Unassigned", .none)
                        HStack(spacing: 6) { ProjectFill(color: .clear, source: .none, counted: false, radius: 3).frame(width: 18, height: 10); Text("Idle, not counted") }
                        HStack(spacing: 4) { Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 9)).foregroundStyle(.orange); Text("Leisure during a timer") }
                    }.font(Typo.sn(11)).foregroundStyle(Linear.quiet)
                }
            }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
        }
    }
    private func chip(_ key: String, label: String, seconds: Double, color: Color, hatched: Bool) -> some View {
        Button { focus = focus == key ? nil : key } label: {
            HStack(spacing: 6) {
                ProjectSwatch(color: color, hatched: hatched)
                Text(label)
                Text(ScreenPalette.duration(seconds)).foregroundStyle(Linear.silver).monospacedDigit()
            }.font(Typo.sn(12)).padding(.vertical, 4).padding(.horizontal, 6).contentShape(Rectangle())
                .background(focus == key ? .white.opacity(0.1) : .clear, in: RoundedRectangle(cornerRadius: 6))
        }.buttonStyle(.plain).fixedSize().accessibilityAddTraits(focus == key ? .isSelected : [])
    }
    private func figure(_ title: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(Typo.sn(11)).foregroundStyle(Linear.quiet)
            Text(value).font(Typo.sn(16, .medium)).monospacedDigit()
        }
    }
    private func legend(_ title: String, _ source: AttributedPiece.Source) -> some View {
        HStack(spacing: 6) { ProjectFill(color: Linear.indigo, source: source, radius: 3).frame(width: 18, height: 10); Text(title) }
    }
}

// MARK: chart

private struct ProjectHour: Identifiable {
    let hour: Int
    let key: String
    let minutes: Double
    var id: String { "\(hour)-\(key)" }
}

struct ProjectHourChart: View {
    let lens: ProjectLens
    let focus: String?
    var body: some View {
        let rows = hours
        let keys = lens.totals.map(\.key)
        Chart(rows) { row in
            BarMark(x: .value("Hour", label(row.hour)), y: .value("Minutes", row.minutes))
                .foregroundStyle(by: .value("Key", row.key))
                .opacity(ProjectLens.keyMatches(focus, row.key) ? 1 : 0.2)
        }
        .chartForegroundStyleScale(domain: keys.isEmpty ? [""] : keys, range: keys.isEmpty ? [Linear.faint] : keys.map { lens.color($0) })
        .chartLegend(.hidden)
        .chartYScale(domain: 0...60)
        .chartYAxis { AxisMarks(values: [0, 20, 40, 60]) { AxisGridLine(); AxisValueLabel() } }
        .frame(height: 190).padding(16)
    }
    private var hours: [ProjectHour] {
        let start = lens.day.dayStart ?? Calendar.current.startOfDay(for: .now).timeIntervalSince1970
        var sums: [Int: [String: Double]] = [:]
        for piece in lens.pieces where piece.counted {
            var cursor = piece.start
            while cursor < piece.end {
                let hour = Int((cursor - start) / 3600)
                let edge = min(piece.end, start + Double(hour + 1) * 3600)
                sums[hour, default: [:]][lens.key(piece), default: 0] += (edge - cursor) / 60
                cursor = edge
            }
        }
        let order = lens.totals.map(\.key)
        let range = (sums.keys.min() ?? 8)...max(sums.keys.max() ?? 17, sums.keys.min() ?? 8)
        return range.flatMap { hour in
            order.compactMap { key in sums[hour]?[key].map { ProjectHour(hour: hour, key: key, minutes: $0) } }
                + (sums[hour] == nil ? [ProjectHour(hour: hour, key: order.first ?? "", minutes: 0)] : [])
        }
    }
    private func label(_ hour: Int) -> String { hour % 24 == 0 ? "12 am" : hour % 24 == 12 ? "12 pm" : hour % 24 < 12 ? "\(hour % 24) am" : "\(hour % 24 - 12) pm" }
}

// MARK: timeline

/// What the time was for (project lane) beside what was recorded (activity lane).
/// Drag across the day to assign a range; click a block for details or to edit a session.
struct ProjectTimeline: View {
    let lens: ProjectLens
    let focus: String?
    let actions: ProjectActions
    @State private var drag: ProjectRange?
    @State private var pending: ProjectRange?
    @State private var inspect: ProjectRange?
    @State private var editing: ProjectTimerSession?
    @State private var hovered: Double?
    private let scale = 90.0 / 3600
    private let gutter = 62.0

    var body: some View {
        let pieces = lens.pieces
        let first = floor((pieces.map(\.start).min() ?? (lens.day.dayStart ?? 0) + 8 * 3600) / 3600) * 3600
        let last = max(first + 3600, ceil((pieces.map(\.end).max() ?? first + 3600) / 3600) * 3600)
        let height = (last - first) * scale
        FloatingPanel(title: "Timeline", trailing: {
            Text("Left: what it was for · right: what you did").font(Typo.sn(11)).foregroundStyle(Linear.quiet)
        }) {
            VStack(alignment: .leading, spacing: 0) {
                GeometryReader { geometry in
                    let width = geometry.size.width
                    ZStack(alignment: .topLeading) {
                        ForEach(Array(stride(from: first, through: last, by: 3600)), id: \.self) { hour in
                            HStack(alignment: .top, spacing: 8) {
                                Text(ScreenPalette.clock(hour, zone: lens.day.timeZone)).font(Typo.sn(11)).foregroundStyle(Linear.quiet).frame(width: gutter - 10, alignment: .trailing)
                                Rectangle().fill(.white.opacity(0.07)).frame(height: 1)
                            }.offset(y: (hour - first) * scale)
                        }
                        lanes(pieces, first: first, width: width)
                        if let range = drag ?? pending {
                            RoundedRectangle(cornerRadius: 4).fill(Linear.violetText.opacity(0.18))
                                .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(Linear.violetText))
                                .frame(width: width - gutter, height: max(2, (range.end - range.start) * scale))
                                .offset(x: gutter, y: (range.start - first) * scale)
                        }
                    }
                    .frame(width: width, height: height, alignment: .topLeading)
                    .contentShape(Rectangle())
                    .gesture(DragGesture(minimumDistance: 0).onChanged { value in
                        guard abs(value.translation.height) > 4 else { return }
                        let a = snap(first + value.startLocation.y / scale), b = snap(first + value.location.y / scale)
                        drag = ProjectRange(start: min(a, b), end: min(max(a, b), Date.now.timeIntervalSince1970))
                    }.onEnded { value in
                        if let range = drag, range.end > range.start { pending = range }
                        else if abs(value.translation.height) <= 4 { click(at: first + value.location.y / scale, x: value.location.x, pieces: pieces, width: width) }
                        drag = nil
                    })
                    .onContinuousHover { phase in
                        if case .active(let point) = phase { hovered = first + point.y / scale } else { hovered = nil }
                    }
                    .accessibilityIdentifier("screen.projects.timeline")
                }
                .frame(height: height)
                .padding(.trailing, 12).padding(.vertical, 12)
                status(pieces).padding(.horizontal, 12).padding(.bottom, 12)
            }
            .popover(item: $pending, arrowEdge: .leading) { range in
                ProjectAssignPopover(lens: lens, range: range, actions: actions) { pending = nil }
            }
        }
        .sheet(item: $inspect) { range in ActivityDetailsSheet(lens: lens, range: range, actions: actions) }
        .sheet(item: $editing) { session in actions.editor(session) }
    }

    private func snap(_ time: Double) -> Double { (time / 300).rounded() * 300 }

    @ViewBuilder private func status(_ pieces: [AttributedPiece]) -> some View {
        if let hovered, let piece = pieces.first(where: { $0.start <= hovered && hovered < $0.end }) {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(ScreenPalette.clock(piece.start, zone: lens.day.timeZone))–\(ScreenPalette.clock(piece.end, zone: lens.day.timeZone)) · \(lens.appName(piece))\(lens.windowTitle(piece).map { " · " + $0 } ?? "")").lineLimit(1)
                Text(lens.reason(piece)).foregroundStyle(Linear.quiet).lineLimit(1)
            }.font(Typo.sn(11))
        } else {
            HStack { Image(systemName: "hand.draw"); Text(actions.canEdit ? "Drag across the day to assign a period. Click a block for details." : "Click a block for details. Assigning time needs a connection.") }
                .font(Typo.sn(11)).foregroundStyle(Linear.quiet)
        }
    }

    private func click(at time: Double, x: Double, pieces: [AttributedPiece], width: Double) {
        if x < gutter + laneWidth(width) + 4, let run = projectRuns(pieces).first(where: { $0.start <= time && time < $0.end }) {
            // A timer block opens its session, which is edited on its own timeline.
            if run.pieces.first?.source == .timer, let session = lens.session(run.pieces.first?.sessionId), session.status == .stopped, actions.canEditSessions {
                editing = session; return
            }
            inspect = ProjectRange(start: run.start, end: run.end); return
        }
        if let run = activityRuns(pieces).first(where: { $0.start <= time && time < $0.end }) { inspect = ProjectRange(start: run.start, end: run.end) }
    }

    private func laneWidth(_ width: Double) -> Double { min(150, (width - gutter) * 0.36) }
    private func projectRuns(_ pieces: [AttributedPiece]) -> [ProjectRun] { lens.core.projectRuns() }
    private func activityRuns(_ pieces: [AttributedPiece]) -> [ProjectRun] { lens.core.activityRuns() }
    private func dimmed(_ run: ProjectRun) -> Bool { focus != nil && !run.pieces.contains { lens.matches(focus, $0) } }
    private func projectTitle(_ run: ProjectRun) -> String {
        guard let piece = run.pieces.first else { return "" }
        let task = piece.source == .timer ? lens.taskTitle(piece.taskId) : nil
        if let project = piece.project { return task.map { "#\(project) · \($0)" } ?? "#" + project }
        if let task = lens.taskTitle(piece.taskId), piece.flag == nil { return task }
        return "Unassigned"
    }
    private func lanes(_ pieces: [AttributedPiece], first: Double, width: Double) -> some View {
        let lane = laneWidth(width)
        let activityX = gutter + lane + 8
        return ZStack(alignment: .topLeading) {
            ForEach(projectRuns(pieces)) { run in
                let piece = run.pieces[0]
                ProjectBlock(color: lens.color(piece.project ?? ""), source: piece.source, title: projectTitle(run),
                             detail: piece.source == .none ? "" : piece.source.rawValue.capitalized, duration: ScreenPalette.duration(run.seconds),
                             height: max(3, (run.end - run.start) * scale - 1), flagged: run.pieces.contains { $0.flag == .leisure }, dimmed: dimmed(run))
                    .frame(width: lane).offset(x: gutter, y: (run.start - first) * scale)
            }
            ForEach(activityRuns(pieces)) { run in
                let piece = run.pieces[0]
                let span = lens.span(piece)
                ProjectBlock(color: ScreenPalette.color(piece.category ?? "other"), source: .rule, title: span?.appName ?? "",
                             detail: span?.title ?? span?.domain ?? "", duration: ScreenPalette.duration(run.end - run.start),
                             height: max(3, (run.end - run.start) * scale - 1), counted: piece.counted, flagged: piece.flag == .leisure,
                             idle: span?.idle == true, dimmed: dimmed(run))
                    .frame(width: max(0, width - activityX)).offset(x: activityX, y: (run.start - first) * scale)
            }
        }
    }
}

// MARK: assignment

/// What the page can do with an assignment; supplied by the Screen time page.
struct ProjectActions {
    var canEdit: Bool
    var canEditSessions: Bool
    /// Open tasks by project, for "Add to a task".
    var tasks: [ProjectTaskGroup]
    var assign: (_ ranges: [ProjectRange], _ project: String?) -> Void
    var addToTask: (_ ranges: [ProjectRange], _ task: BtdTask) -> Void
    var makeRule: (_ kind: ProjectRule.Kind, _ pattern: String, _ project: String) -> Void
    var editor: (ProjectTimerSession) -> ProjectSessionEditor
}

struct ProjectTaskGroup: Identifiable {
    let project: String?
    let tasks: [BtdTask]
    var id: String { project ?? "" }
}

/// The ranges a set of pieces covers, joined across gaps of a minute or less.
func projectRanges(_ pieces: [AttributedPiece]) -> [ProjectRange] { ProjectDayLens.ranges(pieces) }

struct ProjectAssignMenu: View {
    let lens: ProjectLens
    let pieces: [AttributedPiece]
    let actions: ProjectActions
    var body: some View {
        Menu {
            Section("This period") {
                ForEach(lens.projects.active, id: \.tag) { project in
                    Button("#" + project.tag) { actions.assign(projectRanges(pieces), project.tag) }
                }
                Button("Unassign") { actions.assign(projectRanges(pieces), nil) }
            }
            Section("Add to a task") {
                ForEach(actions.tasks) { group in
                    Menu(group.project.map { "#" + $0 } ?? "No project") {
                        ForEach(group.tasks) { task in Button(task.title) { actions.addToTask(projectRanges(pieces), task) } }
                    }
                }
            }
            if let span = pieces.lazy.compactMap({ lens.span($0) }).first {
                let (kind, pattern) = ProjectsModel.proposedRule(for: span)
                Section("Always: \(kind.label) \(pattern)") {
                    ForEach(lens.projects.active, id: \.tag) { project in
                        Button("New rule → #\(project.tag)") { actions.makeRule(kind, pattern, project.tag) }
                    }
                }
            }
        } label: {
            Image(systemName: "tag").foregroundStyle(Linear.silver)
        }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("Assign")
        .disabled(!actions.canEdit || pieces.isEmpty)
        .accessibilityLabel("Assign")
    }
}

struct ProjectAssignPopover: View {
    let lens: ProjectLens
    let range: ProjectRange
    let actions: ProjectActions
    let done: () -> Void
    var body: some View {
        let inside = lens.pieces.filter { $0.end > range.start && $0.start < range.end }
        VStack(alignment: .leading, spacing: 10) {
            Text("\(ScreenPalette.clock(range.start, zone: lens.day.timeZone)) to \(ScreenPalette.clock(range.end, zone: lens.day.timeZone))").font(Typo.sn(13, .semibold))
            Text(Set(inside.compactMap { lens.span($0)?.appName }).sorted().joined(separator: ", ")).font(Typo.sn(11)).foregroundStyle(Linear.quiet).lineLimit(2)
            Divider()
            if lens.projects.active.isEmpty {
                Text("Promote a tag to a project in Settings › Screen time first.").font(Typo.sn(12)).foregroundStyle(Linear.silver)
            }
            ForEach(lens.projects.active, id: \.tag) { project in
                HStack(spacing: 6) {
                    Button { actions.assign([range], project.tag); done() } label: {
                        HStack(spacing: 6) { ProjectSwatch(color: Color(projectHex: project.color)); Text("#" + project.tag) }
                    }.buttonStyle(.plain)
                    Spacer()
                    ForEach(Array((actions.tasks.first { $0.project == project.tag }?.tasks ?? []).prefix(3))) { task in
                        Button(task.title) { actions.addToTask([range], task); done() }.buttonStyle(.plain).lineLimit(1)
                            .font(Typo.sn(11)).padding(.horizontal, 6).padding(.vertical, 2).background(.white.opacity(0.06), in: Capsule())
                    }
                }.font(Typo.sn(12))
            }
            Divider()
            HStack {
                Button("Unassign") { actions.assign([range], nil); done() }
                Spacer()
                Button("Cancel") { done() }.keyboardShortcut(.cancelAction)
            }.buttonStyle(.plain).font(Typo.sn(12))
            Text("Adding to a task saves a work session on it, around any time already timed.").font(Typo.sn(11)).foregroundStyle(Linear.quiet)
        }.padding(16).frame(width: 380)
    }
}

/// Activity details, grouped by where the time went, each row with its reason.
struct ActivityDetailsSheet: View {
    let lens: ProjectLens
    let range: ProjectRange
    let actions: ProjectActions
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        let inside = lens.pieces.filter { $0.end > range.start && $0.start < range.end }
        let groups = Dictionary(grouping: inside) { $0.project ?? "" }.sorted { $0.key.isEmpty == $1.key.isEmpty ? $0.key < $1.key : !$0.key.isEmpty }
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("Activity details").font(Typo.sn(18, .semibold))
                Spacer()
                ProjectAssignMenu(lens: lens, pieces: inside, actions: actions)
                Button("Done") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            Text("\(ScreenPalette.clock(range.start, zone: lens.day.timeZone)) to \(ScreenPalette.clock(range.end, zone: lens.day.timeZone)) · \(ScreenPalette.duration(inside.filter(\.counted).map(\.seconds).reduce(0, +))) counted")
                .foregroundStyle(Linear.silver)
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    ForEach(groups, id: \.key) { group in
                        let seconds = group.value.filter(\.counted).map(\.seconds).reduce(0, +)
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: 6) {
                                ProjectSwatch(color: lens.color(group.key), hatched: group.key.isEmpty)
                                Text(group.key.isEmpty ? "Unassigned" : "#" + group.key).font(Typo.sn(13, .semibold))
                                Spacer()
                                Text(ScreenPalette.duration(seconds)).monospacedDigit()
                            }
                            ForEach(group.value, id: \.start) { piece in row(piece) }
                        }
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
        }.padding(24).frame(width: 640, height: 560)
    }
    private func row(_ piece: AttributedPiece) -> some View {
        HStack(alignment: .top, spacing: 8) {
            ProjectSwatch(color: ScreenPalette.color(piece.category ?? "other"))
            VStack(alignment: .leading, spacing: 2) {
                Text("\(ScreenPalette.clock(piece.start, zone: lens.day.timeZone)) · \(lens.appName(piece))\(lens.windowTitle(piece).map { " · " + $0 } ?? "")").lineLimit(1)
                Text(lens.reason(piece)).font(Typo.sn(11)).foregroundStyle(piece.flag == .leisure ? .orange : Linear.quiet)
                if let detail = lens.detail(piece) { Text(detail).font(Typo.sn(10)).foregroundStyle(Linear.faint).lineLimit(1) }
            }
            Spacer()
            Text(ScreenPalette.duration(piece.seconds)).monospacedDigit().foregroundStyle(piece.counted ? Linear.ink : Linear.quiet)
            ProjectAssignMenu(lens: lens, pieces: [piece], actions: actions)
        }.font(Typo.sn(12)).padding(.leading, 16)
    }
}

// MARK: lists

struct ProjectTabs: View {
    let lens: ProjectLens
    @Binding var focus: String?
    let actions: ProjectActions
    @State private var list = ProjectList.projects
    var body: some View {
        let counted = lens.pieces.filter { $0.counted && lens.matches(focus, $0) }
        FloatingPanel(title: list.rawValue, trailing: {
            if let focus {
                Button { self.focus = nil } label: {
                    HStack(spacing: 4) { Text(focus.hasPrefix("unassigned.") ? "Unassigned · \(lens.label(focus))" : lens.label(focus)); Image(systemName: "xmark") }
                        .font(Typo.sn(11)).padding(.horizontal, 8).padding(.vertical, 3).background(.white.opacity(0.08), in: Capsule())
                }.buttonStyle(.plain)
            }
            GlassSwitchBar(title: "List", selection: $list, options: ProjectList.allCases.map { GlassSwitchOption(value: $0, label: $0.rawValue) })
        }) {
            VStack(spacing: 4) {
                if list == .projects {
                    let totals = lens.totals
                    ForEach(totals, id: \.key) { item in
                        Button { focus = focus == item.key ? nil : item.key; list = .apps } label: {
                            rowContent(swatch: ProjectSwatch(color: lens.color(item.key), hatched: ProjectLens.isUnassigned(item.key)),
                                       title: item.key.hasPrefix("unassigned.") ? "Unassigned · \(lens.label(item.key))" : lens.label(item.key),
                                       subtitle: nil, seconds: item.seconds, top: totals.first?.seconds ?? 1, color: lens.color(item.key))
                        }.buttonStyle(.plain)
                    }
                    if totals.isEmpty { Text("Nothing recorded here.").foregroundStyle(Linear.quiet).padding(12) }
                } else {
                    if focus == "unassigned" {
                        HStack(spacing: 6) {
                            Image(systemName: "tag")
                            Text("Unassigned only. Use the tag menu on a row to assign it, or make it a rule.")
                        }.font(Typo.sn(11)).foregroundStyle(Linear.quiet).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 6).padding(.bottom, 4)
                    }
                    let groups = lens.core.grouped(counted, by: list)
                    ForEach(groups.prefix(40), id: \.label) { group in
                        HStack(spacing: 6) {
                            rowContent(swatch: ProjectSwatch(color: ScreenPalette.color(group.pieces[0].category ?? "other")), title: group.label,
                                       subtitle: ProjectDayLens.split(group.pieces, duration: ScreenPalette.duration), seconds: group.seconds, top: groups.first?.seconds ?? 1,
                                       color: ScreenPalette.color(group.pieces[0].category ?? "other"))
                            ProjectAssignMenu(lens: lens, pieces: group.pieces, actions: actions)
                        }
                    }
                    if groups.isEmpty { Text("Nothing recorded here.").foregroundStyle(Linear.quiet).padding(12) }
                }
                if let suggestion = lens.projects.suggestions.first, actions.canEdit { RuleSuggestionCard(projects: lens.projects, suggestion: suggestion).padding(.top, 8) }
            }.padding(10)
        }
        .onChange(of: focus) { _, value in if value == "unassigned" && list == .projects { list = .windows } }
    }
    private func rowContent(swatch: ProjectSwatch, title: String, subtitle: String?, seconds: Double, top: Double, color: Color) -> some View {
        HStack(spacing: 8) {
            swatch
            VStack(alignment: .leading, spacing: 3) {
                Text(title).lineLimit(1).foregroundStyle(Linear.ink)
                if let subtitle { Text(subtitle).font(Typo.sn(11)).foregroundStyle(Linear.quiet).lineLimit(1) }
            }
            Spacer(minLength: 12)
            Text(ScreenPalette.duration(seconds)).monospacedDigit()
        }
        .font(Typo.sn(12)).padding(10).frame(maxWidth: .infinity, alignment: .leading)
        .background(alignment: .leading) {
            GeometryReader { geometry in
                RoundedRectangle(cornerRadius: 8).fill(color.opacity(0.16)).frame(width: geometry.size.width * min(1, seconds / max(1, top)))
            }
        }
        .contentShape(Rectangle())
    }
}

// MARK: suggestions

/// "You put 3 Problem set PDFs into #calc by hand. Make it a rule?" Never applied by itself.
struct RuleSuggestionCard: View {
    let projects: ProjectsModel
    let suggestion: RuleSuggestion
    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "sparkles").foregroundStyle(Linear.violetText)
            VStack(alignment: .leading, spacing: 2) {
                Text("You put \(suggestion.periods) periods of \(suggestion.kind.label.lowercased()) “\(suggestion.pattern)” into #\(suggestion.project) by hand")
                    .font(Typo.sn(12, .medium)).lineLimit(2)
                Text("Make it a rule from \(suggestion.from): \(suggestion.kind.label) \(suggestion.pattern) → #\(suggestion.project)").font(Typo.sn(11)).foregroundStyle(Linear.quiet)
            }
            Spacer()
            Button("Create rule") { Task { await projects.accept(suggestion) } }.buttonStyle(.glass).disabled(projects.busy)
            Button("Not now") { Task { await projects.dismiss(suggestion) } }.buttonStyle(.plain).foregroundStyle(Linear.quiet)
        }.padding(10).background(Linear.violetText.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
        .accessibilityIdentifier("screen.projects.suggestion")
    }
}

// MARK: ranges

private struct ProjectDayBar: Identifiable {
    let date: String
    let project: String
    let seconds: Double
    var id: String { date + "|" + project }
}

/// Week and month: project totals per day from the server, each second once.
struct ProjectRangePanel: View {
    let totals: ProjectRangeTotals?
    let projects: ProjectsModel
    let online: Bool
    var body: some View {
        FloatingPanel(title: "Projects", trailing: {
            Text("Each second counted once").font(Typo.sn(11)).foregroundStyle(Linear.quiet)
        }) {
            VStack(alignment: .leading, spacing: 12) {
                if let totals {
                    let unassigned = totals.unassigned.map(\.seconds).reduce(0, +)
                    let rows = totals.projects.map { (key: $0.project, seconds: $0.seconds) } + (unassigned > 0 ? [(key: "", seconds: unassigned)] : [])
                    if rows.isEmpty { Text("Nothing recorded or timed in this period.").foregroundStyle(Linear.silver) }
                    ForEach(rows, id: \.key) { row in
                        HStack(spacing: 8) {
                            ProjectSwatch(color: row.key.isEmpty ? Linear.silver : Color(projectHex: projects.project(row.key)?.color ?? ""), hatched: row.key.isEmpty)
                            Text(row.key.isEmpty ? "Unassigned" : "#" + row.key)
                            Spacer()
                            Text(ScreenPalette.duration(row.seconds)).monospacedDigit()
                            Text("\(Int(row.seconds / max(1, totals.total) * 100))%").foregroundStyle(Linear.quiet).monospacedDigit().frame(width: 40, alignment: .trailing)
                        }.font(Typo.sn(12))
                    }
                    Chart(totals.days.flatMap { day in day.projects.map { ProjectDayBar(date: day.date, project: $0.project, seconds: $0.seconds) } }) { row in
                        BarMark(x: .value("Day", row.date), y: .value("Hours", row.seconds / 3600))
                            .foregroundStyle(Color(projectHex: projects.project(row.project)?.color ?? ""))
                    }.chartLegend(.hidden).frame(height: 160)
                } else {
                    Text(online && !projects.synthetic ? "Loading project totals…" : "Project totals for a week or month come from your server. Connect to see them.").foregroundStyle(Linear.silver)
                }
            }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
