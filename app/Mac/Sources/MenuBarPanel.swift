import AppKit
import SwiftUI
import BtdKit
import BtdUI

/// btd's one status item: a plain icon, and a panel below it with everything else.
/// The panel is non-activating, so opening it never raises btd's main window over
/// the app in use, and it can still take the keyboard.
@MainActor final class MenuBarPanelController: NSObject, NSWindowDelegate {
    /// A pinned panel stays open when another app is clicked.
    var pinned = false
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    private let content: (MenuBarPanelController) -> AnyView
    private var panel: MenuBarPanelWindow?
    private var closedAt = Date.distantPast
    /// As tall as the design wants, but never past the bottom of a small screen.
    private(set) var height: CGFloat = 740

    init(content: @escaping (MenuBarPanelController) -> AnyView) {
        self.content = content
        super.init()
        item.autosaveName = "btd.menu"
        item.button?.image = NSImage(systemSymbolName: "checklist", accessibilityDescription: "btd")
        item.button?.target = self
        item.button?.action = #selector(toggle)
    }

    /// The icon stays free of numbers; colour alone says a timer is running.
    func setTimer(running: Bool) { item.button?.contentTintColor = running ? .systemGreen : nil }

    @objc private func toggle() {
        if panel?.isVisible == true { close(); return }
        // The click that dismissed the panel must not reopen it.
        if Date.now.timeIntervalSince(closedAt) > 0.25 { show() }
    }

    private func show() {
        guard let frame = item.button?.window?.frame, let screen = item.button?.window?.screen else { return }
        let window = panel ?? makePanel()
        pinned = false
        let bounds = screen.visibleFrame
        height = min(740, bounds.height - 14)
        let host = NSHostingView(rootView: content(self))
        window.contentView = host
        let size = host.fittingSize
        let x = min(max(frame.midX - size.width / 2, bounds.minX + 8), bounds.maxX - size.width - 8)
        window.setFrame(NSRect(x: x, y: frame.minY - size.height - 6, width: size.width, height: size.height), display: true)
        window.makeKeyAndOrderFront(nil)
    }

    func close() {
        guard let panel, panel.isVisible else { return }
        panel.orderOut(nil)
        panel.contentView = nil
        closedAt = .now
    }

    func windowDidResignKey(_ notification: Notification) { if !pinned { close() } }

    private func makePanel() -> MenuBarPanelWindow {
        let window = MenuBarPanelWindow(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        window.isOpaque = false; window.backgroundColor = .clear; window.hasShadow = true
        window.level = .statusBar; window.isReleasedWhenClosed = false; window.hidesOnDeactivate = false
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        window.delegate = self
        window.onCancel = { [weak self] in self?.close() }
        panel = window
        return window
    }
}

private final class MenuBarPanelWindow: NSPanel {
    var onCancel: (() -> Void)?
    override var canBecomeKey: Bool { true }
    override func cancelOperation(_ sender: Any?) { onCancel?() }
}

/// System button styles dim while btd is not the active app, which is the normal
/// state for this panel, so its buttons would always look disabled.
private struct MenuBarPillStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(Typo.sn(11.5, .medium)).foregroundStyle(Linear.ink)
            .padding(.horizontal, 10).padding(.vertical, 4)
            .background(.white.opacity(configuration.isPressed ? 0.16 : 0.09), in: RoundedRectangle(cornerRadius: 7))
    }
}

/// Today at a glance: recorded time, the timer, the month and what is coming up.
/// Works from the keyboard: arrows change month and year, H J K L (or Shift and
/// an arrow) move by day and week, Space returns to today.
struct MenuBarPanelView: View {
    let model: AppModel
    let panel: MenuBarPanelController
    @State private var month = Date.now
    @State private var selected = Date.now
    @State private var today = Date.now
    @State private var pinned = false
    @AppStorage("menuCalendar.weeks") private var showWeeks = false
    @FocusState private var focused: Bool
    private var feed: CalendarModel? { model.menuCalendar }
    private var calendar: Calendar { var value = Calendar.current; value.firstWeekday = 2; return value }

    var body: some View {
        let dates = CalendarGrid.month(of: month)
        let index = CalendarIndex(dates: dates, tasks: model.tasks, feed: feed)
        let range = (dates.first.map { DayKey.string(for: $0) } ?? "") + "|" + (dates.last.map { DayKey.string(for: $0) } ?? "")
        VStack(spacing: 8) {
            summary
            HStack(alignment: .top, spacing: 8) {
                activityCard
                timerCard
            }.fixedSize(horizontal: false, vertical: true)
            card { VStack(spacing: 0) { header; grid(dates, index) } }
            card(padding: 0) { agenda(index) }.frame(maxHeight: .infinity)
            footer(index)
        }
        .padding(8)
        .frame(width: showWeeks ? 372 : 348, height: panel.height)
        .foregroundStyle(Linear.ink)
        .background(Linear.panel, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Linear.hairline))
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .environment(\.colorScheme, .dark)
        .focusable().focusEffectDisabled().focused($focused)
        .onKeyPress(phases: .down, action: key)
        .onAppear { focused = true }
        .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged).receive(on: RunLoop.main)) { _ in today = .now }
        .task(id: range) {
            guard let first = dates.first, let last = dates.last else { return }
            await feed?.load(from: first, to: last)
        }
    }

    private func card<Content: View>(padding: CGFloat = 12, @ViewBuilder content: () -> Content) -> some View {
        content().padding(padding).frame(maxWidth: .infinity, alignment: .leading)
            .background(.white.opacity(0.04), in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Linear.hairlineSoft))
            .clipShape(RoundedRectangle(cornerRadius: 12))
    }

    // MARK: Today

    private var recorded: Double { model.screenTime?.today?.summary?.total ?? model.screenTime?.todaySeconds ?? 0 }

    private var summary: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(ScreenPalette.duration(recorded)).font(Typo.sn(28, .semibold)).monospacedDigit()
                Text("today").font(Typo.sn(13)).foregroundStyle(Linear.silver)
                Spacer(minLength: 4)
                if let score = feed?.scores[DayKey.string(for: today)] {
                    HStack(spacing: 5) {
                        Circle().fill(DayScoreRing.color(score)).frame(width: 7, height: 7)
                        Text("\(score)").font(Typo.sn(13, .semibold)).monospacedDigit()
                    }.accessibilityElement(children: .ignore).accessibilityLabel("Day score \(score)")
                }
            }
            HStack(spacing: 4) {
                chip(model.screenTime?.enabled == true ? "Recording" : "Recording off")
                chip(model.syncLabel)
                if model.pendingCount > 0 { chip("\(model.pendingCount) queued") }
            }
        }.padding(.horizontal, 8).padding(.top, 6).padding(.bottom, 2).frame(maxWidth: .infinity, alignment: .leading)
    }
    private func chip(_ text: String) -> some View {
        Text(text).font(Typo.sn(11, .medium)).foregroundStyle(Linear.silver).lineLimit(1)
            .padding(.horizontal, 7).padding(.vertical, 3).background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 6))
    }

    private var activityCard: some View {
        Button { open(.screenTime) } label: {
            card {
                VStack(alignment: .leading, spacing: 8) {
                    Label("Screen time", systemImage: "chart.bar.xaxis").font(Typo.sn(12, .medium)).foregroundStyle(Linear.silver)
                    if let summary = model.screenTime?.today?.summary, summary.total > 0 {
                        GeometryReader { geometry in
                            HStack(spacing: 2) {
                                ForEach(ScreenPalette.keys(summary.categories), id: \.self) { category in
                                    RoundedRectangle(cornerRadius: 2).fill(ScreenPalette.color(category))
                                        .frame(width: max(0, (geometry.size.width - CGFloat(max(0, summary.categories.count - 1) * 2)) * (summary.categories[category] ?? 0) / summary.total))
                                }
                            }
                        }.frame(height: 6)
                        ForEach(Array(summary.apps.prefix(3))) { app in
                            HStack(spacing: 4) {
                                Text(app.label).lineLimit(1)
                                Spacer(minLength: 2)
                                Text(ScreenPalette.duration(app.seconds)).foregroundStyle(Linear.quiet).monospacedDigit().fixedSize()
                            }.font(Typo.sn(11))
                        }
                    } else {
                        Text(model.screenTime?.enabled == true ? "Nothing recorded yet today." : "Turn on recording in Settings.").font(Typo.sn(11)).foregroundStyle(Linear.quiet).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                }.frame(maxHeight: .infinity, alignment: .topLeading)
            }.contentShape(RoundedRectangle(cornerRadius: 12))
        }.buttonStyle(.plain).frame(maxHeight: .infinity).accessibilityLabel("Open screen time")
    }

    private var timerCard: some View {
        card {
            VStack(alignment: .leading, spacing: 6) {
                Label("Project timer", systemImage: "timer").font(Typo.sn(12, .medium)).foregroundStyle(Linear.silver)
                Text(model.projectTimer?.active?.taskTitle ?? "No timer running").font(Typo.sn(11)).foregroundStyle(model.projectTimer?.active == nil ? Linear.quiet : Linear.ink).lineLimit(2)
                Spacer(minLength: 0)
                if model.projectTimer?.active != nil {
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        Text(model.projectTimer?.display(at: context.date) ?? "00:00:00").font(Typo.sn(20, .medium)).monospacedDigit()
                    }
                }
                Button(model.projectTimer?.active == nil ? "Start" : "Manage") { panel.close(); model.native.toggleTimer?() }
                    .buttonStyle(MenuBarPillStyle())
            }.frame(maxHeight: .infinity, alignment: .topLeading)
        }.frame(maxHeight: .infinity)
    }

    // MARK: Month

    private var header: some View {
        HStack(spacing: 2) {
            Text(month.formatted(.dateTime.month(.wide).year())).font(Typo.sn(14, .semibold))
            Spacer()
            icon("chevron.left", "Previous month") { shift(.month, -1) }
            icon("circle.fill", "Today", size: 6) { goToToday() }
            icon("chevron.right", "Next month") { shift(.month, 1) }
            icon("arrow.up.forward.app", "Open Calendar") { open(.calendar) }.keyboardShortcut("o", modifiers: .command)
        }.padding(.bottom, 4)
    }

    private func grid(_ dates: [Date], _ index: CalendarIndex) -> some View {
        Grid(horizontalSpacing: 0, verticalSpacing: 0) {
            GridRow {
                if showWeeks { Color.clear.frame(width: 24, height: 1) }
                ForEach(Array(["M", "T", "W", "T", "F", "S", "S"].enumerated()), id: \.offset) {
                    Text($0.element).font(Typo.sn(11, .medium)).foregroundStyle(Linear.quiet).frame(maxWidth: .infinity).padding(.bottom, 2)
                }
            }
            ForEach(0..<(dates.count / 7), id: \.self) { week in
                GridRow {
                    if showWeeks {
                        Text("\(Self.isoCalendar.component(.weekOfYear, from: dates[week * 7]))")
                            .font(Typo.sn(10)).foregroundStyle(Linear.faint).monospacedDigit().accessibilityLabel("Week \(Self.isoCalendar.component(.weekOfYear, from: dates[week * 7]))")
                    }
                    ForEach(dates[(week * 7)..<(week * 7 + 7)], id: \.self) { date in cell(index.day(date)) }
                }
            }
        }
    }
    private static let isoCalendar = Calendar(identifier: .iso8601)

    private func cell(_ day: CalendarDay) -> some View {
        let isToday = calendar.isDate(day.date, inSameDayAs: today), chosen = calendar.isDate(day.date, inSameDayAs: selected)
        let inMonth = calendar.isDate(day.date, equalTo: month, toGranularity: .month)
        var dots = day.events.prefix(3).map { CalendarStyle.color(feed?.color(of: $0) ?? "#8a8f98") }
        dots += day.open.prefix(max(0, 3 - dots.count)).map { Priority.urgency($0.urgency()) ?? Linear.quiet }
        return Button { select(day.date) } label: {
            VStack(spacing: 2) {
                Text("\(calendar.component(.day, from: day.date))")
                    .font(Typo.sn(12.5, isToday ? .semibold : .regular)).monospacedDigit()
                    .foregroundStyle(isToday ? Linear.ink : inMonth ? Linear.silver : Linear.faint)
                    .frame(width: 25, height: 25)
                    .background { if isToday { Circle().fill(Linear.indigo) } }
                    .overlay { if chosen { Circle().strokeBorder(isToday ? Linear.ink : Linear.violetText, lineWidth: 1.5) } }
                HStack(spacing: 2) { ForEach(Array(dots.enumerated()), id: \.offset) { Circle().fill($0.element).frame(width: 4, height: 4) } }.frame(height: 4)
            }.frame(maxWidth: .infinity, minHeight: 36).contentShape(Rectangle())
        }.buttonStyle(.plain)
            .accessibilityLabel("\(day.date.formatted(date: .complete, time: .omitted)), \(day.events.count) events, \(day.open.count) tasks due")
            .accessibilityAddTraits(chosen ? .isSelected : [])
    }

    // MARK: Agenda

    private func agenda(_ index: CalendarIndex) -> some View {
        let start = calendar.startOfDay(for: selected)
        let days = (0..<7).compactMap { calendar.date(byAdding: .day, value: $0, to: start) }.map(index.day)
            .enumerated().filter { $0.offset == 0 || $0.element.count > 0 }.map(\.element)
        return ScrollView {
            LazyVStack(alignment: .leading, spacing: 12) {
                ForEach(days, id: \.key) { daySection($0) }
                if let notice { Text(notice).font(Typo.sn(11.5)).foregroundStyle(Linear.quiet) }
            }.padding(.horizontal, 14).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
        }.scrollIndicators(.never)
    }

    private var notice: String? {
        guard let feed else { return "Sign in to btd to see events." }
        if !feed.connected && !feed.loading { return "Google Calendar is not connected." }
        return feed.error
    }

    private func daySection(_ day: CalendarDay) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text(heading(day.date)).font(Typo.sn(12, .semibold)).foregroundStyle(Linear.silver)
                Spacer(minLength: 4)
                if let weather = day.weather { WeatherLabel(weather.weather, forecast: weather.forecast, font: Typo.sn(11), showLow: false) }
            }
            if day.count == 0 { Text("Nothing scheduled").font(Typo.sn(12)).foregroundStyle(Linear.quiet) }
            VStack(alignment: .leading, spacing: 2) {
                ForEach(day.events) { eventRow($0) }
                ForEach(day.open + day.done) { taskRow($0) }
            }.padding(.horizontal, -6)
        }
    }

    private func heading(_ date: Date) -> String {
        let label = date.formatted(.dateTime.weekday(.wide).month(.abbreviated).day())
        if calendar.isDate(date, inSameDayAs: today) { return "Today · " + label }
        if let next = calendar.date(byAdding: .day, value: 1, to: today), calendar.isDate(date, inSameDayAs: next) { return "Tomorrow · " + label }
        return label
    }

    private func eventRow(_ event: CalendarEvent) -> some View {
        HStack(alignment: .center, spacing: 4) {
            Button { openURL(event.link) } label: {
                HStack(alignment: .top, spacing: 8) {
                    RoundedRectangle(cornerRadius: 1.5).fill(CalendarStyle.color(feed?.color(of: event) ?? "#8a8f98")).frame(width: 3).padding(.vertical, 1)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(event.title).font(Typo.sn(12.5, .medium)).lineLimit(2).multilineTextAlignment(.leading)
                        Text(CalendarEventSheet.when(event, short: true)).font(Typo.sn(11)).foregroundStyle(Linear.quiet).monospacedDigit()
                        if let location = event.location, !location.isEmpty { Text(location).font(Typo.sn(11)).foregroundStyle(Linear.quiet).lineLimit(1) }
                    }
                    Spacer(minLength: 0)
                }.fixedSize(horizontal: false, vertical: true).padding(.horizontal, 6).padding(.vertical, 4).contentShape(Rectangle())
            }.buttonStyle(CalendarRowStyle()).help(event.link == nil ? "" : "Open in Google Calendar")
            if event.meeting != nil, (event.endDate ?? .distantFuture) > today {
                Button("Join") { openURL(event.meeting) }.buttonStyle(MenuBarPillStyle())
                    .accessibilityLabel("Join \(event.title)")
            }
        }
    }

    private func taskRow(_ task: BtdTask) -> some View {
        HStack(spacing: 8) {
            Button { toggleDone(task) } label: { StageRing(stage: task.stage, urgency: task.urgency(), size: 12) }
                .buttonStyle(.plain).help(task.stage == .done ? "Mark as to do" : "Mark as done")
                .accessibilityLabel(task.stage == .done ? "Mark \(task.title) as to do" : "Mark \(task.title) as done")
            Text(task.title).font(Typo.sn(12.5)).lineLimit(1).strikethrough(task.stage == .done).foregroundStyle(task.stage == .done ? Linear.quiet : Linear.ink)
            Spacer(minLength: 0)
        }.padding(.horizontal, 6).padding(.vertical, 3)
    }

    // MARK: Footer

    private func footer(_ index: CalendarIndex) -> some View {
        HStack(spacing: 2) {
            icon("plus", "Add a task") { panel.close(); model.native.showCapture() }
            icon("arrow.clockwise", "Sync now") { refresh() }.keyboardShortcut("r", modifiers: [.command, .option])
            icon(pinned ? "pin.fill" : "pin", pinned ? "Unpin" : "Pin open") { togglePin() }
            icon("gearshape", "Settings") { panel.close(); model.native.openSettings?() }.keyboardShortcut(",", modifiers: .command)
            icon("power", "Quit btd") { NSApp.terminate(nil) }
            Spacer()
            if feed?.loading == true { ProgressView().controlSize(.mini).padding(.trailing, 6) }
            Button("Open btd") { panel.close(); model.native.openMain?() }.buttonStyle(MenuBarPillStyle())
        }.padding(.horizontal, 2)
            .background { Button("Join next meeting") { join(index) }.keyboardShortcut("j", modifiers: .command).opacity(0).accessibilityHidden(true) }
    }

    private func icon(_ symbol: String, _ label: String, size: CGFloat = 11, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: size, weight: .medium)).foregroundStyle(Linear.silver).frame(width: 26, height: 26).contentShape(Rectangle())
        }.buttonStyle(.plain).help(label).accessibilityLabel(label)
    }

    // MARK: Actions

    private func select(_ date: Date) {
        selected = date
        if !calendar.isDate(date, equalTo: month, toGranularity: .month) { month = date }
    }
    private func shift(_ unit: Calendar.Component, _ value: Int) {
        if let date = calendar.date(byAdding: unit, value: value, to: selected) { selected = date; month = date }
    }
    private func goToToday() { today = .now; selected = today; month = today }
    private func togglePin() { pinned.toggle(); panel.pinned = pinned }
    private func open(_ page: Page) { panel.close(); model.page = page; model.native.openMain?() }
    private func refresh() {
        model.syncNow()
        let dates = CalendarGrid.month(of: month)
        guard let first = dates.first, let last = dates.last else { return }
        Task { await feed?.load(from: first, to: last, force: true) }
    }
    private func openURL(_ value: String?) {
        guard let value, let url = URL(string: value), url.scheme == "https" else { return }
        NSWorkspace.shared.open(url)
    }
    /// Joins the first of today's meetings that is on now or starts within ten minutes.
    private func join(_ index: CalendarIndex) {
        let now = Date.now
        let meeting = index.day(now).events.first { event in
            guard event.meeting != nil, !event.allDay, let start = event.startDate, let end = event.endDate else { return false }
            return start.addingTimeInterval(-600) <= now && now < end
        }
        openURL(meeting?.meeting)
    }
    private func toggleDone(_ task: BtdTask) {
        model.move(task, to: task.stage == .done ? .todo : .done)
        // A parent with open children asks first, and that dialog is in the main window.
        if model.completionCandidate != nil { panel.close(); model.native.openMain?() }
    }

    private func key(_ press: KeyPress) -> KeyPress.Result {
        guard press.modifiers.isDisjoint(with: [.command, .control, .option]) else { return .ignored }
        let shifted = press.modifiers.contains(.shift)
        switch press.key {
        case .leftArrow: shifted ? shift(.day, -1) : shift(.month, -1)
        case .rightArrow: shifted ? shift(.day, 1) : shift(.month, 1)
        case .upArrow: shifted ? shift(.day, -7) : shift(.year, -1)
        case .downArrow: shifted ? shift(.day, 7) : shift(.year, 1)
        case .space: goToToday()
        default:
            switch press.characters {
            case "h": shift(.day, -1)
            case "l": shift(.day, 1)
            case "k": shift(.day, -7)
            case "j": shift(.day, 7)
            case "H": shift(.month, -1)
            case "L": shift(.month, 1)
            case "K": shift(.year, -1)
            case "J": shift(.year, 1)
            case "p": togglePin()
            case "w": showWeeks.toggle()
            default: return .ignored
            }
        }
        return .handled
    }
}
