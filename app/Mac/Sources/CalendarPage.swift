import SwiftUI
import BtdKit
import BtdUI

/// Month and Week over tasks, Google Calendar events, the morning brief's
/// weather and each day's screen time, with the selected day beside it.
/// The page is the only scroll view: Week shows the whole day and the day
/// column stays short, opening sheets for an event, the brief and the report.
struct CalendarPage: View {
    @Bindable var model: AppModel
    @AppStorage("calendar.mode") private var mode = CalendarMode.month
    @State private var anchor = Date.now
    @State private var selected = Date.now
    @State private var event: CalendarEvent?
    private var calendar: Calendar { var value = Calendar.current; value.firstWeekday = 2; return value }
    private var feed: CalendarModel? { model.calendar }

    private var dates: [Date] {
        switch mode {
        case .month:
            guard let interval = calendar.dateInterval(of: .month, for: anchor) else { return [] }
            let offset = (calendar.component(.weekday, from: interval.start) + 5) % 7
            return (0..<42).compactMap { calendar.date(byAdding: .day, value: $0 - offset, to: interval.start) }
        case .week:
            guard let start = calendar.dateInterval(of: .weekOfYear, for: anchor)?.start else { return [] }
            return (0..<7).compactMap { calendar.date(byAdding: .day, value: $0, to: start) }
        }
    }
    private var title: String {
        switch mode {
        case .month: return anchor.formatted(.dateTime.month(.wide).year())
        case .week:
            guard let first = dates.first, let last = dates.last else { return "" }
            let sameMonth = calendar.isDate(first, equalTo: last, toGranularity: .month)
            return first.formatted(.dateTime.month(.abbreviated).day()) + " – " + (sameMonth ? last.formatted(.dateTime.day()) : last.formatted(.dateTime.month(.abbreviated).day())) + ", " + last.formatted(.dateTime.year())
        }
    }

    var body: some View {
        let dates = self.dates
        let index = CalendarIndex(dates: dates + [selected], tasks: model.filtered, feed: feed)
        let rangeKey = (dates.first.map { DayKey.string(for: $0) } ?? "") + "|" + (dates.last.map { DayKey.string(for: $0) } ?? "")
        HStack(alignment: .top, spacing: 16) {
            FloatingPanel(title: title, trailing: { controls }) {
                Group {
                    switch mode {
                    case .month: CalendarMonthGrid(model: model, dates: dates, anchor: anchor, selected: $selected, index: index)
                    case .week: CalendarWeekGrid(model: model, dates: dates, selected: $selected, index: index) { event = $0 }
                    }
                }.modifier(ContentSwap(value: mode))
            }
            CalendarInspector(model: model, date: selected, day: index.day(selected)) { event = $0 }.frame(width: 340)
        }
        .task(id: rangeKey) {
            guard let first = dates.first, let last = dates.last else { return }
            await feed?.load(from: first, to: last)
        }
        .sheet(item: $event) { value in CalendarEventSheet(event: value, source: feed?.sources[value.calendarId]) }
    }

    private var controls: some View {
        HStack(spacing: 8) {
            GlassSwitchBar(title: "Calendar view", selection: $mode, options: CalendarMode.allCases.map { GlassSwitchOption(value: $0, label: $0.rawValue) })
            HStack(spacing: 4) {
                Button { shift(-1) } label: { Image(systemName: "chevron.left") }
                    .accessibilityLabel(mode == .month ? "Previous month" : "Previous week").keyboardShortcut(.leftArrow, modifiers: .command)
                Button("Today") { anchor = .now; selected = .now }
                Button { shift(1) } label: { Image(systemName: "chevron.right") }
                    .accessibilityLabel(mode == .month ? "Next month" : "Next week").keyboardShortcut(.rightArrow, modifiers: .command)
            }.buttonStyle(.glass).tint(.clear).foregroundStyle(Linear.ink)
        }
    }
    private func shift(_ value: Int) {
        anchor = calendar.date(byAdding: mode == .month ? .month : .weekOfYear, value: value, to: anchor) ?? anchor
        if mode == .week || !calendar.isDate(selected, equalTo: anchor, toGranularity: .month) {
            selected = mode == .week ? (calendar.date(byAdding: .weekOfYear, value: value, to: selected) ?? anchor) : (calendar.dateInterval(of: .month, for: anchor)?.start ?? anchor)
        }
    }
}

enum CalendarMode: String, CaseIterable, Hashable, Sendable { case month = "Month", week = "Week" }

struct CalendarDay {
    let date: Date
    let key: String
    let events: [CalendarEvent]
    let open: [BtdTask]
    let done: [BtdTask]
    let weather: BriefDay?
    let screen: ScreenSummary?
    let score: Int?
    var count: Int { events.count + open.count + done.count }
}

/// Everything placed on the visible days, sorted once per render: one pass over
/// tasks and one over events, instead of filtering both again for every cell.
struct CalendarIndex {
    private var days: [String: CalendarDay] = [:]
    private let feed: CalendarModel?
    init(dates: [Date], tasks: [BtdTask], feed: CalendarModel?) {
        self.feed = feed
        let calendar = Calendar.current
        let keys = Set(dates.map { DayKey.string(for: $0) })
        var open: [String: [BtdTask]] = [:], done: [String: [BtdTask]] = [:], events: [String: [CalendarEvent]] = [:]
        for task in tasks where task.deletedAt == nil {
            if task.stage == .done {
                if let finished = task.finishedAt { let key = DayKey.string(for: finished); if keys.contains(key) { done[key, default: []].append(task) } }
            } else if task.isActive, let due = task.due, keys.contains(due) { open[due, default: []].append(task) }
        }
        if let first = dates.min(), let last = dates.max(), let end = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: last)) {
            let start = calendar.startOfDay(for: first)
            for event in feed?.events ?? [] {
                guard let from = event.startDate, let to = event.endDate, from < end, to > start || from == to else { continue }
                var day = calendar.startOfDay(for: max(from, start))
                while day < min(max(to, from.addingTimeInterval(1)), end) {
                    let key = DayKey.string(for: day)
                    if keys.contains(key) { events[key, default: []].append(event) }
                    guard let next = calendar.date(byAdding: .day, value: 1, to: day) else { break }
                    day = next
                }
            }
        }
        for date in dates {
            let key = DayKey.string(for: date)
            guard days[key] == nil else { continue }
            days[key] = CalendarDay(date: date, key: key,
                events: (events[key] ?? []).sorted { ($0.allDay ? 0 : 1, $0.startDate ?? .distantPast) < ($1.allDay ? 0 : 1, $1.startDate ?? .distantPast) },
                open: (open[key] ?? []).sorted { ($0.urgency(), $0.importance) > ($1.urgency(), $1.importance) },
                done: done[key] ?? [], weather: feed?.briefDays[key], screen: feed?.screen[key], score: feed?.scores[key])
        }
    }
    func day(_ date: Date) -> CalendarDay {
        let key = DayKey.string(for: date)
        return days[key] ?? CalendarDay(date: date, key: key, events: [], open: [], done: [], weather: nil, screen: nil, score: nil)
    }
}

private func color(_ model: AppModel, _ event: CalendarEvent) -> Color { CalendarStyle.color(model.calendar?.color(of: event) ?? "#8a8f98") }

// MARK: - Month

private struct CalendarMonthGrid: View {
    @Bindable var model: AppModel
    let dates: [Date]
    let anchor: Date
    @Binding var selected: Date
    let index: CalendarIndex
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 6), count: 7)
    var body: some View {
        LazyVGrid(columns: columns, spacing: 6) {
            ForEach(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], id: \.self) {
                Text($0).font(Typo.sn(11, .medium)).foregroundStyle(Linear.quiet).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8).padding(.top, 4)
            }
            ForEach(dates, id: \.self) { date in
                CalendarMonthCell(model: model, day: index.day(date), inMonth: Calendar.current.isDate(date, equalTo: anchor, toGranularity: .month),
                                  selected: Calendar.current.isDate(date, inSameDayAs: selected)) { selected = date }
            }
        }.padding(12)
    }
}

private struct CalendarMonthCell: View {
    @Bindable var model: AppModel
    let day: CalendarDay
    let inMonth: Bool
    let selected: Bool
    let select: () -> Void
    @State private var hovering = false
    @State private var width: CGFloat = 140
    private let limit = 4
    /// Narrow cells give the whole line to the title.
    private var roomy: Bool { width >= 132 }
    private var isToday: Bool { Calendar.current.isDateInToday(day.date) }
    private var isPast: Bool { day.date < Calendar.current.startOfDay(for: .now) || isToday }

    var body: some View {
        Button(action: select) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .center, spacing: 4) {
                    Text("\(Calendar.current.component(.day, from: day.date))")
                        .font(Typo.sn(12, isToday ? .semibold : .medium)).monospacedDigit()
                        .foregroundStyle(isToday ? Linear.ink : inMonth ? Linear.ink : Linear.faint)
                        .frame(minWidth: 22, minHeight: 22)
                        .background { if isToday { Circle().fill(Linear.indigo) } }
                    Spacer(minLength: 2)
                    if let weather = day.weather { WeatherLabel(weather.weather, forecast: weather.forecast, font: Typo.sn(11), showLow: false) }
                }
                ForEach(entries.prefix(entries.count > limit ? limit - 1 : limit)) { entry in row(entry) }
                if entries.count > limit {
                    Text("+\(entries.count - limit + 1) more").font(Typo.sn(11)).foregroundStyle(Linear.quiet).padding(.leading, 2)
                }
                Spacer(minLength: 0)
                if isPast, let screen = day.screen, screen.total >= 60 { footer(screen) }
            }
            .padding(6).frame(maxWidth: .infinity, minHeight: 122, maxHeight: 122, alignment: .topLeading)
            .onGeometryChange(for: Bool.self) { $0.size.width >= 132 } action: { width = $0 ? 140 : 120 }
            .opacity(inMonth ? 1 : 0.55)
            .background(.white.opacity(selected ? 0.08 : hovering ? 0.04 : 0.02), in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(selected ? Linear.violetText.opacity(0.6) : .clear))
            .contentShape(RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain).onHover { hovering = $0 }
        .accessibilityLabel(accessibility)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private enum Entry: Identifiable {
        case event(CalendarEvent), task(BtdTask)
        var id: String { switch self { case .event(let e): "e" + e.id; case .task(let t): "t" + t.id } }
    }
    private var entries: [Entry] { day.events.map(Entry.event) + day.open.map(Entry.task) + day.done.map(Entry.task) }

    @ViewBuilder private func row(_ entry: Entry) -> some View {
        switch entry {
        case .event(let event):
            HStack(spacing: 5) {
                Circle().fill(color(model, event)).frame(width: 6, height: 6)
                Text(event.title).lineLimit(1).foregroundStyle(Linear.silver)
                Spacer(minLength: 2)
                if roomy, !event.allDay, let start = event.startDate, Calendar.current.isDate(start, inSameDayAs: day.date) {
                    Text(CalendarStyle.time(start)).foregroundStyle(Linear.quiet).monospacedDigit()
                }
            }.font(Typo.sn(11)).frame(height: 15)
        case .task(let task):
            HStack(spacing: 5) {
                StageRing(stage: task.stage, urgency: task.urgency(), size: 9)
                Text(task.title).lineLimit(1).strikethrough(task.stage == .done)
                    .foregroundStyle(task.stage == .done ? Linear.quiet : Linear.ink)
                Spacer(minLength: 0)
            }.font(Typo.sn(11)).frame(height: 15)
        }
    }
    private func footer(_ screen: ScreenSummary) -> some View {
        HStack(spacing: 5) {
            if roomy { Image(systemName: "desktopcomputer").font(Typo.sn(10)).foregroundStyle(Linear.quiet) }
            Text(ScreenStyle.duration(screen.total)).monospacedDigit().lineLimit(1).fixedSize()
            Spacer(minLength: 2)
            if let score = day.score {
                Circle().fill(DayScoreRing.color(score)).frame(width: 6, height: 6)
                Text("\(score)").monospacedDigit()
            }
        }.font(Typo.sn(11)).foregroundStyle(Linear.silver)
            .padding(.top, 4).overlay(alignment: .top) { Rectangle().fill(Linear.hairlineSoft).frame(height: 1) }
    }
    private var accessibility: String {
        var parts = [day.date.formatted(date: .complete, time: .omitted)]
        if day.count > 0 { parts.append("\(day.events.count) events, \(day.open.count) tasks due, \(day.done.count) done") }
        if let screen = day.screen, screen.total >= 60 { parts.append("Screen time \(ScreenStyle.duration(screen.total))") }
        if let score = day.score { parts.append("Day score \(score)") }
        return parts.joined(separator: ", ")
    }
}

// MARK: - Week

private struct CalendarWeekGrid: View {
    @Bindable var model: AppModel
    let dates: [Date]
    @Binding var selected: Date
    let index: CalendarIndex
    let open: (CalendarEvent) -> Void
    private let hour: CGFloat = 40
    private let gutter: CGFloat = 44

    var body: some View {
        let days = dates.map(index.day)
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                Color.clear.frame(width: gutter, height: 1)
                ForEach(days, id: \.key) { value in header(value) }
            }.padding(.top, 8)
            HStack(alignment: .top, spacing: 0) {
                Text("all-day").font(Typo.sn(11)).foregroundStyle(Linear.quiet).frame(width: gutter, alignment: .trailing).padding(.trailing, 6).padding(.top, 4)
                ForEach(days, id: \.key) { value in allDay(value) }
            }.padding(.vertical, 6).overlay(alignment: .bottom) { Rectangle().fill(Linear.hairline).frame(height: 1) }
            // The whole day, so the page is the only thing that scrolls.
            ZStack(alignment: .topLeading) {
                VStack(spacing: 0) {
                    ForEach(0..<24, id: \.self) { h in
                        HStack(alignment: .top, spacing: 0) {
                            Text(h == 0 ? "" : String(format: "%02d:00", h)).font(Typo.sn(11)).foregroundStyle(Linear.quiet).monospacedDigit()
                                .frame(width: gutter - 6, alignment: .trailing).offset(y: -7)
                            Rectangle().fill(Linear.hairlineSoft).frame(height: 1).padding(.leading, 6)
                        }.frame(height: hour, alignment: .top)
                    }
                }
                HStack(alignment: .top, spacing: 0) {
                    Color.clear.frame(width: gutter, height: 1)
                    ForEach(days, id: \.key) { value in column(value) }
                }
            }.frame(height: hour * 24).padding(.top, 8)
        }.padding(.horizontal, 12).padding(.bottom, 12)
    }

    private func header(_ value: CalendarDay) -> some View {
        let today = Calendar.current.isDateInToday(value.date), chosen = Calendar.current.isDate(value.date, inSameDayAs: selected)
        return Button { selected = value.date } label: {
            VStack(spacing: 4) {
                HStack(spacing: 5) {
                    Text(value.date.formatted(.dateTime.weekday(.abbreviated))).foregroundStyle(Linear.quiet)
                    Text("\(Calendar.current.component(.day, from: value.date))").font(Typo.sn(12, .semibold)).monospacedDigit()
                        .foregroundStyle(Linear.ink).frame(minWidth: 22, minHeight: 22).background { if today { Circle().fill(Linear.indigo) } }
                }
                if let weather = value.weather { WeatherLabel(weather.weather, forecast: weather.forecast, font: Typo.sn(11)) }
                else { Text(" ").font(Typo.sn(11)) }
            }.font(Typo.sn(11, .medium)).frame(maxWidth: .infinity).padding(.vertical, 4)
                .background(.white.opacity(chosen ? 0.08 : 0), in: RoundedRectangle(cornerRadius: 8)).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel(value.date.formatted(date: .complete, time: .omitted)).accessibilityAddTraits(chosen ? .isSelected : [])
    }

    private func allDay(_ value: CalendarDay) -> some View {
        let events = value.events.filter(\.allDay)
        let items = events.count + value.open.count
        return VStack(alignment: .leading, spacing: 2) {
            ForEach(events.prefix(2)) { event in
                Button { open(event) } label: {
                    Text(event.title).lineLimit(1).font(Typo.sn(11, .medium)).foregroundStyle(Linear.ink).padding(.horizontal, 6).frame(maxWidth: .infinity, minHeight: 18, alignment: .leading)
                        .background(color(model, event).opacity(0.24), in: RoundedRectangle(cornerRadius: 4)).contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
            ForEach(value.open.prefix(max(0, 3 - min(events.count, 2)))) { task in
                HStack(spacing: 4) {
                    StageRing(stage: task.stage, urgency: task.urgency(), size: 9)
                    Text(task.title).lineLimit(1)
                }.font(Typo.sn(11)).frame(maxWidth: .infinity, minHeight: 18, alignment: .leading).padding(.horizontal, 4)
            }
            if items > 3 { Text("+\(items - 3) more").font(Typo.sn(11)).foregroundStyle(Linear.quiet).padding(.horizontal, 4) }
        }.frame(maxWidth: .infinity, alignment: .topLeading).padding(.horizontal, 2)
            .contentShape(Rectangle()).onTapGesture { selected = value.date }
    }

    private func column(_ value: CalendarDay) -> some View {
        let placed = Self.lanes(value.events.filter { !$0.allDay }, on: value.date, hour: hour)
        return GeometryReader { geometry in
            ZStack(alignment: .topLeading) {
                Rectangle().fill(Linear.hairlineSoft).frame(width: 1).frame(maxHeight: .infinity)
                if let hourly = value.screen?.hourly, value.screen?.total ?? 0 >= 60 {
                    HourStrip(hourly: hourly, hourHeight: hour).frame(width: 3).offset(x: 2).opacity(0.85)
                }
                ForEach(placed, id: \.event.id) { item in
                    let width = (geometry.size.width - 10) / CGFloat(item.lanes)
                    Button { open(item.event) } label: { block(item.event, height: max(18, item.end - item.start)) }
                        .buttonStyle(.plain)
                        .frame(width: max(0, width - 2))
                        .offset(x: 8 + width * CGFloat(item.lane), y: item.start)
                }
                if Calendar.current.isDateInToday(value.date) {
                    let now = Date.now.timeIntervalSince(Calendar.current.startOfDay(for: value.date)) / 3600 * hour
                    HStack(spacing: 0) {
                        Circle().fill(Linear.indigo).frame(width: 7, height: 7)
                        Rectangle().fill(Linear.indigo).frame(height: 1.5)
                    }.offset(y: now - 3.5).accessibilityHidden(true)
                }
            }
        }.frame(maxWidth: .infinity).frame(height: hour * 24)
            .contentShape(Rectangle()).onTapGesture { selected = value.date }
    }

    private func block(_ event: CalendarEvent, height: CGFloat) -> some View {
        let tint = color(model, event)
        return VStack(alignment: .leading, spacing: 1) {
            Text(event.title).font(Typo.sn(11, .medium)).foregroundStyle(Linear.ink).lineLimit(height > 34 ? 2 : 1)
            if height > 30 { Text(CalendarStyle.range(event)).font(Typo.sn(10.5)).foregroundStyle(Linear.silver).monospacedDigit().lineLimit(1) }
        }.padding(.horizontal, 5).padding(.vertical, 3).frame(maxWidth: .infinity, minHeight: height, maxHeight: height, alignment: .topLeading)
            .background(tint.opacity(0.24), in: RoundedRectangle(cornerRadius: 5))
            .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(tint.opacity(0.55)))
            .clipShape(RoundedRectangle(cornerRadius: 5)).contentShape(Rectangle())
            .accessibilityElement(children: .ignore).accessibilityLabel("\(event.title), \(CalendarStyle.range(event))").accessibilityAddTraits(.isButton)
    }

    struct Placed { let event: CalendarEvent; let start: CGFloat; let end: CGFloat; var lane: Int; var lanes: Int }
    /// Overlapping events share the column side by side.
    private static func lanes(_ events: [CalendarEvent], on date: Date, hour: CGFloat) -> [Placed] {
        let dayStart = Calendar.current.startOfDay(for: date)
        var placed = events.compactMap { event -> Placed? in
            guard let start = event.startDate, let end = event.endDate else { return nil }
            let top = max(0, start.timeIntervalSince(dayStart)) / 3600 * hour, bottom = min(24 * 3600, end.timeIntervalSince(dayStart)) / 3600 * hour
            return Placed(event: event, start: top, end: max(top, bottom), lane: 0, lanes: 1)
        }.sorted { $0.start < $1.start }
        var cluster: [Int] = [], ends: [CGFloat] = [], clusterEnd: CGFloat = -1
        func close() { for i in cluster { placed[i].lanes = ends.count }; cluster = []; ends = [] }
        for i in placed.indices {
            if placed[i].start >= clusterEnd { close() }
            if let free = ends.firstIndex(where: { $0 <= placed[i].start }) { placed[i].lane = free; ends[free] = placed[i].end }
            else { placed[i].lane = ends.count; ends.append(placed[i].end) }
            cluster.append(i); clusterEnd = max(clusterEnd, placed[i].end)
        }
        close()
        return placed
    }
}

// MARK: - The selected day

private struct CalendarInspector: View {
    @Bindable var model: AppModel
    let date: Date
    let day: CalendarDay
    let open: (CalendarEvent) -> Void
    @State private var draft = ""
    @State private var showBrief = false
    @State private var showReport = false
    private var feed: CalendarModel? { model.calendar }
    private var response: ScreenReportResponse? { feed?.reports[day.key] }
    private var brief: MorningBrief? { feed?.briefs[day.key]?.brief }

    var body: some View {
        FloatingPanel(title: date.formatted(.dateTime.weekday(.wide).month(.abbreviated).day()), count: day.count > 0 ? day.count : nil) {
            VStack(alignment: .leading, spacing: 0) {
                if let weather = day.weather {
                    HStack(spacing: 6) {
                        WeatherLabel(weather.weather, forecast: weather.forecast, font: Typo.sn(13, .medium))
                        Text(weather.forecast ? "Forecast · " + weather.weather.headline : weather.weather.headline).font(Typo.sn(12)).foregroundStyle(Linear.silver).lineLimit(1)
                    }.padding(.horizontal, 16).padding(.vertical, 12).frame(maxWidth: .infinity, alignment: .leading).overlay(alignment: .bottom) { GlassHairline() }
                }
                events
                tasks
                screen
                briefSection
            }.frame(maxWidth: .infinity, alignment: .leading)
        }
        .task(id: day.key) {
            guard let feed else { return }
            async let brief: Void = feed.brief(for: date)
            async let report: Void = feed.report(for: date)
            _ = await (brief, report)
        }
        .sheet(isPresented: $showBrief) { if let brief { CalendarBriefSheet(brief: brief, date: date) } }
        .sheet(isPresented: $showReport) {
            if let response {
                ScreenDayReportView(response: response, title: date.formatted(.dateTime.weekday(.wide).month(.wide).day()),
                                    rewrite: response.status == "off" ? nil : { [date] in try await model.screenTime?.rewriteReport(date: date) })
            }
        }
    }

    // MARK: Events

    private var events: some View {
        section("Events", count: day.events.count) {
            if day.events.isEmpty {
                if feed?.connected == true { quiet("No events") }
                else {
                    HStack {
                        quiet("Google Calendar is not connected")
                        Spacer()
                        Button("Connect") { model.settingsOpensCalendar = true; model.settingsPresented = true }
                            .buttonStyle(.glass).tint(.clear).foregroundStyle(Linear.ink).controlSize(.small)
                    }
                }
            }
            VStack(spacing: 2) {
                ForEach(day.events) { event in
                    Button { open(event) } label: { CalendarEventRow(event: event, source: feed?.sources[event.calendarId]) }
                        .buttonStyle(CalendarRowStyle()).help("Show details")
                }
            }.padding(.horizontal, -8)
        }
    }

    // MARK: Tasks

    private var tasks: some View {
        section("Tasks", count: day.open.count + day.done.count) {
            if day.open.isEmpty && day.done.isEmpty { quiet("No tasks due") }
            VStack(spacing: 0) {
                ForEach(day.open + day.done) { TaskRow(model: model, task: $0).padding(.horizontal, -16) }
            }
            HStack(spacing: 8) {
                TextField("Add a task for this day", text: $draft).textFieldStyle(.plain).font(Typo.sn(13)).onSubmit(addTask)
                Button(action: addTask) { Image(systemName: "plus").foregroundStyle(Linear.ink) }.buttonStyle(.glass).tint(.clear)
                    .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty).accessibilityLabel("Add task for selected day")
            }.padding(.horizontal, 10).frame(height: 32)
                .background(.black.opacity(0.14), in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(.white.opacity(0.08)))
        }
    }

    // MARK: Screen time, summarized; the report opens in a sheet

    @ViewBuilder private var screen: some View {
        let total = day.screen?.total ?? 0
        let report = response?.report
        if total >= 60 || report?.isEmpty == false {
            section("Screen time", count: nil) {
                Button { if response != nil { showReport = true } } label: {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(ScreenStyle.duration(total)).font(Typo.sn(20, .semibold)).monospacedDigit()
                            Spacer()
                            if let score = report?.score ?? day.score {
                                HStack(spacing: 5) {
                                    Circle().fill(DayScoreRing.color(score)).frame(width: 8, height: 8)
                                    Text("\(score)").font(Typo.sn(13, .semibold)).monospacedDigit()
                                    Text("day score").font(Typo.sn(11.5)).foregroundStyle(Linear.silver)
                                }
                            }
                        }
                        if let categories = day.screen?.categories, total > 0 {
                            let keys = ScreenStyle.keys(categories)
                            GeometryReader { geometry in
                                HStack(spacing: 1) {
                                    ForEach(keys, id: \.self) { key in
                                        Rectangle().fill(ScreenStyle.color(key)).frame(width: max(1, geometry.size.width * (categories[key] ?? 0) / total))
                                    }
                                }
                            }.frame(height: 6).clipShape(Capsule())
                            Text(keys.prefix(3).map { "\(ScreenStyle.label($0)) \(ScreenStyle.duration(categories[$0] ?? 0))" }.joined(separator: " · "))
                                .font(Typo.sn(11.5)).foregroundStyle(Linear.silver).lineLimit(2)
                        }
                        if let report, !report.isEmpty {
                            Text(report.headline).font(Typo.sn(13, .medium)).lineLimit(2).multilineTextAlignment(.leading)
                        }
                        if response != nil { more("Open day report") }
                    }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                }.buttonStyle(.plain)
                    .accessibilityLabel("Screen time \(ScreenStyle.duration(total)). Open day report.")
            }
        }
    }

    // MARK: The brief, as titles; the whole brief opens in a sheet

    @ViewBuilder private var briefSection: some View {
        if let brief {
            section("Morning brief", count: nil) {
                Button { showBrief = true } label: {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(brief.moodLine).font(Typo.sn(13)).foregroundStyle(Linear.ink).lineLimit(3).multilineTextAlignment(.leading)
                        VStack(alignment: .leading, spacing: 5) {
                            headline("News", brief.news.count, brief.news.first?.title)
                            headline("Hacker News", brief.hackernews.count, brief.hackernews.first?.title)
                            headline("GitHub", brief.github.count, brief.github.first?.name)
                            headline("Indie", brief.indie.count, brief.indie.first?.name)
                            headline("Feeds", brief.feeds.count, brief.feeds.first?.title)
                        }
                        more("Read the brief")
                    }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
        } else if let response = feed?.briefs[day.key], !response.enabled || Calendar.current.isDateInToday(date) || date > .now {
            section("Morning brief", count: nil) { quiet(emptyBrief(response)) }
        }
    }
    @ViewBuilder private func headline(_ label: String, _ count: Int, _ first: String?) -> some View {
        if count > 0, let first {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(label).font(Typo.sn(11.5, .medium)).foregroundStyle(Linear.quiet).frame(width: 78, alignment: .leading)
                Text(first).font(Typo.sn(12)).foregroundStyle(Linear.silver).lineLimit(1)
                Spacer(minLength: 0)
                if count > 1 { Text("+\(count - 1)").font(Typo.sn(11)).foregroundStyle(Linear.quiet).monospacedDigit() }
            }
        }
    }
    private func emptyBrief(_ response: MorningBriefResponse) -> String {
        if !response.enabled { return "Briefs are off. Turn them on in btd on the web, Settings › Morning brief." }
        if let build = response.lastBuild, build.date == day.key, build.status == "failed" { return "Today's build failed at \(build.stage): \(build.detail)" }
        return "Written that morning at \(response.buildHour ?? 8):00."
    }

    // MARK: Pieces

    private func section<Content: View>(_ title: String, count: Int?, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Text(title).font(Typo.sn(12, .semibold))
                if let count, count > 0 { Text("\(count)").font(Typo.sn(12)).foregroundStyle(Linear.quiet).monospacedDigit() }
            }
            content()
        }.padding(16).overlay(alignment: .bottom) { GlassHairline() }
    }
    private func quiet(_ text: String) -> some View { Text(text).font(Typo.sn(12)).foregroundStyle(Linear.quiet).fixedSize(horizontal: false, vertical: true) }
    private func more(_ text: String) -> some View {
        HStack(spacing: 4) { Text(text); Image(systemName: "chevron.right").font(Typo.sn(10, .semibold)) }
            .font(Typo.sn(12, .medium)).foregroundStyle(Linear.violetText)
    }
    private func addTask() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        if model.capture("\(text) due:\(day.key)") { draft = "" }
    }
}

/// An event in the day list: time, title, location and calendar.
private struct CalendarEventRow: View {
    let event: CalendarEvent
    let source: CalendarSource?
    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            RoundedRectangle(cornerRadius: 1.5).fill(CalendarStyle.color(source?.color ?? "#8a8f98")).frame(width: 3).padding(.vertical, 2)
            VStack(alignment: .leading, spacing: 3) {
                Text(event.title).font(Typo.sn(13, .medium)).foregroundStyle(Linear.ink).multilineTextAlignment(.leading).lineLimit(2)
                Text(CalendarEventSheet.when(event, short: true)).font(Typo.sn(11.5)).foregroundStyle(Linear.silver).monospacedDigit()
                if let location = event.location, !location.isEmpty {
                    Label(location, systemImage: "mappin").font(Typo.sn(11.5)).foregroundStyle(Linear.quiet).lineLimit(1)
                }
                if let source { Text(source.name).font(Typo.sn(11)).foregroundStyle(Linear.quiet).lineLimit(1) }
            }
            Spacer(minLength: 0)
            if event.meeting != nil { Image(systemName: "video").font(Typo.sn(11)).foregroundStyle(Linear.quiet).padding(.top, 2) }
        }.fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 8).padding(.vertical, 7).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
    }
}

private struct CalendarRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { Hover(pressed: configuration.isPressed) { configuration.label } }
    private struct Hover<Label: View>: View {
        let pressed: Bool
        @ViewBuilder let label: Label
        @State private var hovering = false
        var body: some View {
            label.background(.white.opacity(pressed ? 0.08 : hovering ? 0.04 : 0), in: RoundedRectangle(cornerRadius: 8)).onHover { hovering = $0 }
        }
    }
}

// MARK: - Sheets

/// Everything Google has about one event.
struct CalendarEventSheet: View {
    let event: CalendarEvent
    let source: CalendarSource?
    @Environment(\.dismiss) private var dismiss

    static func when(_ event: CalendarEvent, short: Bool = false) -> String {
        guard let start = event.startDate, let end = event.endDate else { return "" }
        if event.allDay {
            let last = Calendar.current.date(byAdding: .day, value: -1, to: end) ?? end
            let days = Calendar.current.dateComponents([.day], from: start, to: end).day ?? 1
            return days > 1 ? "All day · \(start.formatted(.dateTime.month(.abbreviated).day())) – \(last.formatted(.dateTime.month(.abbreviated).day()))" : "All day"
        }
        let minutes = Int(end.timeIntervalSince(start) / 60)
        let length = minutes >= 60 ? "\(minutes / 60)h\(minutes % 60 > 0 ? " \(minutes % 60)m" : "")" : "\(minutes)m"
        let range = CalendarStyle.time(start) + "–" + CalendarStyle.time(end)
        return short ? "\(range) · \(length)" : "\(start.formatted(.dateTime.weekday(.wide).month(.wide).day())) · \(range) · \(length)"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 12) {
                RoundedRectangle(cornerRadius: 2).fill(CalendarStyle.color(source?.color ?? "#8a8f98")).frame(width: 4, height: 28)
                VStack(alignment: .leading, spacing: 4) {
                    Text(event.title).font(Typo.sn(18, .semibold)).fixedSize(horizontal: false, vertical: true)
                    if let source { Text(source.name).font(Typo.sn(12)).foregroundStyle(Linear.silver) }
                }
                Spacer()
                Button("Done") { dismiss() }.buttonStyle(.glass).tint(.clear).keyboardShortcut(.cancelAction)
            }.padding(20)
            GlassHairline()
            VStack(alignment: .leading, spacing: 14) {
                detail("clock", Self.when(event))
                if let location = event.location, !location.isEmpty {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Image(systemName: "mappin.and.ellipse").frame(width: 16).foregroundStyle(Linear.silver)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(location).font(Typo.sn(13)).textSelection(.enabled)
                            if let url = mapURL(location) { Link("Open in Maps", destination: url).font(Typo.sn(12)) }
                        }
                    }
                }
                if let meeting = event.meeting, let url = URL(string: meeting) {
                    HStack(spacing: 10) {
                        Image(systemName: "video").frame(width: 16).foregroundStyle(Linear.silver)
                        Link("Join Google Meet", destination: url).font(Typo.sn(13))
                    }
                }
                if let description = event.description, !description.isEmpty {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Image(systemName: "text.alignleft").frame(width: 16).foregroundStyle(Linear.silver)
                        Text(description).font(Typo.sn(13)).foregroundStyle(Linear.silver).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }.padding(20).frame(maxWidth: .infinity, alignment: .leading)
            if let link = event.link, let url = URL(string: link) {
                GlassHairline()
                HStack {
                    Text("Read only. Change it in Google Calendar.").font(Typo.sn(11.5)).foregroundStyle(Linear.quiet)
                    Spacer()
                    Link(destination: url) { Text("Open in Google Calendar") }.buttonStyle(.glassProminent)
                }.padding(16)
            }
        }
        .tint(Linear.violetText).font(Typo.sn(13)).foregroundStyle(Linear.ink)
        .frame(width: 460).frame(maxHeight: 640)
    }
    private func detail(_ symbol: String, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: symbol).frame(width: 16).foregroundStyle(Linear.silver)
            Text(text).font(Typo.sn(13)).monospacedDigit()
        }
    }
    private func mapURL(_ location: String) -> URL? {
        location.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed).flatMap { URL(string: "https://maps.apple.com/?q=" + $0) }
    }
}

/// The whole morning brief; it scrolls inside the sheet, not inside the page.
private struct CalendarBriefSheet: View {
    let brief: MorningBrief
    let date: Date
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Morning brief · " + date.formatted(.dateTime.weekday(.wide).month(.wide).day())).font(Typo.sn(15, .semibold))
                Spacer()
                Button("Done") { dismiss() }.buttonStyle(.glass).tint(.clear).keyboardShortcut(.cancelAction)
            }.padding(.horizontal, 24).frame(height: 54)
            GlassHairline()
            ScrollView {
                MorningBriefSections(brief: brief, fonts: BriefFonts(lead: Typo.sn(17, .medium), title: Typo.sn(13.5, .medium), body: Typo.sn(13),
                                                                     meta: Typo.sn(12), heading: Typo.sn(13, .semibold)), hairline: Color.white.opacity(0.09))
                    .tint(Linear.violetText).padding(24).frame(maxWidth: .infinity, alignment: .leading)
            }
        }.foregroundStyle(Linear.ink).frame(width: 620, height: 720)
    }
}
