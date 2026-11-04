import SwiftUI
import BtdKit
import BtdUI

struct MobileShell: View {
    @Bindable var client: TaskClient
    @State private var selected: BtdTask?
    @State private var capture = false
    @State private var settings = false
    @State private var tab = "dashboard"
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
                    Tab("Dashboard", systemImage: "square.grid.2x2", value: "dashboard") { navigation("Dashboard") { MobileDashboard(client: client, open: open, openScreenTime: { tab = "screen" }, timer: scopedTimer, chooseProject: chooseProject) } }
                    Tab("Tasks", systemImage: "checklist", value: "tasks") { navigation("Tasks") { MobileTasks(client: client, open: open) } }
                    Tab("Calendar", systemImage: "calendar", value: "calendar") { navigation("Calendar") { MobileCalendar(client: client, open: open) } }
                    Tab("Screen time", systemImage: "chart.bar.xaxis", value: "screen") { navigation("Screen time") { MobileScreenTime(client: client).id(client.session?.key ?? "demo") } }
                    Tab("Analytics", systemImage: "chart.xyaxis.line", value: "analytics") { navigation("Analytics") { MobileAnalytics(client: client, projects: scopedProjects) } }
                }.id(client.session?.key ?? "demo")
            } else {
                NavigationStack {
                    MobileSettings(client: client)
                        .navigationTitle("Welcome to btd")
                }
            }
        }
        .sheet(isPresented: $capture, onDismiss: presentTimerNotice) { MobileCapture(client: client) }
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
            if let timer = scopedTimer { MobileProjectTimerFlow(client: client, timer: timer, route: route) }
        }
        .sheet(item: $selected, onDismiss: presentTimerNotice) { task in MobileTaskEditor(client: client, task: task) }
        .alert("btd", isPresented: Binding(get: { client.error != nil }, set: { if !$0 { client.error = nil } })) {
            Button("OK") { client.error = nil }
        } message: { Text(client.error ?? "") }
        .confirmationDialog("Finish this task and its open subtasks?", isPresented: Binding(get: { client.completionCandidate != nil && timerRoute == nil }, set: { if !$0 && timerRoute == nil { client.completionCandidate = nil } }), titleVisibility: .visible) {
            Button("Finish all") { client.finishParent(children: true) }
            Button("Finish parent only") { client.finishParent(children: false) }
            Button("Cancel", role: .cancel) { client.completionCandidate = nil }
        }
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
        .onChange(of: client.completionCandidate?.id) { _, id in if id == nil { presentTimerNotice() } }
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
        value.onTasksChanged = { [weak client] in await client?.syncNow() }
        timerScope = connectionKey; timer = value
        if scenePhase == .active { value.startPolling() }
    }
    private func presentTimerNotice() {
        guard scenePhase == .active, !capture, !settings, selected == nil,
              client.completionCandidate == nil, timerRoute == nil,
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
        if let timer = scopedTimer { MobileProjectSessions(client: client, timer: timer) }
        else { ContentUnavailableView("Sign in to view work sessions", systemImage: "timer") }
    }
    private func open(_ task: BtdTask) { client.open(task); selected = client.tasks.first { $0.id == task.id } ?? task }
    private func navigation<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        NavigationStack {
            content().navigationTitle(title)
                .navigationDestination(for: MobileTimerDestination.self) { _ in sessionsPage }
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { settings = true } label: { Image(systemName: "person.crop.circle") }.accessibilityLabel("Settings")
                    }
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { capture = true } label: { Image(systemName: "plus") }.accessibilityLabel("Add task")
                    }
                }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    HStack(spacing: 6) {
                        Circle().fill(client.pendingCount > 0 ? Color.orange : Color.secondary).frame(width: 5, height: 5)
                        Text(client.syncLabel)
                        if client.pendingCount > 0 { Text("· \(client.pendingCount) queued") }
                        Spacer()
                        Button("Sync") { Task { await client.syncNow() } }.disabled(client.demo || client.sync == nil)
                    }.font(.caption2).foregroundStyle(.secondary).padding(.horizontal).padding(.vertical, 6).background(.bar)
                }
        }
    }
}

struct MobileTaskRow: View {
    @Bindable var client: TaskClient
    let task: BtdTask
    let open: (BtdTask) -> Void
    var body: some View {
        NativeTaskRow(task: task, compact: true, onOpen: { open(task) }, onAdvance: { client.move(task, to: task.stage.next) }) {
            Menu {
                ForEach(BtdStage.allCases) { stage in Button("Move to \(stage.title)") { client.move(task, to: stage) } }
                Button("Edit") { open(task) }
                if task.deletedAt != nil { Button("Restore") { client.restore(task) } }
                else { Button("Delete", role: .destructive) { client.delete(task) } }
            } label: { Image(systemName: "ellipsis").frame(width: 44, height: 44) }.accessibilityLabel("Actions for \(task.title)")
        }
        .swipeActions(edge: .trailing) {
            if task.deletedAt == nil { Button("Delete", role: .destructive) { client.delete(task) } }
            else { Button("Restore") { client.restore(task) }.tint(.green) }
        }
    }
}
