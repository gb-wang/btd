import SwiftUI
import BtdKit

struct ShellView: View {
    @Bindable var model: AppModel
    @Environment(\.openWindow) private var openWindow
    @State private var commands = false
    @FocusState private var searchFocused: Bool
    @Namespace private var navSpace
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Pointer navigation animates. Keyboard shortcuts set the page directly and stay instant.
    private func go(_ page: Page) {
        model.settingsPresented = false
        withAnimation(Motion.curve(reduce: reduceMotion)) { model.page = page }
    }
    var body: some View {
        HStack(spacing: 0) {
            GlassEffectContainer(spacing: 8) { sidebar }
                .frame(width: 194).padding(.horizontal, 12).padding(.top, 40).padding(.bottom, 12)
            VStack(spacing: 0) {
                GlassEffectContainer(spacing: 8) { header }
                // Each destination owns its sampling container. A shared ancestor
                // can keep offscreen glass contributing after navigation.
                NavigationStack {
                    GlassEffectContainer(spacing: 8) {
                        ZStack(alignment: .top) {
                        ScrollView {
                            if !model.connected { welcome.padding(24) }
                            else { content.padding(24).frame(maxWidth: .infinity, alignment: .topLeading) }
                        }.scrollEdgeEffectStyle(.soft, for: .top)
                            .id(model.page)
                            .transition(Motion.swap(reduce: reduceMotion))
                        }
                    }
                    .navigationDestination(isPresented: $model.settingsPresented) {
                        GlassEffectContainer(spacing: 8) {
                            SettingsView(model: model)
                                .navigationBarBackButtonHidden()
                        }
                    }
                }
            }
        }
        .font(Typo.sn(13)).foregroundStyle(Linear.ink).tint(Linear.indigo)
        .background { Ground() }.ignoresSafeArea(edges: .top)
        .background { MainWindowReader { model.native.mainWindow = $0 } }
        .toolbar(removing: .title).toolbarBackgroundVisibility(.hidden, for: .windowToolbar)
        .sheet(item: $model.selected) { task in
            TaskEditor(model: model, task: task).onAppear { model.noteTaskOpened(task) }
        }
        .sheet(isPresented: $commands) { commandPalette }
        .sheet(isPresented: $model.timerPresented, onDismiss: { model.projectTimer?.clearCompletion() }) { ProjectTimerSheet(model: model) }
        .alert("btd", isPresented: Binding(get: { model.error != nil }, set: { if !$0 { model.error = nil } })) {
            Button("OK") { model.error = nil }
        } message: { Text(model.error ?? "") }
        .overlay(alignment: .bottom) {
            if let notice = model.notice {
                HStack { Text(notice); Button { model.notice = nil } label: { Image(systemName: "xmark") }.buttonStyle(.plain).accessibilityLabel("Dismiss notice") }
                    .padding(12).modifier(FloatingGlass(radius: 24)).padding(20)
            }
        }
        .overlay { GlassConfirmationHost(model: model) }
        .modifier(TimerLifecycle(model: model))
        .onReceive(NotificationCenter.default.publisher(for: .btdSearch)) { _ in model.settingsPresented = false; model.page = .tasks; searchFocused = true }
        .onReceive(NotificationCenter.default.publisher(for: .btdCommands)) { _ in commands = true }
        .onChange(of: model.projectTimer?.taskChangedSession?.id) { _, value in
            if value != nil { model.timerPresented = true }
        }
        .onChange(of: model.settingsPresented) { _, presented in
            if presented { searchFocused = false }
        }
        .task {
            model.native.openMain = { openWindow(id: "main"); model.native.presentMainWindow() }
            AppDelegate.openMain = model.native.openMain
            #if DEBUG
            if let path = DevelopmentChecks.launchCheckPath {
                model.notice = nil
                model.native.createMenuBar()
                model.native.updateMenuBar(title: "btd", status: "Demo · offline", running: false)
                do {
                    try await Task.sleep(for: .seconds(1))
                    try DevelopmentChecks.reportLaunch(to: path, model: model)
                    NSApp.terminate(nil)
                } catch { FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8)); exit(1) }
                return
            }
            #endif
            model.start()
        }
    }
    private var sidebar: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text("btd").font(Typo.sn(18, .semibold)).padding(12)
                ForEach(Page.allCases) { page in
                    Button { go(page) } label: {
                        Label(page.rawValue, systemImage: page.symbol)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 8).frame(height: 32).contentShape(Rectangle())
                    }.buttonStyle(PressStyle()).background { // One highlight that travels
                        if !model.settingsPresented && model.page == page {
                            RoundedRectangle(cornerRadius: 8).fill(Linear.indigo.opacity(0.22))
                                .matchedGeometryEffect(id: "navHighlight", in: navSpace)
                        }
                    }
                        .accessibilityIdentifier("nav.\(page.id)")
                        .help("\(page.rawValue) (⌃\(page.shortcut.character))")
                }
                Divider().padding(.vertical, 8)
                Button { model.settingsPresented = true } label: {
                    Label("Settings", systemImage: "gearshape")
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 8).frame(height: 32).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .background(model.settingsPresented ? Linear.indigo.opacity(0.22) : .clear, in: RoundedRectangle(cornerRadius: 8))
                .accessibilityIdentifier("nav.settings")
                .help("Settings (⌃6 or ⌘,)")
            }.padding(8).modifier(FloatingGlass())
            if !model.allTags.isEmpty {
                Text("Tags").font(Typo.sn(12, .medium)).foregroundStyle(Linear.silver).padding(.leading, 8)
                FlowLayout {
                    ForEach(model.allTags, id: \.self) { tag in
                        Button { model.settingsPresented = false; model.tag = model.tag == tag ? nil : tag; model.page = .tasks } label: {
                            HStack(spacing: 4) {
                                Text("#\(tag)  \(model.active.filter { $0.stage != .done && $0.tags.contains(tag) }.count)").foregroundStyle(Linear.ink)
                                // A project's time this week.
                                if let seconds = model.projects?.weekSeconds(tag), seconds >= 60 {
                                    Text("· " + ScreenPalette.duration(seconds)).foregroundStyle(Linear.silver).monospacedDigit()
                                }
                            }.help(model.projects?.project(tag) != nil ? "Project · time this week" : "Tag")
                        }.buttonStyle(.glass).tint(model.tag == tag ? Linear.indigo : .white.opacity(0.1))
                    }
                }
            }
            Spacer(minLength: 12)
            ProjectTimerView(model: model)
            HStack { Circle().fill(model.sync?.state == .synced ? .green : Linear.quiet).frame(width: 5, height: 5); Text(model.syncLabel).lineLimit(2) }
                .font(Typo.sn(11)).foregroundStyle(Linear.silver).padding(.horizontal, 6)
            if model.pendingCount > 0 { Text("\(model.pendingCount) queued").font(Typo.sn(11)).foregroundStyle(Linear.silver) }
        }
    }
    private var header: some View {
        HStack(spacing: 12) {
            Label(model.settingsPresented ? "Settings" : model.page.rawValue, systemImage: model.settingsPresented ? "gearshape" : model.page.symbol).font(Typo.sn(13, .semibold))
            if !model.settingsPresented, let tag = model.tag {
                Button("#\(tag) ×") { model.tag = nil }.buttonStyle(.glass)
            }
            Spacer()
            if model.settingsPresented {
                Button("Done") { model.settingsPresented = false }
                    .buttonStyle(.glass).tint(.clear).keyboardShortcut(.cancelAction)
                    .accessibilityIdentifier("settings.done")
            } else {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").foregroundStyle(Linear.silver)
                    TextField("Search tasks", text: $model.search).textFieldStyle(.plain)
                        .focused($searchFocused).accessibilityIdentifier("taskSearch")
                }
                .padding(.horizontal, 10).frame(width: 200, height: 28)
                .background(.black.opacity(0.12), in: Capsule())
                .overlay { Capsule().strokeBorder(.white.opacity(0.1)) }
                Button { model.syncNow() } label: { Image(systemName: "arrow.triangle.2.circlepath") }
                    .buttonStyle(.glass).tint(.clear).disabled(model.sync == nil).help("Sync now")
            }
        }.frame(height: 52).padding(.horizontal, 24).padding(.top, 40)
    }
    private var welcome: some View {
        FloatingPanel(title: "Your tasks, on this Mac") {
            VStack(alignment: .leading, spacing: 16) {
                Text("Sign in to your btd server. Tasks and edits will stay available offline after the first sync.")
                Button("Sign in") { model.settingsPresented = true }.buttonStyle(.glassProminent)
            }.padding(24).frame(maxWidth: .infinity, alignment: .leading)
        }.frame(maxWidth: 660)
    }
    @ViewBuilder private var content: some View {
        switch model.page {
        case .dashboard: DashboardView(model: model)
        case .tasks: TasksView(model: model)
        case .calendar: CalendarPage(model: model)
        case .analytics: AnalyticsView(model: model)
        case .screenTime: ScreenTimePage(model: model)
        }
    }
    private var commandPalette: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Commands").font(.headline)
            ForEach(Page.allCases) { page in Button("Open \(page.rawValue)") { model.settingsPresented = false; model.page = page; commands = false } }
            Button("Open Settings") { model.settingsPresented = true; commands = false }
            Button("Add a task") { commands = false; model.native.showCapture() }.disabled(!model.connected)
            Button("Sync now") { model.syncNow(); commands = false }.disabled(model.sync == nil)
            Button("Close") { commands = false }.keyboardShortcut(.cancelAction)
        }.padding(24).frame(width: 360)
    }
}

/// Lock and user switching pause the timer as away; sleep needs no request because the lapsed
/// lease pauses at the last heartbeat. Waking or unlocking resumes a recent away pause.
private struct TimerLifecycle: ViewModifier {
    @Bindable var model: AppModel
    func body(content: Content) -> some View {
        content
            .onReceive(DistributedNotificationCenter.default().publisher(for: .init("com.apple.screenIsLocked"))) { _ in away() }
            .onReceive(NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.sessionDidResignActiveNotification)) { _ in away() }
            .onReceive(DistributedNotificationCenter.default().publisher(for: .init("com.apple.screenIsUnlocked"))) { _ in back() }
            .onReceive(NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.didWakeNotification)) { _ in back() }
            .onReceive(NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.sessionDidBecomeActiveNotification)) { _ in back() }
            .onChange(of: model.projectTimer?.recoverySession?.id) { _, value in
                // An away pause being resumed on return is not something to review.
                if value != nil, model.projectTimer?.returningFromAway != true { model.timerPresented = true }
            }
            .onChange(of: model.projectTimer?.returningFromAway) { _, value in
                if value == false, model.projectTimer?.recoverySession != nil { model.timerPresented = true }
            }
    }
    private func away() { Task { await model.projectTimer?.pauseForAway() } }
    private func back() { model.projectTimer?.returnFromAway() }
}

private struct MainWindowReader: NSViewRepresentable {
    let receive: (NSWindow) -> Void
    func makeNSView(context: Context) -> Reader { Reader(receive: receive) }
    func updateNSView(_ nsView: Reader, context: Context) {}
    final class Reader: NSView {
        let receive: (NSWindow) -> Void
        init(receive: @escaping (NSWindow) -> Void) { self.receive = receive; super.init(frame: .zero) }
        required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }
        override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); if let window { receive(window) } }
    }
}
