import SwiftUI
import BtdKit
import BtdUI

struct MobileShell: View {
    @Bindable var client: MobileClient
    @State private var selected: PlaneItem?
    @State private var settings = false
    @State private var tab = "calendar"
    @Environment(\.scenePhase) private var scenePhase
    @State private var timer: ProjectTimerModel?
    @State private var projects: ProjectsModel?
    @State private var timerScope = ""
    @State private var timerRoute: MobileTimerRoute?
    @State private var presentedTimerScope = ""
    @State private var presentedTaskChanged: String?
    @State private var shownRecovery = ""
    @State private var activities = TimerActivityController()
    @State private var handlingLink = false

    // The timer is owned here, never by a Dashboard redraw. Replacing the API or account
    // invalidates its immutable transport and all old in-flight replies before reuse.
    private var connectionKey: String {
        "\(client.session?.key ?? (client.demo ? "demo" : "signedout"))|\(client.api.map { String(describing: ObjectIdentifier($0)) } ?? "offline")"
    }
    private var scopedTimer: ProjectTimerModel? { timerScope == connectionKey ? timer : nil }
    private var scopedProjects: ProjectsModel? { timerScope == connectionKey ? projects : nil }
    private var recoveryKey: String {
        guard let recovery = scopedTimer?.recoverySession else { return "" }
        return "\(recovery.id)|\(recovery.status.rawValue)"
    }
    var body: some View {
        Group {
            if client.connected {
                TabView(selection: $tab) {
                    // Work items live in the calendar, among the day's events; there is no separate task tab.
                    Tab("Calendar", systemImage: "calendar", value: "calendar") {
                        navigation("Calendar") { MobileCalendar(client: client, timer: scopedTimer, projects: scopedProjects, open: { selected = $0 }, chooseProject: chooseProject) }
                    }
                    Tab("Screen time", systemImage: "chart.bar.xaxis", value: "screen") { navigation("Screen time") { MobileScreenTime(client: client).id(client.session?.key ?? "demo") } }
                }.id(client.session?.key ?? "demo")
            } else {
                NavigationStack {
                    MobileSettings(client: client)
                        .navigationTitle("Welcome to btd")
                }
            }
        }
        .sheet(isPresented: $settings, onDismiss: presentTimerNotice) {
            NavigationStack {
                MobileSettings(client: client, timer: scopedTimer, projects: scopedProjects).navigationTitle("Settings")
                    .navigationDestination(for: MobileTimerDestination.self) { _ in sessionsPage }
                    .navigationDestination(for: MobileProjectsDestination.self) { _ in
                        if let projects = scopedProjects { MobileProjectsPage(projects: projects) }
                    }
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { settings = false } } }
            }
        }
        .sheet(item: $timerRoute, onDismiss: timerSheetDismissed) { route in
            if let timer = scopedTimer { MobileProjectTimerFlow(client: client, timer: timer, projects: scopedProjects, route: route) }
        }
        .sheet(item: $selected, onDismiss: presentTimerNotice) { item in
            MobileWorkItemEditor(client: client, item: client.plane?.item(item.id) ?? item, project: scopedProjects?.project(planeId: item.projectId), timer: scopedTimer)
                .presentationDetents([.medium, .large])
        }
        .alert("btd", isPresented: Binding(get: { client.error != nil }, set: { if !$0 { client.error = nil } })) {
            Button("OK") { client.error = nil }
        } message: { Text(client.error ?? "") }
        .task(id: connectionKey) { configureTimer() }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .active:
                scopedTimer?.startPolling(); scopedTimer?.returnFromAway(); presentTimerNotice()
            case .background:
                // Backgrounding is away time, like sleep on the Mac: pause first, then stop heartbeats.
                guard let timer else { break }
                let work = UIApplication.shared.beginBackgroundTask(withName: "Pause timer")
                Task {
                    await timer.pauseForAway()
                    await activities.update(timer) // The Lock Screen shows the paused total.
                    timer.suspend()
                    if work != .invalid { UIApplication.shared.endBackgroundTask(work) }
                }
            default: break // Control Center or a notification banner is not away time.
            }
        }
        .onDisappear { timer?.suspend() }
        .onChange(of: scopedTimer?.online) { _, _ in presentTimerNotice() }
        .onChange(of: scopedTimer?.completionSession?.id) { _, _ in presentTimerNotice() }
        .onChange(of: recoveryKey) { _, _ in presentTimerNotice() }
        .onChange(of: scopedTimer?.returningFromAway) { _, _ in presentTimerNotice() }
        .modifier(TimerActivitySync(timer: scopedTimer, activities: activities, handling: $handlingLink,
                                    openTimer: chooseProject, present: presentTimerNotice))
        .onChange(of: scopedTimer?.taskChangedSession?.id) { _, _ in presentTimerNotice() }
    }
    private func configureTimer() {
        timer?.suspend(); timer = nil; timerRoute = nil; shownRecovery = ""; projects = nil
        // Dismiss account-specific editors as well as cached timer content on account changes.
        selected = nil
        guard client.connected else { timerScope = ""; return }
        // Read only on iPhone: cached for offline viewing, refreshed from the server.
        let projects = client.demo ? ProjectsModel(synthetic: ProjectsState())
            : ProjectsModel(directory: client.accountDirectory.appendingPathComponent("projects"), transport: client.api)
        self.projects = projects
        Task { await projects.refresh(); await projects.loadTotals() }
        let value = ProjectTimerModel(directory: client.accountDirectory, api: client.api)
        timerScope = connectionKey; timer = value
        if scenePhase == .active { value.startPolling() }
    }
    private func presentTimerNotice() {
        guard scenePhase == .active, !settings, selected == nil, timerRoute == nil,
              let timer = scopedTimer, timer.online, !timer.returningFromAway, !handlingLink else { return }
        if let completion = timer.completionSession { presentTimer(.completion(completion)) }
        else if let recovery = timer.recoverySession, recoveryKey != shownRecovery {
            shownRecovery = recoveryKey; presentTimer(.recovery(recovery))
        } else if let changed = timer.taskChangedSession { presentTimer(.taskChanged(changed)) }
    }
    private func chooseProject() {
        if let recovery = scopedTimer?.recoverySession {
            shownRecovery = recoveryKey; presentTimer(.recovery(recovery))
        } else { presentTimer(.choose) }
    }
    private func presentTimer(_ route: MobileTimerRoute) {
        presentedTimerScope = timerScope; timerRoute = route
        if case .taskChanged(let session) = route { presentedTaskChanged = session.id } else { presentedTaskChanged = nil }
    }
    private func timerSheetDismissed() {
        // An old account's sheet dismissal must not clear a new account's notices.
        guard timerScope == presentedTimerScope else { return }
        scopedTimer?.clearCompletion()
        scopedTimer?.clearRecovery()
        // Only a notice that was actually shown is acknowledged by dismissal.
        if let shown = presentedTaskChanged, scopedTimer?.taskChangedSession?.id == shown { scopedTimer?.clearTaskChanged() }
        presentedTaskChanged = nil
        presentTimerNotice()
    }
    @ViewBuilder private var sessionsPage: some View {
        if let timer = scopedTimer { MobileProjectSessions(timer: timer, projects: scopedProjects) }
        else { ContentUnavailableView("Sign in to view work sessions", systemImage: "timer") }
    }
    private func navigation<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        NavigationStack {
            content().navigationTitle(title)
                .navigationDestination(for: MobileTimerDestination.self) { _ in sessionsPage }
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { settings = true } label: { Image(systemName: "person.crop.circle") }.accessibilityLabel("Settings")
                    }
                }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    HStack(spacing: 6) {
                        Circle().fill(client.healthy ? Color.green : Color.orange).frame(width: 5, height: 5)
                        Text(client.syncLabel).lineLimit(2)
                        Spacer()
                        Button("Refresh") { Task { await client.syncNow() } }.disabled(client.demo || client.api == nil)
                    }.font(.caption2).foregroundStyle(.secondary).padding(.horizontal).padding(.vertical, 6).background(.bar)
                }
        }
    }
}

/// A work item in a list: the ring marks it done, the row opens its editor.
struct MobileTaskRow: View {
    @Bindable var client: MobileClient
    let item: PlaneItem
    let open: (PlaneItem) -> Void
    var body: some View {
        WorkItemRow(item: item, project: client.plane?.project(item.projectId)?.name, compact: true, onOpen: { open(item) }, onToggle: { client.toggle(item) }) { EmptyView() }
            .swipeActions(edge: .trailing) {
                Button(item.isOpen ? "Done" : "Reopen") { client.toggle(item) }.tint(item.isOpen ? .green : .orange)
            }
            .swipeActions(edge: .leading) {
                if item.isOpen {
                    Button("Tomorrow") {
                        let next = Calendar.current.date(byAdding: .day, value: 1, to: .now) ?? .now
                        Task { await client.update(item, PlaneItemPatch(due: .some(DayKey.string(for: next)))) }
                    }.tint(.indigo)
                }
            }
    }
}

/// Edits one work item: title, due date, state and priority, each saved to Plane as it changes.
struct MobileWorkItemEditor: View {
    @Bindable var client: MobileClient
    let item: PlaneItem
    let project: BtdProject?
    let timer: ProjectTimerModel?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var title = ""
    @State private var saving = false
    @FocusState private var titleFocused: Bool
    private var states: [PlaneState] { client.plane?.project(item.projectId)?.states ?? [] }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Title", text: $title, axis: .vertical).lineLimit(1...4).focused($titleFocused).onSubmit(saveTitle)
                    LabeledContent("Work item", value: "\(item.identifier) · \(client.plane?.project(item.projectId)?.name ?? "Plane")")
                }
                Section {
                    Toggle("Done", isOn: Binding(get: { !item.isOpen }, set: { save(PlaneItemPatch(done: $0)) }))
                    if let due = item.due, let date = DayKey.date(from: due) {
                        DatePicker("Due", selection: Binding(get: { date }, set: { save(PlaneItemPatch(due: .some(DayKey.string(for: $0)))) }), displayedComponents: .date)
                        Button("Remove the due date", role: .destructive) { save(PlaneItemPatch(due: .some(nil))) }
                    } else {
                        Button("Add a due date") { save(PlaneItemPatch(due: .some(DayKey.string(for: .now)))) }
                    }
                    if !states.isEmpty {
                        Picker("State", selection: Binding(get: { item.state?.id ?? "" }, set: { id in if !id.isEmpty, id != item.state?.id { save(PlaneItemPatch(stateId: id)) } })) {
                            if !states.contains(where: { $0.id == item.state?.id }) { Text(item.state?.name ?? "Unknown").tag(item.state?.id ?? "") }
                            ForEach(states) { Text($0.name).tag($0.id) }
                        }
                    }
                    Picker("Priority", selection: Binding(get: { item.priority }, set: { value in if value != item.priority { save(PlaneItemPatch(priority: value)) } })) {
                        ForEach(PlanePriority.allCases, id: \.self) { Text($0.title).tag($0) }
                    }
                }
                Section {
                    if let project, let timer, timer.active == nil, item.isOpen {
                        Button("Start timer") { Task { if await timer.start(project: project.tag, item: item) { dismiss() } } }.disabled(!timer.online || timer.busy)
                    }
                    if let url = item.url { Button("Open in Plane") { openURL(url) } }
                }
            }
            .disabled(saving)
            .navigationTitle("Work item").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { saveTitle(); dismiss() } } }
            .onAppear { title = item.title }
            .onChange(of: item.title) { _, value in if !titleFocused { title = value } }
            .onChange(of: titleFocused) { _, focused in if !focused { saveTitle() } }
        }
    }
    private func saveTitle() {
        let text = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text != item.title else { return }
        guard !text.isEmpty, text.count <= 255, !text.contains(where: \.isNewline) else { client.error = "A title is one line of up to 255 characters."; title = item.title; return }
        save(PlaneItemPatch(title: text))
    }
    private func save(_ patch: PlaneItemPatch) {
        saving = true
        Task {
            if await !client.update(item, patch) { title = client.plane?.item(item.id)?.title ?? item.title }
            saving = false
        }
    }
}
