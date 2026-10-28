import SwiftUI
import ServiceManagement
import BtdKit

struct SettingsView: View {
    @Bindable var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var server = ""
    @State private var username = ""
    @State private var password = ""
    @State private var token = ""
    @State private var usePassword = false
    @State private var signingIn = false
    @State private var launchAtLogin = false
    @State private var shortcut = 0
    @State private var focus = 25
    @State private var shortBreak = 5
    @State private var longBreak = 15
    @State private var tokens: [BtdTokenInfo] = []
    @State private var issuedToken: String?
    var body: some View {
        ZStack {
            // The ground is the same quiet gradient the main window uses, so the
            // sheet reads as another floating instrument over the same world.
            EveningGradient().ignoresSafeArea()
            GlassEffectContainer(spacing: 12) {
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        header
                        account
                        if !model.demo && model.session != nil { accessTokens }
                        captureAndStartup
                        if let screen = model.screenTime { screenTime(screen) }
                        pomodoro
                        if let sync = model.sync { syncPanel(sync) }
                    }
                    .padding(20)
                }
                .scrollEdgeEffectStyle(.soft, for: .top)
            }
        }
        .font(Typo.sn(13))
        .foregroundStyle(Linear.ink)
        .tint(Linear.indigo)
        .frame(width: 620, height: 700)
        .task { do { if let api { tokens = try await api.tokens() } } catch { model.error = error.localizedDescription } }
        .onAppear {
            model.screenTime?.refreshPermissions()
            server = model.session?.server.absoluteString ?? model.launchServer ?? ""
            shortcut = model.shortcut; launchAtLogin = model.native.launchAtLogin
            focus = model.clock.focusMinutes; shortBreak = model.clock.shortBreakMinutes; longBreak = model.clock.longBreakMinutes
        }
    }

    /// The title bar of the sheet: a floating glass header over the ground.
    private var header: some View {
        HStack(spacing: 10) {
            Image(systemName: "gearshape.fill").foregroundStyle(Linear.silver)
            Text("Settings").font(Typo.sn(18, .semibold))
            Spacer()
            Button("Done") { model.settingsPresented = false; dismiss() }
                .buttonStyle(.glass).tint(.clear).keyboardShortcut(.cancelAction)
        }
        .padding(.horizontal, 16)
        .frame(height: 48)
        .modifier(FloatingGlass(radius: 16))
    }

    private var account: some View {
        FloatingPanel(title: "Server and account") {
            VStack(spacing: 0) {
                GlassRow(label: "Server") {
                    TextField("Server address", text: $server, prompt: Text("https://btd.gbwang.me"))
                        .textFieldStyle(.plain).labelsHidden().frame(width: 240)
                }
                GlassHairline()
                GlassRow(label: "Sign in with") {
                    GlassSwitchBar(title: "Sign in with", selection: $usePassword, options: [
                        GlassSwitchOption(value: false, label: "Access token"),
                        GlassSwitchOption(value: true, label: "Username and password"),
                    ])
                }
                GlassHairline()
                if usePassword {
                    GlassRow(label: "Username") {
                        TextField("Username", text: $username).textFieldStyle(.plain).labelsHidden().frame(width: 240)
                    }
                    GlassHairline()
                    GlassRow(label: "Password") {
                        SecureField("Password", text: $password).textFieldStyle(.plain).labelsHidden().frame(width: 240)
                    }
                } else {
                    GlassRow(label: "Access token") {
                        SecureField("Access token", text: $token).textFieldStyle(.plain).labelsHidden().frame(width: 240)
                    }
                    GlassHairline()
                    GlassNote("Use a token with task read and write permissions. Account identity is verified with your server.")
                        .padding(.horizontal, 16).padding(.vertical, 10)
                }
                GlassHairline()
                GlassRow(label: model.session == nil ? "Account" : "Signed in") {
                    HStack(spacing: 10) {
                        if let session = model.session {
                            Text("Account \(session.account)").foregroundStyle(Linear.silver)
                        }
                        Spacer()
                        Button(signingIn ? "Signing in…" : "Sign in") {
                            signingIn = true
                            Task {
                                await model.connect(server: server, token: token, username: username, password: password, usePassword: usePassword)
                                password = ""; token = ""; signingIn = false
                            }
                        }
                        .buttonStyle(.glassProminent).tint(Linear.indigo)
                        .disabled(signingIn || model.demo || server.isEmpty)
                        if model.session != nil {
                            Button("Sign out") { model.signOut() }.buttonStyle(.glass).tint(.clear)
                        }
                    }
                }
                if model.demo {
                    GlassHairline()
                    GlassNote("Demo mode keeps everything in memory and does not connect to a server.")
                        .padding(.horizontal, 16).padding(.vertical, 10)
                }
                if let error = model.error {
                    GlassHairline()
                    Text(error).foregroundStyle(.orange).textSelection(.enabled)
                        .padding(.horizontal, 16).padding(.vertical, 10)
                }
            }
        }
    }

    private var accessTokens: some View {
        FloatingPanel(title: "Access tokens", count: tokens.count) {
            VStack(spacing: 0) {
                ForEach(tokens) { item in
                    GlassRow(label: item.current ? "This device" : "Token \(item.preview)",
                             detail: item.expiresAt.formatted(date: .abbreviated, time: .omitted)) {
                        Button("Revoke") { Task { await revoke(item) } }
                            .buttonStyle(.glass).tint(.clear)
                    }
                    GlassHairline()
                }
                GlassRow(label: "Create token") {
                    Button("Create token") {
                        Task {
                            do {
                                guard let api else { return }
                                issuedToken = try await api.createToken().token
                                tokens = try await api.tokens()
                            } catch { model.error = error.localizedDescription }
                        }
                    }
                    .buttonStyle(.glass).tint(.clear)
                }
                if let issuedToken {
                    GlassHairline()
                    VStack(alignment: .leading, spacing: 6) {
                        Text(issuedToken).textSelection(.enabled).font(.system(.caption, design: .monospaced))
                        GlassNote("Copy this token now. The server stores only its hash.")
                    }
                    .padding(.horizontal, 16).padding(.vertical, 10)
                }
            }
        }
    }

    private var captureAndStartup: some View {
        FloatingPanel(title: "Capture and startup") {
            VStack(spacing: 0) {
                GlassRow(label: "Global shortcut") {
                    GlassSwitchBar(title: "Global shortcut", selection: $shortcut, options: [
                        GlassSwitchOption(value: 0, label: "⌃W"),
                        GlassSwitchOption(value: 1, label: "⌥W"),
                        GlassSwitchOption(value: 2, label: "⇧⌘N"),
                    ])
                    .onChange(of: shortcut) { _, choice in model.setShortcut(choice) }
                }
                if let error = model.native.shortcutError {
                    GlassHairline()
                    Text(error).foregroundStyle(.orange).padding(.horizontal, 16).padding(.vertical, 10)
                }
                GlassHairline()
                GlassRow(label: "Launch at login") {
                    Toggle("Launch at login", isOn: $launchAtLogin).labelsHidden().disabled(model.demo)
                        .onChange(of: launchAtLogin) { _, enabled in
                            do { try model.native.setLaunchAtLogin(enabled) } catch { model.error = error.localizedDescription; launchAtLogin = model.native.launchAtLogin }
                        }
                }
                GlassHairline()
                GlassNote("Closing the window keeps btd in the menu bar. ⌘Q quits.")
                    .padding(.horizontal, 16).padding(.vertical, 10)
            }
        }
    }

    private func screenTime(_ screen: ScreenTimeModel) -> some View {
        FloatingPanel(title: "Screen time") {
            VStack(spacing: 0) {
                GlassRow(label: "Accessibility",
                         detail: "Checked \(screen.permissions.checkedAt.formatted(date: .omitted, time: .standard))") {
                    Button("Refresh permissions") { screen.refreshPermissions() }
                        .buttonStyle(.glass).tint(.clear)
                }
                if !screen.permissions.accessibilityGranted {
                    GlassHairline()
                    GlassNote("This app: \(Bundle.main.bundleIdentifier ?? "btd")")
                        .padding(.horizontal, 16).padding(.vertical, 10)
                }
                GlassHairline()
                GlassRow(label: "Record Mac activity") {
                    Toggle("Record Mac activity", isOn: Binding(get: { screen.enabled }, set: { screen.enabled = $0; screen.configure() })).labelsHidden().disabled(model.demo)
                }
                GlassHairline()
                GlassRow(label: "Record window titles") {
                    Toggle("Record window titles", isOn: Binding(get: { screen.settings.recordTitles ?? false }, set: { screen.settings.recordTitles = $0; screen.configure() })).labelsHidden().disabled(model.demo)
                }
                GlassHairline()
                GlassRow(label: "Record website hosts") {
                    Toggle("Record website hosts", isOn: Binding(get: { screen.settings.recordWebsites ?? false }, set: { screen.settings.recordWebsites = $0; screen.configure() })).labelsHidden().disabled(model.demo)
                }
                if let note = screen.permissionNote {
                    GlassHairline()
                    Text(note).foregroundStyle(.orange).padding(.horizontal, 16).padding(.vertical, 10)
                }
                if let error = screen.error {
                    GlassHairline()
                    Text(error).foregroundStyle(.orange).padding(.horizontal, 16).padding(.vertical, 10)
                }
            }
        }
    }

    private var pomodoro: some View {
        FloatingPanel(title: "Pomodoro") {
            VStack(spacing: 0) {
                GlassRow(label: "Focus") {
                    Stepper("Focus minutes", value: $focus, in: 1...120).labelsHidden()
                    Text("\(focus) min").foregroundStyle(Linear.silver).frame(width: 54, alignment: .leading)
                }
                GlassHairline()
                GlassRow(label: "Short break") {
                    Stepper("Short break minutes", value: $shortBreak, in: 1...60).labelsHidden()
                    Text("\(shortBreak) min").foregroundStyle(Linear.silver).frame(width: 54, alignment: .leading)
                }
                GlassHairline()
                GlassRow(label: "Long break") {
                    Stepper("Long break minutes", value: $longBreak, in: 1...90).labelsHidden()
                    Text("\(longBreak) min").foregroundStyle(Linear.silver).frame(width: 54, alignment: .leading)
                }
                GlassHairline()
                GlassRow(label: "Apply") {
                    Button("Apply and reset timer") {
                        model.clock.configure(focus: focus, shortBreak: shortBreak, longBreak: longBreak)
                        model.persistClock()
                    }
                    .buttonStyle(.glass).tint(.clear)
                }
                GlassHairline()
                GlassNote("A long break follows every fourth focus session.")
                    .padding(.horizontal, 16).padding(.vertical, 10)
            }
        }
    }

    private func syncPanel(_ sync: SyncEngine) -> some View {
        FloatingPanel(title: "Sync") {
            VStack(spacing: 0) {
                GlassRow(label: sync.label, detail: sync.lastSyncedAt.map { "Last synced \($0.formatted(date: .abbreviated, time: .standard))" }) {
                    Button("Sync now") { model.syncNow() }.buttonStyle(.glass).tint(.clear)
                }
                GlassHairline()
                GlassRow(label: "Queued operations", detail: "\(model.pendingCount)") {
                    EmptyView()
                }
                if !sync.epochAvailable {
                    GlassHairline()
                    GlassNote("This server does not advertise a dataset epoch. Restore detection is limited until the server adds it.")
                        .padding(.horizontal, 16).padding(.vertical, 10)
                }
                if (try? model.store?.metadata("missingRemote")) != nil {
                    GlassHairline()
                    GlassRow(label: "Missing task") {
                        Button("Keep the preserved local task as a new task") { model.perform { try model.store?.recoverMissingTask() } }
                            .buttonStyle(.glass).tint(.clear)
                    }
                }
            }
        }
    }

    private var api: BtdAPIClient? {
        guard !model.demo, let session = model.session, let token = TokenKeychain.token(for: session) else { return nil }
        return BtdAPIClient(configuration: session, token: token)
    }

    private func revoke(_ token: BtdTokenInfo) async {
        do {
            guard let api else { return }
            try await api.revokeToken(token.id)
            if token.current { model.signOut(); model.settingsPresented = false }
            else { tokens = try await api.tokens() }
        } catch { model.error = error.localizedDescription }
    }
}
