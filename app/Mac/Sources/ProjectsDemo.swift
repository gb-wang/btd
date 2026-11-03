#if DEBUG
import SwiftUI
import Charts
import BtdKit

// Prototype of project attribution: two lanes and tabs. Synthetic only:
// never reads recordings, account caches, the vault or credentials.

enum DemoSource: String { case manual = "Manual", timer = "Timer", rule = "Rule", none = "Unassigned" }

struct DemoProject: Identifiable {
    let tag: String
    let color: Color
    let tasks: [String]
    var id: String { tag }
}

struct DemoSpan: Identifiable {
    let id: Int
    let start: Double
    let end: Double
    let app: String
    let title: String
    let category: String
    var domain: String? = nil
    /// Host and path without the query, as the recorder would keep it.
    var webPath: String? = nil
    var path: String? = nil
    var repo: String? = nil
    /// No keyboard or mouse input during the span.
    var passive = false
    var detail: String? { path ?? webPath ?? repo ?? domain }
}

struct DemoRule: Identifiable {
    /// Raw value is specificity: a higher kind wins.
    enum Kind: Int {
        case app, title, domain, repo, path
        var label: String {
            switch self { case .app: "App"; case .title: "Title contains"; case .domain: "Site"; case .repo: "Git repo"; case .path: "File path" }
        }
    }
    let id: Int
    let kind: Kind
    let pattern: String
    let project: String
    var passive = false
    var enabled = true
    var note: String? = nil
    var label: String { "\(kind.label) \(pattern)" }
    func matches(_ span: DemoSpan) -> Bool {
        switch kind {
        case .app: span.app == pattern
        case .title: span.title.localizedCaseInsensitiveContains(pattern)
        case .domain: span.domain.map { $0 == pattern || $0.hasSuffix("." + pattern) } ?? false
        case .repo: span.repo?.hasPrefix(pattern) == true || span.webPath?.hasPrefix(pattern) == true
        case .path: span.path?.hasPrefix(pattern) == true
        }
    }
}

struct DemoInterval { let start: Double; let end: Double }
struct DemoTimer { let task: String; let project: String; let intervals: [DemoInterval] }
struct DemoPeriod { let start: Double; let end: Double; let project: String?; let task: String? }

struct DemoAttribution {
    var project: String?
    var task: String?
    var source: DemoSource
    var reason: String
    var flagged = false
    var counted = true
}

struct DemoPiece: Identifiable {
    let span: DemoSpan
    let start: Double
    let end: Double
    let attribution: DemoAttribution
    var id: String { "\(span.id)-\(Int(start))" }
    var seconds: Double { end - start }
}

struct DemoRun: Identifiable {
    let key: String
    var start: Double
    var end: Double
    var pieces: [DemoPiece]
    var id: String { "\(key)-\(Int(start))" }
    var seconds: Double { pieces.filter(\.attribution.counted).map(\.seconds).reduce(0, +) }
    var apps: String {
        var seen: [String] = []
        for piece in pieces where !seen.contains(piece.span.app) { seen.append(piece.span.app) }
        return seen.joined(separator: ", ")
    }
}

struct DemoRange: Identifiable {
    let start: Double
    let end: Double
    var id: String { "\(Int(start))-\(Int(end))" }
}

@Observable @MainActor final class ProjectsDemoModel {
    enum Dimension: String { case category = "Category", project = "Project" }

    /// One instance, so rule toggles in Settings › Screen time reach the demo page.
    static let shared = ProjectsDemoModel()

    var dimension = Dimension.project { didSet { focus = nil } }
    /// A dimension key that highlights matching time everywhere.
    var focus: String?
    var rules: [DemoRule]
    var manual: [DemoPeriod]
    let spans: [DemoSpan]
    let timers: [DemoTimer]
    let projects: [DemoProject]
    var suggestionTaken = false
    private var nextRule = 100

    init() {
        let base = Calendar.current.startOfDay(for: .now).timeIntervalSince1970
        func at(_ clock: String) -> Double {
            let parts = clock.split(separator: ":").compactMap { Double($0) }
            return base + parts[0] * 3600 + parts[1] * 60
        }
        projects = [
            DemoProject(tag: "#calc", color: Color(red: 0.37, green: 0.42, blue: 0.95), tasks: ["Problem set 7", "Midterm review"]),
            DemoProject(tag: "#ip", color: Color(red: 0.20, green: 0.72, blue: 0.40), tasks: ["Homework 3", "Lab 5"]),
            DemoProject(tag: "#fys", color: Color(red: 0.93, green: 0.66, blue: 0.10), tasks: ["Seminar reading"]),
            DemoProject(tag: "#theater", color: Color(red: 0.88, green: 0.36, blue: 0.55), tasks: ["Act 2 cues"]),
        ]
        rules = [
            DemoRule(id: 1, kind: .domain, pattern: "webwork.example.edu", project: "#calc", passive: true),
            DemoRule(id: 2, kind: .path, pattern: "Areas/Mathematics/Calc III/", project: "#calc"),
            DemoRule(id: 3, kind: .path, pattern: "~/Documents/School/Calc III/", project: "#calc"),
            DemoRule(id: 4, kind: .domain, pattern: "lectures.example.edu", project: "#calc", passive: true),
            DemoRule(id: 5, kind: .repo, pattern: "github.com/example-ip/", project: "#ip"),
            DemoRule(id: 6, kind: .domain, pattern: "example-ip.github.io", project: "#ip"),
            DemoRule(id: 7, kind: .app, pattern: "Granola", project: "#fys"),
            DemoRule(id: 8, kind: .path, pattern: "~/Theater/", project: "#theater"),
            DemoRule(id: 9, kind: .domain, pattern: "webwork.example.edu", project: "#calc", enabled: false, note: "Spring term, starts Jan 20"),
        ]
        timers = [
            DemoTimer(task: "Problem set 7", project: "#calc", intervals: [DemoInterval(start: at("09:00"), end: at("10:30"))]),
            DemoTimer(task: "Homework 3", project: "#ip", intervals: [DemoInterval(start: at("13:00"), end: at("13:35")), DemoInterval(start: at("13:45"), end: at("14:20"))]),
        ]
        manual = [DemoPeriod(start: at("12:30"), end: at("12:45"), project: "#ip", task: "Homework 3")]
        var id = 0
        func span(_ from: String, _ to: String, _ app: String, _ title: String, _ category: String, domain: String? = nil, web: String? = nil,
                  path: String? = nil, repo: String? = nil, passive: Bool = false) -> DemoSpan {
            id += 1
            return DemoSpan(id: id, start: at(from), end: at(to), app: app, title: title, category: category, domain: domain, webPath: web, path: path, repo: repo, passive: passive)
        }
        spans = [
            span("08:45", "09:00", "Mail", "Inbox", "communication"),
            span("09:00", "09:25", "Browser", "Homework 7: surface integrals", "research", domain: "webwork.example.edu", web: "webwork.example.edu/calc3/hw7"),
            span("09:25", "09:40", "Obsidian", "Lecture 12 - Surface integrals", "writing", path: "Areas/Mathematics/Calc III/Lecture 12.md"),
            span("09:40", "10:05", "Browser", "Homework 7: surface integrals", "research", domain: "webwork.example.edu", web: "webwork.example.edu/calc3/hw7", passive: true),
            span("10:05", "10:12", "Video app", "Highlights compilation", "leisure"),
            span("10:12", "10:30", "UPDF", "Textbook 16.7.pdf", "research", path: "~/Documents/School/Calc III/Textbook 16.7.pdf"),
            span("10:30", "10:45", "Messages", "Group chat", "communication"),
            span("10:45", "11:30", "Granola", "Seminar discussion notes", "communication"),
            span("11:30", "11:50", "Obsidian", "Reading response", "writing", path: "Areas/Literature/Reading response.md"),
            span("12:30", "12:45", "Claude", "Pointer arithmetic question", "research"),
            span("12:45", "13:00", "Browser", "example-ip/hw3: list.c", "code", domain: "github.com", web: "github.com/example-ip/hw3/blob/main/list.c"),
            span("13:00", "13:35", "VSCodium", "list.c - hw3", "code", path: "~/Developer/ip/hw3/list.c", repo: "github.com/example-ip/hw3"),
            span("13:35", "13:45", "Messages", "Group chat", "communication"),
            span("13:45", "14:05", "Browser", "Assignment 3", "research", domain: "example-ip.github.io", web: "example-ip.github.io/assignments/3"),
            span("14:05", "14:20", "Ghostty", "make test - hw3", "code", path: "~/Developer/ip/hw3", repo: "github.com/example-ip/hw3"),
            span("14:20", "14:40", "Video app", "Music video", "leisure"),
            span("14:40", "15:20", "UPDF", "Act 2 cue sheet.pdf", "research", path: "~/Theater/Spring show/Act 2 cue sheet.pdf"),
            span("15:20", "15:40", "UPDF", "Problem set 7.pdf", "research", path: "~/Downloads/Problem set 7.pdf"),
            span("15:40", "16:00", "Browser", "Lecture 13 recording", "research", domain: "lectures.example.edu", web: "lectures.example.edu/calc3/13", passive: true),
            span("16:00", "16:20", "Mail", "Inbox", "communication", passive: true),
            span("16:20", "16:40", "Notes", "Groceries", "writing"),
        ]
    }

    // MARK: attribution

    func attribute(_ span: DemoSpan, at time: Double) -> DemoAttribution {
        if let period = manual.last(where: { $0.start <= time && time < $0.end }) {
            guard let project = period.project else { return DemoAttribution(source: .none, reason: "Cleared by hand") }
            return DemoAttribution(project: project, task: period.task, source: .manual, reason: "Assigned by hand" + (period.task.map { " · \($0)" } ?? ""))
        }
        let timer = timers.first { $0.intervals.contains { $0.start <= time && time < $0.end } }
        let rule = rules.filter { $0.enabled && $0.matches(span) }.max { ($0.kind.rawValue, $0.id) < ($1.kind.rawValue, $1.id) }
        if span.passive && timer == nil && rule?.passive != true {
            return DemoAttribution(source: .none, reason: "Idle with no timer or idle-friendly rule · not counted", counted: false)
        }
        if let timer {
            if span.category == "leisure" {
                return DemoAttribution(source: .none, reason: "Leisure during the \(timer.task) timer · left out", flagged: true)
            }
            return DemoAttribution(project: timer.project, task: timer.task, source: .timer, reason: "Timer · \(timer.task)" + (span.passive ? " · idle, kept" : ""))
        }
        if let rule {
            return DemoAttribution(project: rule.project, source: .rule, reason: "\(rule.label) → \(rule.project)" + (span.passive ? " · idle, kept" : ""))
        }
        return DemoAttribution(source: .none, reason: "No rule matched")
    }

    var pieces: [DemoPiece] {
        let cuts = Set(timers.flatMap { $0.intervals.flatMap { [$0.start, $0.end] } } + manual.flatMap { [$0.start, $0.end] }).sorted()
        return spans.flatMap { span in
            let edges = [span.start] + cuts.filter { $0 > span.start && $0 < span.end } + [span.end]
            return zip(edges, edges.dropFirst()).map { start, end in
                DemoPiece(span: span, start: start, end: end, attribution: attribute(span, at: (start + end) / 2))
            }
        }
    }

    func runs(_ pieces: [DemoPiece], key: (DemoPiece) -> String) -> [DemoRun] {
        var result: [DemoRun] = []
        for piece in pieces.sorted(by: { $0.start < $1.start }) {
            let value = key(piece)
            if var last = result.last, last.key == value, piece.start - last.end <= 60 {
                last.end = piece.end
                last.pieces.append(piece)
                result[result.count - 1] = last
            } else {
                result.append(DemoRun(key: value, start: piece.start, end: piece.end, pieces: [piece]))
            }
        }
        return result
    }

    // MARK: dimension keys

    func key(_ piece: DemoPiece) -> String {
        switch dimension {
        case .category: piece.span.category
        case .project: piece.attribution.project ?? "unassigned." + piece.span.category
        }
    }
    func project(_ tag: String) -> DemoProject? { projects.first { $0.tag == tag } }
    func isUnassigned(_ key: String) -> Bool { key.hasPrefix("unassigned.") }
    func color(_ key: String) -> Color {
        if let project = project(key) { return project.color }
        if isUnassigned(key) { return ScreenPalette.color(String(key.dropFirst(11))).opacity(0.45) }
        return ScreenPalette.color(key)
    }
    func label(_ key: String) -> String {
        if project(key) != nil { return key }
        if isUnassigned(key) { return ScreenPalette.label(String(key.dropFirst(11))) }
        return ScreenPalette.label(key)
    }
    /// "unassigned" focuses every piece without a project, across categories.
    func keyMatchesFocus(_ key: String) -> Bool {
        guard let focus else { return true }
        return key == focus || (focus == "unassigned" && isUnassigned(key))
    }
    var unassignedSeconds: Double {
        pieces.filter { $0.attribution.counted && $0.attribution.project == nil }.map(\.seconds).reduce(0, +)
    }
    func matchesFocus(_ piece: DemoPiece) -> Bool {
        guard let focus else { return true }
        return key(piece) == focus || (focus == "unassigned" && piece.attribution.project == nil)
    }

    var totals: [(key: String, seconds: Double)] {
        var sums: [String: Double] = [:]
        for piece in pieces where piece.attribution.counted { sums[key(piece), default: 0] += piece.seconds }
        return sums.map { (key: $0.key, seconds: $0.value) }.sorted {
            isUnassigned($0.key) == isUnassigned($1.key) ? $0.seconds > $1.seconds : !isUnassigned($0.key)
        }
    }

    // MARK: edits

    func assign(_ pieces: [DemoPiece], project: String?, task: String?) {
        for range in runs(pieces, key: { _ in "" }) { assign(DemoRange(start: range.start, end: range.end), project: project, task: task) }
    }
    func assign(_ range: DemoRange, project: String?, task: String?) {
        manual.append(DemoPeriod(start: range.start, end: range.end, project: project, task: task))
    }
    /// The most specific matcher the span offers, as the Always menu proposes it.
    func proposedRule(for span: DemoSpan) -> (DemoRule.Kind, String) {
        if let path = span.path { return (.path, (path as NSString).deletingLastPathComponent + "/") }
        if let repo = span.repo { return (.repo, repo) }
        if let domain = span.domain { return (.domain, domain) }
        return (.app, span.app)
    }
    func makeRule(_ span: DemoSpan, project: String) {
        let (kind, pattern) = proposedRule(for: span)
        nextRule += 1
        rules.append(DemoRule(id: nextRule, kind: kind, pattern: pattern, project: project, note: "Added just now"))
    }
    func acceptSuggestion() {
        nextRule += 1
        rules.append(DemoRule(id: nextRule, kind: .title, pattern: "Problem set", project: "#calc", note: "From a suggestion"))
        suggestionTaken = true
    }
}

// MARK: page

struct ProjectsDemoPage: View {
    @Bindable private var model = ProjectsDemoModel.shared
    let close: () -> Void
    @State private var editorSample: ProjectTimerSession?
    @State private var demoSession = Self.sampleSession()
    @State private var editorTimer = ProjectTimerModel(directory: FileManager.default.temporaryDirectory.appendingPathComponent("btd-demo-timer"), transport: nil, deviceId: "demo")

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 10) {
                Button { close() } label: { Label("Screen time", systemImage: "chevron.left") }.buttonStyle(.plain)
                Text("Projects demo").font(Typo.sn(13, .semibold))
                Text("Synthetic day · nothing is saved").font(Typo.sn(12)).foregroundStyle(Linear.quiet)
                Spacer()
                Button("Try the session editor") { editorSample = demoSession }.buttonStyle(.glass)
            }
            HStack(spacing: 16) {
                labeled("Color by") {
                    GlassSwitchBar(title: "Color by", selection: $model.dimension, options: [
                        GlassSwitchOption(value: .category, label: "Category"), GlassSwitchOption(value: .project, label: "Project"),
                    ])
                }
                Spacer()
            }
            DemoSummary(model: model)
                .sheet(item: $editorSample) { session in
                    ProjectSessionEditor(timer: editorTimer, session: session, tasks: Self.sampleTasks, day: ScreenTimePreview.day(.now),
                                         others: Self.neighbours) { segments, taskId in
                        // Demo only: keep the edit in memory so reopening shows it.
                        demoSession.segments = segments
                        demoSession.startedAt = segments.first?.start ?? demoSession.startedAt
                        demoSession.endedAt = segments.last?.end; demoSession.revision += 1
                        if let taskId { demoSession.taskId = taskId }
                        return true
                    }
                }
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .top, spacing: 16) {
                    left.frame(minWidth: 470, maxWidth: .infinity)
                    DemoTimeline(model: model).frame(minWidth: 380, maxWidth: 520)
                }
                VStack(spacing: 16) { left; DemoTimeline(model: model) }
            }
            HStack(spacing: 6) {
                Image(systemName: "gearshape")
                Text("\(model.rules.filter(\.enabled).count) of \(model.rules.count) rules on. Edit them in Settings › Screen time.")
            }.font(Typo.sn(11)).foregroundStyle(Linear.quiet)
        }
    }
    /// A stopped synthetic session with a break, for the timeline editor.
    private static let sampleTasks = [BtdTask(title: "Problem set 7"), BtdTask(title: "Midterm review")]
    private static func sampleSession() -> ProjectTimerSession {
        var session = stopped("Problem set 7", [(540, 580), (590, 630)])
        session.taskId = sampleTasks[0].id
        return session
    }
    /// Other tasks' synthetic sessions on either side, which the editor treats as walls.
    private static let neighbours = [stopped("Seminar reading · #fys", [(495, 530)]), stopped("Homework 3 · #ip", [(645, 690)])]
    private static func stopped(_ title: String, _ minutes: [(Double, Double)]) -> ProjectTimerSession {
        let base = Calendar.current.startOfDay(for: .now)
        func at(_ value: Double) -> Date { base.addingTimeInterval(value * 60) }
        let segments = minutes.map { ProjectTimerSegment(start: at($0.0), end: at($0.1)) }
        return ProjectTimerSession(id: UUID().uuidString, taskId: UUID().uuidString, taskTitle: title, deviceId: "demo",
            startedAt: segments[0].start, endedAt: segments.last?.end, status: .stopped, lastHeartbeatAt: segments.last?.end ?? segments[0].start,
            stopReason: .manual, segments: segments, revision: 1)
    }
    private var left: some View {
        VStack(spacing: 16) {
            FloatingPanel(title: "Hour by hour") { DemoChart(model: model).padding(16) }
            DemoTabs(model: model)
        }
    }
    private func labeled(_ title: String, @ViewBuilder _ content: () -> some View) -> some View {
        HStack(spacing: 8) { Text(title).font(Typo.sn(12)).foregroundStyle(Linear.quiet); content() }
    }
}

// MARK: provenance styling

struct Hatch: View {
    var color: Color = Linear.faint
    var body: some View {
        Canvas { context, size in
            var path = Path()
            var x = -size.height
            while x < size.width {
                path.move(to: CGPoint(x: x, y: size.height))
                path.addLine(to: CGPoint(x: x + size.height, y: 0))
                x += 6
            }
            context.stroke(path, with: .color(color), lineWidth: 1)
        }
    }
}

/// Solid for timer or manual, tinted for a rule, hatched for unassigned,
/// dashed outline for idle time that is not counted.
struct DemoFill: View {
    let color: Color
    let source: DemoSource
    var counted = true
    var radius: CGFloat = 5
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: radius)
        if !counted {
            shape.strokeBorder(Linear.faint, style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
        } else {
            switch source {
            case .manual, .timer: shape.fill(color.opacity(0.5)).overlay(shape.strokeBorder(color))
            case .rule: shape.fill(color.opacity(0.18)).overlay(shape.strokeBorder(color.opacity(0.55)))
            case .none: Hatch(color: Linear.faint.opacity(0.7)).background(Color.white.opacity(0.03)).clipShape(shape).overlay(shape.strokeBorder(.white.opacity(0.12)))
            }
        }
    }
}

struct DemoSwatch: View {
    let color: Color
    var hatched = false
    var body: some View {
        RoundedRectangle(cornerRadius: 2).fill(hatched ? Color.white.opacity(0.04) : color)
            .overlay { if hatched { Hatch(color: color).clipShape(RoundedRectangle(cornerRadius: 2)) } }
            .frame(width: 10, height: 10)
    }
}

struct DemoBlock: View {
    let color: Color
    let source: DemoSource
    let title: String
    let detail: String
    let duration: String
    let height: Double
    var counted = true
    var flagged = false
    var passive = false
    var dimmed = false
    var body: some View {
        ZStack(alignment: .topLeading) {
            DemoFill(color: color, source: source, counted: counted)
            if height >= 20 {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 4) {
                        Text(title).font(Typo.sn(11, .semibold)).lineLimit(1)
                        if passive { Image(systemName: "zzz").font(.system(size: 9)).foregroundStyle(Linear.quiet) }
                        if flagged { Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 9)).foregroundStyle(.orange) }
                        Spacer(minLength: 4)
                        Text(duration).font(Typo.sn(10)).foregroundStyle(Linear.silver).monospacedDigit()
                    }
                    if height >= 38 && !detail.isEmpty {
                        Text(detail).font(Typo.sn(10)).foregroundStyle(Linear.silver).lineLimit(max(1, Int(height / 15) - 1))
                    }
                }.padding(.horizontal, 6).padding(.vertical, 4)
            }
        }
        .foregroundStyle(counted ? Linear.ink : Linear.quiet)
        .frame(height: height, alignment: .top).clipShape(RoundedRectangle(cornerRadius: 5))
        .opacity(dimmed ? 0.25 : 1)
    }
}

// MARK: summary and chart

struct DemoSummary: View {
    @Bindable var model: ProjectsDemoModel
    var body: some View {
        let totals = model.totals
        let all = totals.map(\.seconds).reduce(0, +)
        let pieces = model.pieces
        let assigned = pieces.filter { $0.attribution.counted && $0.attribution.project != nil }.map(\.seconds).reduce(0, +)
        let flagged = pieces.filter(\.attribution.flagged).map(\.seconds).reduce(0, +)
        let away = pieces.filter { !$0.attribution.counted }.map(\.seconds).reduce(0, +)
        FloatingPanel(title: model.dimension == .project ? "Projects" : "Categories", trailing: {
            if model.focus != nil { Button("Show all") { model.focus = nil }.buttonStyle(.plain) }
        }) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 24) {
                    figure("On the Mac", ScreenPalette.duration(all))
                    figure("In projects", "\(ScreenPalette.duration(assigned)) · \(Int(assigned / max(1, all) * 100))%")
                    figure("Leisure during timers", ScreenPalette.duration(flagged))
                    figure("Idle, not counted", ScreenPalette.duration(away))
                }
                GeometryReader { geometry in
                    HStack(spacing: 1) {
                        ForEach(totals, id: \.key) { item in
                            Button { model.focus = model.focus == item.key ? nil : item.key } label: {
                                Group {
                                    if model.isUnassigned(item.key) { Hatch(color: model.color(item.key)).background(Color.white.opacity(0.04)) }
                                    else { model.color(item.key) }
                                }.opacity(model.keyMatchesFocus(item.key) ? 1 : 0.25)
                            }.buttonStyle(.plain)
                                .frame(width: max(0, (geometry.size.width - Double(max(0, totals.count - 1))) * item.seconds / max(1, all)))
                                .help("\(model.label(item.key)) · \(ScreenPalette.duration(item.seconds))")
                        }
                    }.clipShape(Capsule())
                }.frame(height: 16)
                // One fixed-height row in both views: unassigned categories fold into one
                // Unassigned chip, which is also the quick filter for assigning.
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 4) {
                        ForEach(totals.filter { !model.isUnassigned($0.key) }, id: \.key) { item in
                            chip(item.key, label: model.label(item.key), seconds: item.seconds, color: model.color(item.key), hatched: false)
                        }
                        Rectangle().fill(.white.opacity(0.1)).frame(width: 1, height: 16).padding(.horizontal, 4)
                        chip("unassigned", label: "Unassigned", seconds: model.unassignedSeconds, color: Linear.silver, hatched: true)
                    }
                }.frame(height: 28)
                HStack(spacing: 14) {
                    legend("Timer or by hand", .timer)
                    legend("Rule", .rule)
                    legend("Unassigned", .none)
                    HStack(spacing: 6) { DemoFill(color: .clear, source: .none, counted: false, radius: 3).frame(width: 18, height: 10); Text("Idle, not counted") }
                    HStack(spacing: 4) { Image(systemName: "zzz").font(.system(size: 9)); Text("Idle, kept") }
                    HStack(spacing: 4) { Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 9)).foregroundStyle(.orange); Text("Leisure during a timer") }
                }.font(Typo.sn(11)).foregroundStyle(Linear.quiet)
            }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
        }
    }
    private func chip(_ key: String, label: String, seconds: Double, color: Color, hatched: Bool) -> some View {
        Button { model.focus = model.focus == key ? nil : key } label: {
            HStack(spacing: 6) {
                DemoSwatch(color: color, hatched: hatched)
                Text(label)
                Text(ScreenPalette.duration(seconds)).foregroundStyle(Linear.silver).monospacedDigit()
            }.font(Typo.sn(12)).padding(.vertical, 4).padding(.horizontal, 6).contentShape(Rectangle())
                .background(model.focus == key ? .white.opacity(0.1) : .clear, in: RoundedRectangle(cornerRadius: 6))
        }.buttonStyle(.plain).fixedSize()
    }
    private func figure(_ title: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(Typo.sn(11)).foregroundStyle(Linear.quiet)
            Text(value).font(Typo.sn(16, .medium)).monospacedDigit()
        }
    }
    private func legend(_ title: String, _ source: DemoSource) -> some View {
        HStack(spacing: 6) { DemoFill(color: Color(red: 0.37, green: 0.42, blue: 0.95), source: source, radius: 3).frame(width: 18, height: 10); Text(title) }
    }
}

private struct DemoHour: Identifiable {
    let hour: Int
    let key: String
    let minutes: Double
    var id: String { "\(hour)-\(key)" }
}

struct DemoChart: View {
    @Bindable var model: ProjectsDemoModel
    var body: some View {
        let rows = hours
        let keys = model.totals.map(\.key)
        Chart(rows) { row in
            BarMark(x: .value("Hour", label(row.hour)), y: .value("Minutes", row.minutes))
                .foregroundStyle(by: .value("Key", row.key))
                .opacity(model.keyMatchesFocus(row.key) ? 1 : 0.2)
        }
        .chartForegroundStyleScale(domain: keys, range: keys.map { model.color($0) })
        .chartLegend(.hidden)
        .chartYAxis { AxisMarks(values: [0, 20, 40, 60]) { AxisGridLine(); AxisValueLabel() } }
        .frame(height: 190)
    }
    private var hours: [DemoHour] {
        var sums: [Int: [String: Double]] = [:]
        let start = Calendar.current.startOfDay(for: .now).timeIntervalSince1970
        for piece in model.pieces where piece.attribution.counted {
            var cursor = piece.start
            while cursor < piece.end {
                let hour = Int((cursor - start) / 3600)
                let edge = min(piece.end, start + Double(hour + 1) * 3600)
                sums[hour, default: [:]][model.key(piece), default: 0] += (edge - cursor) / 60
                cursor = edge
            }
        }
        let order = model.totals.map(\.key)
        let range = (sums.keys.min() ?? 8)...(sums.keys.max() ?? 17)
        return range.flatMap { hour in
            order.compactMap { key in sums[hour]?[key].map { DemoHour(hour: hour, key: key, minutes: $0) } }
                + (sums[hour] == nil ? [DemoHour(hour: hour, key: order.first ?? "", minutes: 0)] : [])
        }
    }
    private func label(_ hour: Int) -> String { hour == 12 ? "12 pm" : hour < 12 ? "\(hour) am" : "\(hour - 12) pm" }
}

// MARK: timeline

struct DemoTimeline: View {
    @Bindable var model: ProjectsDemoModel
    @State private var drag: DemoRange?
    @State private var pending: DemoRange?
    @State private var inspect: DemoRange?
    @State private var hovered: Double?
    private let scale = 90.0 / 3600
    private let gutter = 62.0

    var body: some View {
        let pieces = model.pieces
        let first = floor((pieces.map(\.start).min() ?? 0) / 3600) * 3600
        let last = ceil((pieces.map(\.end).max() ?? first + 3600) / 3600) * 3600
        let height = (last - first) * scale
        FloatingPanel(title: "Timeline", trailing: {
            Text("Left lane: what it was for · right: what you did").font(Typo.sn(11)).foregroundStyle(Linear.quiet)
        }) {
            VStack(alignment: .leading, spacing: 0) {
                GeometryReader { geometry in
                    let width = geometry.size.width
                    ZStack(alignment: .topLeading) {
                        ForEach(Array(stride(from: first, through: last, by: 3600)), id: \.self) { hour in
                            HStack(alignment: .top, spacing: 8) {
                                Text(ScreenPalette.clock(hour)).font(Typo.sn(11)).foregroundStyle(Linear.quiet).frame(width: gutter - 10, alignment: .trailing)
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
                        drag = DemoRange(start: min(a, b), end: max(a, b))
                    }.onEnded { value in
                        if let range = drag, range.end > range.start { pending = range }
                        else if abs(value.translation.height) <= 4 { inspect = range(at: first + value.location.y / scale, x: value.location.x, pieces: pieces, width: width) }
                        drag = nil
                    })
                    .onContinuousHover { phase in
                        if case .active(let point) = phase { hovered = first + point.y / scale } else { hovered = nil }
                    }
                }
                .frame(height: height)
                .padding(.trailing, 12).padding(.vertical, 12)
                status(pieces).padding(.horizontal, 12).padding(.bottom, 12)
            }
            .popover(item: $pending, arrowEdge: .leading) { range in
                DemoAssignPopover(model: model, range: range) { pending = nil }
            }
        }
        .sheet(item: $inspect) { range in DemoDetailsSheet(model: model, range: range) }
    }

    private func snap(_ time: Double) -> Double { (time / 300).rounded() * 300 }

    @ViewBuilder private func status(_ pieces: [DemoPiece]) -> some View {
        if let hovered, let piece = pieces.first(where: { $0.start <= hovered && hovered < $0.end }) {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(ScreenPalette.clock(piece.start))–\(ScreenPalette.clock(piece.end)) · \(piece.span.app) · \(piece.span.title)").lineLimit(1)
                Text(piece.attribution.reason).foregroundStyle(Linear.quiet).lineLimit(1)
            }.font(Typo.sn(11))
        } else {
            HStack { Image(systemName: "hand.draw"); Text("Drag across the day to assign a period. Click a block for details.") }
                .font(Typo.sn(11)).foregroundStyle(Linear.quiet)
        }
    }

    private func range(at time: Double, x: Double, pieces: [DemoPiece], width: Double) -> DemoRange? {
        let candidates = x < gutter + laneWidth(width) + 4 ? projectRuns(pieces) : activityRuns(pieces)
        return candidates.first { $0.start <= time && time < $0.end }.map { DemoRange(start: $0.start, end: $0.end) }
    }

    private func laneWidth(_ width: Double) -> Double { min(150, (width - gutter) * 0.36) }
    private func projectRuns(_ pieces: [DemoPiece]) -> [DemoRun] {
        model.runs(pieces.filter(\.attribution.counted)) { "\($0.attribution.project ?? "")|\($0.attribution.task ?? "")|\($0.attribution.source.rawValue)" }
    }
    private func activityRuns(_ pieces: [DemoPiece]) -> [DemoRun] {
        model.runs(pieces) { "\($0.span.id)|\($0.attribution.counted)" }
    }
    private func dimmed(_ run: DemoRun) -> Bool { model.focus != nil && !run.pieces.contains(where: model.matchesFocus) }
    private func projectTitle(_ run: DemoRun) -> String {
        guard let piece = run.pieces.first else { return "" }
        if let project = piece.attribution.project { return piece.attribution.task.map { "\(project) · \($0)" } ?? project }
        return "Unassigned"
    }
    private func projectColor(_ run: DemoRun) -> Color {
        run.pieces.first?.attribution.project.flatMap { model.project($0)?.color } ?? Linear.faint
    }

    private func lanes(_ pieces: [DemoPiece], first: Double, width: Double) -> some View {
        let lane = laneWidth(width)
        let activityX = gutter + lane + 8
        return ZStack(alignment: .topLeading) {
            ForEach(projectRuns(pieces)) { run in
                let piece = run.pieces[0]
                DemoBlock(color: projectColor(run), source: piece.attribution.source, title: projectTitle(run),
                          detail: piece.attribution.source == .none ? "" : piece.attribution.source.rawValue, duration: ScreenPalette.duration(run.seconds),
                          height: max(3, (run.end - run.start) * scale - 1), flagged: run.pieces.contains(where: \.attribution.flagged), dimmed: dimmed(run))
                    .frame(width: lane).offset(x: gutter, y: (run.start - first) * scale)
            }
            ForEach(activityRuns(pieces)) { run in
                let piece = run.pieces[0]
                DemoBlock(color: ScreenPalette.color(piece.span.category), source: .rule, title: piece.span.app, detail: piece.span.title,
                          duration: ScreenPalette.duration(run.end - run.start), height: max(3, (run.end - run.start) * scale - 1),
                          counted: piece.attribution.counted, flagged: piece.attribution.flagged, passive: piece.span.passive, dimmed: dimmed(run))
                    .frame(width: max(0, width - activityX)).offset(x: activityX, y: (run.start - first) * scale)
            }
        }
    }
}

// MARK: assignment

struct DemoAssignMenu: View {
    @Bindable var model: ProjectsDemoModel
    let pieces: [DemoPiece]
    var body: some View {
        Menu {
            Section("This period") {
                ForEach(model.projects) { project in Button(project.tag) { model.assign(pieces, project: project.tag, task: nil) } }
                Button("Unassign") { model.assign(pieces, project: nil, task: nil) }
            }
            Section("Add to a task") {
                ForEach(model.projects) { project in
                    Menu(project.tag) {
                        ForEach(project.tasks, id: \.self) { task in Button(task) { model.assign(pieces, project: project.tag, task: task) } }
                    }
                }
            }
            if let span = pieces.first?.span {
                let (kind, pattern) = model.proposedRule(for: span)
                Section("Always: \(kind.label) \(pattern)") {
                    ForEach(model.projects) { project in Button("New rule → \(project.tag)") { model.makeRule(span, project: project.tag) } }
                }
            }
        } label: {
            Image(systemName: "tag").foregroundStyle(Linear.silver)
        }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("Assign")
    }
}

struct DemoAssignPopover: View {
    @Bindable var model: ProjectsDemoModel
    let range: DemoRange
    let done: () -> Void
    var body: some View {
        let inside = model.pieces.filter { $0.end > range.start && $0.start < range.end }
        VStack(alignment: .leading, spacing: 10) {
            Text("\(ScreenPalette.clock(range.start)) to \(ScreenPalette.clock(range.end))").font(Typo.sn(13, .semibold))
            Text(Set(inside.map(\.span.app)).sorted().joined(separator: ", ")).font(Typo.sn(11)).foregroundStyle(Linear.quiet).lineLimit(2)
            Divider()
            ForEach(model.projects) { project in
                HStack(spacing: 6) {
                    Button { model.assign(range, project: project.tag, task: nil); done() } label: {
                        HStack(spacing: 6) { DemoSwatch(color: project.color); Text(project.tag) }
                    }.buttonStyle(.plain)
                    Spacer()
                    ForEach(project.tasks, id: \.self) { task in
                        Button(task) { model.assign(range, project: project.tag, task: task); done() }.buttonStyle(.plain)
                            .font(Typo.sn(11)).padding(.horizontal, 6).padding(.vertical, 2).background(.white.opacity(0.06), in: Capsule())
                    }
                }.font(Typo.sn(12))
            }
            Divider()
            HStack {
                Button("Unassign") { model.assign(range, project: nil, task: nil); done() }
                Spacer()
                Button("Cancel") { done() }.keyboardShortcut(.cancelAction)
            }.buttonStyle(.plain).font(Typo.sn(12))
            Text("Adding to a task saves a work session on it.").font(Typo.sn(11)).foregroundStyle(Linear.quiet)
        }.padding(16).frame(width: 380)
    }
}

/// The new Activity details: rows grouped by where the time went, each
/// with its reason and an Assign menu.
struct DemoDetailsSheet: View {
    @Bindable var model: ProjectsDemoModel
    let range: DemoRange
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        let inside = model.pieces.filter { $0.end > range.start && $0.start < range.end }
        let groups = Dictionary(grouping: inside) { $0.attribution.project ?? "" }.sorted { $0.key.isEmpty == $1.key.isEmpty ? $0.key < $1.key : !$0.key.isEmpty }
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("Activity details").font(Typo.sn(18, .semibold))
                Spacer()
                DemoAssignMenu(model: model, pieces: inside)
                Button("Done") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            Text("\(ScreenPalette.clock(range.start)) to \(ScreenPalette.clock(range.end)) · \(ScreenPalette.duration(inside.filter(\.attribution.counted).map(\.seconds).reduce(0, +))) recorded")
                .foregroundStyle(Linear.silver)
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    ForEach(groups, id: \.key) { group in
                        let seconds = group.value.filter(\.attribution.counted).map(\.seconds).reduce(0, +)
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: 6) {
                                DemoSwatch(color: model.project(group.key)?.color ?? Linear.faint, hatched: group.key.isEmpty)
                                Text(group.key.isEmpty ? "Unassigned" : group.key).font(Typo.sn(13, .semibold))
                                Spacer()
                                Text(ScreenPalette.duration(seconds)).monospacedDigit()
                            }
                            ForEach(group.value) { piece in
                                HStack(alignment: .top, spacing: 8) {
                                    DemoSwatch(color: ScreenPalette.color(piece.span.category))
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("\(piece.span.app) · \(piece.span.title)").lineLimit(1)
                                        Text(piece.attribution.reason).font(Typo.sn(11)).foregroundStyle(piece.attribution.flagged ? .orange : Linear.quiet)
                                        if let detail = piece.span.detail { Text(detail).font(Typo.sn(10)).foregroundStyle(Linear.faint).lineLimit(1) }
                                    }
                                    Spacer()
                                    Text(ScreenPalette.duration(piece.seconds)).monospacedDigit().foregroundStyle(piece.attribution.counted ? Linear.ink : Linear.quiet)
                                    DemoAssignMenu(model: model, pieces: [piece])
                                }.font(Typo.sn(12)).padding(.leading, 16)
                            }
                        }
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
        }.padding(24).frame(width: 640, height: 560)
    }
}

// MARK: lists

struct DemoTabs: View {
    @Bindable var model: ProjectsDemoModel
    @State private var list = "Projects"
    var body: some View {
        let counted = model.pieces.filter { $0.attribution.counted && model.matchesFocus($0) }
        FloatingPanel(title: list, trailing: {
            if let focus = model.focus {
                Button { model.focus = nil } label: {
                    HStack(spacing: 4) { Text(model.isUnassigned(focus) ? "Unassigned · \(model.label(focus))" : model.label(focus)); Image(systemName: "xmark") }
                        .font(Typo.sn(11)).padding(.horizontal, 8).padding(.vertical, 3).background(.white.opacity(0.08), in: Capsule())
                }.buttonStyle(.plain)
            }
            GlassSwitchBar(title: "List", selection: $list, labels: [model.dimension == .project ? "Projects" : "Categories", "Apps", "Windows", "Sites"])
        }) {
            VStack(spacing: 4) {
                if list == "Projects" || list == "Categories" {
                    let totals = model.totals
                    ForEach(totals, id: \.key) { item in
                        Button { model.focus = model.focus == item.key ? nil : item.key; list = "Apps" } label: {
                            rowContent(swatch: DemoSwatch(color: model.color(item.key), hatched: model.isUnassigned(item.key)),
                                       title: model.isUnassigned(item.key) ? "Unassigned · \(model.label(item.key))" : model.label(item.key),
                                       subtitle: nil, seconds: item.seconds, top: totals.first?.seconds ?? 1, color: model.color(item.key))
                        }.buttonStyle(.plain)
                    }
                } else {
                    if model.focus == "unassigned" {
                        HStack(spacing: 6) {
                            Image(systemName: "tag")
                            Text("Unassigned only. Use the tag menu on a row to assign it, or make it a rule.")
                        }.font(Typo.sn(11)).foregroundStyle(Linear.quiet).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 6).padding(.bottom, 4)
                    }
                    let groups = grouped(counted)
                    ForEach(groups, id: \.label) { group in
                        HStack(spacing: 6) {
                            rowContent(swatch: DemoSwatch(color: ScreenPalette.color(group.pieces[0].span.category)), title: group.label,
                                       subtitle: projectsLabel(group.pieces), seconds: group.seconds, top: groups.first?.seconds ?? 1,
                                       color: ScreenPalette.color(group.pieces[0].span.category))
                            DemoAssignMenu(model: model, pieces: group.pieces)
                        }
                    }
                    if groups.isEmpty { Text("Nothing recorded here.").foregroundStyle(Linear.quiet).padding(12) }
                }
                if model.dimension == .project && !model.suggestionTaken { DemoSuggestion(model: model).padding(.top, 8) }
            }.padding(10)
        }
        .onChange(of: model.dimension) { _, value in if list == "Projects" || list == "Categories" { list = value == .project ? "Projects" : "Categories" } }
        .onChange(of: model.focus) { _, value in if value == "unassigned" && (list == "Projects" || list == "Categories") { list = "Windows" } }
    }
    private func grouped(_ pieces: [DemoPiece]) -> [(label: String, seconds: Double, pieces: [DemoPiece])] {
        let key: (DemoPiece) -> String? = switch list {
        case "Windows": { $0.span.title }
        case "Sites": { $0.span.domain }
        default: { $0.span.app }
        }
        return Dictionary(grouping: pieces.filter { key($0) != nil }) { key($0)! }
            .map { (label: $0.key, seconds: $0.value.map(\.seconds).reduce(0, +), pieces: $0.value) }
            .sorted { $0.seconds > $1.seconds }
    }
    private func projectsLabel(_ pieces: [DemoPiece]) -> String {
        var sums: [String: Double] = [:]
        for piece in pieces { sums[piece.attribution.project ?? "Unassigned", default: 0] += piece.seconds }
        return sums.sorted { $0.value > $1.value }.map { "\($0.key) \(ScreenPalette.duration($0.value))" }.joined(separator: " · ")
    }
    private func rowContent(swatch: DemoSwatch, title: String, subtitle: String?, seconds: Double, top: Double, color: Color) -> some View {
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

struct DemoSuggestion: View {
    @Bindable var model: ProjectsDemoModel
    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "sparkles").foregroundStyle(Linear.violetText)
            VStack(alignment: .leading, spacing: 2) {
                Text("You put 3 “Problem set” PDFs from Downloads into #calc by hand").font(Typo.sn(12, .medium))
                Text("Make it a rule: Title contains “Problem set” → #calc").font(Typo.sn(11)).foregroundStyle(Linear.quiet)
            }
            Spacer()
            Button("Create rule") { model.acceptSuggestion() }.buttonStyle(.glass)
            Button("Not now") { model.suggestionTaken = true }.buttonStyle(.plain).foregroundStyle(Linear.quiet)
        }.padding(10).background(Linear.violetText.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
    }
}

// MARK: Settings › Screen time

/// Demo-only preview of the project sections planned for Settings › Screen time.
struct DemoScreenTimeSettings: View {
    @Bindable private var model = ProjectsDemoModel.shared
    @State private var urlPaths = true
    @State private var obsidian = true
    @State private var documents = true
    @State private var repos = true
    @State private var idleMinutes = 15
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            FloatingPanel(title: "Project matching", trailing: {
                Text("Demo preview · not saved").font(Typo.sn(11)).foregroundStyle(Linear.quiet)
            }) {
                VStack(spacing: 0) {
                    row("Record page paths", "Host and path, never the query. Lets rules match github.com/org/…", $urlPaths)
                    GlassHairline()
                    row("Record the open Obsidian note", "Read from the vault's workspace file on this Mac.", $obsidian)
                    GlassHairline()
                    row("Find open documents", "Looks up the file behind apps like UPDF that only report a title.", $documents)
                    GlassHairline()
                    row("Match git repositories", "Editors and terminals report the repo of the open folder.", $repos)
                    GlassHairline()
                    GlassRow(label: "Idle after", detail: "Sleep, lock and lid close always pause. A running timer keeps idle time.") {
                        Stepper("\(idleMinutes) min", value: $idleMinutes, in: 1...60)
                    }
                }
            }
            DemoRules(model: model)
        }
    }
    private func row(_ label: String, _ detail: String, _ value: Binding<Bool>) -> some View {
        GlassRow(label: label, detail: detail) { Toggle(label, isOn: value).labelsHidden() }
    }
}

struct DemoRules: View {
    @Bindable var model: ProjectsDemoModel
    var body: some View {
        FloatingPanel(title: "Project rules", count: model.rules.count, trailing: {
            Text("Most specific match wins: file path › git repo › site › title › app").font(Typo.sn(11)).foregroundStyle(Linear.quiet)
        }) {
            VStack(spacing: 2) {
                ForEach(model.projects) { project in
                    let rules = model.rules.indices.filter { model.rules[$0].project == project.tag }
                    if !rules.isEmpty {
                        HStack(spacing: 6) { DemoSwatch(color: project.color); Text(project.tag).font(Typo.sn(12, .semibold)); Spacer() }
                            .padding(.horizontal, 8).padding(.top, 8)
                        ForEach(rules, id: \.self) { index in
                            HStack(spacing: 10) {
                                Toggle("", isOn: $model.rules[index].enabled).toggleStyle(.switch).controlSize(.mini).labelsHidden()
                                Text(model.rules[index].kind.label).foregroundStyle(Linear.quiet).frame(width: 96, alignment: .leading)
                                Text(model.rules[index].pattern).lineLimit(1)
                                if model.rules[index].passive {
                                    Text("counts while idle").font(Typo.sn(10)).padding(.horizontal, 6).padding(.vertical, 1).background(.white.opacity(0.07), in: Capsule())
                                }
                                Spacer()
                                if let note = model.rules[index].note { Text(note).font(Typo.sn(11)).foregroundStyle(Linear.quiet) }
                                Text(model.rules[index].enabled ? "From Sep 2" : "Off").font(Typo.sn(11)).foregroundStyle(Linear.quiet).frame(width: 70, alignment: .trailing)
                            }.font(Typo.sn(12)).padding(.horizontal, 8).padding(.vertical, 4).padding(.leading, 16)
                        }
                    }
                }
            }.padding(.bottom, 10)
        }
    }
}
#endif
