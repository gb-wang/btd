import SwiftUI
import BtdKit
import BtdUI

/// Month and Week over tasks, Google Calendar events, the morning brief's
/// weather and each day's screen time, with the selected day in an inspector.
struct CalendarPage: View {
    @Bindable var model: AppModel
    var sourceTasks: [BtdTask]? = nil
    @AppStorage("calendar.mode") private var mode = CalendarMode.month
    @State private var anchor = Date.now
    @State private var selected = Date.now
    private var tasks: [BtdTask] { sourceTasks ?? model.filtered }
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
    private var rangeKey: String { (dates.first.map { DayKey.string(for: $0) } ?? "") + "|" + (dates.last.map { DayKey.string(for: $0) } ?? "") }

    var body: some View {
        HStack(alignment: .top, spacing: 16) {
            FloatingPanel(title: title, trailing: { controls }) {
                switch mode {
                case .month: CalendarMonthGrid(model: model, dates: dates, anchor: anchor, selected: $selected, day: day)
                case .week: CalendarWeekGrid(model: model, dates: dates, selected: $selected, day: day)
                }
            }
            CalendarInspector(model: model, date: selected, day: day(selected)).frame(width: 340)
        }
        .task(id: rangeKey) {
            guard let first = dates.first, let last = dates.last else { return }
            await feed?.load(from: first, to: last)
        }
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

    /// Everything placed on one day.
    private func day(_ date: Date) -> CalendarDay {
        let key = DayKey.string(for: date)
        let open = tasks.filter { $0.isActive && $0.stage != .done && $0.due == key }
            .sorted { ($0.urgency(), $0.importance) > ($1.urgency(), $1.importance) }
        let done = tasks.filter { $0.deletedAt == nil && $0.stage == .done && $0.finishedAt.map { calendar.isDate($0, inSameDayAs: date) } == true }
        return CalendarDay(date: date, key: key, events: feed?.events(on: date) ?? [], open: open, done: done,
                           weather: feed?.briefDays[key], screen: feed?.screen[key], score: feed?.scores[key])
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

// MARK: - Month

private struct CalendarMonthGrid: View {
    @Bindable var model: AppModel
    let dates: [Date]
    let anchor: Date
    @Binding var selected: Date
    let day: (Date) -> CalendarDay
    private let columns = Array(repeating: GridItem(.flexible(), spacing: 6), count: 7)
    var body: some View {
        LazyVGrid(columns: columns, spacing: 6) {
            ForEach(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], id: \.self) {
                Text($0).font(Typo.sn(11, .medium)).foregroundStyle(Linear.quiet).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 8).padding(.top, 4)
            }
            ForEach(dates, id: \.self) { date in
                CalendarMonthCell(model: model, day: day(date), inMonth: Calendar.current.isDate(date, equalTo: anchor, toGranularity: .month),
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
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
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
                Circle().fill(CalendarStyle.color(model.calendar?.color(of: event) ?? "#8a8f98")).frame(width: 6, height: 6)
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
    let day: (Date) -> CalendarDay
    private let hour: CGFloat = 44
    private let gutter: CGFloat = 44

    var body: some View {
        let days = dates.map(day)
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                Color.clear.frame(width: gutter, height: 1)
                ForEach(days, id: \.key) { value in header(value) }
            }.padding(.top, 8)
            HStack(alignment: .top, spacing: 0) {
                Text("all-day").font(Typo.sn(11)).foregroundStyle(Linear.quiet).frame(width: gutter, alignment: .trailing).padding(.trailing, 6).padding(.top, 4)
                ForEach(days, id: \.key) { value in allDay(value) }
            }.padding(.vertical, 6).overlay(alignment: .bottom) { Rectangle().fill(Linear.hairline).frame(height: 1) }
            ScrollViewReader { proxy in
                ScrollView {
                    ZStack(alignment: .topLeading) {
                        VStack(spacing: 0) {
                            ForEach(0..<24, id: \.self) { h in
                                HStack(alignment: .top, spacing: 0) {
                                    Text(h == 0 ? "" : String(format: "%02d:00", h)).font(Typo.sn(11)).foregroundStyle(Linear.quiet).monospacedDigit()
                                        .frame(width: gutter - 6, alignment: .trailing).offset(y: -7)
                                    Rectangle().fill(Linear.hairlineSoft).frame(height: 1).padding(.leading, 6)
                                }.frame(height: hour, alignment: .top).id(h)
                            }
                        }
                        HStack(alignment: .top, spacing: 0) {
                            Color.clear.frame(width: gutter)
                            ForEach(days, id: \.key) { value in column(value) }
                        }
                    }.frame(height: hour * 24)
                }
                .frame(height: 620)
                .onAppear { proxy.scrollTo(7, anchor: .top) }
            }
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
                Text(event.title).lineLimit(1).font(Typo.sn(11, .medium)).foregroundStyle(Linear.ink).padding(.horizontal, 6).frame(maxWidth: .infinity, minHeight: 18, alignment: .leading)
                    .background(CalendarStyle.color(model.calendar?.color(of: event) ?? "#8a8f98").opacity(0.24), in: RoundedRectangle(cornerRadius: 4))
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
        let timed = value.events.filter { !$0.allDay }
        let placed = Self.lanes(timed, on: value.date)
        return GeometryReader { geometry in
            ZStack(alignment: .topLeading) {
                Rectangle().fill(Linear.hairlineSoft).frame(width: 1).frame(maxHeight: .infinity)
                if let hourly = value.screen?.hourly, value.screen?.total ?? 0 >= 60 {
                    HourStrip(hourly: hourly, hourHeight: hour).frame(width: 3).offset(x: 2).opacity(0.85)
                }
                ForEach(placed, id: \.event.id) { item in
                    let width = (geometry.size.width - 10) / CGFloat(item.lanes)
                    block(item.event, height: max(18, item.end - item.start))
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
        let color = CalendarStyle.color(model.calendar?.color(of: event) ?? "#8a8f98")
        return VStack(alignment: .leading, spacing: 1) {
            Text(event.title).font(Typo.sn(11, .medium)).foregroundStyle(Linear.ink).lineLimit(height > 34 ? 2 : 1)
            if height > 30 { Text(CalendarStyle.range(event)).font(Typo.sn(10.5)).foregroundStyle(Linear.silver).monospacedDigit().lineLimit(1) }
        }.padding(.horizontal, 5).padding(.vertical, 3).frame(maxWidth: .infinity, minHeight: height, maxHeight: height, alignment: .topLeading)
            .background(color.opacity(0.24), in: RoundedRectangle(cornerRadius: 5))
            .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(color.opacity(0.55)))
            .clipShape(RoundedRectangle(cornerRadius: 5))
            .accessibilityElement(children: .ignore).accessibilityLabel("\(event.title), \(CalendarStyle.range(event))")
    }

    struct Placed { let event: CalendarEvent; let start: CGFloat; let end: CGFloat; var lane: Int; var lanes: Int }
    /// Overlapping events share the column side by side.
    private static func lanes(_ events: [CalendarEvent], on date: Date, hour: CGFloat = 44) -> [Placed] {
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

// MARK: - Inspector

private struct CalendarInspector: View {
    @Bindable var model: AppModel
    let date: Date
    let day: CalendarDay
    @AppStorage("calendar.inspector") private var tab = "Day"
    @State private var draft = ""
    private var feed: CalendarModel? { model.calendar }
    private var report: ScreenDayReport? { feed?.reports[day.key] }

    var body: some View {
        FloatingPanel(title: date.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day()), trailing: {
            GlassSwitchBar(title: "Inspector", selection: $tab, options: ["Day", "Brief"].map { GlassSwitchOption(value: $0, label: $0) })
        }) {
            VStack(alignment: .leading, spacing: 0) {
                if tab == "Brief" { brief } else { dayContent }
            }.frame(maxWidth: .infinity, alignment: .leading)
        }
        .task(id: day.key) {
            guard let feed else { return }
            async let brief: Void = feed.brief(for: date)
            async let report: Void = feed.report(for: date)
            _ = await (brief, report)
        }
    }

    // MARK: Day

    @ViewBuilder private var dayContent: some View {
        if let weather = day.weather {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    WeatherLabel(weather.weather, forecast: weather.forecast, font: Typo.sn(13, .medium))
                    Text(weather.forecast ? "Forecast" : weather.weather.headline).font(Typo.sn(12)).foregroundStyle(Linear.silver).lineLimit(1)
                }
                if let mood = weather.mood { Text(mood).font(Typo.sn(12)).foregroundStyle(Linear.silver).fixedSize(horizontal: false, vertical: true) }
            }.padding(16)
            GlassHairline()
        }
        section("Schedule", count: day.events.count) {
            if day.events.isEmpty {
                if feed?.connected == true { quiet("No events") }
                else {
                    HStack {
                        quiet("Google Calendar is not connected")
                        Spacer()
                        Button("Connect") { model.settingsOpensCalendar = true; model.settingsPresented = true }.buttonStyle(.glass).tint(.clear).controlSize(.small)
                    }
                }
            }
            ForEach(day.events) { event in eventRow(event) }
        }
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
        screenSection
    }

    private func eventRow(_ event: CalendarEvent) -> some View {
        let content = HStack(alignment: .firstTextBaseline, spacing: 8) {
            Circle().fill(CalendarStyle.color(feed?.color(of: event) ?? "#8a8f98")).frame(width: 7, height: 7).alignmentGuide(.firstTextBaseline) { $0[.bottom] - 1 }
            VStack(alignment: .leading, spacing: 2) {
                Text(event.title).font(Typo.sn(13)).foregroundStyle(Linear.ink).multilineTextAlignment(.leading)
                Text([CalendarStyle.range(event), event.location].compactMap { $0 }.joined(separator: " · ")).font(Typo.sn(11.5)).foregroundStyle(Linear.silver).lineLimit(1)
            }
            Spacer(minLength: 0)
        }.frame(minHeight: 36).contentShape(Rectangle())
        return Group {
            if let link = event.link, let url = URL(string: link) {
                Link(destination: url) { content }.buttonStyle(.plain).help("Open in Google Calendar")
            } else { content }
        }
    }

    @ViewBuilder private var screenSection: some View {
        let total = day.screen?.total ?? 0
        if total >= 60 || report?.isEmpty == false {
            section("Screen time", count: nil) {
                HStack(alignment: .firstTextBaseline) {
                    Text(ScreenStyle.duration(total)).font(Typo.sn(20, .semibold)).monospacedDigit()
                    Spacer()
                    if let score = report?.score ?? day.score {
                        HStack(spacing: 5) {
                            Circle().fill(DayScoreRing.color(score)).frame(width: 8, height: 8)
                            Text("\(score)").font(Typo.sn(13, .semibold)).monospacedDigit()
                            Text("day score").font(Typo.sn(11.5)).foregroundStyle(Linear.silver)
                        }.accessibilityElement(children: .ignore).accessibilityLabel("Day score \(score) of 100")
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
                    }.frame(height: 6).clipShape(Capsule()).accessibilityHidden(true)
                    VStack(spacing: 6) {
                        ForEach(keys.prefix(3), id: \.self) { key in
                            HStack(spacing: 8) {
                                Circle().fill(ScreenStyle.color(key)).frame(width: 7, height: 7)
                                Text(ScreenStyle.label(key)).font(Typo.sn(12))
                                Spacer()
                                Text(ScreenStyle.duration(categories[key] ?? 0)).font(Typo.sn(12)).foregroundStyle(Linear.silver).monospacedDigit()
                            }
                        }
                    }
                }
                if let report, !report.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(report.headline).font(Typo.sn(13, .medium)).fixedSize(horizontal: false, vertical: true)
                        Text(report.summary).font(Typo.sn(12)).foregroundStyle(Linear.silver).lineLimit(4).fixedSize(horizontal: false, vertical: true)
                    }.padding(.top, 2)
                }
                Button("Open day report") {
                    model.screenDate = date; model.screenRange = 1; model.page = .screenTime
                }.buttonStyle(.glass).tint(.clear).foregroundStyle(Linear.ink).controlSize(.small)
            }
        }
    }

    // MARK: Brief

    @ViewBuilder private var brief: some View {
        if let value = feed?.briefs[day.key]?.brief {
            MorningBriefSections(brief: value, fonts: BriefFonts(lead: Typo.sn(15, .medium), title: Typo.sn(13, .medium), body: Typo.sn(13),
                                                                 meta: Typo.sn(11.5), heading: Typo.sn(13, .semibold)), hairline: Color.white.opacity(0.09))
                .tint(Linear.violetText).padding(16)
        } else {
            VStack(alignment: .leading, spacing: 6) {
                Text("No brief for this day").font(Typo.sn(13, .medium))
                Text(emptyBrief).font(Typo.sn(12)).foregroundStyle(Linear.silver).fixedSize(horizontal: false, vertical: true)
            }.padding(16)
        }
    }
    private var emptyBrief: String {
        let response = feed?.briefs[day.key]
        if feed == nil { return "Sign in to read morning briefs." }
        if response?.enabled == false { return "Morning briefs are off on this server." }
        if date > Date.now { return "Each brief is written on its morning at \(response?.buildHour ?? 8):00." }
        if let build = response?.lastBuild, build.date == day.key, build.status == "failed" { return "Today's build failed at \(build.stage): \(build.detail)" }
        if Calendar.current.isDateInToday(date) { return "Today's brief is written at \(response?.buildHour ?? 8):00." }
        return "Nothing was written that morning."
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
    private func quiet(_ text: String) -> some View { Text(text).font(Typo.sn(12)).foregroundStyle(Linear.quiet) }
    private func addTask() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        if model.capture("\(text) due:\(day.key)") { draft = "" }
    }
}
