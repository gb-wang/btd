import SwiftUI
import BtdKit

struct ShellView: View {
    @Bindable var model: AppModel
    @Environment(\.openWindow) private var openWindow
    @State private var commands = false
    @FocusState private var searchFocused: Bool
    var body: some View {
        GlassEffectContainer(spacing: 8) {
            HStack(spacing: 0) {
                sidebar.frame(width: 194).padding(.horizontal, 12).padding(.top, 40).padding(.bottom, 12)
                VStack(spacing: 0) {
                    header
                    ScrollView {
                        if !model.connected { welcome.padding(24) }
                        else { content.padding(24).frame(maxWidth: .infinity, alignment: .topLeading) }
                    }.scrollEdgeEffectStyle(.soft, for: .top)
                }
            }
        }
        .font(Typo.sn(13)).foregroundStyle(Linear.ink).tint(Linear.indigo)
        .background { EveningGradient() }.ignoresSafeArea(edges: .top)
        .toolbar(removing: .title).toolbarBackgroundVisibility(.hidden, for: .windowToolbar)
        .sheet(item: $model.selected) { task in TaskEditor(model: model, task: task) }
        .sheet(isPresented: $model.settingsPresented) { SettingsView(model: model) }
        .sheet(isPresented: $commands) { commandPalette }
        .alert("btd", isPresented: Binding(get: { model.error != nil }, set: { if !$0 { model.error = nil } })) {
            Button("OK") { model.error = nil }
        } message: { Text(model.error ?? "") }
        .confirmationDialog("Finish this task and its open subtasks?", isPresented: Binding(get: { model.completionCandidate != nil }, set: { if !$0 { model.completionCandidate = nil } }), titleVisibility: .visible) {
            Button("Finish all") { model.finishParent(children: true) }
            Button("Finish parent only") { model.finishParent(children: false) }
            Button("Cancel", role: .cancel) { model.completionCandidate = nil }
        }
        .overlay(alignment: .bottom) {
            if let notice = model.notice {
                HStack { Text(notice); Button { model.notice = nil } label: { Image(systemName: "xmark") }.buttonStyle(.plain).accessibilityLabel("Dismiss notice") }
                    .padding(12).background(.regularMaterial, in: Capsule()).padding(20)
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .btdSearch)) { _ in model.page = .tasks; searchFocused = true }
        .onReceive(NotificationCenter.default.publisher(for: .btdCommands)) { _ in commands = true }
        .task {
            model.native.openMain = { openWindow(id: "main"); NSApp.activate(ignoringOtherApps: true) }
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
                    Button { model.page = page } label: {
                        Label(page.rawValue, systemImage: page.symbol).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 10).frame(height: 34)
                    }.buttonStyle(.plain).background(model.page == page ? Linear.indigo.opacity(0.22) : .clear, in: RoundedRectangle(cornerRadius: 7))
                        .accessibilityIdentifier("nav.\(page.id)")
                }
                Divider().padding(.vertical, 8)
                Button { model.settingsPresented = true } label: { Label("Settings", systemImage: "gearshape").padding(10) }.buttonStyle(.plain)
            }.padding(8).modifier(FloatingGlass())
            if !model.allTags.isEmpty {
                Text("Tags").font(Typo.sn(12, .medium)).foregroundStyle(Linear.silver).padding(.leading, 8)
                FlowLayout {
                    ForEach(model.allTags, id: \.self) { tag in
                        Button { model.tag = model.tag == tag ? nil : tag; model.page = .tasks } label: {
                            Text("#\(tag)  \(model.active.filter { $0.stage != .done && $0.tags.contains(tag) }.count)").foregroundStyle(Linear.ink)
                        }.buttonStyle(.glass).tint(model.tag == tag ? Linear.indigo : .white.opacity(0.1))
                    }
                }
            }
            Spacer(minLength: 12)
            PomodoroView(model: model, compact: true)
            HStack { Circle().fill(model.sync?.state == .synced ? .green : Linear.quiet).frame(width: 5, height: 5); Text(model.syncLabel).lineLimit(2) }
                .font(Typo.sn(11)).foregroundStyle(Linear.silver).padding(.horizontal, 6)
            if model.pendingCount > 0 { Text("\(model.pendingCount) queued").font(Typo.sn(11)).foregroundStyle(Linear.silver) }
        }
    }
    private var header: some View {
        HStack(spacing: 12) {
            Label(model.page.rawValue, systemImage: model.page.symbol).font(Typo.sn(13, .semibold))
            if let tag = model.tag {
                Button("#\(tag) ×") { model.tag = nil }.buttonStyle(.glass)
            }
            Spacer()
            TextField("Search tasks", text: $model.search).textFieldStyle(.roundedBorder).frame(width: 200).focused($searchFocused).accessibilityIdentifier("taskSearch")
            Button { model.syncNow() } label: { Image(systemName: "arrow.triangle.2.circlepath") }.buttonStyle(.glass).disabled(model.sync == nil).help("Sync now")
        }.padding(.horizontal, 18).frame(height: 48).modifier(FloatingGlass(radius: 16)).padding(.horizontal, 24).padding(.top, 40)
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
            ForEach(Page.allCases) { page in Button("Open \(page.rawValue)") { model.page = page; commands = false } }
            Button("Add a task") { commands = false; model.native.showCapture() }.disabled(!model.connected)
            Button("Sync now") { model.syncNow(); commands = false }.disabled(model.sync == nil)
            Button("Close") { commands = false }.keyboardShortcut(.cancelAction)
        }.padding(24).frame(width: 360)
    }
}
