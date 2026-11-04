import SwiftUI
import ServiceManagement
import BtdKit

struct SettingsView: View {
    @Bindable var model: AppModel
    @State private var category: SettingsCategory = .account
    @State private var changingAccount = false
    @State private var server = ""
    @State private var token = ""
    @State private var signingIn = false
    @State private var launchAtLogin = false
    @State private var shortcut = 0
    @State private var tokens: [BtdTokenInfo] = []
    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    categoryGroup("YOU", [.account])
                    categoryGroup("APP", [.general, .focus])
                    categoryGroup("SYSTEM", [.screenTime, .calendar, .sync])
                    categoryGroup("DATA", [.security, .about])
                }.padding(16)
            }.frame(width: 208)
            Divider().overlay(.white.opacity(0.06))
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(category.rawValue).font(Typo.sn(24, .semibold))
                        Text(category.detail).foregroundStyle(Linear.silver)
                    }.padding(.bottom, 6)
                    switch category {
                    case .account: account
                    case .general: captureAndStartup
                    case .focus: projectTimer
                    case .screenTime:
                        if let screen = model.screenTime { screenTime(screen) }
                        else { Text("Sign in to configure recording for this Mac.") }
                        if let projects = model.projects { ProjectsSettings(projects: projects, tags: model.allTags) }
                    case .calendar: CalendarSettingsPanel(model: model)
                    case .sync:
                        if let sync = model.sync { syncPanel(sync) }
                        else { FloatingPanel(title: "Sync is disconnected") { GlassNote("Sign in from Account to connect. Local data stays on this Mac.").padding(16) } }
                    case .security:
                        if !model.demo && model.session != nil { accessTokens }
                        else { FloatingPanel(title: "Access tokens") { GlassNote("Sign in to manage server access for your devices.").padding(16) } }
                    case .about: about
                    }
                }.frame(maxWidth: 900).padding(24).frame(maxWidth: .infinity)
            }.scrollEdgeEffectStyle(.soft, for: .top)
        }
        .font(Typo.sn(13)).foregroundStyle(Linear.ink).tint(Linear.indigo)
        .task(id: category) {
            guard category == .security, let api else { return }
            do { tokens = try await api.tokens() } catch { model.error = error.localizedDescription }
        }
        .onAppear {
            if model.settingsOpensCalendar { category = .calendar; model.settingsOpensCalendar = false }
            model.screenTime?.refreshPermissions()
            server = model.session?.server.absoluteString ?? model.launchServer ?? ""
            shortcut = model.shortcut; launchAtLogin = model.native.launchAtLogin
        }
    }

    private func categoryGroup(_ title: String, _ values: [SettingsCategory]) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(Typo.sn(11, .medium)).foregroundStyle(Linear.quiet).padding(.horizontal, 10).padding(.bottom, 4)
            ForEach(values) { value in
                Button { category = value } label: {
                    HStack(spacing: 10) {
                        Image(systemName: value.symbol).frame(width: 22, height: 22)
                            .foregroundStyle(value == category ? Linear.ink : Linear.silver)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(value == .account ? model.accountName ?? value.rawValue : value.rawValue)
                            if value == .account { Text(accountStatus).font(Typo.sn(11)).foregroundStyle(Linear.silver) }
                        }
                        Spacer(minLength: 0)
                    }.padding(.horizontal, 10).padding(.vertical, 8).contentShape(Rectangle())
                        .background(value == category ? Linear.indigo.opacity(0.22) : .clear, in: RoundedRectangle(cornerRadius: 8))
                }.buttonStyle(.plain).accessibilityIdentifier("settings.category.\(value.id)")
                    .accessibilityAddTraits(value == category ? [.isSelected] : [])
            }
        }
    }
    private var needsSignIn: Bool { model.session != nil && (model.api == nil || model.sync?.state == .needsReauthentication) }
    private var accountStatus: String {
        if model.demo { return "Demo account" }
        if needsSignIn { return "Sign in required" }
        return model.session == nil ? "Signed out" : "Signed in"
    }
    private var account: some View {
        VStack(spacing: 16) {
            VStack(spacing: 10) {
                Image(systemName: "person.crop.circle.fill").font(.system(size: 58, weight: .light)).foregroundStyle(Linear.silver)
                Text(model.accountName ?? (model.demo ? "Demo account" : model.session == nil ? "Welcome to btd" : "Your btd account"))
                    .font(Typo.sn(24, .semibold)).accessibilityIdentifier("settings.accountName")
                Label(accountStatus, systemImage: needsSignIn ? "exclamationmark.circle.fill" : model.session == nil ? "person.crop.circle.badge.questionmark" : "checkmark.circle.fill")
                    .foregroundStyle(needsSignIn ? .orange : Linear.silver)
                    .accessibilityElement(children: .ignore).accessibilityLabel(accountStatus).accessibilityIdentifier("settings.accountStatus")
                if let session = model.session { Text(session.server.host() ?? session.server.absoluteString).foregroundStyle(Linear.quiet) }
            }.frame(maxWidth: .infinity).padding(.vertical, 12)
            if model.session != nil && !changingAccount && !needsSignIn {
                FloatingPanel(title: "Server and account") {
                    VStack(spacing: 0) {
                        GlassRow(label: "Connection", detail: model.syncLabel) { Text("Signed in").foregroundStyle(Linear.silver) }
                        GlassHairline()
                        GlassRow(label: "This Mac", detail: "Tasks and edits are available offline.") {
                            Button("Switch account") { changingAccount = true }.buttonStyle(.glass)
                            Button("Sign out") { model.signOut() }.buttonStyle(.glass)
                        }
                    }
                }
            } else {
                signInForm
            }
        }
    }
    private var signInForm: some View {
        FloatingPanel(title: "Server and account") {
            VStack(spacing: 0) {
                GlassRow(label: "Server") {
                    TextField("Server address", text: $server, prompt: Text("https://btd.gbwang.me"))
                        .textFieldStyle(.plain).labelsHidden().frame(width: 240)
                }
                GlassHairline()
                GlassRow(label: "Access token") {
                    SecureField("btd_…", text: $token).textFieldStyle(.plain).labelsHidden().frame(width: 240)
                        .accessibilityIdentifier("login.token")
                }
                GlassHairline()
                GlassRow(label: "No token yet?", detail: "Sign in on the web, open Settings → Security & API and create one with the Mac or iPhone app preset.") {
                    Button("Open on the web") { openWebSettings() }.buttonStyle(.glass)
                }
                GlassHairline()
                GlassRow(label: needsSignIn ? "Session expired" : "Connect your account") {
                    Spacer()
                    if changingAccount { Button("Cancel") { changingAccount = false }.buttonStyle(.glass) }
                    Button(signingIn ? "Signing in…" : "Sign in") {
                        signingIn = true
                        Task {
                            await model.connect(server: server, token: token)
                            token = ""; signingIn = false
                        }
                    }.buttonStyle(.glassProminent).tint(Linear.indigo)
                        .disabled(signingIn || model.demo || server.isEmpty || token.isEmpty)
                }
                if model.demo { GlassNote("Demo mode keeps changes in memory.").padding(16) }
                if let error = model.error { Text(error).foregroundStyle(.orange).textSelection(.enabled).padding(16) }
            }
        }
    }
    private var about: some View {
        FloatingPanel(title: "btd") {
            VStack(spacing: 0) {
                GlassRow(label: "Version") { Text(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "Development") }
                GlassHairline()
                GlassRow(label: "Your data", detail: "Tasks and recordings live on this Mac. Sync runs in the background.") { EmptyView() }
                GlassHairline()
                GlassNote("Licensed under GPLv3. Includes code adapted from Blinko and bkemo.").padding(16)
            }
        }
    }

    private var accessTokens: some View {
        FloatingPanel(title: "Access tokens", count: tokens.count) {
            VStack(spacing: 0) {
                ForEach(tokens) { item in
                    GlassRow(label: (item.name ?? "Token \(item.preview)") + (item.current ? " · this Mac" : ""),
                             detail: "\(item.preview) · " + (item.expiresAt.map { "expires " + $0.formatted(date: .abbreviated, time: .omitted) } ?? "never expires")) {
                        Button("Revoke") { Task { await revoke(item) } }
                            .buttonStyle(.glass).tint(.clear)
                    }
                    GlassHairline()
                }
                GlassRow(label: "Create token", detail: "Tokens are created on the web, where you choose a name, scopes and expiry.") {
                    Button("Open on the web") { openWebSettings() }.buttonStyle(.glass)
                }
            }
        }
    }

    private var captureAndStartup: some View {
        FloatingPanel(title: "Capture and startup") {
            VStack(spacing: 0) {
                GlassRow(label: "Show or hide main window") { Text("⌃Q").monospaced() }
                if let error = model.native.windowShortcutError {
                    Text(error).foregroundStyle(.orange).padding(16)
                }
                GlassHairline()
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
                GlassHairline()
                signal("Record page paths", "Host and path, never the query. Lets rules match github.com/org/… Needs website hosts.",
                       \.recordPagePaths, screen, needs: screen.settings.recordWebsites == true)
                GlassHairline()
                signal("Record the open Obsidian note", "Read from the vault's workspace file on this Mac. Needs window titles.",
                       \.recordObsidianNotes, screen, needs: screen.settings.recordTitles == true)
                GlassHairline()
                signal("Find open documents", "The file behind apps like UPDF that report only a title, from its open files or Spotlight. Needs window titles.",
                       \.findOpenDocuments, screen, needs: screen.settings.recordTitles == true)
                GlassHairline()
                signal("Match git repositories", "The git remote of the file or folder open in editors and terminals, never its contents. Needs window titles.",
                       \.matchGitRepos, screen, needs: screen.settings.recordTitles == true)
                GlassHairline()
                GlassRow(label: "Idle after", detail: "Then the window is kept as idle: it counts only under a timer or an idle-friendly rule. Sleep and lock always stop recording.") {
                    Stepper("\(screen.settings.idleMinutes ?? 15) min", value: Binding(get: { screen.settings.idleMinutes ?? 15 }, set: { screen.settings.idleMinutes = $0; screen.configure() }), in: 1...60)
                        .disabled(model.demo)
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

    /// One optional recorder signal for project rules, off by default.
    private func signal(_ label: String, _ detail: String, _ key: WritableKeyPath<TrackerSettings, Bool?>, _ screen: ScreenTimeModel, needs: Bool) -> some View {
        GlassRow(label: label, detail: detail) {
            Toggle(label, isOn: Binding(get: { screen.settings[keyPath: key] ?? false }, set: { screen.settings[keyPath: key] = $0; screen.configure() }))
                .labelsHidden().disabled(model.demo || !needs)
        }
    }

    private var projectTimer: some View {
        FloatingPanel(title: "Project timer") {
            VStack(alignment: .leading, spacing: 16) {
                Text("Start an existing task or name a new one; timing sets it to Doing. A task's time counts toward its project tag.")
                Text("The server keeps one timer across your devices. Sleep, lock or a lost connection pauses it at the last confirmed moment; coming back within 30 minutes resumes it. Starting the same task again that day continues its session.")
                    .foregroundStyle(Linear.silver)
                Text("Timer time and screen time on a project are added together, each minute once. Pauses are not counted.")
                    .foregroundStyle(Linear.silver)
                Button("Open timer and sessions") { model.timerPresented = true }.buttonStyle(.glassProminent)
            }.padding(16)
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

    private var api: BtdAPIClient? { model.api }
    private func openWebSettings() {
        let base = model.session?.server ?? (try? ServerAddress.normalize(server.isEmpty ? AppPreferences.productionServer : server))
        if let base, let url = URL(string: "#settings", relativeTo: base) { NSWorkspace.shared.open(url) }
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

private enum SettingsCategory: String, CaseIterable, Identifiable {
    case account = "Account", general = "General", focus = "Project timer", screenTime = "Screen time", calendar = "Calendar", sync = "Sync", security = "Security & API", about = "About"
    var id: String { String(describing: self) }
    var symbol: String {
        switch self {
        case .account: "person.crop.circle"; case .general: "gearshape"; case .focus: "timer"
        case .screenTime: "chart.bar.xaxis"; case .calendar: "calendar"; case .sync: "arrow.triangle.2.circlepath"; case .security: "key"; case .about: "info.circle"
        }
    }
    var detail: String {
        switch self {
        case .account: "Your identity, server and sign in status."
        case .general: "Capture shortcuts and how btd starts."
        case .focus: "Track intentional work against your tasks."
        case .screenTime: "Recording and privacy on this Mac, and the projects screen time counts toward."
        case .calendar: "Google Calendar events and the morning brief."
        case .sync: "Background sync and changes waiting to upload."
        case .security: "Manage access tokens for your devices."
        case .about: "Version, local storage and credits."
        }
    }
}
