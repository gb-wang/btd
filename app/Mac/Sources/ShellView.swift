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
                .frame(width: 296).padding(.horizontal, 12).padding(.top, 40).padding(.bottom, 12)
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
        .modifier(TimerLifecycle(model: model))
        .onReceive(NotificationCenter.default.publisher(for: .btdSearch)) { _ in model.settingsPresented = false; model.page = .calendar; searchFocused = true }
        // A notice is a receipt, not a state: it leaves on its own.
        .task(id: model.notice) {
            guard model.notice != nil, !model.demo else { return }
            try? await Task.sleep(for: .seconds(4))
            if !Task.isCancelled { model.notice = nil }
        }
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
    /// The calendar column (mini month, add row and the running day list) fills the
    /// sidebar; the destinations, the timer and the state of Plane sit under it.
    private var sidebar: some View {
        VStack(alignment: .leading, spacing: 8) {
            Group {
                if model.connected { CalendarSidebar(model: model) }
                else { Text("btd").font(Typo.sn(18, .semibold)).padding(20).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading) }
            }.modifier(FloatingGlass())
            VStack(spacing: 0) {
                ProjectTimerView(model: model)
                GlassHairline()
                HStack(spacing: 4) {
                    ForEach(Page.allCases) { page in
                        navigation(page.rawValue, page.symbol, selected: !model.settingsPresented && model.page == page, id: page.id.rawValue,
                                   help: "\(page.rawValue) (⌃\(page.shortcut.character))") { model.settingsPresented = false; model.page = page }
                    }
                    navigation("Settings", "gearshape", selected: model.settingsPresented, id: "settings", help: "Settings (⌘,)") { model.settingsPresented = true }
                }.padding(6)
            }.modifier(FloatingGlass())
            HStack(spacing: 6) {
                Circle().fill(model.planeHealthy ? .green : model.connected ? .orange : Linear.quiet).frame(width: 5, height: 5)
                Text(model.syncLabel).lineLimit(2)
            }.font(Typo.sn(11)).foregroundStyle(Linear.silver).padding(.horizontal, 6)
                .accessibilityElement(children: .combine)
        }
    }
    private func navigation(_ title: String, _ symbol: String, selected: Bool, id: String, help: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label(title, systemImage: symbol).labelStyle(.iconOnly).frame(maxWidth: .infinity).frame(height: 30).contentShape(Rectangle())
        }.buttonStyle(.plain).background(selected ? Linear.indigo.opacity(0.22) : .clear, in: RoundedRectangle(cornerRadius: 8))
            .accessibilityLabel(title).accessibilityAddTraits(selected ? .isSelected : []).accessibilityIdentifier("nav.\(id)").help(help)
    }
    private var header: some View {
        HStack(spacing: 12) {
            Label(model.settingsPresented ? "Settings" : model.page.rawValue, systemImage: model.settingsPresented ? "gearshape" : model.page.symbol).font(Typo.sn(13, .semibold))
            Spacer()
            if model.settingsPresented {
                Button("Done") { model.settingsPresented = false }
                    .buttonStyle(.glass).tint(.clear).keyboardShortcut(.cancelAction)
                    .accessibilityIdentifier("settings.done")
            } else {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").foregroundStyle(Linear.silver)
                    TextField("Search", text: $model.search).textFieldStyle(.plain)
                        .focused($searchFocused).accessibilityIdentifier("taskSearch")
                }
                .padding(.horizontal, 10).frame(width: 200, height: 28)
                .background(.black.opacity(0.12), in: Capsule())
                .overlay { Capsule().strokeBorder(.white.opacity(0.1)) }
                Button { model.syncNow() } label: { Image(systemName: "arrow.triangle.2.circlepath") }
                    .buttonStyle(.glass).tint(.clear).disabled(model.plane == nil || model.demo).help("Refresh from Plane")
            }
        }.frame(height: 52).padding(.horizontal, 24).padding(.top, 40)
    }
    private var welcome: some View {
        FloatingPanel(title: "Your calendar, tasks and screen time") {
            VStack(alignment: .leading, spacing: 16) {
                Text("Sign in to your btd server with an access token. It brings your Google Calendar and your Plane work items; this Mac records its own screen time.")
                Button("Sign in") { model.settingsPresented = true }.buttonStyle(.glassProminent)
            }.padding(24).frame(maxWidth: .infinity, alignment: .leading)
        }.frame(maxWidth: 660)
    }
    @ViewBuilder private var content: some View {
        switch model.page {
        case .calendar: CalendarPage(model: model)
        case .screenTime: ScreenTimePage(model: model)
        }
    }
    private var commandPalette: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Commands").font(.headline)
            ForEach(Page.allCases) { page in Button("Open \(page.rawValue)") { model.settingsPresented = false; model.page = page; commands = false } }
            Button("Open Settings") { model.settingsPresented = true; commands = false }
            Button("Add a task") { commands = false; model.native.showCapture() }.disabled(!model.connected)
            Button("Refresh from Plane") { model.syncNow(); commands = false }.disabled(model.plane == nil)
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
