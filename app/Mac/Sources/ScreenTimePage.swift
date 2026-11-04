import SwiftUI
import BtdKit

struct ScreenTimePage: View {
    @Bindable var model: AppModel
    private var date: Date {
        get { model.screenDate }
        nonmutating set { model.screenDate = newValue }
    }
    private var range: Int { model.screenRange }
    @State private var report: ScreenReportResponse?
    /// "category" or "project": what the summary, chart, lists and timeline are colored by.
    @AppStorage("screen.colorBy") private var colorBy = "category"
    @State private var focus: String?
    @State private var lensCache = ProjectLensCache()
    @State private var rangeTotals: ProjectRangeTotals?
    private var projectMode: Bool { colorBy == "project" && model.projects != nil }
    private var category: String? {
        get { model.screenCategory }
        nonmutating set { model.screenCategory = newValue }
    }

    var body: some View { page }
    @ViewBuilder private var page: some View {
        if let screen = model.screenTime {
            VStack(alignment: .leading, spacing: 16) {
                controls(screen)
                if let note = screen.permissionNote { Text(note).foregroundStyle(.orange) }
                if let error = screen.error { Text(error).foregroundStyle(Linear.silver) }
                if screen.loading { ProgressView() }
                if let day = screen.day, projectMode, let projects = model.projects {
                    let totals = range == 1 ? [day.summary].compactMap { $0 } : screen.overview?.days.map(\.summary) ?? []
                    projectPage(day, summary: ScreenSummary.merge(totals), projects: projects, screen: screen)
                } else if let day = screen.day {
                    let totals = range == 1 ? [day.summary].compactMap { $0 } : screen.overview?.days.map(\.summary) ?? []
                    let summary = ScreenSummary.merge(totals)
                    Text(periodTitle).font(Typo.sn(13, .semibold))
                    metrics(summary, day: day)
                    categories(summary, day: day)
                    insights(day, summary: summary)
                    if let timer = model.projectTimer {
                        ProjectWorkTimeline(timer: timer, tasks: model.tasks, date: date, day: day)
                    }
                    ViewThatFits(in: .horizontal) {
                        HStack(alignment: .top, spacing: 16) {
                            chartsAndRankings(summary, day: day, screen: screen).frame(minWidth: 470, maxWidth: .infinity)
                            timeline(day).frame(minWidth: 340, maxWidth: 450)
                        }
                        VStack(spacing: 16) {
                            chartsAndRankings(summary, day: day, screen: screen)
                            timeline(day)
                        }
                    }
                }
            }
            .task(id: "\(DayKey.string(for: date))-\(range)") { await screen.load(date: date, days: range) }
            .task(id: "\(DayKey.string(for: date))-\(range)-\(colorBy)") { await loadProjects() }
            .sheet(isPresented: Binding(get: { report != nil }, set: { if !$0 { report = nil } })) {
                if let report {
                    ScreenDayReportView(response: report, title: date.formatted(.dateTime.weekday(.wide).month(.wide).day()),
                        rewrite: report.status == "off" ? nil : { [date] in try await model.screenTime?.rewriteReport(date: date) })
                }
            }
            .onChange(of: range) { _, _ in category = nil; focus = nil }
            .onChange(of: date) { _, _ in category = nil; focus = nil }
        } else { Text("Sign in to view screen time.") }
    }
    // MARK: project mode

    @ViewBuilder private func projectPage(_ day: ScreenDay, summary: ScreenSummary?, projects: ProjectsModel, screen: ScreenTimeModel) -> some View {
        Text(periodTitle).font(Typo.sn(13, .semibold))
        metrics(summary, day: day)
        if let error = projects.error { Text(error).font(Typo.sn(12)).foregroundStyle(Linear.silver) }
        if projects.state.projects.isEmpty {
            GlassNote("No projects yet. Promote a tag to a project in Settings › Screen time, then add rules or assign time here.")
        }
        if range == 1 {
            let lens = ProjectLens(day: day, attribution: lensCache.attribution(day: day, projects: projects, sessions: model.projectTimer?.allSessions ?? [],
                                                                               tasks: model.tasks, now: Date.now.addingTimeInterval(model.projectTimer?.serverOffset ?? 0)),
                                   projects: projects, tasks: model.tasks, sessions: model.projectTimer?.allSessions ?? [])
            let actions = projectActions(projects, day: day)
            ProjectSummaryPanel(lens: lens, focus: $focus)
            insights(day, summary: summary)
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .top, spacing: 16) {
                    projectLists(lens, actions: actions).frame(minWidth: 470, maxWidth: .infinity)
                    ProjectTimeline(lens: lens, focus: focus, actions: actions).frame(minWidth: 380, maxWidth: 520)
                }
                VStack(spacing: 16) {
                    projectLists(lens, actions: actions)
                    ProjectTimeline(lens: lens, focus: focus, actions: actions)
                }
            }
        } else {
            ProjectRangePanel(totals: rangeTotals, projects: projects, online: projects.online)
            chartsAndRankings(summary, day: day, screen: screen)
        }
    }
    private func projectLists(_ lens: ProjectLens, actions: ProjectActions) -> some View {
        VStack(spacing: 16) {
            FloatingPanel(title: "Hour by hour") { ProjectHourChart(lens: lens, focus: focus) }
            ProjectTabs(lens: lens, focus: $focus, actions: actions)
        }
    }
    private func projectActions(_ projects: ProjectsModel, day: ScreenDay) -> ProjectActions {
        let ruleStart = min(day.date, DayKey.string(for: .now))
        return ProjectActions(
            canEdit: projects.canEdit,
            canEditSessions: model.projectTimer?.online == true,
            tasks: model.projectTaskGroups,
            assign: { ranges, project in
                Task { for range in ranges { guard await projects.assign(start: range.start, end: range.end, project: project) else { break } } }
            },
            addToTask: { ranges, task in
                Task { [model] in _ = await model.addToTask(ranges, task: task) }
            },
            makeRule: { kind, pattern, project in
                Task { await projects.addRule(kind: kind, pattern: pattern, project: project, from: ruleStart) }
            },
            editor: { [model] session in
                ProjectSessionEditor(timer: model.projectTimer!, session: session, tasks: model.tasks, day: day)
            })
    }
    private func loadProjects() async {
        guard projectMode, let projects = model.projects else { return }
        await projects.refresh()
        await projects.loadSuggestions()
        if range == 1 {
            let start = Calendar.current.startOfDay(for: date)
            let end = Calendar.current.date(byAdding: .day, value: 1, to: start) ?? start.addingTimeInterval(86400)
            await projects.loadPeriods(from: start.timeIntervalSince1970, to: end.timeIntervalSince1970)
        } else {
            rangeTotals = nil
            let from = Calendar.current.date(byAdding: .day, value: -(range - 1), to: date) ?? date
            rangeTotals = await projects.totals(from: DayKey.string(for: from), to: DayKey.string(for: date), timeZone: TimeZone.current.identifier)
        }
    }
    private var periodTitle: String {
        if range == 1 { return date.formatted(.dateTime.weekday(.wide).month(.wide).day()) }
        let start = Calendar.current.date(byAdding: .day, value: -(range - 1), to: date) ?? date
        return "\(start.formatted(date: .abbreviated, time: .omitted)) to \(date.formatted(date: .abbreviated, time: .omitted))"
    }
    private func controls(_ screen: ScreenTimeModel) -> some View {
        HStack(spacing: 10) {
            Button { move(-range) } label: { Image(systemName: "chevron.left") }.help("Previous period")
            DatePicker("Day", selection: $model.screenDate, displayedComponents: .date).labelsHidden().frame(width: 120)
            Button("Today") { date = .now }
            Button { move(range) } label: { Image(systemName: "chevron.right") }.help("Next period")
            Spacer(minLength: 8)
            if model.projects != nil {
                GlassSwitchBar(title: "Color by", selection: $colorBy, options: [
                    GlassSwitchOption(value: "category", label: "Category"), GlassSwitchOption(value: "project", label: "Project"),
                ])
            }
            GlassSwitchBar(title: "Range", selection: $model.screenRange, options: [
                GlassSwitchOption(value: 1, label: "Day"), GlassSwitchOption(value: 7, label: "Week"), GlassSwitchOption(value: 30, label: "Month"),
            ])
            Button { screen.refreshPermissions(); Task { await screen.upload(); await screen.load(date: date, days: range) } } label: { Image(systemName: "arrow.clockwise") }.help("Refresh screen time")
        }.buttonStyle(.plain)
    }
    private func move(_ days: Int) { date = Calendar.current.date(byAdding: .day, value: days, to: date) ?? date }
    private func metrics(_ summary: ScreenSummary?, day: ScreenDay) -> some View {
        let stats = day.activityStats
        let total = summary?.total ?? 0
        let focus = ["code", "writing", "design", "research"].reduce(0) { $0 + (summary?.categories[$1] ?? 0) }
        return ScreenMetricsLayout {
            metric("On the Mac", ScreenPalette.duration(total), range == 1 ? "Recorded activity" : "Across \(range) days")
            metric("Focus work", ScreenPalette.duration(focus), "\(Int(focus / max(1, total) * 100))% of recorded time")
            metric("App switches", "\(summary?.switches ?? 0)", "\(Int(Double(summary?.switches ?? 0) / max(1, total / 3600))) per active hour")
            metric("Apps", "\(summary?.apps.count ?? 0)", "In this period")
            if range == 1 {
                metric("Active", stats.first.flatMap { first in stats.last.map { "\(ScreenPalette.clock(first, zone: day.timeZone)) to \(ScreenPalette.clock($0, zone: day.timeZone))" } } ?? "No activity", "First to last activity")
                metric("Longest focus", ScreenPalette.duration(stats.longestFocus?.seconds ?? 0), "\(stats.focusSessions.filter { $0.seconds >= 1500 }.count) deep work sessions")
                metric("Sittings", "\(stats.sittings.count)", "\(ScreenPalette.duration(stats.sittings.map(\.seconds).reduce(0, +) / Double(max(1, stats.sittings.count)))) on average")
                metric("Longest break", ScreenPalette.duration(stats.longestBreak?.seconds ?? 0), stats.longestBreak.map { "\(ScreenPalette.clock($0.start, zone: day.timeZone)) to \(ScreenPalette.clock($0.end, zone: day.timeZone))" } ?? "No recorded gap")
            }
        }
    }
    private func metric(_ title: String, _ value: String, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(Typo.sn(12)).foregroundStyle(Linear.silver)
            Text(value).font(Typo.sn(value.count > 12 ? 16 : 24, .medium)).monospacedDigit().lineLimit(2)
            Text(detail).font(Typo.sn(11)).foregroundStyle(Linear.silver).lineLimit(2)
        }.frame(maxWidth: .infinity, minHeight: 68, maxHeight: .infinity, alignment: .topLeading).padding(12).modifier(Surface())
    }
    private func categories(_ summary: ScreenSummary?, day: ScreenDay) -> some View {
        let counts = summary?.categories ?? [:]
        let keys = ScreenPalette.keys(counts)
        return FloatingPanel(title: "Categories", trailing: {
            if category != nil { Button("Show all") { category = nil }.buttonStyle(.plain) }
        }) {
            VStack(alignment: .leading, spacing: 12) {
                if keys.isEmpty { Text("No recorded activity in this period.").foregroundStyle(Linear.silver) }
                else {
                    GeometryReader { geometry in
                        HStack(spacing: 1) {
                            ForEach(keys, id: \.self) { key in
                                Button { category = category == key ? nil : key } label: {
                                    ScreenPalette.color(key).opacity(category == nil || category == key ? 1 : 0.25)
                                }.buttonStyle(.plain)
                                    .frame(width: max(0, (geometry.size.width - Double(max(0, keys.count - 1))) * (counts[key] ?? 0) / max(1, counts.values.reduce(0, +))))
                                    .help("\(ScreenPalette.label(key)) · \(ScreenPalette.duration(counts[key] ?? 0))")
                                    .accessibilityLabel("Filter \(ScreenPalette.label(key))")
                            }
                        }.clipShape(Capsule())
                    }.frame(height: 16).accessibilityIdentifier("screen.categoryBar")
                    FlowLayout {
                        ForEach(keys, id: \.self) { key in
                            Button { category = category == key ? nil : key } label: {
                                HStack(spacing: 6) {
                                    RoundedRectangle(cornerRadius: 2).fill(ScreenPalette.color(key)).frame(width: 9, height: 9)
                                    Text(ScreenPalette.label(key))
                                    Text(ScreenPalette.duration(counts[key] ?? 0)).foregroundStyle(Linear.silver).monospacedDigit()
                                }.font(Typo.sn(12)).padding(.vertical, 4).padding(.horizontal, 6)
                                    .contentShape(Rectangle())
                                    .background(category == key ? .white.opacity(0.1) : .clear, in: RoundedRectangle(cornerRadius: 6))
                            }.buttonStyle(.plain).accessibilityIdentifier("screen.category.\(key)")
                                .accessibilityAddTraits(category == key ? .isSelected : [])
                        }
                    }
                    if let category {
                        Text("\(ScreenPalette.label(category)) highlighted in the chart and timeline.").font(Typo.sn(11)).foregroundStyle(Linear.silver)
                        if range == 1 {
                            let detail = day.breakdown(from: day.dayStart ?? 0, to: day.dayEnd ?? .greatestFiniteMagnitude, category: category)
                            ScreenBreakdownView(title: ScreenPalette.label(category), summary: detail)
                        }
                    }
                }
            }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
        }
    }
    @ViewBuilder private func insights(_ day: ScreenDay, summary: ScreenSummary?) -> some View {
        if range == 1 && day.summary != nil {
            FloatingPanel(title: "Insights", trailing: {
                Text("From recorded activity").font(Typo.sn(11)).foregroundStyle(Linear.silver)
                Button("Open day report") { Task { await openReport(day) } }.font(Typo.sn(12, .medium)).foregroundStyle(Linear.violetText)
                    .buttonStyle(.plain).accessibilityIdentifier("screen.openReport")
            }) {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 240), alignment: .topLeading)], alignment: .leading, spacing: 16) {
                    ForEach(day.insights) { insight in
                        VStack(alignment: .leading, spacing: 6) {
                            Text(insight.title).font(Typo.sn(13, .medium))
                            Text(insight.detail).font(Typo.sn(12)).foregroundStyle(Linear.silver).fixedSize(horizontal: false, vertical: true)
                        }.frame(maxWidth: .infinity, alignment: .leading)
                    }
                }.padding(16)
            }
        }
    }
    private func openReport(_ day: ScreenDay) async {
        let calendar = Calendar.current
        let done = model.tasks.filter { $0.deletedAt == nil && $0.stage == .done && $0.finishedAt.map { calendar.isDate($0, inSameDayAs: date) } == true }.count
        report = await model.screenTime?.report(date: date, day: day, tasksDone: done)
    }
    private func chartsAndRankings(_ summary: ScreenSummary?, day: ScreenDay, screen: ScreenTimeModel) -> some View {
        VStack(spacing: 16) {
            FloatingPanel(title: range == 1 ? "Hour by hour" : "Recent days") {
                ScreenUsageChart(buckets: buckets(summary, screen: screen), day: range == 1 ? day : nil, category: category, hourly: range == 1)
            }
            ScreenRankings(summary: summary)
        }
    }
    private func timeline(_ day: ScreenDay) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if range != 1 { Text("Timeline for \(date.formatted(date: .abbreviated, time: .omitted))").font(Typo.sn(12)).foregroundStyle(Linear.silver) }
            ScreenTimeline(day: day, category: category)
        }
    }
    private func buckets(_ summary: ScreenSummary?, screen: ScreenTimeModel) -> [ScreenUsageBucket] {
        if range == 1 {
            return (0..<24).map { hour in
                ScreenUsageBucket(id: hour, label: hour == 0 ? "12 am" : hour < 12 ? "\(hour) am" : hour == 12 ? "12 pm" : "\(hour - 12) pm",
                    categories: summary?.hourly.indices.contains(hour) == true ? summary!.hourly[hour] : [:], summary: nil)
            }
        }
        let days = Dictionary((screen.overview?.days ?? []).map { ($0.date, $0.summary) }, uniquingKeysWith: { first, _ in first })
        return (0..<range).map { index in
            let item = Calendar.current.date(byAdding: .day, value: index - range + 1, to: date) ?? date
            let summary = days[DayKey.string(for: item)]
            return ScreenUsageBucket(id: index, label: item.formatted(.dateTime.month(.abbreviated).day()), categories: summary?.categories ?? [:], summary: summary)
        }
    }
}
