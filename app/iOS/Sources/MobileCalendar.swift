import SwiftUI
import BtdKit
import BtdUI

/// A compact month with dots and weather, then the selected day: events, tasks,
/// screen time and the morning brief. Week view is Mac only.
struct MobileCalendar: View {
    @Bindable var client: TaskClient
    let open: (BtdTask) -> Void
    @State private var month = Date.now
    @State private var selected = Date.now
    @State private var feed: CalendarModel?
    @State private var feedOwner: String?
    @State private var draft = ""
    private var calendar: Calendar { var value = Calendar.current; value.firstWeekday = 2; return value }
    private var key: String { DayKey.string(for: selected) }
    private var dates: [Date] { CalendarGrid.month(of: month) }
    private var feedKey: String { (client.session?.key ?? "demo") + "|" + (client.api.map { String(describing: ObjectIdentifier($0)) } ?? "offline") }
    /// Includes the model, so the first load cannot run before the model exists.
    private var rangeKey: String { feedKey + "|" + DayKey.string(for: dates.first ?? month) + "|\(feed != nil)" }

    /// Open tasks by due day, built once per render rather than filtered for each cell.
    private var openByDay: [String: [BtdTask]] {
        Dictionary(grouping: client.tasks.filter { $0.isActive && $0.stage != .done && $0.due != nil }) { $0.due ?? "" }
            .mapValues { $0.sorted { ($0.urgency(), $0.importance) > ($1.urgency(), $1.importance) } }
    }
    private func done(on day: Date) -> [BtdTask] {
        client.tasks.filter { $0.deletedAt == nil && $0.stage == .done && $0.finishedAt.map { calendar.isDate($0, inSameDayAs: day) } == true }
    }

    var body: some View {
        let events = feed?.events(on: selected) ?? []
        let due = openByDay
        let openTasks = due[key] ?? [], doneTasks = done(on: selected)
        List {
            Section { grid(due) }
            if let weather = feed?.briefDays[key] {
                Section {
                    Label { Text(weather.forecast ? "Forecast · \(weather.weather.headline)" : weather.weather.headline) }
                        icon: { Image(systemName: CalendarStyle.symbol(weather.weather.glyph)).symbolRenderingMode(.hierarchical) }
                    if let mood = weather.mood { Text(mood).foregroundStyle(.secondary) }
                }
            }
            Section("Schedule") {
                if events.isEmpty { Text(feed?.connected == true ? "No events" : "Connect Google Calendar in Settings on the Mac").foregroundStyle(.secondary) }
                ForEach(events) { event in eventRow(event) }
            }
            Section("Tasks") {
                if openTasks.isEmpty && doneTasks.isEmpty { Text("No tasks due").foregroundStyle(.secondary) }
                ForEach(openTasks + doneTasks) { MobileTaskRow(client: client, task: $0, open: self.open) }
                HStack {
                    TextField("Add a task for this day", text: $draft).onSubmit(addTask).submitLabel(.done)
                    Button(action: addTask) { Image(systemName: "plus.circle.fill") }
                        .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty).accessibilityLabel("Add task for selected day")
                }
            }
            screenSection
            Section {
                NavigationLink { brief } label: {
                    Label(feed?.briefs[key]?.brief != nil ? "Morning brief" : "No brief for this day", systemImage: "newspaper")
                }.disabled(feed?.briefs[key]?.brief == nil)
            }
        }
        .refreshable { if let first = dates.first, let last = dates.last { await feed?.load(from: first, to: last, force: true) } }
        .task(id: feedKey) {
            // Returning to this tab reruns the task; keep the model and what it has loaded.
            guard feedOwner != feedKey else { return }
            feedOwner = feedKey
            feed = client.connected ? CalendarModel(api: client.demo ? nil : client.api, directory: client.accountDirectory.appendingPathComponent("calendar")) : nil
        }
        .task(id: rangeKey) { if let first = dates.first, let last = dates.last { await feed?.load(from: first, to: last) } }
        .task(id: key + feedKey) {
            guard let feed else { return }
            async let brief: Void = feed.brief(for: selected)
            async let report: Void = feed.report(for: selected)
            _ = await (brief, report)
        }
    }

    private func grid(_ due: [String: [BtdTask]]) -> some View {
        VStack(spacing: 8) {
            HStack {
                Text(month.formatted(.dateTime.month(.wide).year())).font(.headline)
                Spacer()
                Button { shift(-1) } label: { Image(systemName: "chevron.left").frame(width: 44, height: 44) }.accessibilityLabel("Previous month")
                Button("Today") { month = .now; selected = .now }
                Button { shift(1) } label: { Image(systemName: "chevron.right").frame(width: 44, height: 44) }.accessibilityLabel("Next month")
            }.buttonStyle(.borderless)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 2), count: 7), spacing: 4) {
                ForEach(["M", "T", "W", "T", "F", "S", "S"].enumerated().map { $0 }, id: \.offset) { Text($0.element).font(.caption2).foregroundStyle(.secondary) }
                ForEach(dates, id: \.self) { date in cell(date, tasks: due[DayKey.string(for: date)] ?? []) }
            }
        }
    }
    private func cell(_ date: Date, tasks: [BtdTask]) -> some View {
        let key = DayKey.string(for: date), chosen = calendar.isDate(date, inSameDayAs: selected), today = calendar.isDateInToday(date)
        let inMonth = calendar.isDate(date, equalTo: month, toGranularity: .month)
        let events = feed?.events(onDay: key) ?? []
        var dots: [Color] = events.prefix(3).map { CalendarStyle.color(feed?.color(of: $0) ?? "#8a8f98") }
        dots += tasks.prefix(max(0, 3 - dots.count)).map { TaskColors.urgency($0.urgency()) ?? .secondary }
        return Button { selected = date } label: {
            VStack(spacing: 3) {
                Text("\(calendar.component(.day, from: date))").font(.callout.weight(today || chosen ? .semibold : .regular)).monospacedDigit()
                    .foregroundStyle(chosen ? .white : today ? Color.accentColor : inMonth ? .primary : .secondary)
                    .frame(width: 30, height: 30).background { if chosen { Circle().fill(today ? Color.accentColor : Color.secondary.opacity(0.5)) } }
                HStack(spacing: 2) { ForEach(Array(dots.enumerated()), id: \.offset) { Circle().fill($0.element).frame(width: 5, height: 5) } }.frame(height: 5)
                if let weather = feed?.briefDays[key] {
                    Image(systemName: CalendarStyle.symbol(weather.weather.glyph)).symbolRenderingMode(.hierarchical).font(.caption2).foregroundStyle(.secondary)
                        .opacity(weather.forecast ? 0.7 : 1)
                } else { Color.clear.frame(height: 12) }
            }.frame(maxWidth: .infinity, minHeight: 58).opacity(inMonth ? 1 : 0.5).contentShape(Rectangle())
        }.buttonStyle(.plain)
            .accessibilityLabel("\(date.formatted(date: .complete, time: .omitted)), \(events.count) events, \(tasks.count) tasks due")
            .accessibilityAddTraits(chosen ? .isSelected : [])
    }

    private func eventRow(_ event: CalendarEvent) -> some View {
        let row = HStack(spacing: 10) {
            Circle().fill(CalendarStyle.color(feed?.color(of: event) ?? "#8a8f98")).frame(width: 8, height: 8)
            VStack(alignment: .leading, spacing: 2) {
                Text(event.title).foregroundStyle(.primary)
                Text([CalendarStyle.range(event), event.location].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
            }
        }.frame(minHeight: 44)
        return Group {
            if let link = event.link, let url = URL(string: link) { Link(destination: url) { row } } else { row }
        }
    }

    @ViewBuilder private var screenSection: some View {
        let summary = feed?.screen[key], report = feed?.reports[key]?.report
        if let summary, summary.total >= 60 {
            Section("Screen time") {
                HStack {
                    Text(ScreenStyle.duration(summary.total)).font(.title3.weight(.semibold)).monospacedDigit()
                    Spacer()
                    if let score = report?.score ?? feed?.scores[key] {
                        Label { Text("\(score)").monospacedDigit() } icon: { Circle().fill(DayScoreRing.color(score)).frame(width: 8, height: 8) }
                            .accessibilityLabel("Day score \(score) of 100")
                    }
                }
                ForEach(ScreenStyle.keys(summary.categories).prefix(3), id: \.self) { category in
                    HStack {
                        Circle().fill(ScreenStyle.color(category)).frame(width: 8, height: 8)
                        Text(ScreenStyle.label(category))
                        Spacer()
                        Text(ScreenStyle.duration(summary.categories[category] ?? 0)).foregroundStyle(.secondary).monospacedDigit()
                    }
                }
                if let report, !report.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(report.headline).font(.subheadline.weight(.medium))
                        Text(report.summary).font(.subheadline).foregroundStyle(.secondary)
                    }
                }
            }
        }
    }

    private var brief: some View {
        ScrollView {
            if let value = feed?.briefs[key]?.brief { MorningBriefSections(brief: value, hairline: Color.secondary.opacity(0.25)).padding() }
        }.navigationTitle(selected.formatted(.dateTime.weekday(.wide).month(.abbreviated).day())).navigationBarTitleDisplayMode(.inline)
    }

    private func shift(_ value: Int) {
        month = calendar.date(byAdding: .month, value: value, to: month) ?? month
        selected = calendar.isDate(month, equalTo: .now, toGranularity: .month) ? .now : (calendar.dateInterval(of: .month, for: month)?.start ?? month)
    }
    private func addTask() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        if client.capture("\(text) due:\(key)") { draft = "" }
    }
}
