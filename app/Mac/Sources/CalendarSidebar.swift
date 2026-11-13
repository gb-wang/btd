import SwiftUI
import BtdKit
import BtdUI

/// A Plane work item where it appears in the calendar: the ring marks it done, and
/// the title opens a popover that edits it in place. Nothing opens a separate window.
struct WorkItemLabel: View {
    @Bindable var model: AppModel
    let item: PlaneItem
    /// One short line for a month cell; otherwise the title may wrap and the date shows when it is not `day`.
    var compact = false
    /// The day the row is listed under, so an overdue item shows the date it was due.
    var day: String? = nil
    @State private var editing = false

    var body: some View {
        HStack(alignment: compact ? .center : .top, spacing: compact ? 5 : 8) {
            Button { model.toggle(item) } label: { StageRing(stage: item.stage, urgency: item.urgency(), size: compact ? 9 : 13).padding(compact ? 1 : 2).contentShape(Rectangle()) }
                .buttonStyle(.plain).help(item.isOpen ? "Mark done in Plane" : "Reopen in Plane")
                .accessibilityLabel(item.isOpen ? "Mark \(item.title) done" : "Reopen \(item.title)")
            Button { editing = true } label: {
                VStack(alignment: .leading, spacing: 1) {
                    if !compact, let due = item.due, due != day, item.isOpen {
                        Text(DayKey.label(due)).font(Typo.sn(11, .medium)).foregroundStyle(TaskColors.urgency(item.urgency()) ?? Linear.quiet)
                    }
                    Text(item.title).lineLimit(compact ? 1 : 3).multilineTextAlignment(.leading).strikethrough(!item.isOpen)
                        .foregroundStyle(item.isOpen ? Linear.ink : Linear.quiet)
                    if !compact, let project = model.plane?.project(item.projectId) {
                        Text("\(item.identifier) · \(project.name)").font(Typo.sn(11)).foregroundStyle(Linear.quiet).lineLimit(1)
                    }
                }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
            }.buttonStyle(.plain).help("Edit")
                .accessibilityLabel(item.title).accessibilityValue([item.state?.name, item.due.map { "due " + DayKey.label($0) }].compactMap { $0 }.joined(separator: ", "))
                .accessibilityHint("Edits this work item")
            if !compact { TaskImportanceBars(level: item.priority.bars, size: 12) }
        }
        .font(Typo.sn(compact ? 11 : 12.5))
        .popover(isPresented: $editing, arrowEdge: .trailing) { WorkItemEditor(model: model, item: model.plane?.item(item.id) ?? item) { editing = false } }
        .contextMenu {
            Button(item.isOpen ? "Mark done" : "Reopen") { model.toggle(item) }
            Button("Edit") { editing = true }
            Button("Open in Plane") { model.open(item) }
            if let project = model.project(for: item), model.projectTimer?.active == nil {
                Button("Start timer") { Task { await model.projectTimer?.start(project: project.tag, item: item) } }
            }
        }
    }
}

/// Edits one work item in a popover: title, due date, state and priority, each saved
/// to Plane as it changes. A change Plane refuses is shown and the field goes back.
struct WorkItemEditor: View {
    @Bindable var model: AppModel
    let item: PlaneItem
    let close: () -> Void
    @State private var title = ""
    @State private var saving = false
    @State private var failure: String?
    @FocusState private var titleFocused: Bool
    private var project: PlaneProject? { model.plane?.project(item.projectId) }
    private var dueDate: Binding<Date> {
        Binding(get: { item.due.flatMap { DayKey.date(from: $0) } ?? model.calendarDay }, set: { save(PlaneItemPatch(due: .some(DayKey.string(for: $0)))) })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Button { save(PlaneItemPatch(done: item.isOpen)) } label: { StageRing(stage: item.stage, urgency: item.urgency(), size: 16) }
                    .buttonStyle(.plain).accessibilityLabel(item.isOpen ? "Mark done" : "Reopen")
                TextField("Title", text: $title, axis: .vertical).textFieldStyle(.plain).font(Typo.sn(14, .medium)).lineLimit(1...4)
                    .focused($titleFocused).onSubmit(saveTitle).accessibilityLabel("Title")
            }
            Text("\(item.identifier) · \(project?.name ?? "Plane")").font(Typo.sn(11.5)).foregroundStyle(Linear.quiet)
            Divider()
            Grid(alignment: .leading, horizontalSpacing: 12, verticalSpacing: 10) {
                GridRow {
                    Text("Due").foregroundStyle(Linear.silver)
                    HStack(spacing: 8) {
                        if item.due != nil {
                            DatePicker("Due date", selection: dueDate, displayedComponents: .date).labelsHidden().datePickerStyle(.field)
                            Button("Clear") { save(PlaneItemPatch(due: .some(nil))) }.buttonStyle(.link)
                        } else {
                            Button("Add a date") { save(PlaneItemPatch(due: .some(DayKey.string(for: model.calendarDay)))) }.buttonStyle(.link)
                                .help("Due " + model.calendarDay.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day()))
                        }
                    }
                }
                GridRow {
                    Text("State").foregroundStyle(Linear.silver)
                    Picker("State", selection: Binding(get: { item.state?.id ?? "" }, set: { id in if id != item.state?.id, !id.isEmpty { save(PlaneItemPatch(stateId: id)) } })) {
                        if item.state == nil || project?.states.contains(where: { $0.id == item.state?.id }) != true { Text(item.state?.name ?? "Unknown").tag(item.state?.id ?? "") }
                        ForEach(project?.states ?? []) { state in Text(state.name).tag(state.id) }
                    }.labelsHidden().fixedSize()
                }
                GridRow {
                    Text("Priority").foregroundStyle(Linear.silver)
                    Picker("Priority", selection: Binding(get: { item.priority }, set: { value in if value != item.priority { save(PlaneItemPatch(priority: value)) } })) {
                        ForEach(PlanePriority.allCases, id: \.self) { Text($0.title).tag($0) }
                    }.labelsHidden().fixedSize()
                }
            }.font(Typo.sn(12.5))
            if let failure { Text(failure).font(Typo.sn(12)).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true) }
            Divider()
            HStack {
                Button("Open in Plane") { model.open(item); close() }.buttonStyle(.link)
                if let tag = model.project(for: item)?.tag, model.projectTimer?.active == nil {
                    Button("Start timer") { Task { await model.projectTimer?.start(project: tag, item: item) }; close() }.buttonStyle(.link)
                }
                Spacer()
                if saving { ProgressView().controlSize(.small) }
                Button("Done") { saveTitle(); close() }.keyboardShortcut(.defaultAction)
            }.font(Typo.sn(12.5))
        }
        .padding(16).frame(width: 340)
        .onAppear { title = item.title }
        .onChange(of: item.title) { _, value in if !titleFocused { title = value } }
        .onChange(of: titleFocused) { _, focused in if !focused { saveTitle() } }
    }

    private func saveTitle() {
        let text = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text != item.title else { return }
        guard !text.isEmpty, text.count <= 255, !text.contains(where: \.isNewline) else { failure = "A title is one line of up to 255 characters."; title = item.title; return }
        save(PlaneItemPatch(title: text))
    }
    private func save(_ patch: PlaneItemPatch) {
        guard let plane = model.plane else { return }
        saving = true; failure = nil
        Task {
            if await plane.update(item, patch) == nil { failure = plane.error ?? "The change was not saved."; title = model.plane?.item(item.id)?.title ?? item.title }
            saving = false
        }
    }
}

/// The left column, as in Fantastical: a small month to move around in, a row to add a
/// work item, then the selected day and the days after it, each with its events and
/// work items together. Overdue items stay under Today with the date they were due.
struct CalendarSidebar: View {
    @Bindable var model: AppModel
    @State private var month = Date.now
    @State private var draft = ""
    @State private var addProject: String?
    @State private var adding = false
    @State private var event: CalendarEvent?
    @FocusState private var addFocused: Bool
    private var calendar: Calendar { var value = Calendar.current; value.firstWeekday = 2; return value }
    private var feed: CalendarModel? { model.calendar }
    private var selected: Date { model.calendarDay }

    var body: some View {
        let grid = CalendarGrid.month(of: month)
        let start = calendar.startOfDay(for: selected)
        let ahead = (0..<21).compactMap { calendar.date(byAdding: .day, value: $0, to: start) }
        let index = CalendarIndex(dates: grid + ahead, plane: model.plane, feed: feed, search: model.search)
        VStack(alignment: .leading, spacing: 0) {
            miniMonth(grid, index).padding(.horizontal, 12).padding(.top, 12)
            addRow.padding(.horizontal, 12).padding(.vertical, 10)
            GlassHairline()
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(ahead.enumerated()), id: \.element) { offset, date in
                        let day = index.day(date)
                        if offset == 0 || day.count > 0 { daySection(day, first: offset == 0) }
                    }
                    if let notice { Text(notice).font(Typo.sn(11.5)).foregroundStyle(Linear.quiet).padding(12) }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }.scrollIndicators(.automatic)
        }
        .onChange(of: model.calendarDay) { _, day in if !calendar.isDate(day, equalTo: month, toGranularity: .month) { month = day } }
        .onReceive(NotificationCenter.default.publisher(for: .btdFocusCapture)) { _ in addFocused = true }
        .sheet(item: $event) { value in CalendarEventSheet(event: value, source: feed?.sources[value.calendarId]) }
    }

    // MARK: Mini month

    private func miniMonth(_ dates: [Date], _ index: CalendarIndex) -> some View {
        VStack(spacing: 6) {
            HStack(spacing: 4) {
                Text("\(Text(month.formatted(.dateTime.month(.wide))).foregroundStyle(Linear.ink)) \(Text(month.formatted(.dateTime.year())).foregroundStyle(Linear.violetText))")
                    .font(Typo.sn(17, .semibold))
                Spacer()
                Button { shift(-1) } label: { Image(systemName: "chevron.left") }.accessibilityLabel("Previous month")
                Button { month = .now; model.calendarDay = .now } label: { Image(systemName: "circle.fill").font(.system(size: 5)) }.accessibilityLabel("Today").help("Today")
                Button { shift(1) } label: { Image(systemName: "chevron.right") }.accessibilityLabel("Next month")
            }.buttonStyle(.plain).foregroundStyle(Linear.silver)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 7), spacing: 2) {
                ForEach(["M", "T", "W", "T", "F", "S", "S"].indices, id: \.self) { i in
                    Text(["M", "T", "W", "T", "F", "S", "S"][i]).font(Typo.sn(10, .medium)).foregroundStyle(Linear.quiet)
                }
                ForEach(dates, id: \.self) { date in miniCell(index.day(date)) }
            }
        }
    }
    private func miniCell(_ day: CalendarDay) -> some View {
        let today = calendar.isDateInToday(day.date), chosen = calendar.isDate(day.date, inSameDayAs: selected)
        let inMonth = calendar.isDate(day.date, equalTo: month, toGranularity: .month)
        return Button { model.calendarDay = day.date } label: {
            VStack(spacing: 1) {
                Text("\(calendar.component(.day, from: day.date))").font(Typo.sn(11.5, today ? .semibold : .regular)).monospacedDigit()
                    .foregroundStyle(today ? .white : inMonth ? Linear.ink : Linear.faint)
                    .frame(width: 22, height: 22).background { if today { Circle().fill(Linear.indigo) } }
                // One dot for events, one for work items due, as the month has no room for more.
                HStack(spacing: 2) {
                    Circle().fill(day.events.isEmpty ? .clear : Linear.silver).frame(width: 3, height: 3)
                    Circle().fill(day.open.isEmpty ? .clear : (TaskColors.urgency(day.open.map { $0.urgency() }.max() ?? 0) ?? Linear.violetText)).frame(width: 3, height: 3)
                }
            }.frame(maxWidth: .infinity).padding(.vertical, 1)
                .background(.white.opacity(chosen ? 0.1 : 0), in: RoundedRectangle(cornerRadius: 6)).contentShape(Rectangle())
        }.buttonStyle(.plain)
            .accessibilityLabel(day.date.formatted(date: .complete, time: .omitted) + (day.count > 0 ? ", \(day.events.count) events, \(day.open.count) work items due" : ""))
            .accessibilityAddTraits(chosen ? .isSelected : [])
    }
    private func shift(_ value: Int) { month = calendar.date(byAdding: .month, value: value, to: month) ?? month }

    // MARK: Add

    /// Adds a work item due on the selected day, in the project chosen beside it.
    private var addRow: some View {
        let projects = model.plane?.projects ?? []
        let chosen = projects.first { $0.id == (addProject ?? model.defaultProject) }
        return HStack(spacing: 6) {
            Image(systemName: "plus").font(Typo.sn(11, .semibold)).foregroundStyle(Linear.quiet)
            TextField("Add for " + selected.formatted(.dateTime.month(.abbreviated).day()), text: $draft).textFieldStyle(.plain).font(Typo.sn(12.5))
                .focused($addFocused).onSubmit(add).disabled(adding).accessibilityLabel("New work item for the selected day")
            if adding { ProgressView().controlSize(.small) }
            else if projects.count > 1 || chosen == nil {
                Menu {
                    ForEach(projects) { project in Button(project.name) { addProject = project.id } }
                } label: { Text(chosen?.identifier ?? "Project").font(Typo.sn(11, .medium)) }
                    .menuStyle(.borderlessButton).fixedSize().disabled(projects.isEmpty).help(chosen.map { "Adds to \($0.name)" } ?? "No Plane project is switched on")
            }
        }
        .padding(.horizontal, 10).frame(height: 30)
        .background(.black.opacity(0.14), in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(.white.opacity(addFocused ? 0.22 : 0.08)))
    }
    private func add() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !adding else { return }
        adding = true
        Task {
            // A refused add keeps the draft; the reason is shown by the app.
            if await model.add(text, projectId: addProject, due: DayKey.string(for: selected)) { draft = "" }
            adding = false; addFocused = true
        }
    }

    // MARK: Days

    private var notice: String? {
        guard feed != nil else { return model.demo ? nil : "Sign in to see events and work items." }
        if model.plane?.loaded == true, model.plane?.connected == false { return "Plane is not connected. Connect it on the web in Settings › Plane." }
        if feed?.connected == false, feed?.loading == false { return "Google Calendar is not connected." }
        return model.plane?.error ?? feed?.error
    }
    private func heading(_ date: Date) -> String {
        if calendar.isDateInToday(date) { return "TODAY" }
        if calendar.isDateInTomorrow(date) { return "TOMORROW" }
        if calendar.isDateInYesterday(date) { return "YESTERDAY" }
        return date.formatted(.dateTime.weekday(.wide)).uppercased()
    }
    private func daySection(_ day: CalendarDay, first: Bool) -> some View {
        // Overdue items have no day of their own any more: they wait under Today.
        let overdue = calendar.isDateInToday(day.date) ? (model.plane?.items ?? []).filter { $0.urgency() == 3 && matches($0) }.sorted { PlaneAgenda.order($0, $1) } : []
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text(heading(day.date)).font(Typo.sn(12, .bold)).foregroundStyle(calendar.isDateInToday(day.date) ? Linear.violetText : Linear.silver)
                Text(day.date.formatted(.dateTime.month(.abbreviated).day())).font(Typo.sn(12)).foregroundStyle(Linear.silver)
                Spacer(minLength: 4)
                if let weather = day.weather { WeatherLabel(weather.weather, forecast: weather.forecast, font: Typo.sn(11.5)) }
            }
            if day.count == 0 && overdue.isEmpty { Text("Nothing scheduled").font(Typo.sn(12)).foregroundStyle(Linear.quiet) }
            ForEach(day.events.filter(\.allDay)) { value in
                Button { event = value } label: {
                    Text(value.title).font(Typo.sn(12, .medium)).lineLimit(1).padding(.horizontal, 8).frame(height: 20)
                        .background(CalendarStyle.color(feed?.color(of: value) ?? "#8a8f98").opacity(0.3), in: RoundedRectangle(cornerRadius: 5))
                }.buttonStyle(.plain).help("Show details")
            }
            ForEach(overdue) { WorkItemLabel(model: model, item: $0, day: day.key) }
            ForEach(day.open) { WorkItemLabel(model: model, item: $0, day: day.key) }
            VStack(spacing: 2) {
                ForEach(day.events.filter { !$0.allDay }) { value in
                    Button { event = value } label: { CalendarEventRow(event: value, source: feed?.sources[value.calendarId]) }
                        .buttonStyle(CalendarRowStyle()).help("Show details")
                }
            }.padding(.horizontal, -8)
            ForEach(day.done) { WorkItemLabel(model: model, item: $0, day: day.key) }
            if first { CalendarDayExtras(model: model, date: day.date, day: day).padding(.horizontal, -12) }
        }
        .padding(.horizontal, 12).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .bottom) { GlassHairline() }
    }
    private func matches(_ item: PlaneItem) -> Bool {
        let query = model.search.trimmingCharacters(in: .whitespaces)
        return query.isEmpty || (item.identifier + " " + item.title).localizedCaseInsensitiveContains(query)
    }
}

/// The project timer in the sidebar: what is running, or a way to start.
struct ProjectTimerView: View {
    @Bindable var model: AppModel
    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "timer").foregroundStyle(model.projectTimer?.active == nil ? Linear.quiet : .green)
            if let active = model.projectTimer?.active {
                VStack(alignment: .leading, spacing: 1) {
                    Text(active.label(model.projects?.project(active.project))).font(Typo.sn(12)).lineLimit(1)
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        Text((model.projectTimer?.display(at: context.date) ?? "00:00:00") + (active.status == .paused ? " · paused" : ""))
                            .font(Typo.sn(12, .medium)).monospacedDigit().foregroundStyle(Linear.silver).accessibilityIdentifier("projectTimer.time")
                    }
                }
                Spacer(minLength: 0)
                Button("Open") { model.timerPresented = true }.buttonStyle(.glass).tint(.clear).controlSize(.small)
            } else {
                Text("Project timer").font(Typo.sn(12)).foregroundStyle(Linear.silver)
                Spacer(minLength: 0)
                Button("Start") { model.timerPresented = true }.buttonStyle(.glass).tint(.clear).controlSize(.small)
            }
        }.padding(.horizontal, 12).frame(height: 44)
    }
}
