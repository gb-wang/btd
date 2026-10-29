import SwiftUI
import BtdKit
import BtdUI

struct MobileDashboard: View {
    @Bindable var client: TaskClient
    let open: (BtdTask) -> Void
    let openScreenTime: () -> Void
    @State private var reader: ScreenTimeReader
    @State private var expanded = false
    init(client: TaskClient, open: @escaping (BtdTask) -> Void, openScreenTime: @escaping () -> Void) {
        self.client = client; self.open = open; self.openScreenTime = openScreenTime
        _reader = State(initialValue: ScreenTimeReader(directory: client.accountDirectory))
    }
    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { context in
            let feed = DashboardFeed.make(client.tasks, at: max(context.date, .now))
            let entries = expanded ? feed.entries + feed.remaining : feed.entries
            List {
                Section {
                    HStack {
                        figure("Overdue", client.tasks.filter { $0.isActive && $0.urgency() == 3 }.count, color: .red)
                        figure("Today", client.tasks.filter { $0.isActive && $0.urgency() == 2 }.count, color: .orange)
                        figure("Doing", client.tasks.filter { $0.isActive && $0.stage == .doing }.count, color: TaskColors.doing)
                    }.listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                }
                ForEach(DashboardFeed.sections(entries)) { section in
                    Section(section.group.rawValue) {
                        ForEach(section.entries) { entry in MobileTaskRow(client: client, task: entry.task, open: open) }
                    }
                }
                if entries.isEmpty { ContentUnavailableView("No tasks in your feed", systemImage: "checkmark.circle", description: Text("Add a task to get started.")) }
                if !feed.remaining.isEmpty { Button(expanded ? "Show fewer" : "Show more recommendations") { expanded.toggle() } }
                Section("Focus") { MobilePomodoro(demo: client.demo) }
                Section("Today's Mac screen time") {
                    if let summary = reader.day?.summary, summary.total > 0 {
                        Text(ScreenStyle.duration(summary.total)).font(.title2.weight(.semibold))
                        ForEach(Array(summary.apps.prefix(3))) { app in
                            HStack { Text(app.label); Spacer(); Text(ScreenStyle.duration(app.seconds)).foregroundStyle(.secondary) }
                        }
                    } else {
                        Text(reader.loading ? "Loading Mac activity…" : "No synced activity yet").foregroundStyle(.secondary)
                    }
                    if let error = reader.error { Text(error).font(.caption).foregroundStyle(.secondary) }
                    Button("Open screen time", action: openScreenTime)
                }
            }.listStyle(.insetGrouped)
                .refreshable { await client.syncNow(); await loadActivity() }
                .task(id: "\(DayKey.string(for: context.date))|\(client.api != nil)") { await loadActivity() }
                .accessibilityIdentifier("dashboard.feed")
        }
    }
    private func loadActivity() async {
        if client.demo {
            let day = IOSPreview.screenDay(.now)
            reader.preview(day: day, overview: ScreenOverview(days: day.summary.map { [.init(date: DayKey.string(for: .now), summary: $0)] } ?? []))
        } else { await reader.load(api: client.api, date: .now, days: 1) }
    }
    private func figure(_ title: String, _ count: Int, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.caption).foregroundStyle(.secondary)
            Text("\(count)").font(.title2.weight(.semibold)).foregroundStyle(color).monospacedDigit()
        }.frame(maxWidth: .infinity, alignment: .leading).padding(14).background(.quaternary.opacity(0.35), in: RoundedRectangle(cornerRadius: 16))
    }
}

struct MobileTasks: View {
    @Bindable var client: TaskClient
    let open: (BtdTask) -> Void
    @State private var search = ""
    @State private var layout = "List"
    @State private var archive = "Done"
    @State private var tag = ""
    @State private var recordedOnly = false
    @State private var recordedDate = Date.now
    private var visible: [BtdTask] {
        client.tasks.filter { task in
            let mode = layout == "Archive" ? (archive == "Deleted" ? task.deletedAt != nil : task.stage == .done && task.deletedAt == nil) : task.deletedAt == nil && task.archivedAt == nil && (layout == "Board" || task.stage != .done)
            return mode && (search.isEmpty || (task.title + " " + task.notes).localizedCaseInsensitiveContains(search))
                && (tag.isEmpty || task.tags.contains(tag)) && (!recordedOnly || Calendar.current.isDate(task.recordedAt, inSameDayAs: recordedDate))
        }
    }
    var body: some View {
        List {
            Section {
                Picker("Layout", selection: $layout) { ForEach(["List", "Board", "Matrix", "Archive"], id: \.self) { Text($0) } }.pickerStyle(.segmented)
                Picker("Tag", selection: $tag) { Text("All tags").tag(""); ForEach(Array(Set(client.tasks.flatMap(\.tags))).sorted(), id: \.self) { Text("#\($0)").tag($0) } }
                Toggle("Filter by capture date", isOn: $recordedOnly)
                if recordedOnly { DatePicker("Captured on", selection: $recordedDate, displayedComponents: .date) }
                if layout == "Archive" { Picker("Archive", selection: $archive) { Text("Done").tag("Done"); Text("Deleted").tag("Deleted") }.pickerStyle(.segmented) }
            }
            if layout == "Board" {
                ForEach(BtdStage.allCases) { stage in
                    Section {
                        let items = visible.filter { $0.stage == stage }
                        if items.isEmpty { Text("No tasks").foregroundStyle(.secondary) }
                        ForEach(items) { MobileTaskRow(client: client, task: $0, open: open) }
                    } header: { Text(stage.title).accessibilityIdentifier("board.stage.\(stage.rawValue)") }
                }
            } else if layout == "Matrix" {
                ForEach(0..<4) { value in
                    Section(["Urgent & important", "Important", "Urgent", "Neither"][value]) {
                        ForEach(visible.filter { ($0.urgency() > 0 ? ($0.importance > 0 ? 0 : 2) : ($0.importance > 0 ? 1 : 3)) == value }) { MobileTaskRow(client: client, task: $0, open: open) }
                    }
                }
            } else {
                ForEach(visible) { MobileTaskRow(client: client, task: $0, open: open) }
            }
            if visible.isEmpty { ContentUnavailableView("No tasks here", systemImage: "checklist", description: Text("Try another filter or add a task.")) }
        }.searchable(text: $search, prompt: "Search tasks").refreshable { await client.syncNow() }
    }
}

struct MobileCalendar: View {
    @Bindable var client: TaskClient
    let open: (BtdTask) -> Void
    @State private var date = Date.now
    var body: some View {
        List {
            Section { DatePicker("Date", selection: $date, displayedComponents: .date).datePickerStyle(.graphical) }
            Section(date.formatted(date: .abbreviated, time: .omitted)) {
                let tasks = client.tasks.filter { $0.isActive && $0.due == DayKey.string(for: date) }
                if tasks.isEmpty { Text("No tasks due").foregroundStyle(.secondary) }
                ForEach(tasks) { MobileTaskRow(client: client, task: $0, open: open) }
            }
        }
    }
}

struct MobilePomodoro: View {
    let demo: Bool
    @State private var clock = PomodoroClock()
    @AppStorage("ios.focusMinutes") private var focus = 25
    @AppStorage("ios.shortBreakMinutes") private var shortBreak = 5
    @AppStorage("ios.longBreakMinutes") private var longBreak = 15
    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            VStack(spacing: 12) {
                HStack { Label("Pomodoro", systemImage: "timer"); Spacer(); Text(clock.phase.rawValue).foregroundStyle(.secondary) }.font(.subheadline)
                HStack {
                    Text(clock.display(at: context.date)).font(.largeTitle.monospacedDigit()).accessibilityIdentifier("pomodoro.time")
                    Spacer()
                    Button(clock.completed ? "Next session" : clock.running ? "Pause" : "Start") {
                        if clock.completed { clock.startNext(at: .now) } else { clock.toggle(at: .now) }; persist()
                    }.buttonStyle(.borderedProminent)
                    Button { clock.reset(); persist() } label: { Image(systemName: "arrow.counterclockwise") }.buttonStyle(.bordered).accessibilityLabel("Reset timer")
                }
            }.onChange(of: context.date) { _, now in clock.refresh(at: now); if clock.completed { persist() } }
        }.onAppear {
            if !demo, let data = UserDefaults.standard.data(forKey: "ios.pomodoro"), let value = try? BtdJSON.decoder().decode(PomodoroClock.self, from: data) { clock = value; clock.refresh(at: .now) }
            else { clock.configure(focus: focus, shortBreak: shortBreak, longBreak: longBreak) }
        }
        .onChange(of: [focus, shortBreak, longBreak]) { _, _ in clock.configure(focus: focus, shortBreak: shortBreak, longBreak: longBreak); persist() }
    }
    private func persist() { if !demo { UserDefaults.standard.set(try? BtdJSON.encoder().encode(clock), forKey: "ios.pomodoro") } }
}
